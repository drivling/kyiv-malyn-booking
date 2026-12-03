/**
 * Дії гостей закладів → Meta Conversions API (people/meta-capi.ts): без токена канал вимкнено; у Meta йдуть лише
 * події гостей з відомим номером — хеш номера, назва події, заклад і сума, без імені й самого номера; старі події
 * й заблоковані номери не йдуть; збій Meta не ламає приймання подій.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { parseIngestEvent, peopleSignature, type IngestItem } from './people/ingest';
import { META_PIXEL_ID, createMetaSender, forwardToMeta, metaCapiConfig, metaEventFor, metaEventsOf, phonesOfGuests, type MetaEvent } from './people/meta-capi';

const NOW = new Date('2026-12-03T10:00:00Z');
const PHONE = '380679551952';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

const item = (over: Record<string, unknown> = {}): IngestItem =>
  parseIngestEvent(
    { id: 'ls:order:77', guestId: 'g_abcdef123456', kind: 'guest_order', at: '2026-12-03T09:55:00Z', place: { id: 'shablya', name: 'Шабля', city: 'Malyn' }, detail: { table: 5, total_cents: 42550 }, ...over },
    NOW,
  ) as IngestItem;

test('налаштування: без META_CAPI_TOKEN каналу нема; піксель власника й версія — за замовчуванням', () => {
  assert.equal(metaCapiConfig({}), null);
  assert.equal(metaCapiConfig({ META_CAPI_TOKEN: '  ' }), null);
  assert.deepEqual(metaCapiConfig({ META_CAPI_TOKEN: 'tok' }), { token: 'tok', pixelId: META_PIXEL_ID, version: 'v23.0' });
  assert.equal(META_PIXEL_ID, '1526194683906022');
  assert.deepEqual(metaCapiConfig({ META_CAPI_TOKEN: 'tok', META_PIXEL_ID: '123456', META_GRAPH_VERSION: 'v25.0', META_CAPI_TEST_CODE: 'TEST1' }), {
    token: 'tok',
    pixelId: '123456',
    version: 'v25.0',
    testCode: 'TEST1',
  });
  // сміття в змінних не ламає адресу запиту
  assert.deepEqual(metaCapiConfig({ META_CAPI_TOKEN: 'tok', META_PIXEL_ID: 'abc', META_GRAPH_VERSION: '../x' }), { token: 'tok', pixelId: META_PIXEL_ID, version: 'v23.0' });
});

test('подія для Meta: замовлення з сумою — Purchase у гривнях; у даних лише хеш номера, заклад і сума', () => {
  const ev = metaEventFor(item(), PHONE);
  assert.deepEqual(ev, {
    event_name: 'Purchase',
    event_time: Math.floor(Date.parse('2026-12-03T09:55:00Z') / 1000),
    event_id: 'ls:order:77',
    action_source: 'physical_store',
    user_data: { ph: [sha(PHONE)] },
    custom_data: { kind: 'guest_order', store: 'shablya', store_name: 'Шабля', value: 425.5, currency: 'UAH' },
  });
  // ні столу, ні самого номера, ні імені
  assert.ok(!JSON.stringify(ev).includes(PHONE));
  assert.ok(!JSON.stringify(ev).includes('table'));

  assert.equal(metaEventFor(item({ detail: { table: 5 } }), PHONE).event_name, 'Order');
  assert.equal(metaEventFor(item({ kind: 'menu_open' }), PHONE).event_name, 'MenuOpen');
  assert.equal(metaEventFor(item({ kind: 'dish_open' }), PHONE).event_name, 'ViewContent');
  const review = metaEventFor(item({ kind: 'review', detail: { score: 2, comment: 'Чекали піцу 40 хвилин' } }), PHONE);
  assert.equal(review.event_name, 'Review');
  assert.ok(!JSON.stringify(review).includes('Чекали'));
  const online = metaEventFor(item({ kind: 'online_order', detail: { total_cents: 89000 } }), PHONE);
  assert.equal(online.action_source, 'other');
  assert.equal(online.custom_data.value, 890);
});

test('пачка: лише гості з номером і події не давніші за 7 діб', () => {
  const items = [item(), item({ id: 'ls:visit:1', guestId: 'g_nophone00001', kind: 'menu_open' }), item({ id: 'ls:order:old', at: '2026-11-20T10:00:00Z' })];
  const events = metaEventsOf(items, new Map([['g_abcdef123456', PHONE]]), NOW);
  assert.deepEqual(events.map((e) => e.event_id), ['ls:order:77']);
  assert.deepEqual(metaEventsOf(items, new Map(), NOW), []);
});

/** Заглушка: гість → Person з номером (за бажанням заблокований) */
function db(people: Record<string, { phoneNormalized: string; phoneBlockedAt?: Date | null } | null>) {
  const asked: unknown[] = [];
  const prisma = {
    peopleIdentity: {
      findMany: async (args: { where: { externalId: { in: string[] } } }) => {
        asked.push(args.where);
        return args.where.externalId.in.filter((g) => g in people).map((g) => ({ externalId: g, visitor: { person: people[g] ? { phoneBlockedAt: null, ...people[g] } : null } }));
      },
    },
  } as unknown as PrismaClient;
  return { prisma, asked };
}

test('номери гостей: з Person людини; заблокований, технічний і невідомий номер — ніколи', async () => {
  const { prisma, asked } = db({
    g_ok: { phoneNormalized: PHONE },
    g_blocked: { phoneNormalized: '380671111111', phoneBlockedAt: new Date() },
    g_tech: { phoneNormalized: '380010000007' },
    g_erased: { phoneNormalized: '380000000042' },
    g_anon: null,
  });
  const phones = await phonesOfGuests(prisma, ['g_ok', 'g_ok', 'g_blocked', 'g_tech', 'g_erased', 'g_anon', 'g_unknown']);
  assert.deepEqual([...phones], [['g_ok', PHONE]]);
  assert.deepEqual(asked, [{ source: 'liveshop', externalId: { in: ['g_ok', 'g_blocked', 'g_tech', 'g_erased', 'g_anon', 'g_unknown'] } }]);
  assert.equal((await phonesOfGuests(prisma, [])).size, 0);
});

