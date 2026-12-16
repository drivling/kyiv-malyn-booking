/**
 * Номер із сайту без бази (Docs/people.md, «Номер із сайту»): розбір тіла POST /people/phone, обмежувач спроб,
 * відповіді маршруту (400 без згоди чи з не тим номером, 201, 429) і що саме пишеться — номер людини й подія
 * `phone_left` зі згодою; привʼязка номера з бронювання; збережений номер іде в Meta подією `Lead` з хешем номера
 * (people/meta-capi.ts). Справжній Postgres — people.integration.test.ts.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { PHONE_CONSENT_VERSION, createAttemptLimiter, leaveSitePhone, linkBookingVisitor, parsePhoneLeft, phoneLeftEventId, siteClientId } from './people/site-phone';
import { browserIdHash, type MetaEvent } from './people/meta-capi';

const CLIENT = 'aa11bb22-cc33-dd44-ee55-ff6677889900';

test('тіло форми номера: згода обовʼязкова, номер — український мобільний, зупинка — за бажанням', () => {
  assert.deepEqual(parsePhoneLeft({ clientId: CLIENT, phone: '067 955 19 52', consent: true, stopId: 'st_0019' }), { clientId: CLIENT, phone: '380679551952', stopId: 'st_0019', from: 'board' });
  assert.deepEqual(parsePhoneLeft({ clientId: CLIENT, phone: '+380679551952', consent: true, stopId: 'a b' }), { clientId: CLIENT, phone: '380679551952', stopId: null, from: 'board' });
  assert.equal(parsePhoneLeft({ clientId: CLIENT, phone: '0679551952', consent: true, from: 'ride' })?.from, 'ride');
  assert.equal(parsePhoneLeft({ clientId: CLIENT, phone: '0679551952', consent: true, from: 'чуже' })?.from, 'board');
  assert.equal(parsePhoneLeft({ clientId: CLIENT, phone: '0679551952' }), null);
  assert.equal(parsePhoneLeft({ clientId: CLIENT, phone: '0679551952', consent: 'yes' }), null);
  assert.equal(parsePhoneLeft({ clientId: CLIENT, phone: '12345', consent: true }), null);
  assert.equal(parsePhoneLeft({ clientId: 'x', phone: '0679551952', consent: true }), null);
  assert.equal(parsePhoneLeft(null), null);
  assert.equal(siteClientId(` ${CLIENT} `), CLIENT);
  assert.equal(siteClientId('<script>'), null);
});

test('обмежувач: не більше N за вікно на ключ, вікно минає — можна знову', () => {
  let t = 0;
  const limiter = createAttemptLimiter(2, 1000, () => t);
  assert.equal(limiter.take('a'), true);
  assert.equal(limiter.take('a'), true);
  assert.equal(limiter.take('a'), false);
  assert.equal(limiter.take('b'), true);
  t = 999;
  assert.equal(limiter.take('a'), false);
  t = 1000;
  assert.equal(limiter.take('a'), true);
});

type Call = { model: string; op: string; args: unknown };

/** Заглушка бази людей: браузер уже людина №9, Person за номером — який дали */
function fakeDb(person: Record<string, unknown> | null) {
  const calls: Call[] = [];
  const rec = (model: string, op: string, result: unknown) => async (args: unknown) => {
    calls.push({ model, op, args });
    return result;
  };
  const db: Record<string, unknown> = {
    person: { findUnique: async () => person, create: rec('person', 'create', { id: 5, fullName: null }), update: rec('person', 'update', {}) },
    peopleVisitor: { findUnique: async () => ({ personId: null }), update: rec('peopleVisitor', 'update', {}), create: rec('peopleVisitor', 'create', { id: 9 }) },
    peopleIdentity: {
      findUnique: async ({ where }: { where: { source_externalId: { source: string } } }) => (where.source_externalId.source === 'web' ? { visitorId: 9 } : null),
      create: rec('peopleIdentity', 'create', {}),
    },
    peopleEvent: { createMany: rec('peopleEvent', 'createMany', { count: 1 }) },
    $executeRaw: async () => 0,
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db: db as unknown as PrismaClient, calls };
}

