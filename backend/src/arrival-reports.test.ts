/**
 * Факт прибуття автобуса від пасажирів: розбір тіла, київський час і північ, вікна прийому,
 * HTTP POST /transport/arrival-reports і адмінська статистика / видалення. Записи з черги в браузері
 * (Docs/transport-offline-writes-2026-10.md): occurredAt замість серверного «зараз», ідемпотентність за
 * clientId + clientEventId.
 */
import { afterEach, test } from 'vitest';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { Application } from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createApp } from './create-app';
import { adminAuthToken } from './middleware/require-admin';
import {
  MAX_OCCURRED_AGE_DAYS,
  arrivalReportStats,
  buildArrivalRow,
  clockDiff,
  kyivClock,
  minsToHhmm,
  parseArrivalReport,
  parseReportDays,
  resolveOccurredAt,
  type ArrivalReportInput,
  type ArrivalReportRow,
} from './arrival-reports';

const TEST_ADMIN_PASSWORD = 'http-test-admin-password-arrivals';

const base = {
  kind: 'arrived',
  routeId: '5',
  tripId: 't5_back_1',
  direction: 'back',
  stopId: 'st_0015',
  scheduledTime: '17:46',
  source: 'route',
};

function input(over: Partial<ArrivalReportInput> = {}): ArrivalReportInput {
  return { ...(parseArrivalReport(base) as ArrivalReportInput), ...over };
}

/** Київ у жовтні — UTC+3 */
const kyiv = (hhmm: string, date = '2026-10-09') => new Date(`${date}T${hhmm}:00+03:00`);
/** Київ у листопаді — UTC+2; секунди — щоб перевіряти зміну хвилини між двома натисканнями */
const kyivNov = (hhmmss: string, date = '2026-11-20') => new Date(`${date}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}+02:00`);
/** «Зараз» сервера в HTTP-тестах: годинник підставлено в createApp({ now }), справжній час не читається */
const NOON = kyivNov('12:00');
const DAY_MS = 24 * 60 * 60 * 1000;

test('parseArrivalReport: валідне тіло, необов’язкові поля і clientId', () => {
  assert.deepEqual(parseArrivalReport({ ...base, minutesAgo: 2, clientId: 'abcd-1234-efgh' }), {
    ...base,
    minutesAgo: 2,
    waitedMin: null,
    clientId: 'abcd-1234-efgh',
    occurredAt: null,
    clientEventId: null,
  });
  const missed = parseArrivalReport({ ...base, kind: 'missed', waitedMin: 20, minutesAgo: 5, clientId: '<script>' });
  assert.equal(missed?.waitedMin, 20);
  assert.equal(missed?.minutesAgo, 0);
  assert.equal(missed?.clientId, null);
});

test('parseArrivalReport: occurredAt і clientEventId із черги браузера', () => {
  const queued = parseArrivalReport({ ...base, occurredAt: '2026-10-09T14:52:00.000Z', clientEventId: '7f3c2a10-1111-4abc-9def-000000000001' });
  assert.ok(queued);
  assert.equal(queued.occurredAt?.toISOString(), '2026-10-09T14:52:00.000Z');
  assert.equal(queued.clientEventId, '7f3c2a10-1111-4abc-9def-000000000001');
  assert.equal(parseArrivalReport({ ...base, occurredAt: '' })?.occurredAt, null);
  assert.equal(parseArrivalReport({ ...base, occurredAt: null })?.occurredAt, null);
  assert.equal(parseArrivalReport({ ...base, clientEventId: 'x' })?.clientEventId, null);
  assert.equal(parseArrivalReport({ ...base, occurredAt: 'вчора' }), null);
  assert.equal(parseArrivalReport({ ...base, occurredAt: 1760000000000 }), null);
});

