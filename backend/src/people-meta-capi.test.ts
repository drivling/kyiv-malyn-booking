/**
 * Дії гостей закладів → Meta Conversions API (people/meta-capi.ts): без токена канал вимкнено; у Meta йдуть події
 * гостей, яких вона має за чим упізнати, — з відомим номером (хеш номера) або з браузером, що пройшов склейку (хеш id
 * браузера, той самий, що віддає hop.html); назва події, заклад і сума, без імені, самого номера й самого id; старі
 * події й заблоковані номери не йдуть; збій Meta не ламає приймання подій.
 * Події сайту з номером (бронювання, «лишив номер») — тим самим каналом: хеш номера, хеш id браузера, назва
 * браузера, мітки пікселя з кук і лише домен сайту; відповіді маршрутів — people-site-phone.test.ts і
 * schedules-trip-http.test.ts.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { parseIngestEvent, peopleSignature, type IngestItem } from './people/ingest';
import {
  META_PIXEL_ID,
  browserIdHash,
  createMetaSender,
  forwardToMeta,
  keysOfGuests,
  metaCapiConfig,
  metaEventFor,
  metaEventsOf,
  sendSiteEvent,
  siteBrowserOf,
  siteMetaEvent,
  siteSourceUrl,
  type GuestKeys,
  type MetaEvent,
  type SiteBrowser,
} from './people/meta-capi';

const NOW = new Date('2026-12-03T10:00:00Z');
const PHONE = '380679551952';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
/** Гість з номером і без склеєного браузера */
const BY_PHONE: GuestKeys = { phone: PHONE, webIds: [] };
/** Той самий приклад тримає frontend/src/test/hop-page.test.ts: сторінка склейки й сервер мають дати Meta один рядок */
const WEB_ID = '0f4c2a8e-aaaa-bbbb-cccc-111122223333';
const WEB_ID_HASH = '16965852a3a4ad5533f5523068f55d1c4e3a239c507ec8273916b969a9da9ba3';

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
  const ev = metaEventFor(item(), BY_PHONE);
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

  assert.equal(metaEventFor(item({ detail: { table: 5 } }), BY_PHONE).event_name, 'Order');
  assert.equal(metaEventFor(item({ kind: 'menu_open' }), BY_PHONE).event_name, 'MenuOpen');
  assert.equal(metaEventFor(item({ kind: 'dish_open' }), BY_PHONE).event_name, 'ViewContent');
  const review = metaEventFor(item({ kind: 'review', detail: { score: 2, comment: 'Чекали піцу 40 хвилин' } }), BY_PHONE);
  assert.equal(review.event_name, 'Review');
  assert.ok(!JSON.stringify(review).includes('Чекали'));
  const online = metaEventFor(item({ kind: 'online_order', detail: { total_cents: 89000 } }), BY_PHONE);
  assert.equal(online.action_source, 'other');
  assert.equal(online.custom_data.value, 890);
});

test('вітрина магазину: відкриття — StoreOpen, перегляд товару — ViewContent; обидва не «у закладі», а онлайн', () => {
  const open = metaEventFor(item({ id: 'ls:sopen:9', kind: 'store_open', place: { id: 'evelin', name: 'Evelin Kids' }, detail: {} }), { phone: null, webIds: [WEB_ID] });
  assert.equal(open.event_name, 'StoreOpen');
  assert.equal(open.action_source, 'other');
  assert.deepEqual(open.user_data, { external_id: [WEB_ID_HASH] });
  assert.deepEqual(open.custom_data, { kind: 'store_open', store: 'evelin', store_name: 'Evelin Kids' });

  const product = metaEventFor(item({ id: 'ls:sopen:10', kind: 'product_open', place: { id: 'evelin', name: 'Evelin Kids' }, detail: { product: 'Плаття' } }), BY_PHONE);
  assert.equal(product.event_name, 'ViewContent');
  assert.equal(product.action_source, 'other');
  assert.equal(product.event_id, 'ls:sopen:10');
  // назва товару в Meta не йде — лише код і назва магазину та хеш номера
  assert.ok(!JSON.stringify(product).includes('Плаття'));
  assert.deepEqual(product.user_data, { ph: [sha(PHONE)] });

  // меню лишилось у закладі: його перегляд страви — ViewContent, але `physical_store`
  assert.equal(metaEventFor(item({ kind: 'dish_open' }), BY_PHONE).action_source, 'physical_store');
});