const find = (calls: Call[], model: string, op: string) => calls.filter((c) => c.model === model && c.op === op);

test('номер зі слоту: ідентифікатор phone і Person цій людині, подія phone_left зі згодою — одна на добу', async () => {
  const { db, calls } = fakeDb(null);
  const now = new Date('2026-12-02T22:30:00Z'); // 3 грудня 00:30 за Києвом
  assert.equal(await leaveSitePhone(db, { clientId: CLIENT, phone: '380679551952', stopId: 'st_0019', from: 'board', cityCode: 'Malyn' }, now), 9);
  assert.deepEqual((find(calls, 'peopleIdentity', 'create')[0]!.args as { data: unknown }).data, { visitorId: 9, source: 'phone', externalId: '380679551952', linkedVia: 'phone' });
  assert.deepEqual((find(calls, 'person', 'create')[0]!.args as { data: unknown }).data, { phoneNormalized: '380679551952', fullName: null });
  assert.deepEqual((find(calls, 'peopleVisitor', 'update')[0]!.args as { data: unknown }).data, { personId: 5 });
  const event = (find(calls, 'peopleEvent', 'createMany')[0]!.args as { data: Array<Record<string, unknown>> }).data[0]!;
  assert.equal(event.kind, 'phone_left');
  assert.equal(event.externalEventId, `phone_left:${CLIENT}:2026-12-03`);
  assert.equal(event.placeId, 'st_0019');
  assert.equal(event.cityCode, 'Malyn');
  assert.deepEqual(event.detail, { from: 'board', consent: PHONE_CONSENT_VERSION });
});

test('заблокований номер не зберігається ніде', async () => {
  const { db, calls } = fakeDb({ id: 5, fullName: 'А', phoneBlockedAt: new Date() });
  assert.equal(await leaveSitePhone(db, { clientId: CLIENT, phone: '380679551952', stopId: null, from: 'ride', cityCode: 'Malyn' }), null);
  assert.deepEqual(calls, []);
});

test('бронювання: номер із форми — цій людині, подія booking з рейсом; не той номер — нічого', async () => {
  const { db, calls } = fakeDb({ id: 5, fullName: 'Олена', phoneBlockedAt: null });
  const booking = { id: 77, route: 'Kyiv-Malyn', date: new Date('2026-12-05T00:00:00Z'), departureTime: '08:00', seats: 2, createdAt: new Date('2026-12-02T10:00:00Z') };
  assert.equal(await linkBookingVisitor(db, { clientId: CLIENT, phone: '+38 (067) 955-19-52', name: 'Олена', booking }), 9);
  const event = (find(calls, 'peopleEvent', 'createMany')[0]!.args as { data: Array<Record<string, unknown>> }).data[0]!;
  assert.equal(event.kind, 'booking');
  assert.equal(event.externalEventId, 'booking:77');
  assert.deepEqual(event.detail, { trip: 'Kyiv-Malyn', date: '2026-12-05', time: '08:00', seats: 2 });
  assert.equal(find(calls, 'person', 'create').length, 0);

  const none = fakeDb(null);
  assert.equal(await linkBookingVisitor(none.db, { clientId: CLIENT, phone: '12345', booking }), null);
  assert.deepEqual(none.calls, []);
});