test('parseArrivalReport: невалідне — null', () => {
  assert.equal(parseArrivalReport(null), null);
  assert.equal(parseArrivalReport({ ...base, kind: 'late' }), null);
  assert.equal(parseArrivalReport({ ...base, direction: 'up' }), null);
  assert.equal(parseArrivalReport({ ...base, stopId: '../etc' }), null);
  assert.equal(parseArrivalReport({ ...base, scheduledTime: '24:00' }), null);
  assert.equal(parseArrivalReport({ ...base, scheduledTime: '7:46' }), null);
  assert.equal(parseArrivalReport({ ...base, source: 'bot' }), null);
  assert.equal(parseArrivalReport({ ...base, minutesAgo: 31 }), null);
  assert.equal(parseArrivalReport({ ...base, minutesAgo: 1.5 }), null);
  assert.equal(parseArrivalReport({ ...base, kind: 'missed', waitedMin: 0 }), null);
  assert.equal(parseArrivalReport({ ...base, tripId: '' }), null);
});

test('kyivClock / clockDiff / minsToHhmm', () => {
  assert.deepEqual(kyivClock(kyiv('17:52')), { date: '2026-10-09', mins: 17 * 60 + 52 });
  assert.equal(clockDiff(17 * 60 + 52, 17 * 60 + 46), 6);
  assert.equal(clockDiff(17 * 60 + 40, 17 * 60 + 46), -6);
  assert.equal(clockDiff(5, 23 * 60 + 55), 10);
  assert.equal(clockDiff(23 * 60 + 55, 5), -10);
  assert.equal(minsToHhmm(-3), '23:57');
  assert.equal(minsToHhmm(1445), '00:05');
});

test('buildArrivalRow: приїхав — факт за годинником сервера мінус minutesAgo, запізнення', () => {
  const r = buildArrivalRow(input({ minutesAgo: 2 }), kyiv('17:54'));
  assert.ok('row' in r);
  assert.equal(r.row.serviceDate, '2026-10-09');
  assert.equal(r.row.actualTime, '17:52');
  assert.equal(r.row.delayMin, 6);
  assert.equal(r.row.waitedMin, null);
});

test('buildArrivalRow: через північ — доба рейсу за розкладом', () => {
  const late = buildArrivalRow(input({ scheduledTime: '23:55' }), kyiv('00:05', '2026-10-10'));
  assert.ok('row' in late);
  assert.equal(late.row.serviceDate, '2026-10-09');
  assert.equal(late.row.delayMin, 10);
  const early = buildArrivalRow(input({ scheduledTime: '00:05' }), kyiv('23:58'));
  assert.ok('row' in early);
  assert.equal(early.row.serviceDate, '2026-10-10');
  assert.equal(early.row.delayMin, -7);
});

test('resolveOccurredAt / buildArrivalRow: час події з черги, а не момент отримання', () => {
  const now = kyiv('21:00');
  assert.equal(resolveOccurredAt(null, now), now);
  assert.equal(resolveOccurredAt(kyiv('17:50'), now)?.getTime(), kyiv('17:50').getTime());
  // годинник телефона поспішає більш як на 5 хв — серверний «зараз»
  assert.equal(resolveOccurredAt(kyiv('21:10'), now), now);
  assert.equal(resolveOccurredAt(kyiv('21:04'), now)?.getTime(), kyiv('21:04').getTime());
  // старший за тиждень — застарів
  assert.equal(resolveOccurredAt(kyiv('17:50', '2026-10-01'), now), null);
  assert.equal(resolveOccurredAt(new Date(now.getTime() - MAX_OCCURRED_AGE_DAYS * 24 * 60 * 60 * 1000 + 1000), now)?.getTime(), now.getTime() - MAX_OCCURRED_AGE_DAYS * 24 * 60 * 60 * 1000 + 1000);

  // звіт о 17:50 (розклад 17:46), отриманий о 21:00 — за серверним часом був би too_far
  const late = buildArrivalRow(input({ occurredAt: kyiv('17:50'), minutesAgo: 2, clientEventId: 'ev-0001-aaaa' }), now);
  assert.ok('row' in late);
  assert.deepEqual([late.row.serviceDate, late.row.actualTime, late.row.delayMin, late.row.clientEventId], ['2026-10-09', '17:48', 2, 'ev-0001-aaaa']);
  // мить події зберігається в рядку — живе табло рахує свіжість від неї, а не від createdAt
  assert.equal(late.row.occurredAt.getTime(), kyiv('17:50').getTime());
  assert.deepEqual(buildArrivalRow(input({ occurredAt: kyiv('17:50', '2026-10-01') }), now), { error: 'too_old' });
  assert.deepEqual(buildArrivalRow(input(), now), { error: 'too_far' });
  // через північ із occurredAt: доба рейсу — за розкладом
  const overnight = buildArrivalRow(input({ scheduledTime: '23:55', occurredAt: kyiv('00:05', '2026-10-10') }), kyiv('09:00', '2026-10-10'));
  assert.ok('row' in overnight);
  assert.deepEqual([overnight.row.serviceDate, overnight.row.delayMin], ['2026-10-09', 10]);
});