test('вітрина магазину з User-Agent покупця — `website` з адресою магазину на вітрині, без сторінки', () => {
  const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const shop = (over: Record<string, unknown>) => item({ id: 'ls:sopen:11', place: { id: 'evelin', name: 'Evelin Kids' }, detail: {}, ua: UA, ...over });

  for (const kind of ['store_open', 'product_open', 'online_order']) {
    const ev = metaEventFor(shop({ kind }), { phone: null, webIds: [WEB_ID] });
    assert.equal(ev.action_source, 'website', kind);
    assert.equal(ev.event_source_url, 'https://shop.the-live.shop/evelin/', kind);
    assert.deepEqual(ev.user_data, { external_id: [WEB_ID_HASH], client_user_agent: UA }, kind);
  }
  // код магазину не за правилами вітрини — у адресі лише сама вітрина
  assert.equal(metaEventFor(shop({ kind: 'store_open', place: { id: 'Shop.1', name: 'X' } }), BY_PHONE).event_source_url, 'https://shop.the-live.shop/');

  // без `ua` (чи з негодящим) — `other`, без адреси й назви браузера: `website` без них Meta відкидає
  for (const ua of [undefined, '', '   ', 'bad\nua', 42]) {
    const ev = metaEventFor(shop({ kind: 'store_open', ua }), BY_PHONE);
    assert.equal(ev.action_source, 'other', String(ua));
    assert.equal(ev.event_source_url, undefined);
    assert.equal(ev.user_data.client_user_agent, undefined);
  }
  // задовгий — обрізаний до 512 знаків
  assert.equal(metaEventFor(shop({ kind: 'store_open', ua: 'a'.repeat(900) }), BY_PHONE).user_data.client_user_agent, 'a'.repeat(512));

  // заклад (меню) лишається `physical_store` і назви браузера не несе, навіть якщо `ua` прийшов
  const menu = metaEventFor(item({ kind: 'menu_open', ua: UA }), BY_PHONE);
  assert.equal(menu.action_source, 'physical_store');
  assert.equal(menu.event_source_url, undefined);
  assert.equal(menu.user_data.client_user_agent, undefined);
});

test('гість без номера, чий браузер пройшов склейку: у Meta йде хеш id браузера — той самий, що з hop.html', () => {
  assert.equal(browserIdHash(WEB_ID), WEB_ID_HASH);
  const anon = metaEventFor(item({ kind: 'dish_open', detail: { dish: 'Борщ' } }), { phone: null, webIds: [WEB_ID] });
  assert.deepEqual(anon.user_data, { external_id: [WEB_ID_HASH] });
  assert.equal(anon.event_name, 'ViewContent');
  // сам id браузера нікуди не йде
  assert.ok(!JSON.stringify(anon).includes(WEB_ID));
  // номер і кілька браузерів однієї людини — усі ключі разом
  assert.deepEqual(metaEventFor(item(), { phone: PHONE, webIds: [WEB_ID, 'second-browser-id'] }).user_data, {
    ph: [sha(PHONE)],
    external_id: [WEB_ID_HASH, sha('second-browser-id')],
  });
});

test('пачка: лише гості, яких Meta має за чим упізнати, і події не давніші за 7 діб', () => {
  const items = [
    item(),
    item({ id: 'ls:visit:1', guestId: 'g_nophone00001', kind: 'menu_open' }),
    item({ id: 'ls:order:old', at: '2026-11-20T10:00:00Z' }),
    item({ id: 'ls:visit:2', guestId: 'g_glued0000001', kind: 'menu_open' }),
  ];
  const keys = new Map<string, GuestKeys>([
    ['g_abcdef123456', BY_PHONE],
    ['g_glued0000001', { phone: null, webIds: [WEB_ID] }],
  ]);
  const events = metaEventsOf(items, keys, NOW);
  assert.deepEqual(events.map((e) => e.event_id), ['ls:order:77', 'ls:visit:2']);
  assert.deepEqual(events[1]!.user_data, { external_id: [WEB_ID_HASH] });
  assert.deepEqual(metaEventsOf(items, new Map(), NOW), []);
});

type StubGuest = { phoneNormalized?: string; phoneBlockedAt?: Date | null; webIds?: string[] };

