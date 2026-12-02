/**
 * Єдина база людей (Docs/people.md) без бази: підпис POST /people/events, розбір подій LiveShop, перетворення рядків
 * сайту транспорту на події людей і відповіді маршруту до запису (503 без секрету, 401 підпис, 400 тіло).
 * Запис, злиття й перенесення на справжньому Postgres — people.integration.test.ts.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { parseIngestEvent, parsePeopleBatch, peopleSignature, verifyPeopleSignature, MAX_BATCH } from './people/ingest';
import { linkPhone, peoplePhone } from './people/store';
import { adEvent, arrivalEvent, returnEvent, scanEvent, syncPeopleFromSite, PEOPLE_SYNC_TABLES } from './people/sync';

const SECRET = 'people-test-secret';
const NOW = new Date('2026-12-02T10:00:00Z');
const NOW_SEC = Math.floor(NOW.getTime() / 1000);

const ev = (over: Record<string, unknown> = {}) => ({
  id: 'ls:visit:101',
  guestId: 'g_abcdef123456',
  kind: 'menu_open',
  at: '2026-12-02T09:59:00Z',
  place: { id: 'shablya', name: 'Шабля', city: 'Malyn' },
  detail: { table: 5 },
  ...over,
});

test('підпис: той самий секрет і свіжий час — так; інший секрет, зіпсоване тіло, старий час, сміття — ні', () => {
  const body = Buffer.from(JSON.stringify({ events: [ev()] }));
  const ts = String(NOW_SEC);
  const sig = peopleSignature(SECRET, ts, body);
  assert.match(sig, /^v1=[0-9a-f]{64}$/);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: ts, signature: sig }, body, NOW_SEC), true);
  assert.equal(verifyPeopleSignature('other', { timestamp: ts, signature: sig }, body, NOW_SEC), false);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: ts, signature: sig }, Buffer.from(body.toString() + ' '), NOW_SEC), false);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: ts, signature: sig }, body, NOW_SEC + 301), false);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: ts, signature: 'v1=00' }, body, NOW_SEC), false);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: 'abc', signature: sig }, body, NOW_SEC), false);
  assert.equal(verifyPeopleSignature('', { timestamp: ts, signature: sig }, body, NOW_SEC), false);
  assert.equal(verifyPeopleSignature(SECRET, { timestamp: ts, signature: sig }, undefined, NOW_SEC), false);
});

test('подія LiveShop: заклад, стіл, склейка й номер; майбутнє — на «зараз»; сміття — null', () => {
  const item = parseIngestEvent(ev({ webId: '0f4c2a8e-1b2c-4d5e-8f90-a1b2c3d4e5f6', phone: '+38 (067) 955-19-52', name: ' Олена ' }), NOW);
  assert.ok(item);
  assert.deepEqual(item.event.identity, { source: 'liveshop', externalId: 'g_abcdef123456' });
  assert.equal(item.event.kind, 'menu_open');
  assert.equal(item.event.placeType, 'store');
  assert.equal(item.event.placeId, 'shablya');
  assert.equal(item.event.placeName, 'Шабля');
  assert.equal(item.event.cityCode, 'Malyn');
  assert.deepEqual(item.event.detail, { table: 5 });
  assert.equal(item.linkWeb, '0f4c2a8e-1b2c-4d5e-8f90-a1b2c3d4e5f6');
  assert.equal(item.phone, '380679551952');
  assert.equal(item.name, 'Олена');

  assert.equal(parseIngestEvent(ev({ at: '2027-01-01T00:00:00Z' }), NOW)?.event.occurredAt.toISOString(), NOW.toISOString());
  assert.equal(parseIngestEvent(ev({ at: '2024-01-01T00:00:00Z' }), NOW), 'stale');
  assert.equal(parseIngestEvent(ev({ kind: 'Menu Open' }), NOW), null);
  assert.equal(parseIngestEvent(ev({ guestId: 'x' }), NOW), null);
  assert.equal(parseIngestEvent(ev({ id: '' }), NOW), null);
  assert.equal(parseIngestEvent(ev({ at: 'вчора' }), NOW), null);
  // зайве не ламає подію: місто й заклад не того формату просто не пишуться, номер-сміття — без номера
  const odd = parseIngestEvent(ev({ place: { id: 'a b', city: 'Малин' }, phone: '123', webId: 'no' }), NOW);
  assert.ok(odd);
  assert.equal(odd.event.placeId, undefined);
  assert.equal(odd.event.cityCode, null);
  assert.equal(odd.phone, null);
  assert.equal(odd.linkWeb, null);
});

test('пачка: від 1 до 200 подій; погані пропускаються, а не валять усю пачку', () => {
  assert.equal(parsePeopleBatch({ events: [ev()] }, NOW)?.items.length, 1);
  assert.equal(parsePeopleBatch({ events: [] }, NOW), null);
  assert.equal(parsePeopleBatch({ events: Array.from({ length: MAX_BATCH + 1 }, (_, i) => ev({ id: `ls:visit:${1000 + i}` })) }, NOW), null);
  assert.equal(parsePeopleBatch(null, NOW), null);
  // одна погана й одна стара подія не блокують решту
  const mixed = parsePeopleBatch({ events: [ev(), ev({ kind: '!' }), ev({ id: 'ls:visit:old1', at: '2024-01-01T00:00:00Z' })] }, NOW);
  assert.equal(mixed?.items.length, 1);
  assert.deepEqual(mixed?.rejected, [1]);
  assert.equal(mixed?.stale, 1);
  // лише стара — не помилка відправника, повтор не зациклюється
  assert.deepEqual(parsePeopleBatch({ events: [ev({ at: '2024-01-01T00:00:00Z' })] }, NOW)?.items, []);
  // жодної правильної за форматом — 400
  assert.equal(parsePeopleBatch({ events: [ev({ kind: '!' })] }, NOW), null);
});

test('номер для бази: лише українські 380XXXXXXXXX', () => {
  assert.equal(peoplePhone('0679551952'), '380679551952');
  assert.equal(peoplePhone('+380 67 955 19 52'), '380679551952');
  assert.equal(peoplePhone(380679551952), '380679551952');
  assert.equal(peoplePhone('+48 600 100 200'), null);
  assert.equal(peoplePhone('12345'), null);
  assert.equal(peoplePhone(undefined), null);
});

test('рядки сайту транспорту → події людей: без id браузера — нічого; ключ події від таблиці й id', () => {
  const at = new Date('2026-11-30T08:00:00Z');
  const client = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
  assert.equal(scanEvent({ id: 1, cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: null, createdAt: at }), null);
  const scan = scanEvent({ id: 7, cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: client, createdAt: at });
  assert.deepEqual(scan, {
    identity: { source: 'web', externalId: client },
    source: 'web',
    kind: 'sticker_scan',
    externalEventId: 'sticker_scan:7',
    occurredAt: at,
    cityCode: 'Malyn',
    placeType: 'stop',
    placeId: 'st_0015',
    detail: { side: 'a' },
  });
  const back = returnEvent({ id: 3, cityCode: 'Korosten', stopId: 'st_0101', side: 's', clientId: client, via: 'tab', page: 'transport', createdAt: at });
  assert.equal(back?.kind, 'sticker_return');
  assert.equal(back?.externalEventId, 'sticker_return:3');
  assert.deepEqual(back?.detail, { side: 's', via: 'tab', page: 'transport' });
  const ad = adEvent({
    id: 9,
    cityCode: 'Malyn',
    placement: 'dovede',
    event: 'completed',
    viewId: 'v1',
    clientId: client,
    video: 'intro-1',
    stopId: null,
    access: null,
    device: 'ios',
    createdAt: at,
  });
  assert.equal(ad?.kind, 'ad_completed');
  assert.equal(ad?.externalEventId, 'ad:9');
  assert.equal(ad?.placeId, undefined);
  const arrival = arrivalEvent({
    id: 4,
    cityCode: 'Malyn',
    kind: 'arrived',
    routeId: '5',
    direction: 'there',
    stopId: 'st_0019',
    scheduledTime: '08:10',
    delayMin: 3,
    source: 'board',
    clientId: client,
    createdAt: at,
  });
  assert.equal(arrival?.kind, 'arrival_report');
  assert.deepEqual(arrival?.detail, { report: 'arrived', routeId: '5', direction: 'there', scheduledTime: '08:10', delayMin: 3, from: 'board' });
});

async function app(secret: string | undefined) {
  return listenLocal(createApp({ prisma: {} as unknown as PrismaClient, adminPassword: 'people-test', peopleIngestSecret: () => secret }));
}

test('POST /people/events: без секрету на сервері 503, чужий підпис 401, невалідне тіло 400 — у базу нічого', async () => {
  const body = JSON.stringify({ events: [ev()] });
  const ts = String(Math.floor(Date.now() / 1000));
  await request(await app(undefined)).post('/people/events').set('Content-Type', 'application/json').send(body).expect(503);

  const server = await app(SECRET);
  await request(server)
    .post('/people/events')
    .set('Content-Type', 'application/json')
    .set('X-People-Timestamp', ts)
    .set('X-People-Signature', peopleSignature('wrong', ts, body))
    .send(body)
    .expect(401);
  await request(server).post('/people/events').set('Content-Type', 'application/json').send(body).expect(401);

  const bad = JSON.stringify({ events: [ev({ kind: '!' })] });
  await request(server)
    .post('/people/events')
    .set('Content-Type', 'application/json')
    .set('X-People-Timestamp', ts)
    .set('X-People-Signature', peopleSignature(SECRET, ts, bad))
    .send(bad)
    .expect(400);
});

test('перенесення: курсор не перестрибує рядок, що ще не встиг закомітитись (молодший за вікно)', async () => {
  const old = new Date(Date.now() - 120_000);
  const fresh = new Date();
  const rows = [
    { id: 1, cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: 'aa11bb22-cc33-dd44-ee55-ff6677889900', createdAt: old },
    { id: 3, cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: 'aa11bb22-cc33-dd44-ee55-ff6677889900', createdAt: fresh },
    { id: 4, cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: 'aa11bb22-cc33-dd44-ee55-ff6677889900', createdAt: old },
  ];
  const cursor: Record<string, number> = {};
  const recorded: string[] = [];
  const prisma = {
    peopleSyncCursor: {
      findUnique: async ({ where }: { where: { name: string } }) => (where.name in cursor ? { lastId: cursor[where.name] } : null),
      upsert: async ({ where, update }: { where: { name: string }; update: { lastId: number } }) => void (cursor[where.name] = update.lastId),
    },
    peopleIdentity: { findUnique: async () => ({ visitorId: 1 }) },
    peopleEvent: {
      createMany: async ({ data }: { data: { externalEventId: string }[] }) => {
        recorded.push(...data.map((d) => d.externalEventId));
        return { count: data.length };
      },
    },
    $executeRaw: async () => 0,
  } as unknown as PrismaClient;
  const table = PEOPLE_SYNC_TABLES.filter((t) => t.name === 'sticker_scan').map((t) => ({
    ...t,
    fetch: async (_p: PrismaClient, after: number) => rows.filter((r) => r.id > after),
  })) as unknown as typeof PEOPLE_SYNC_TABLES;
  await syncPeopleFromSite(prisma, { tables: table });
  // 3 — свіжий: курсор зупиняється на 1, а 4 (стиглий, але після нестиглого) теж чекає
  assert.deepEqual(recorded, ['sticker_scan:1']);
  assert.equal(cursor.sticker_scan, 1);
  await syncPeopleFromSite(prisma, { tables: table, settleMs: 0 });
  assert.equal(cursor.sticker_scan, 4);
  assert.deepEqual(recorded, ['sticker_scan:1', 'sticker_scan:3', 'sticker_scan:4']);
});

test('номер: заблокований Person (архів) не привʼязується; існуючий звʼязок з іншим Person не перезаписується', async () => {
  const calls: string[] = [];
  const mkDb = (person: Record<string, unknown> | null, visitorPersonId: number | null) =>
    ({
      person: { findUnique: async () => person },
      peopleVisitor: {
        findUnique: async () => ({ personId: visitorPersonId }),
        update: async () => void calls.push('visitor.update'),
      },
      peopleIdentity: { findUnique: async () => ({ visitorId: 9 }), create: async () => void calls.push('identity.create') },
      $transaction: async (fn: (tx: unknown) => unknown) => fn(mkDb(person, visitorPersonId)),
    }) as unknown as PrismaClient;
  const id = { source: 'liveshop' as const, externalId: 'g_abcdef123456' };

  assert.equal(await linkPhone(mkDb({ id: 1, fullName: 'А', phoneBlockedAt: new Date() }, null), id, '0679551952'), null);
  assert.deepEqual(calls, []);

  // уже привʼязана до Person 7, номер належить Person 1 — не чіпаємо
  assert.equal(await linkPhone(mkDb({ id: 1, fullName: 'А', phoneBlockedAt: null }, 7), id, '0679551952'), 9);
  assert.ok(!calls.includes('visitor.update'));
  // привʼязки ще нема — ставимо
  assert.equal(await linkPhone(mkDb({ id: 1, fullName: 'А', phoneBlockedAt: null }, null), id, '0679551952'), 9);
  assert.ok(calls.includes('visitor.update'));
});

test('відгук гостя закладу: слова, оцінка й номер доходять до бази людей', () => {
  const NOW_R = new Date('2026-12-02T12:00:00Z');
  const comment = 'Чекали піцу 40 хвилин, але "Маргарита" смачна.\nДякуємо! '.repeat(10).slice(0, 600);
  const item = parseIngestEvent(
    {
      id: 'ls:review:17',
      guestId: 'g_abcdef123456',
      kind: 'review',
      at: '2026-12-02T11:30:00Z',
      place: { id: 'shablya', name: 'Шабля', city: 'Malyn' },
      detail: {
        score: 2,
        tags: ['Довго чекали', 'Страва холодна або не та'],
        comment,
        dishes: Array.from({ length: 8 }, (_, i) => `${'Страва'.repeat(8)} ${i} 👎`),
        table: 'Стіл 12',
        from: 'bill',
      },
      phone: '0679551952',
    },
    NOW_R,
  );
  assert.ok(item && item !== 'stale');
  assert.equal(item.event.kind, 'review');
  // найдовший відгук, який шле LiveShop (600 знаків, 8 страв по 50), вміщається в detail цілим
  assert.equal((item.event.detail as { comment?: string } | null)?.comment, comment);
  assert.equal(item.phone, '380679551952');
});