test('buildArrivalRow: вікна прийому для arrived і missed', () => {
  assert.deepEqual(buildArrivalRow(input(), kyiv('19:30')), { error: 'too_far' });
  assert.deepEqual(buildArrivalRow(input(), kyiv('16:00')), { error: 'too_far' });
  assert.ok('row' in buildArrivalRow(input(), kyiv('19:00')));
  const missed = (now: string) => buildArrivalRow(input({ kind: 'missed', waitedMin: 30 }), kyiv(now));
  assert.deepEqual(missed('17:30'), { error: 'too_far' });
  const ok = missed('18:20');
  assert.ok('row' in ok);
  assert.equal(ok.row.actualTime, null);
  assert.equal(ok.row.delayMin, null);
  assert.equal(ok.row.waitedMin, 30);
  assert.deepEqual(missed('21:00'), { error: 'too_far' });
});

test('parseReportDays', () => {
  assert.equal(parseReportDays('7'), 7);
  assert.equal(parseReportDays('1'), 1);
  assert.equal(parseReportDays('5'), 30);
  assert.equal(parseReportDays(undefined), 30);
});

type Stored = ArrivalReportRow & { id: number; createdAt: Date; liveStatus?: string | null };

/**
 * Сервер тесту слухає саме 127.0.0.1. `request(app)` у supertest слухає `::` (порт 0), а стукає на
 * 127.0.0.1 — на macOS цей порт може вже тримати інший процес саме на 127.0.0.1, і тоді відповідає він
 * (так 2026-11-20 повтор звіту отримав 404 від чужого сервера). Явна адреса цей порт не отримає.
 */
const servers: http.Server[] = [];
async function listenLocal(app: Application): Promise<http.Server> {
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  servers.push(server);
  return server;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

async function makeApp(initial: Stored[] = [], opts: { createThrows?: { code: string }; now?: Date; live?: Record<string, unknown> } = {}) {
  const rows: Stored[] = [...initial];
  /** Годинник сервера: тест пересуває `clock.now` між запитами */
  const clock = { now: opts.now ?? NOON };
  let createThrows = opts.createThrows;
  const settings = new Map<string, { key: string; value: unknown; updatedAt: Date }>();
  if (opts.live) settings.set('transport.live.Malyn', { key: 'transport.live.Malyn', value: opts.live, updatedAt: clock.now });
  const trips = [
    { id: 't5_back_0', serviceId: 'everyday', departureTime: '11:10:00' },
    { id: 't5_back_1', serviceId: 'everyday', departureTime: '12:00:00' },
    { id: 't5_back_2', serviceId: 'everyday', departureTime: '12:50:00' },
  ];
  const prisma = {
    transportTrip: {
      findUnique: async ({ where }: { where: { cityCode_id: { id: string } } }) => (where.cityCode_id.id === 't5_back_1' ? { routeId: '5' } : null),
      // №5 «назад» щодня кожні 50 хв: інтервал для вікна живого табло (transport-live.ts)
      findMany: async () => trips,
    },
    siteSetting: {
      findUnique: async ({ where }: { where: { key: string } }) => settings.get(where.key) ?? null,
      upsert: async ({ where, create, update }: { where: { key: string }; create: { key: string; value: unknown }; update: { value: unknown } }) => {
        const row = { key: where.key, value: settings.has(where.key) ? update.value : create.value, updatedAt: clock.now };
        settings.set(where.key, row);
        return row;
      },
    },
    transportStop: {
      findUnique: async ({ where }: { where: { cityCode_id: { id: string } } }) =>
        where.cityCode_id.id === 'st_0015' ? { id: where.cityCode_id.id } : null,
    },
    transportArrivalReport: {
      create: async ({ data }: { data: ArrivalReportRow }) => {
        if (createThrows) {
          const e = createThrows;
          createThrows = undefined;
          throw Object.assign(new Error('Unique constraint failed'), e);
        }
        const row = { ...data, id: rows.length + 1, createdAt: clock.now };
        rows.push(row);
        return row;
      },
      findFirst: async ({ where }: { where: { clientId: string; clientEventId: string } }) => {
        const r = rows.find((x) => x.clientId === where.clientId && x.clientEventId === where.clientEventId);
        return r ? { actualTime: r.actualTime, delayMin: r.delayMin, liveStatus: r.liveStatus ?? null } : null;
      },
      findMany: async (args: { where?: { createdAt?: { gte: Date }; serviceDate?: { gte?: string; in?: string[] }; liveStatus?: string } }) => {
        const gte = args.where?.createdAt?.gte;
        const day = args.where?.serviceDate?.gte;
        const days = args.where?.serviceDate?.in;
        const live = args.where?.liveStatus;
        return rows
          .filter((r) => (!gte || r.createdAt >= gte) && (!day || r.serviceDate >= day) && (!days || days.includes(r.serviceDate)) && (!live || r.liveStatus === live))
          .sort((a, b) => b.id - a.id);
      },
      deleteMany: async ({ where }: { where: { id: number } }) => {
        const i = rows.findIndex((r) => r.id === where.id);
        if (i < 0) return { count: 0 };
        rows.splice(i, 1);
        return { count: 1 };
      },
    },
  } as unknown as PrismaClient;
  const app = createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD, now: () => clock.now });
  return { app: await listenLocal(app), prisma, rows, clock };
}