/** Заглушка: гість → людина з Person (за бажанням заблокованим) і склеєними браузерами сайту */
function db(people: Record<string, StubGuest>) {
  const asked: unknown[] = [];
  const selected: unknown[] = [];
  const prisma = {
    peopleIdentity: {
      findMany: async (args: { where: { externalId: { in: string[] } }; select: unknown }) => {
        asked.push(args.where);
        selected.push(args.select);
        return args.where.externalId.in
          .filter((g) => g in people)
          .map((g) => {
            const p = people[g]!;
            return {
              externalId: g,
              visitor: {
                person: p.phoneNormalized ? { phoneNormalized: p.phoneNormalized, phoneBlockedAt: p.phoneBlockedAt ?? null } : null,
                identities: (p.webIds ?? []).map((externalId) => ({ externalId })),
              },
            };
          });
      },
    },
  } as unknown as PrismaClient;
  return { prisma, asked, selected };
}

test('ключі гостей: номер з Person людини й склеєні браузери; заблокований, технічний і невідомий номер — ніколи', async () => {
  const { prisma, asked, selected } = db({
    g_ok: { phoneNormalized: PHONE },
    g_both: { phoneNormalized: '380671234567', webIds: [WEB_ID] },
    g_glued: { webIds: ['browser-two', WEB_ID] },
    g_blocked: { phoneNormalized: '380671111111', phoneBlockedAt: new Date(), webIds: [WEB_ID] },
    g_tech: { phoneNormalized: '380010000007' },
    g_tech_glued: { phoneNormalized: '380010000008', webIds: [WEB_ID] },
    g_erased: { phoneNormalized: '380000000042' },
    g_anon: {},
  });
  const guests = ['g_ok', 'g_ok', 'g_both', 'g_glued', 'g_blocked', 'g_tech', 'g_tech_glued', 'g_erased', 'g_anon', 'g_unknown'];
  const keys = await keysOfGuests(prisma, guests);
  assert.deepEqual([...keys], [
    ['g_ok', { phone: PHONE, webIds: [] }],
    ['g_both', { phone: '380671234567', webIds: [WEB_ID] }],
    ['g_glued', { phone: null, webIds: ['browser-two', WEB_ID] }],
    // технічний номер не йде, але браузер, що пройшов склейку, — так
    ['g_tech_glued', { phone: null, webIds: [WEB_ID] }],
  ]);
  assert.deepEqual(asked, [{ source: 'liveshop', externalId: { in: [...new Set(guests)] } }]);
  // з бази беруться лише браузери сайту, не більше пʼяти найновіших
  assert.deepEqual((selected[0] as { visitor: { select: { identities: unknown } } }).visitor.select.identities, {
    where: { source: 'web' },
    select: { externalId: true },
    orderBy: { id: 'desc' },
    take: 5,
  });
  assert.equal((await keysOfGuests(prisma, [])).size, 0);
});

test('відправник: адреса пікселя, токен у тілі, код перевірки; помилка Meta — виняток без токена в тексті', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const ok = (async (url: unknown, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return { ok: true, status: 200, text: async () => '{}' };
  }) as unknown as typeof fetch;
  const send = createMetaSender({ token: 'SECRET-TOKEN', pixelId: META_PIXEL_ID, version: 'v23.0', testCode: 'TEST1' }, ok);
  const events = [metaEventFor(item(), BY_PHONE)];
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

test('forwardToMeta: події гостя з номером і гостя зі склеєним браузером ідуть, іншого анонімного — ні', async () => {
  const sent: MetaEvent[][] = [];
  const send = async (events: MetaEvent[]) => {
    sent.push(events);
    return { sent: events.length };
  };
  const items = [
    item(),
    item({ id: 'ls:visit:1', guestId: 'g_nophone00001', kind: 'menu_open' }),
    item({ id: 'ls:dish:5', guestId: 'g_glued0000001', kind: 'dish_open' }),
  ];
  const people = { g_abcdef123456: { phoneNormalized: PHONE }, g_nophone00001: {}, g_glued0000001: { webIds: [WEB_ID] } };
  assert.equal(await forwardToMeta(db(people).prisma, items, send, NOW), 2);
  assert.deepEqual(sent.map((b) => b.map((e) => `${e.event_name}:${e.event_id}`)), [['Purchase:ls:order:77', 'ViewContent:ls:dish:5']]);
  assert.deepEqual(sent[0]![1]!.user_data, { external_id: [WEB_ID_HASH] });
  // нема кому слати — Meta не чіпаємо
  assert.equal(await forwardToMeta(db({}).prisma, items, send, NOW), 0);
  assert.equal(sent.length, 1);
});

/** Заглушка бази для маршруту: гість уже людина (з номером або лише зі склеєним браузером); запис — порожні операції */
function routeDb(guest: { phone: string | null; webIds: string[] }) {
  const d: Record<string, unknown> = {
    person: { findUnique: async () => ({ id: 5, fullName: 'Олена', phoneBlockedAt: null }), update: async () => ({}) },
    peopleVisitor: { findUnique: async () => ({ personId: guest.phone ? 5 : null }), update: async () => ({}) },
    peopleIdentity: {
      findUnique: async () => ({ visitorId: 9 }),
      findMany: async () => [
        {
          externalId: 'g_abcdef123456',
          visitor: {
            person: guest.phone ? { phoneNormalized: guest.phone, phoneBlockedAt: null } : null,
            identities: guest.webIds.map((externalId) => ({ externalId })),
          },
        },
      ],
    },
    peopleEvent: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) },
    $executeRaw: async () => 0,
  };
  d.$transaction = async (fn: (tx: unknown) => unknown) => fn(d);
  return d as unknown as PrismaClient;
}