test('POST /people/phone: 400 без згоди чи з не тим номером, 201, а четверта спроба браузера за добу — 429', async () => {
  const { db, calls } = fakeDb(null);
  const server = await listenLocal(createApp({ prisma: db, adminPassword: 'people-phone-test' }));
  const post = (body: unknown) => request(server).post('/people/phone').set('Content-Type', 'application/json').send(body as object);
  await post({ clientId: CLIENT, phone: '0679551952' }).expect(400);
  await post({ clientId: CLIENT, phone: '123', consent: true }).expect(400);
  await post({ clientId: CLIENT, phone: '0679551952', consent: true, city: 'Atlantis' }).expect(400);
  assert.deepEqual(calls, []);

  const ok = await post({ clientId: CLIENT, phone: '067 955 19 52', consent: true, stopId: 'st_0019' }).expect(201);
  assert.deepEqual(ok.body, { ok: true });
  assert.equal(find(calls, 'peopleEvent', 'createMany').length, 1);
  await post({ clientId: CLIENT, phone: '0679551952', consent: true }).expect(201);
  await post({ clientId: CLIENT, phone: '0679551952', consent: true }).expect(201);
  const limited = await post({ clientId: CLIENT, phone: '0679551952', consent: true }).expect(429);
  assert.match(limited.body.error, /Забагато спроб/);
  // інший браузер з тієї самої адреси — ще в межах
  await post({ clientId: 'bb22cc33-dd44-ee55-ff66-778899001122', phone: '0679551952', consent: true }).expect(201);
});

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

test('POST /people/phone: збережений номер іде в Meta подією Lead з хешем номера; заблокований і без відправника — ні', async () => {
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
  const FBP = 'fb.1.1764750000000.1234567890';
  const sent: MetaEvent[][] = [];
  let resolve!: () => void;
  const got = new Promise<void>((r) => (resolve = r));
  const metaSend = async (events: MetaEvent[]) => {
    sent.push(events);
    resolve();
    return { sent: events.length };
  };
  const post = (server: Awaited<ReturnType<typeof listenLocal>>, body: object) =>
    request(server).post('/people/phone').set('User-Agent', UA).set('Origin', 'https://korosten.kiev.ua').send(body);

  const now = new Date('2026-12-03T10:00:00Z');
  const server = await listenLocal(createApp({ prisma: fakeDb(null).db, adminPassword: 'people-phone-test', metaSend }));
  await post(server, { clientId: CLIENT, phone: '067 955 19 52', consent: true, stopId: 'st_1001', city: 'Korosten', fbp: FBP, fbc: 'not-a-cookie' }).expect(201);
  await got;
  assert.equal(sent.length, 1);
  const [ev] = sent[0]!;
  assert.equal(ev!.event_name, 'Lead');
  assert.equal(ev!.action_source, 'website');
  assert.equal(ev!.event_source_url, 'https://korosten.kiev.ua/');
  // id події — з хешем id браузера й київською добою: повтор за ту саму добу Meta не порахує двічі
  assert.match(ev!.event_id, new RegExp(`^phone_left:${browserIdHash(CLIENT)}:\\d{4}-\\d{2}-\\d{2}$`));
  assert.equal(phoneLeftEventId(CLIENT, now), `phone_left:${CLIENT}:2026-12-03`);
  assert.deepEqual(ev!.user_data, { ph: [sha('380679551952')], external_id: [browserIdHash(CLIENT)], client_user_agent: UA, fbp: FBP });
  assert.deepEqual(ev!.custom_data, { content_name: 'board_phone' });
  // ні самого номера, ні самого id браузера, ні зупинки
  assert.ok(!JSON.stringify(ev).includes('679551952'));
  assert.ok(!JSON.stringify(ev).includes(CLIENT));
  assert.ok(!JSON.stringify(ev).includes('st_1001'));

  // заблокований номер: відповідь та сама, у Meta — нічого
  const blocked = await listenLocal(createApp({ prisma: fakeDb({ id: 5, fullName: 'А', phoneBlockedAt: new Date() }).db, adminPassword: 'people-phone-test', metaSend }));
  await post(blocked, { clientId: CLIENT, phone: '0679551952', consent: true }).expect(201);
  // не та форма — теж нічого
  await post(blocked, { clientId: CLIENT, phone: '0679551952' }).expect(400);
  // канал вимкнено: форма працює як раніше
  const off = await listenLocal(createApp({ prisma: fakeDb(null).db, adminPassword: 'people-phone-test', metaSend: null }));
  await post(off, { clientId: CLIENT, phone: '0679551952', consent: true }).expect(201);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
});