// Час натискання → (розклад, перший звіт, повтор через хвилину). Повтор має той самий ключ навіть
// через північ: доба рейсу — за розкладом, а не за датою повтору.
test.each([
  { name: 'полудень', scheduled: '12:00', first: kyivNov('12:00:10'), repeat: kyivNov('12:01:05'), serviceDate: '2026-11-20' },
  { name: '00:30 за Києвом (ще 22:30 UTC попередньої доби)', scheduled: '00:30', first: kyivNov('00:30:40'), repeat: kyivNov('00:31:20'), serviceDate: '2026-11-20' },
  { name: 'повтор уже після півночі', scheduled: '23:59', first: kyivNov('23:59:30', '2026-11-19'), repeat: kyivNov('00:00:30'), serviceDate: '2026-11-19' },
])('POST /transport/arrival-reports: записує факт прибуття, повтор за 10 хв не рахується — $name', async ({ scheduled, first, repeat, serviceDate }) => {
  const { app, rows, clock } = await makeApp([], { now: first });
  const body = { ...base, scheduledTime: scheduled };
  const send = (b: object = body) => request(app).post('/transport/arrival-reports').set('X-Forwarded-For', '203.0.113.5').set('User-Agent', 'Phone').send(b);
  const res = await send().expect(201);
  assert.equal(res.body.counted, true);
  assert.equal(res.body.delayMin, 0);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].kind, rows[0].source, rows[0].serviceDate, rows[0].actualTime], ['arrived', 'route', serviceDate, scheduled]);
  clock.now = repeat;
  const again = await send().expect(200);
  assert.equal(again.body.counted, false);
  assert.equal(again.body.delayMin, 1);
  assert.equal(rows.length, 1);
  await send({ ...body, kind: 'missed', waitedMin: 15 }).expect(201);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].waitedMin, 15);
  assert.equal(rows[1].serviceDate, serviceDate);
  // через 10 хв після першого — уже новий факт
  clock.now = new Date(first.getTime() + 10 * 60 * 1000);
  await send().expect(201);
  assert.equal(rows.length, 3);
});