type Send = ((events: MetaEvent[]) => Promise<{ sent: number }>) | null;

async function postEvents(metaSend: Send, guest: { phone: string | null; webIds: string[] } = { phone: PHONE, webIds: [] }) {
  const secret = 'meta-test-secret';
  const server = await listenLocal(createApp({ prisma: routeDb(guest), adminPassword: 'meta-test', peopleIngestSecret: () => secret, metaSend }));
  const event = {
    id: 'ls:order:77',
    guestId: 'g_abcdef123456',
    kind: 'guest_order',
    at: new Date().toISOString(),
    place: { id: 'shablya', name: 'Шабля' },
    detail: { total_cents: 25000 },
    ...(guest.phone ? { phone: guest.phone } : {}),
    ...(guest.webIds[0] ? { webId: guest.webIds[0] } : {}),
  };
  const body = JSON.stringify({ events: [event] });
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

test('POST /people/events: подія анонімного гостя зі склейкою (webId) іде в Meta з хешем id браузера, без номера', async () => {
  let resolve!: (events: MetaEvent[]) => void;
  const got = new Promise<MetaEvent[]>((r) => (resolve = r));
  const res = await postEvents(
    async (events) => {
      resolve(events);
      return { sent: events.length };
    },
    { phone: null, webIds: [WEB_ID] },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, received: 1, inserted: 1, linked: 1, phones: 0 });
  const events = await got;
  assert.equal(events.length, 1);
  assert.equal(events[0]!.event_name, 'Purchase');
  assert.deepEqual(events[0]!.user_data, { external_id: [WEB_ID_HASH] });
});

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const FBP = 'fb.1.1764750000000.1234567890';
const FBC = 'fb.1.1764750000000.IwAR2abc_DEF-123';
const BROWSER: SiteBrowser = { sourceUrl: 'https://malin.kiev.ua/', userAgent: UA, fbp: FBP, fbc: FBC };

test('подія сайту: бронювання — Schedule з хешем номера, хешем id браузера, назвою браузера й мітками пікселя', () => {
  const at = new Date('2026-12-03T09:55:00Z');
  const ev = siteMetaEvent({ name: 'Schedule', eventId: 'booking:77', at, phone: PHONE, clientId: WEB_ID, browser: BROWSER, custom: { content_name: 'bus_booking', route: 'Kyiv-Malyn', seats: 2 } });
  assert.deepEqual(ev, {
    event_name: 'Schedule',
    event_time: Math.floor(at.getTime() / 1000),
    event_id: 'booking:77',
    action_source: 'website',
    event_source_url: 'https://malin.kiev.ua/',
    user_data: { ph: [sha(PHONE)], external_id: [WEB_ID_HASH], client_user_agent: UA, fbp: FBP, fbc: FBC },
    custom_data: { content_name: 'bus_booking', route: 'Kyiv-Malyn', seats: 2 },
  });
  // ні самого номера, ні самого id браузера
  assert.ok(!JSON.stringify(ev).includes(PHONE));
  assert.ok(!JSON.stringify(ev).includes(WEB_ID));
});