test('відправник: адреса пікселя, токен у тілі, код перевірки; помилка Meta — виняток без токена в тексті', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const ok = (async (url: unknown, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return { ok: true, status: 200, text: async () => '{}' };
  }) as unknown as typeof fetch;
  const send = createMetaSender({ token: 'SECRET-TOKEN', pixelId: META_PIXEL_ID, version: 'v23.0', testCode: 'TEST1' }, ok);
  const events = [metaEventFor(item(), PHONE)];
  assert.deepEqual(await send(events), { sent: 1 });
  assert.equal(calls[0]!.url, `https://graph.facebook.com/v23.0/${META_PIXEL_ID}/events`);
  assert.ok(!calls[0]!.url.includes('SECRET-TOKEN'));
  assert.deepEqual(calls[0]!.body, { data: events, access_token: 'SECRET-TOKEN', test_event_code: 'TEST1' });
  // порожня пачка до Meta не ходить
  assert.deepEqual(await send([]), { sent: 0 });
  assert.equal(calls.length, 1);

  const bad = (async () => ({ ok: false, status: 400, text: async () => '{"error":{"message":"Invalid parameter"}}' })) as unknown as typeof fetch;
  await assert.rejects(createMetaSender({ token: 'SECRET-TOKEN', pixelId: META_PIXEL_ID, version: 'v23.0' }, bad)(events), (e: Error) => {
    assert.match(e.message, /Meta Conversions API 400: .*Invalid parameter/);
    assert.ok(!e.message.includes('SECRET-TOKEN'));
    return true;
  });
});

test('forwardToMeta: події гостя з номером ідуть, анонімного — ні; нема кому слати — Meta не чіпаємо', async () => {
  const sent: MetaEvent[][] = [];
  const send = async (events: MetaEvent[]) => {
    sent.push(events);
    return { sent: events.length };
  };
  const items = [item(), item({ id: 'ls:visit:1', guestId: 'g_nophone00001', kind: 'menu_open' })];
  assert.equal(await forwardToMeta(db({ g_abcdef123456: { phoneNormalized: PHONE } }).prisma, items, send, NOW), 1);
  assert.deepEqual(sent.map((b) => b.map((e) => e.event_id)), [['ls:order:77']]);
  assert.equal(await forwardToMeta(db({}).prisma, items, send, NOW), 0);
  assert.equal(sent.length, 1);
});

/** Заглушка бази для маршруту: гість уже людина з номером; запис подій і склейки — порожні операції */
function routeDb() {
  const d: Record<string, unknown> = {
    person: { findUnique: async () => ({ id: 5, fullName: 'Олена', phoneBlockedAt: null }), update: async () => ({}) },
    peopleVisitor: { findUnique: async () => ({ personId: 5 }), update: async () => ({}) },
    peopleIdentity: {
      findUnique: async () => ({ visitorId: 9 }),
      findMany: async () => [{ externalId: 'g_abcdef123456', visitor: { person: { phoneNormalized: PHONE, phoneBlockedAt: null } } }],
    },
    peopleEvent: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) },
    $executeRaw: async () => 0,
  };
  d.$transaction = async (fn: (tx: unknown) => unknown) => fn(d);
  return d as unknown as PrismaClient;
}

async function postEvents(metaSend: ((events: MetaEvent[]) => Promise<{ sent: number }>) | null) {
  const secret = 'meta-test-secret';
  const server = await listenLocal(createApp({ prisma: routeDb(), adminPassword: 'meta-test', peopleIngestSecret: () => secret, metaSend }));
  const body = JSON.stringify({ events: [{ id: 'ls:order:77', guestId: 'g_abcdef123456', kind: 'guest_order', at: new Date().toISOString(), place: { id: 'shablya', name: 'Шабля' }, detail: { total_cents: 25000 }, phone: PHONE }] });
  const ts = String(Math.floor(Date.now() / 1000));
  return request(server).post('/people/events').set('Content-Type', 'application/json').set('X-People-Timestamp', ts).set('X-People-Signature', peopleSignature(secret, ts, body)).send(body);
}

test('POST /people/events: з відправником подія гостя з номером іде в Meta; без нього — нічого; збій Meta відповіді не псує', async () => {
  let resolve!: (events: MetaEvent[]) => void;
  const got = new Promise<MetaEvent[]>((r) => (resolve = r));
  const res = await postEvents(async (events) => {
    resolve(events);
    return { sent: events.length };
  });
  assert.equal(res.status, 200);
  const events = await got;
  assert.equal(events.length, 1);
  assert.equal(events[0]!.event_name, 'Purchase');
  assert.deepEqual(events[0]!.user_data, { ph: [sha(PHONE)] });
  assert.equal(events[0]!.custom_data.value, 250);

  // канал вимкнено: приймання працює як раніше
  assert.equal((await postEvents(null)).status, 200);

  // Meta впала: відповідь та сама
  let failed!: () => void;
  const tried = new Promise<void>((r) => (failed = r));
  const down = await postEvents(async () => {
    failed();
    throw new Error('Meta Conversions API 500: down');
  });
  assert.equal(down.status, 200);
  assert.deepEqual(down.body, { ok: true, received: 1, inserted: 1, linked: 0, phones: 1 });
  await tried;
});