test('POST /transport/arrival-reports: запис із черги — occurredAt, той самий clientEventId не дублюється', async () => {
  const { app, rows } = await makeApp();
  const occurredAt = new Date(NOON.getTime() - 3 * 60 * 60 * 1000);
  const body = {
    ...base,
    scheduledTime: '08:56',
    minutesAgo: 2,
    occurredAt: occurredAt.toISOString(),
    clientId: 'abcd-1234-efgh',
    clientEventId: '7f3c2a10-1111-4abc-9def-000000000001',
  };
  const send = (ip: string, b: object = body) => request(app).post('/transport/arrival-reports').set('X-Forwarded-For', ip).set('User-Agent', 'Phone').send(b);
  // за серверним часом було б 422 (три години тому) — а за occurredAt це факт у вікні
  const res = await send('203.0.113.5').expect(201);
  assert.equal(res.body.counted, true);
  assert.equal(res.body.actualTime, '08:58');
  assert.equal(res.body.delayMin, 2);
  assert.equal(rows[0].clientEventId, body.clientEventId);
  // повтор із черги (інша мережа, через 10+ хв за IP-дедупом) — відповідь та сама, рядок один
  const again = await send('198.51.100.7').expect(200);
  assert.deepEqual([again.body.counted, again.body.actualTime, again.body.delayMin], [false, res.body.actualTime, 2]);
  assert.equal(rows.length, 1);
  // інший запис того самого клієнта — новий рядок
  await send('198.51.100.7', { ...body, clientEventId: '7f3c2a10-1111-4abc-9def-000000000002' }).expect(201);
  assert.equal(rows.length, 2);
  // без clientId ключа ідемпотентності нема — як старий клієнт
  await send('192.0.2.9', { ...body, clientId: undefined }).expect(201);
  assert.equal(rows.length, 3);
  assert.equal(rows[2].clientEventId, body.clientEventId);
});

test('POST /transport/arrival-reports: гонка двох вкладок (P2002) — 200 { counted: false }', async () => {
  const { app, rows } = await makeApp([], { createThrows: { code: 'P2002' } });
  const res = await request(app)
    .post('/transport/arrival-reports')
    .send({ ...base, scheduledTime: '12:00', clientId: 'abcd-1234-efgh', clientEventId: 'ev-0001-aaaa' })
    .expect(200);
  assert.equal(res.body.counted, false);
  assert.equal(rows.length, 0);
  // інша помилка бази — 500
  const broken = await makeApp([], { createThrows: { code: 'P1001' } });
  await request(broken.app).post('/transport/arrival-reports').send({ ...base, scheduledTime: '12:00' }).expect(500);
});

test('POST /transport/arrival-reports: 400 / 404 / 422, нічого не пишеться', async () => {
  const { app, rows } = await makeApp();
  const post = (b: object) => request(app).post('/transport/arrival-reports').send(b);
  await post({ ...base, kind: 'x' }).expect(400);
  await post({ ...base, scheduledTime: '12:00', occurredAt: 'not-a-date' }).expect(400);
  const old = await post({ ...base, scheduledTime: '12:00', occurredAt: new Date(NOON.getTime() - 8 * DAY_MS).toISOString() }).expect(422);
  assert.equal(old.body.error, 'Report is too old');
  await post({ ...base, scheduledTime: '12:00', tripId: 'unknown' }).expect(404);
  await post({ ...base, scheduledTime: '12:00', routeId: '7' }).expect(404);
  await post({ ...base, scheduledTime: '12:00', stopId: 'st_9999' }).expect(404);
  await post({ ...base, scheduledTime: '17:00' }).expect(422);
  assert.equal(rows.length, 0);
});

test('GET /admin/transport/arrival-reports: auth, зведення по рейсу на зупинці', async () => {
  const at = NOON;
  const row = (id: number, over: Partial<Stored>): Stored => ({
    id,
    kind: 'arrived',
    routeId: '5',
    tripId: 't5_back_1',
    direction: 'back',
    stopId: 'st_0015',
    serviceDate: '2026-10-08',
    scheduledTime: '17:46',
    actualTime: '17:50',
    delayMin: 4,
    waitedMin: null,
    source: 'route',
    clientId: null,
    clientEventId: null,
    createdAt: at,
    ...over,
  });
  const { app } = await makeApp([
    row(1, {}),
    row(2, { serviceDate: '2026-10-09', actualTime: '17:56', delayMin: 10, source: 'board' }),
    row(3, { kind: 'missed', serviceDate: '2026-10-07', actualTime: null, delayMin: null, waitedMin: 30 }),
    row(4, { routeId: '3', tripId: 't3', scheduledTime: '08:00', delayMin: -1 }),
    row(5, { createdAt: new Date(at.getTime() - 40 * DAY_MS) }),
  ]);
  await request(app).get('/admin/transport/arrival-reports').expect(401);
  const res = await request(app)
    .get('/admin/transport/arrival-reports?days=30')
    .set('Authorization', adminAuthToken(TEST_ADMIN_PASSWORD))
    .expect(200);
  assert.deepEqual([res.body.total, res.body.arrived, res.body.missed], [4, 3, 1]);
  assert.deepEqual(res.body.recent.map((r: { id: number }) => r.id), [4, 3, 2, 1]);
  const top = res.body.summary[0];
  assert.deepEqual(
    [top.routeId, top.stopId, top.scheduledTime, top.arrived, top.missed, top.avgDelay, top.minDelay, top.maxDelay, top.days],
    ['5', 'st_0015', '17:46', 2, 1, 7, 4, 10, 3]
  );
  assert.equal(res.body.summary.length, 2);
});