test('подія сайту: без id браузера й кук — лише хеш номера; запит не з браузера — не «сайт»; без придатного номера події нема', () => {
  const at = new Date('2026-12-03T09:55:00Z');
  const bare: SiteBrowser = { sourceUrl: 'https://malin.kiev.ua/', userAgent: UA, fbp: null, fbc: null };
  assert.deepEqual(siteMetaEvent({ name: 'Lead', eventId: 'phone_left:x:2026-12-03', at, phone: PHONE, browser: bare })?.user_data, { ph: [sha(PHONE)], client_user_agent: UA });
  // Meta не бере подію сайту без назви браузера — така йде як «інше», без адреси
  const noUa = siteMetaEvent({ name: 'Schedule', eventId: 'booking:78', at, phone: PHONE, browser: { ...bare, userAgent: null } })!;
  assert.equal(noUa.action_source, 'other');
  assert.equal(noUa.event_source_url, undefined);
  assert.deepEqual(noUa.user_data, { ph: [sha(PHONE)] });
  // номер не український мобільний, технічна заглушка чи порожній — у Meta нічого
  for (const phone of [null, '', '12345', '+380679551952', '380010000001', '380000000042']) {
    assert.equal(siteMetaEvent({ name: 'Schedule', eventId: 'booking:79', at, phone, browser: BROWSER }), null, String(phone));
  }
});

test('браузер запиту сайту: лише домен нашого сайту, назва браузера й куки пікселя правильного вигляду', () => {
  assert.equal(siteSourceUrl('https://malin.kiev.ua'), 'https://malin.kiev.ua/');
  assert.equal(siteSourceUrl('https://korosten.kiev.ua/transport/stop/st_1001?x=1'), 'https://korosten.kiev.ua/');
  assert.equal(siteSourceUrl('https://www.malin.kiev.ua/dovede?q=де+аптека'), 'https://malin.kiev.ua/');
  // чужий сайт, неактивний домен, сміття й порожньо — головний сайт
  for (const origin of ['https://evil.example', 'https://zhytomyr.kiev.ua', 'not a url', '']) assert.equal(siteSourceUrl(origin), 'https://malin.kiev.ua/', origin);

  assert.deepEqual(siteBrowserOf({ 'user-agent': UA, origin: 'https://korosten.kiev.ua' }, { fbp: FBP, fbc: FBC }), { sourceUrl: 'https://korosten.kiev.ua/', userAgent: UA, fbp: FBP, fbc: FBC });
  // сторінку з Referer не беремо — лише домен; без Origin читаємо його
  assert.equal(siteBrowserOf({ referer: 'https://malin.kiev.ua/dovede?q=де+аптека' }, {}).sourceUrl, 'https://malin.kiev.ua/');
  // куки не того вигляду й не рядки в Meta не йдуть; задовга назва браузера обрізається
  const odd = siteBrowserOf({ 'user-agent': 'x'.repeat(2000) }, { fbp: 'fb.1.abc', fbc: { $ne: 1 } });
  assert.deepEqual({ fbp: odd.fbp, fbc: odd.fbc, ua: odd.userAgent?.length }, { fbp: null, fbc: null, ua: 512 });
  assert.deepEqual(siteBrowserOf({}, null), { sourceUrl: 'https://malin.kiev.ua/', userAgent: null, fbp: null, fbc: null });
});

test('відправка події сайту: без відправника подію не складають; збій складання чи Meta нікого не ламає', async () => {
  const ev = siteMetaEvent({ name: 'Lead', eventId: 'phone_left:x:2026-12-03', at: NOW, phone: PHONE, browser: BROWSER })!;
  let built = 0;
  sendSiteEvent(null, () => (built++, ev));
  await new Promise((r) => setImmediate(r));
  assert.equal(built, 0);

  const sent: MetaEvent[][] = [];
  sendSiteEvent(async (events) => (sent.push(events), { sent: events.length }), () => ev);
  // без події (номер не придатний) відправника не кличуть
  sendSiteEvent(async (events) => (sent.push(events), { sent: events.length }), () => null);
  // помилки — лише в журнал
  sendSiteEvent(async () => {
    throw new Error('Meta Conversions API 500: down');
  }, () => ev);
  sendSiteEvent(async (events) => (sent.push(events), { sent: events.length }), () => {
    throw new Error('booking without createdAt');
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [[ev]]);
});
