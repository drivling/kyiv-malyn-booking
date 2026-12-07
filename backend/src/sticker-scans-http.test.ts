/**
 * HTTP: відкриття табло з QR-наклейок — POST /transport/sticker-scans (валідація, невідома
 * зупинка, повтор з того самого клієнта) і GET /admin/transport/sticker-scans (auth, агрегати).
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import request from 'supertest';
import { listenLocal, type LocalServer } from './http-test-server';
import type { PrismaClient } from '@prisma/client';
import { createApp } from './create-app';
import {
  STOP_HOP_MS,
  createScanDeduper,
  createStopHopGuard,
  clientKey,
  kyivDayHour,
  parseStatsDays,
  parseStickerPrint,
  parseStickerReturn,
  parseStickerScan,
  scanEventTime,
  stickerScanStats,
} from './sticker-scans';

const TEST_ADMIN_PASSWORD = 'http-test-admin-password-x7';
const DAY = 24 * 60 * 60 * 1000;

type Scan = { stopId: string; side: string; createdAt: Date; clientId?: string | null };

type Return = { stopId: string; side: string; clientId: string; via: string; page: string; createdAt: Date };

type Print = { stopId: string; side: string; size: string; createdAt: Date };

async function makeApp(initial: Scan[] = [], initialPrints: Print[] = [], initialReturns: Return[] = []) {
  const returns: Return[] = [...initialReturns];
  const scans: Scan[] = [...initial];
  const prints: Print[] = [...initialPrints];
  const groupBy = async (args: { where?: { createdAt?: { gte: Date } } }) => {
    const gte = args.where?.createdAt?.gte;
    const by = new Map<string, { stopId: string; side: string; n: number; max: Date }>();
    for (const s of scans) {
      if (gte && s.createdAt < gte) continue;
      const k = `${s.stopId}|${s.side}`;
      const cur = by.get(k) ?? { stopId: s.stopId, side: s.side, n: 0, max: s.createdAt };
      cur.n += 1;
      if (s.createdAt > cur.max) cur.max = s.createdAt;
      by.set(k, cur);
    }
    return [...by.values()].map((g) => ({ stopId: g.stopId, side: g.side, _count: { _all: g.n }, _max: { createdAt: g.max } }));
  };
  const prisma = {
    transportStop: {
      findUnique: async ({ where }: { where: { cityCode_id: { id: string } } }) =>
        ['st_0015', 'st_0019'].includes(where.cityCode_id.id) ? { id: where.cityCode_id.id } : null,
    },
    stickerScan: {
      create: async ({ data }: { data: { stopId: string; side: string; clientId?: string | null } }) => {
        const row = { ...data, createdAt: new Date() };
        scans.push(row);
        return { id: scans.length, ...row };
      },
      groupBy,
      findMany: async (args: { where?: { createdAt?: { gte: Date } } }) => {
        const gte = args.where?.createdAt?.gte;
        return scans.filter((s) => !gte || s.createdAt >= gte).map((s) => ({ ...s }));
      },
    },
    stickerReturn: {
      create: async ({ data }: { data: Omit<Return, 'createdAt'> }) => {
        const row = { ...data, createdAt: new Date() };
        returns.push(row);
        return { id: returns.length, ...row };
      },
      findMany: async () => returns.map((r) => ({ ...r })),
    },
    stickerPrint: {
      createMany: async ({ data }: { data: Array<{ stopId: string; side: string; size: string }> }) => {
        for (const d of data) prints.push({ ...d, createdAt: new Date() });
        return { count: data.length };
      },
      groupBy: async () => {
        const by = new Map<string, { stopId: string; side: string; n: number; max: Date }>();
        for (const p of prints) {
          const k = `${p.stopId}|${p.side}`;
          const cur = by.get(k) ?? { stopId: p.stopId, side: p.side, n: 0, max: p.createdAt };
          cur.n += 1;
          if (p.createdAt > cur.max) cur.max = p.createdAt;
          by.set(k, cur);
        }
        return [...by.values()].map((g) => ({ stopId: g.stopId, side: g.side, _count: { _all: g.n }, _max: { createdAt: g.max } }));
      },
    },
  } as unknown as PrismaClient;
  return { app: await listenLocal(createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD })), prisma, scans, prints, returns };
}

async function token(app: LocalServer) {
  const login = await request(app).post('/admin/login').send({ password: TEST_ADMIN_PASSWORD }).expect(200);
  return String(login.body.token);
}

test('POST /transport/sticker-scans: записує відкриття наклейки', async () => {
  const { app, scans } = await makeApp();
  const res = await request(app).post('/transport/sticker-scans').send({ stopId: 'st_0015', side: 'a' }).expect(201);
  assert.deepEqual(res.body, { ok: true, counted: true });
  assert.equal(scans.length, 1);
  assert.deepEqual({ stopId: scans[0].stopId, side: scans[0].side }, { stopId: 'st_0015', side: 'a' });
});

test('POST /transport/sticker-scans: невалідне тіло — 400, невідома зупинка — 404, нічого не пишеться', async () => {
  const { app, scans } = await makeApp();
  await request(app).post('/transport/sticker-scans').send({ stopId: 'st_0015', side: 'x' }).expect(400);
  await request(app).post('/transport/sticker-scans').send({ stopId: '../etc', side: 'a' }).expect(400);
  await request(app).post('/transport/sticker-scans').send({}).expect(400);
  await request(app).post('/transport/sticker-scans').send({ stopId: 'st_9999', side: 'a' }).expect(404);
  assert.equal(scans.length, 0);
});

test('POST /transport/sticker-scans: повтор з того самого клієнта не рахується, з іншого — рахується', async () => {
  const { app, scans } = await makeApp();
  const send = (ip: string, side = 'b') =>
    request(app).post('/transport/sticker-scans').set('X-Forwarded-For', `${ip}, 10.0.0.1`).set('User-Agent', 'Phone').send({ stopId: 'st_0015', side });
  await send('203.0.113.5').expect(201);
  const again = await send('203.0.113.5').expect(200);
  assert.equal(again.body.counted, false);
  await send('203.0.113.6').expect(201);
  await send('203.0.113.5', 'a').expect(201);
  assert.equal(scans.length, 3);
});

test('GET /admin/transport/sticker-scans: 401 без токена', async () => {
  const { app } = await makeApp();
  await request(app).get('/admin/transport/sticker-scans').expect(401);
});

test('GET /admin/transport/sticker-scans: агрегати по наклейках, популярні першими', async () => {
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY);
  const { app } = await makeApp([
    { stopId: 'st_0015', side: 'a', createdAt: at(1) },
    { stopId: 'st_0015', side: 'a', createdAt: at(10) },
    { stopId: 'st_0015', side: 'a', createdAt: at(40) },
    { stopId: 'st_0015', side: 'b', createdAt: at(2) },
    { stopId: 'st_0019', side: 's', createdAt: at(20) },
    { stopId: 'st_0019', side: 's', createdAt: at(25) },
  ]);
  const res = await request(app).get('/admin/transport/sticker-scans').set('Authorization', await token(app)).expect(200);
  assert.deepEqual(
    res.body.rows.map((r: { stopId: string; side: string; total: number; last7d: number; last30d: number }) => [r.stopId, r.side, r.total, r.last7d, r.last30d]),
    [
      ['st_0015', 'a', 3, 1, 2],
      ['st_0019', 's', 2, 0, 2],
      ['st_0015', 'b', 1, 1, 1],
    ]
  );
  assert.equal(res.body.rows[0].lastAt, at(1).toISOString());
  assert.deepEqual([res.body.total, res.body.last7d, res.body.last30d], [6, 2, 5]);
});

test('stickerScanStats: відкриття по київських добах і годинах доби, облік друку', async () => {
  const { prisma } = await makeApp(
    [
      // 21:30 UTC = 00:30 за Києвом (UTC+3 у жовтні) — уже наступна доба, година 0
      { stopId: 'st_0015', side: 'a', createdAt: new Date('2026-10-05T21:30:00Z') },
      { stopId: 'st_0015', side: 'a', createdAt: new Date('2026-10-05T21:50:00Z') },
      { stopId: 'st_0015', side: 'b', createdAt: new Date('2026-10-05T06:10:00Z') },
      { stopId: 'st_0019', side: 's', createdAt: new Date('2026-08-01T12:00:00Z') },
    ],
    [
      { stopId: 'st_0015', side: 'a', size: 'A5', createdAt: new Date('2026-10-01T09:00:00Z') },
      { stopId: 'st_0015', side: 'a', size: 'A5', createdAt: new Date('2026-10-02T09:00:00Z') },
    ]
  );
  const stats = await stickerScanStats(prisma, { days: 30, now: new Date('2026-10-06T10:00:00Z') });
  assert.equal(stats.days, 30);
  // скан 1 серпня поза 30-денним вікном графіків, але в «усього»
  assert.deepEqual(stats.daily, [
    { day: '2026-10-05', stopId: 'st_0015', side: 'b', count: 1 },
    { day: '2026-10-06', stopId: 'st_0015', side: 'a', count: 2 },
  ]);
  assert.deepEqual(stats.hourly, [
    { hour: 0, stopId: 'st_0015', side: 'a', count: 2 },
    { hour: 9, stopId: 'st_0015', side: 'b', count: 1 },
  ]);
  assert.equal(stats.total, 4);
  // сьогодні (06.10 за Києвом) — два скани після київської півночі; скан 05.10 о 09:10 — учора
  assert.equal(stats.today, 2);
  assert.deepEqual(stats.rows.map((r) => [r.stopId, r.side, r.today]), [
    ['st_0015', 'a', 2],
    ['st_0015', 'b', 0],
    ['st_0019', 's', 0],
  ]);
  assert.deepEqual(stats.printed, [{ stopId: 'st_0015', side: 'a', count: 2, lastAt: '2026-10-02T09:00:00.000Z' }]);
});

test('stickerScanStats: «сьогодні» (days=1) — київська доба від півночі, а не останні 24 години', async () => {
  const { prisma } = await makeApp([
    { stopId: 'st_0015', side: 'a', createdAt: new Date('2026-10-05T20:30:00Z') }, // 23:30 05.10 за Києвом — учора
    { stopId: 'st_0015', side: 'a', createdAt: new Date('2026-10-05T21:10:00Z') }, // 00:10 06.10
    { stopId: 'st_0019', side: 's', createdAt: new Date('2026-10-06T06:45:00Z') }, // 09:45 06.10
  ]);
  const stats = await stickerScanStats(prisma, { days: 1, now: new Date('2026-10-06T10:00:00Z') });
  assert.equal(stats.days, 1);
  assert.equal(stats.today, 2);
  assert.deepEqual(stats.daily, [
    { day: '2026-10-06', stopId: 'st_0015', side: 'a', count: 1 },
    { day: '2026-10-06', stopId: 'st_0019', side: 's', count: 1 },
  ]);
  assert.deepEqual(
    stats.hourly.map((h) => [h.hour, h.stopId]),
    [
      [0, 'st_0015'],
      [9, 'st_0019'],
    ]
  );
});

test('GET /admin/transport/sticker-scans: ?days= задає вікно графіків (1 | 7 | 30 | 90, інше — 30)', async () => {
  const now = Date.now();
  const { app } = await makeApp([
    { stopId: 'st_0015', side: 'a', createdAt: new Date(now - 2 * DAY) },
    { stopId: 'st_0019', side: 's', createdAt: new Date(now - 40 * DAY) },
  ]);
  const auth = await token(app);
  const stops = (body: { daily: Array<{ stopId: string }> }) => [...new Set(body.daily.map((d) => d.stopId))].sort();
  const q = (days: string) => request(app).get(`/admin/transport/sticker-scans?days=${days}`).set('Authorization', auth).expect(200);
  const r90 = await q('90');
  assert.equal(r90.body.days, 90);
  assert.deepEqual(stops(r90.body), ['st_0015', 'st_0019']);
  const r7 = await q('7');
  assert.deepEqual(stops(r7.body), ['st_0015']);
  assert.equal((await q('13')).body.days, 30);
  assert.equal((await q('1')).body.days, 1);
});

test('POST /admin/transport/sticker-prints: auth, валідація, по рядку на наклейку', async () => {
  const { app, prints } = await makeApp();
  await request(app).post('/admin/transport/sticker-prints').send({ stopId: 'st_0015', sides: ['a'], size: 'A5' }).expect(401);
  const auth = await token(app);
  for (const body of [
    { stopId: 'st_0015', sides: [], size: 'A5' },
    { stopId: 'st_0015', sides: ['x'], size: 'A5' },
    { stopId: 'st_0015', sides: ['a'], size: 'A3' },
    { stopId: '../x', sides: ['a'], size: 'A5' },
  ]) {
    await request(app).post('/admin/transport/sticker-prints').set('Authorization', auth).send(body).expect(400);
  }
  const res = await request(app)
    .post('/admin/transport/sticker-prints')
    .set('Authorization', auth)
    .send({ stopId: 'st_0015', sides: ['a', 'b', 'a'], size: 'A4' })
    .expect(201);
  assert.deepEqual(res.body, { ok: true, count: 2 });
  assert.deepEqual(prints.map((p) => [p.stopId, p.side, p.size]), [
    ['st_0015', 'a', 'A4'],
    ['st_0015', 'b', 'A4'],
  ]);
});

test('kyivDayHour / parseStatsDays / parseStickerPrint', () => {
  assert.deepEqual(kyivDayHour(new Date('2026-10-05T20:59:00Z')), { day: '2026-10-05', hour: 23 });
  assert.deepEqual(kyivDayHour(new Date('2026-12-31T22:30:00Z')), { day: '2027-01-01', hour: 0 }); // зима: UTC+2
  assert.equal(parseStatsDays('7'), 7);
  assert.equal(parseStatsDays(undefined), 30);
  assert.equal(parseStatsDays(['90']), 90);
  assert.equal(parseStatsDays('1'), 1);
  assert.equal(parseStatsDays('0'), 30);
  assert.deepEqual(parseStickerPrint({ stopId: 'st_0019', sides: ['s'], size: 'A5' }), { stopId: 'st_0019', sides: ['s'], size: 'A5' });
  assert.equal(parseStickerPrint({ stopId: 'st_0019', sides: 's', size: 'A5' }), null);
});

test('parseStickerScan / clientKey / createScanDeduper', () => {
  assert.deepEqual(parseStickerScan({ stopId: ' st_0015 ', side: 's' }), { stopId: 'st_0015', side: 's', clientId: null });
  assert.deepEqual(parseStickerScan({ stopId: 'st_0015', side: 'a', clientId: 'abcd-1234-efgh' }), { stopId: 'st_0015', side: 'a', clientId: 'abcd-1234-efgh' });
  assert.equal(parseStickerScan({ stopId: 'st_0015', side: 'a', clientId: '<x>' })?.clientId, null);
  assert.equal(parseStickerScan({ stopId: 'st_0015', side: 1 }), null);
  assert.equal(clientKey({ 'x-forwarded-for': '198.51.100.1, 10.0.0.2', 'user-agent': 'UA' }, '127.0.0.1'), '198.51.100.1|UA');
  assert.equal(clientKey({}, '127.0.0.1'), '127.0.0.1|');
  const seen = createScanDeduper(1000, 2);
  assert.equal(seen('k', 0), false);
  assert.equal(seen('k', 500), true);
  assert.equal(seen('k', 1500), false);
  assert.equal(seen('k2', 1600), false);
  assert.equal(seen('k3', 1700), false); // переповнення: старі ключі прибрано
});

test('parseStickerReturn: обовʼязковий clientId, via reload|tab|direct, сторінка — лише короткий сегмент', () => {
  const ok = { stopId: 'st_0015', side: 'a', clientId: 'abcd-1234-efgh', via: 'reload', page: 'transport' };
  assert.deepEqual(parseStickerReturn(ok), ok);
  assert.equal(parseStickerReturn({ ...ok, clientId: undefined }), null);
  assert.equal(parseStickerReturn({ ...ok, via: 'qr' }), null);
  assert.equal(parseStickerReturn({ ...ok, via: 'tab' })?.via, 'tab');
  assert.equal(parseStickerReturn({ ...ok, side: 'x' }), null);
  assert.equal(parseStickerReturn({ ...ok, page: '../../etc/passwd' })?.page, 'other');
});

test('POST /transport/sticker-scans: зберігає анонімний id браузера', async () => {
  const { app, scans } = await makeApp();
  await request(app).post('/transport/sticker-scans').send({ stopId: 'st_0015', side: 'a', clientId: 'abcd-1234-efgh' }).expect(201);
  assert.equal(scans[0].clientId, 'abcd-1234-efgh');
});

test('POST /transport/sticker-returns: записує повернення, повтор того самого id за 30 хв не рахується', async () => {
  const { app, returns } = await makeApp();
  const body = { stopId: 'st_0015', side: 'a', clientId: 'abcd-1234-efgh', via: 'reload', page: 'transport' };
  await request(app).post('/transport/sticker-returns').send({ ...body, clientId: 'bad' }).expect(400);
  const first = await request(app).post('/transport/sticker-returns').send(body).expect(201);
  assert.equal(first.body.counted, true);
  const again = await request(app).post('/transport/sticker-returns').send({ ...body, via: 'direct' }).expect(200);
  assert.equal(again.body.counted, false);
  await request(app).post('/transport/sticker-returns').send({ ...body, clientId: 'zzzz-1234-efgh' }).expect(201);
  assert.deepEqual(returns.map((r) => [r.clientId, r.via, r.page]), [['abcd-1234-efgh', 'reload', 'transport'], ['zzzz-1234-efgh', 'reload', 'transport']]);
});

test('GET /admin/transport/sticker-scans: люди з наклейок — сканували, повернулись, повернення за період', async () => {
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY);
  const r = (clientId: string, via: string, daysAgo: number, stopId = 'st_0015', side = 'a'): Return => ({ stopId, side, clientId, via, page: 'transport', createdAt: at(daysAgo) });
  const { app } = await makeApp(
    [
      { stopId: 'st_0015', side: 'a', createdAt: at(1), clientId: 'aaaa-1111' },
      { stopId: 'st_0015', side: 'a', createdAt: at(2), clientId: 'aaaa-1111' },
      { stopId: 'st_0015', side: 'a', createdAt: at(3), clientId: 'bbbb-2222' },
      { stopId: 'st_0015', side: 'a', createdAt: at(3) },
      { stopId: 'st_0019', side: 's', createdAt: at(4), clientId: 'cccc-3333' },
    ],
    [],
    [r('aaaa-1111', 'reload', 1), r('aaaa-1111', 'direct', 2), r('aaaa-1111', 'direct', 40), r('cccc-3333', 'direct', 5, 'st_0019', 's')]
  );
  const res = await request(app).get('/admin/transport/sticker-scans?days=30').set('Authorization', await token(app)).expect(200);
  const a = res.body.audience;
  assert.deepEqual([a.scanners, a.returning, a.returns], [3, 2, 3]);
  assert.deepEqual(a.byVia, { reload: 1, tab: 0, direct: 2 });
  assert.deepEqual(
    a.rows.map((x: { stopId: string; side: string; scanners: number; returning: number; returns: number }) => [x.stopId, x.side, x.scanners, x.returning, x.returns]),
    [
      ['st_0015', 'a', 2, 1, 2],
      ['st_0019', 's', 1, 1, 1],
    ]
  );
});

test('scanEventTime: час скану з телефона; без поля, зіпсоване, з майбутнього чи старше за чергу — час сервера', () => {
  const now = Date.parse('2026-12-06T01:17:46Z');
  assert.equal(scanEventTime({ occurredAt: '2026-12-06T00:17:46.000Z' }, now), now - 60 * 60 * 1000);
  assert.equal(scanEventTime({ occurredAt: '2026-12-06T01:20:00Z' }, now), Date.parse('2026-12-06T01:20:00Z'));
  assert.equal(scanEventTime({}, now), now);
  assert.equal(scanEventTime(null, now), now);
  assert.equal(scanEventTime({ occurredAt: 'вчора' }, now), now);
  assert.equal(scanEventTime({ occurredAt: 1765000000000 }, now), now);
  assert.equal(scanEventTime({ occurredAt: '2026-12-06T02:17:46Z' }, now), now);
  assert.equal(scanEventTime({ occurredAt: '2026-11-20T01:17:46Z' }, now), now);
});

test('scanEventTime: із sentAt рахує, скільки скан чекав, — годинник телефона може йти як завгодно', () => {
  const now = Date.parse('2026-12-06T01:17:46Z');
  const hour = 60 * 60 * 1000;
  // телефон поспішає на добу: скан годину чекав у черзі — на сервері це «годину тому», а свіжий — «зараз»
  assert.equal(scanEventTime({ occurredAt: '2026-12-07T00:17:46Z', sentAt: '2026-12-07T01:17:46Z' }, now), now - hour);
  assert.equal(scanEventTime({ occurredAt: '2026-12-07T01:17:46Z', sentAt: '2026-12-07T01:17:46.050Z' }, now), now - 50);
  // телефон відстає на рік — те саме
  assert.equal(scanEventTime({ occurredAt: '2025-12-06T00:17:46Z', sentAt: '2025-12-06T01:17:46Z' }, now), now - hour);
  // годинник перевели між сканом і відправкою (відправка «раніше» скану), чекав довше за чергу, зіпсований sentAt
  assert.equal(scanEventTime({ occurredAt: '2026-12-06T01:17:46Z', sentAt: '2026-12-06T01:00:00Z' }, now), now);
  assert.equal(scanEventTime({ occurredAt: '2026-11-20T01:17:46Z', sentAt: '2026-12-06T01:17:46Z' }, now), now);
  assert.equal(scanEventTime({ occurredAt: '2026-12-06T00:17:46Z', sentAt: 'колись' }, now), now - hour);
  assert.equal(scanEventTime({ sentAt: '2026-12-06T01:17:46Z' }, now), now);
});

test('createStopHopGuard: інша зупинка раніше ніж за 2 хв після попереднього скану браузера — стрибок', () => {
  const hop = createStopHopGuard();
  const t = Date.parse('2026-12-06T01:17:38Z');
  // ніч 6.12.2026: Огієнка, за 8 с Грушевського, ще за 11 с Мазепи — рахується лише перша
  assert.equal(hop('Malyn|a', 'st_0063', t), false);
  assert.equal(hop('Malyn|a', 'st_0012', t + 8_000), true);
  assert.equal(hop('Malyn|a', 'st_0025', t + 19_000), true);
  // відлік — від попереднього скану, зарахованого чи ні: гортання вкладок раз на 1,5 хв теж не скани
  assert.equal(hop('Malyn|a', 'st_0063', t + 19_000 + 90_000), true);
  assert.equal(hop('Malyn|a', 'st_0012', t + 19_000 + 90_000 + STOP_HOP_MS), false);
  // той самий стовп — не стрибок; інший браузер і те саме в іншому місті — самі по собі
  assert.equal(hop('Malyn|b', 'st_0063', t), false);
  assert.equal(hop('Malyn|b', 'st_0063', t + 5_000), false);
  assert.equal(hop('Malyn|c', 'st_0012', t + 6_000), false);
  assert.equal(hop('Korosten|b', 'st_1001', t + 7_000), false);
});

test('createStopHopGuard: повтор щойно відсіяної зупинки — теж стрибок від першої (А, Б, Б)', () => {
  const hop = createStopHopGuard();
  const t = Date.parse('2026-12-06T01:17:38Z');
  assert.equal(hop('Malyn|a', 'st_0063', t), false);
  assert.equal(hop('Malyn|a', 'st_0012', t + 8_000), true);
  // друга стара вкладка тієї самої зупинки (чи інший бік стовпа): попередній скан — той самий стовп, але А була 16 с тому
  assert.equal(hop('Malyn|a', 'st_0012', t + 16_000), true);
  assert.equal(hop('Malyn|a', 'st_0063', t + 20_000), true);
  // за 2 хв після останнього чужого скану — знову рахується
  assert.equal(hop('Malyn|a', 'st_0012', t + 20_000 + STOP_HOP_MS), false);
});

test('createStopHopGuard: памʼять чиститься за часом сервера, а не за часом із тіла запиту', () => {
  const hop = createStopHopGuard(STOP_HOP_MS, 3);
  const now = Date.parse('2026-12-06T08:00:00Z');
  const old = now - STOP_HOP_MS - 60_000;
  assert.equal(hop('Malyn|a', 'st_0063', old, old), false);
  assert.equal(hop('Malyn|b', 'st_0063', now, now), false);
  assert.equal(hop('Malyn|c', 'st_0063', now, now), false);
  // памʼять повна; новий браузер приніс скан тижневої давнини з черги: звільняється лише застарілий за годинником
  // сервера запис «a», свіжі «b» і «c» лишаються — їхній стрибок на іншу зупинку за 3 с усе ще видно
  assert.equal(hop('Malyn|d', 'st_0012', now - 6 * 24 * 60 * 60 * 1000, now + 2_000), false);
  assert.equal(hop('Malyn|b', 'st_0012', now + 3_000, now + 3_000), true);
  assert.equal(hop('Malyn|c', 'st_0025', now + 3_000, now + 3_000), true);
});

test('createStopHopGuard: скан із черги офлайн, що прийшов разом зі свіжим, — не стрибок у жодному порядку', () => {
  const now = Date.parse('2026-12-06T08:00:00Z');
  const hourAgo = now - 60 * 60 * 1000;
  const oldFirst = createStopHopGuard();
  assert.equal(oldFirst('Malyn|a', 'st_0063', hourAgo), false);
  assert.equal(oldFirst('Malyn|a', 'st_0012', now), false);
  const liveFirst = createStopHopGuard();
  assert.equal(liveFirst('Malyn|a', 'st_0012', now), false);
  assert.equal(liveFirst('Malyn|a', 'st_0063', hourAgo), false);
  // пізніший скан лишився точкою відліку: третя зупинка за 30 с після свіжого — стрибок
  assert.equal(liveFirst('Malyn|a', 'st_0025', now + 30_000), true);
});

test('POST /transport/sticker-scans: інша зупинка з того самого браузера раніше ніж за 2 хв — 200 { counted: false }', async () => {
  const { app, scans } = await makeApp();
  const send = (ip: string, body: Record<string, unknown>) =>
    request(app).post('/transport/sticker-scans').set('X-Forwarded-For', ip).set('User-Agent', 'Phone').send(body);
  await send('203.0.113.20', { stopId: 'st_0015', side: 'a', clientId: 'aaaa-1111-hop' }).expect(201);
  const hop = await send('203.0.113.20', { stopId: 'st_0019', side: 's', clientId: 'aaaa-1111-hop' }).expect(200);
  assert.equal(hop.body.counted, false);
  assert.equal(hop.body.hop, true);
  // та сама відсіяна зупинка ще раз (інший бік стовпа, друга стара вкладка) — усе ще стрибок від першої
  const again = await send('203.0.113.20', { stopId: 'st_0019', side: 'a', clientId: 'aaaa-1111-hop' }).expect(200);
  assert.equal(again.body.hop, true);
  assert.deepEqual(scans.map((s) => s.stopId), ['st_0015']);

  // скан годинної давнини з черги офлайн і свіжий на іншій зупинці — обидва справжні
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  await send('203.0.113.21', { stopId: 'st_0015', side: 'b', clientId: 'bbbb-2222-hop', occurredAt: hourAgo }).expect(201);
  await send('203.0.113.21', { stopId: 'st_0019', side: 's', clientId: 'bbbb-2222-hop', occurredAt: new Date().toISOString() }).expect(201);

  // те саме з телефона, годинник якого поспішає на добу: різниця occurredAt і sentAt — та сама година
  const day = 24 * 60 * 60 * 1000;
  const ahead = (ms: number) => new Date(Date.now() + day + ms).toISOString();
  await send('203.0.113.23', { stopId: 'st_0015', side: 'b', clientId: 'cccc-3333-hop', occurredAt: ahead(-60 * 60 * 1000), sentAt: ahead(0) }).expect(201);
  const live = await send('203.0.113.23', { stopId: 'st_0019', side: 's', clientId: 'cccc-3333-hop', occurredAt: ahead(0), sentAt: ahead(0) }).expect(201);
  assert.equal(live.body.hop, undefined);

  // без id браузера людей не розрізнити (за одним IP оператора їх багато) — правило не діє
  await send('203.0.113.22', { stopId: 'st_0015', side: 's' }).expect(201);
  await send('203.0.113.22', { stopId: 'st_0019', side: 'a' }).expect(201);
  assert.equal(scans.length, 7);
});