test('arrivalReportStats: days=1 — лише сьогоднішня київська доба рейсу', async () => {
  const { prisma } = await makeApp([
    { id: 1, kind: 'arrived', routeId: '5', tripId: 't', direction: 'there', stopId: 'st_0015', serviceDate: '2026-10-08', scheduledTime: '10:00', actualTime: '10:01', delayMin: 1, waitedMin: null, source: 'board', clientId: null, clientEventId: null, createdAt: kyiv('10:01', '2026-10-08') },
    { id: 2, kind: 'arrived', routeId: '5', tripId: 't', direction: 'there', stopId: 'st_0015', serviceDate: '2026-10-09', scheduledTime: '10:00', actualTime: '10:03', delayMin: 3, waitedMin: null, source: 'board', clientId: null, clientEventId: null, createdAt: kyiv('10:03') },
  ]);
  const stats = await arrivalReportStats(prisma, { days: 1, now: kyiv('12:00') });
  assert.deepEqual(stats.recent.map((r) => r.id), [2]);
});

test('DELETE /admin/transport/arrival-reports/:id', async () => {
  const { app, rows } = await makeApp();
  const auth = adminAuthToken(TEST_ADMIN_PASSWORD);
  await request(app).post('/transport/arrival-reports').send({ ...base, scheduledTime: '12:00' }).expect(201);
  await request(app).delete('/admin/transport/arrival-reports/1').expect(401);
  await request(app).delete('/admin/transport/arrival-reports/abc').set('Authorization', auth).expect(400);
  await request(app).delete('/admin/transport/arrival-reports/9').set('Authorization', auth).expect(404);
  await request(app).delete('/admin/transport/arrival-reports/1').set('Authorization', auth).expect(200);
  assert.equal(rows.length, 0);
});

// ── Живе табло (src/transport-live.ts): позначка зсуває цей рейс, лише коли власник увімкнув показ ──

test('POST: показ вимкнено — live: off, статус усе одно пишеться (той самий рейс у вікні)', async () => {
  const { app, rows } = await makeApp([], { now: kyivNov('12:06') });
  const res = await request(app).post('/transport/arrival-reports').send({ ...base, scheduledTime: '12:00' }).expect(201);
  assert.equal(res.body.live, 'off');
  assert.equal(rows[0].liveStatus, 'trip');
  assert.equal(rows[0].delayMin, 6);
});

test('POST: показ увімкнено — у вікні «shown», далеко від графіка «other_bus» (60 % інтервалу 50 хв = 30, межа 25)', async () => {
  const { app, rows, clock } = await makeApp([], { now: kyivNov('12:06'), live: { 'arrivals.delay': true } });
  const near = await request(app).post('/transport/arrival-reports').send({ ...base, scheduledTime: '12:00' }).expect(201);
  assert.equal(near.body.live, 'shown');
  clock.now = kyivNov('12:27');
  const far = await request(app).post('/transport/arrival-reports').set('X-Forwarded-For', '203.0.113.9').send({ ...base, scheduledTime: '12:00' }).expect(201);
  assert.equal(far.body.delayMin, 27);
  assert.equal(far.body.live, 'other_bus');
  assert.deepEqual(rows.map((r) => r.liveStatus), ['trip', 'other_bus']);
});

test('GET /transport/live: вимкнено — порожньо; увімкнено — поправка рейсу й попередження, «інший автобус» не зсуває', async () => {
  const at = kyivNov('12:06');
  const row = (id: number, over: Partial<Stored>): Stored => ({
    id,
    kind: 'arrived',
    routeId: '5',
    tripId: 't5_back_1',
    direction: 'back',
    stopId: 'st_0015',
    serviceDate: '2026-11-20',
    scheduledTime: '12:00',
    actualTime: '12:06',
    delayMin: 6,
    waitedMin: null,
    source: 'board',
    clientId: null,
    clientEventId: null,
    createdAt: at,
    liveStatus: 'trip',
    ...over,
  });
  const reports = [
    row(1, {}),
    row(2, { tripId: 't5_back_2', scheduledTime: '12:50', actualTime: '13:30', delayMin: 40, liveStatus: 'other_bus' }),
    row(3, { kind: 'missed', tripId: 't5_back_0', scheduledTime: '11:40', actualTime: null, delayMin: null, waitedMin: 20, createdAt: kyivNov('12:00') }),
  ];
  const off = await makeApp(reports, { now: kyivNov('12:10') });
  const empty = await request(off.app).get('/transport/live').expect(200);
  assert.deepEqual([empty.body.trips, empty.body.warnings, empty.body.extra], [[], [], []]);

  const on = await makeApp(reports, { now: kyivNov('12:10'), live: { 'arrivals.delay': true, 'arrivals.missed': true } });
  const res = await request(on.app).get('/transport/live').expect(200);
  assert.match(String(res.headers['cache-control']), /max-age=15/);
  assert.deepEqual(
    res.body.trips.map((t: { tripId: string; delaySec: number; lastStopId: string; lastStopScheduled: string; source: string }) => [t.tripId, t.delaySec, t.lastStopId, t.lastStopScheduled, t.source]),
    [['t5_back_1', 360, 'st_0015', '12:00', 'report']]
  );
  assert.equal(res.body.trips[0].lastStopAt, kyivNov('12:06').toISOString());
  assert.deepEqual(
    res.body.warnings.map((w: { tripId: string; stopId: string; waitedMin: number }) => [w.tripId, w.stopId, w.waitedMin]),
    [['t5_back_0', 'st_0015', 20]]
  );

  // видалена в адмінці позначка зникає з табло
  await request(on.app).delete('/admin/transport/arrival-reports/1').set('Authorization', adminAuthToken(TEST_ADMIN_PASSWORD)).expect(200);
  const after = await request(on.app).get('/transport/live').expect(200);
  assert.deepEqual(after.body.trips, []);
});

test('admin: налаштування живого табло — рядки для SettingRow, запис, межі, null — типове', async () => {
  const { app } = await makeApp([], { now: NOON });
  const auth = adminAuthToken(TEST_ADMIN_PASSWORD);
  await request(app).get('/admin/transport/live/settings').expect(401);
  const list = await request(app).get('/admin/transport/live/settings').set('Authorization', auth).expect(200);
  assert.deepEqual(
    list.body.items.map((s: { key: string; value: unknown; stored: unknown }) => [s.key, s.value, s.stored]),
    [
      ['arrivals.delay', false, null],
      ['arrivals.missed', false, null],
      ['arrivals.ttlMin', 90, null],
      ['trackers.delay', false, null],
    ]
  );
  const on = await request(app).put('/admin/transport/live/settings').set('Authorization', auth).send({ key: 'arrivals.delay', value: true }).expect(200);
  assert.deepEqual([on.body.value, on.body.stored], [true, true]);
  await request(app).put('/admin/transport/live/settings').set('Authorization', auth).send({ key: 'arrivals.ttlMin', value: 5 }).expect(400);
  await request(app).put('/admin/transport/live/settings').set('Authorization', auth).send({ key: 'nope', value: true }).expect(400);
  await request(app).put('/admin/transport/live/settings').set('Authorization', auth).send({ key: 'arrivals.delay', value: 'yes' }).expect(400);
  const reset = await request(app).put('/admin/transport/live/settings').set('Authorization', auth).send({ key: 'arrivals.delay', value: null }).expect(200);
  assert.deepEqual([reset.body.value, reset.body.stored], [false, null]);
  await request(app).get('/admin/transport/live/settings?city=Nowhere').set('Authorization', auth).expect(404);
});
