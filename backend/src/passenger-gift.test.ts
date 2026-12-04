/**
 * Подарунок пасажирові № 1000 (passenger-gift.ts) без бази: коли показувати пропозицію (після ролика, на тому самому
 * візиті до відповіді, ще раз на третьому візиті після показу, не більше двох разів, ніколи після номера), хто
 * отримує подарунок (лише браузер, який сервер сам рахує тисячним), і маршрути — з повідомленнями власнику.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { GIFT_VISIT_GAP_MS, giftDecision, isGiftNumber, giftVisit, parseGiftClaim, phoneDisplay, type PassengerGiftRow } from './passenger-gift';

const T0 = new Date('2026-12-05T10:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

const base = { visits: 1, offers: 0, lastOfferVisit: null, lastOfferAt: null, declinedAt: null, phone: null } as const;

test('рішення: перший показ, той самий візит до відповіді, третій візит після показу, не більше двох, після номера — нічого', () => {
  assert.deepEqual(giftDecision(base), { offer: 'first', isNew: true });
  const shown = { ...base, offers: 1, lastOfferVisit: 1, lastOfferAt: at(0) };
  // перезавантажив сторінку, не відповівши, — ще раз, але не новий показ
  assert.deepEqual(giftDecision(shown), { offer: 'first', isNew: false });
  // «Спершу розклад» — на цьому візиті більше нічого
  assert.equal(giftDecision({ ...shown, declinedAt: at(1) }), null);
  // другий візит — ще ні, третій після показу — так
  assert.equal(giftDecision({ ...shown, declinedAt: at(1), visits: 2 }), null);
  assert.equal(giftDecision({ ...shown, declinedAt: at(1), visits: 3 }), null);
  assert.deepEqual(giftDecision({ ...shown, declinedAt: at(1), visits: 4 }), { offer: 'again', isNew: true });
  // пішов без відповіді — так само
  assert.deepEqual(giftDecision({ ...shown, visits: 4 }), { offer: 'again', isNew: true });
  // другий показ без відповіді, перезавантаження — `again` без нового показу; далі — ніколи
  const again = { ...shown, visits: 4, offers: 2, lastOfferVisit: 4, lastOfferAt: at(500) };
  assert.deepEqual(giftDecision(again), { offer: 'again', isNew: false });
  assert.equal(giftDecision({ ...again, visits: 7 }), null);
  assert.equal(giftDecision({ ...again, visits: 20 }), null);
  // номер дали — нічого
  assert.equal(giftDecision({ ...base, phone: '380679551952' }), null);
});

test('подарунок — тисячному Малина й Коростеня, іншим містам і номерам — ні', () => {
  assert.equal(isGiftNumber('Malyn', 1000), true);
  assert.equal(isGiftNumber('Korosten', 1000), true);
  assert.equal(isGiftNumber('Korosten', 999), false);
  assert.equal(isGiftNumber('Zhytomyr', 1000), false);
});

test('візит: новий лише після перерви ≥ 30 хв', () => {
  assert.equal(giftVisit({ visits: 2, lastVisitAt: at(0) }, at(29)).visits, 2);
  assert.equal(giftVisit({ visits: 2, lastVisitAt: at(0) }, new Date(at(0).getTime() + GIFT_VISIT_GAP_MS)).visits, 3);
});

test('тіло форми: згода обовʼязкова, номер — український мобільний, зустріч — лише явне true', () => {
  const C = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
  assert.deepEqual(parseGiftClaim({ clientId: C, phone: '067 955 19 52', consent: true, meet: true }), { clientId: C, phone: '380679551952', meet: true });
  assert.deepEqual(parseGiftClaim({ clientId: C, phone: '0679551952', consent: true, meet: 'yes' }), { clientId: C, phone: '380679551952', meet: false });
  assert.equal(parseGiftClaim({ clientId: C, phone: '0679551952' }), null);
  assert.equal(parseGiftClaim({ clientId: C, phone: '123', consent: true }), null);
  assert.equal(parseGiftClaim({ clientId: '<x>', phone: '0679551952', consent: true }), null);
  assert.equal(phoneDisplay('380679551952'), '+380 67 955 19 52');
});

// ---- Маршрути на заглушці бази

const THOUSAND = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
const OTHER = 'bb22cc33-dd44-ee55-ff66-778899001122';

type Event = { kind: string; externalEventId: string; detail: Record<string, unknown> };

/** Двоє людей з наклейок Малина: id 1000 — тисячний (999 людей до нього), 1001 — наступний */
function fakeDb() {
  const persons = [
    { id: 1000, cityCode: 'Malyn', clientId: THOUSAND, firstStopId: 'st_0019', firstAt: T0, scans: 3, stopIds: ['st_0019', 'st_0004'] },
    { id: 1001, cityCode: 'Malyn', clientId: OTHER, firstStopId: 'st_0004', firstAt: T0, scans: 1, stopIds: ['st_0004'] },
  ];
  const gifts = new Map<string, PassengerGiftRow>();
  const events: Event[] = [];
  const phones: string[] = [];
  const gk = (w: { cityCode_clientId: { cityCode: string; clientId: string } }) => `${w.cityCode_clientId.cityCode}|${w.cityCode_clientId.clientId}`;
  const db: Record<string, unknown> = {
    stickerPerson: {
      findUnique: async ({ where }: { where: { cityCode_clientId: { cityCode: string; clientId: string } } }) =>
        persons.find((p) => p.cityCode === where.cityCode_clientId.cityCode && p.clientId === where.cityCode_clientId.clientId) ?? null,
      // номер пасажира: 999 людей міста до першого з них
      count: async ({ where }: { where: { id: { lte: number } } }) => 999 + persons.filter((p) => p.id <= where.id.lte).length,
    },
    transportStop: { findUnique: async () => ({ name: 'Залізничний вокзал' }) },
    passengerGift: {
      findUnique: async ({ where }: { where: { cityCode_clientId: { cityCode: string; clientId: string } } }) => gifts.get(gk(where)) ?? null,
      create: async ({ data }: { data: Partial<PassengerGiftRow> & { cityCode: string; clientId: string; number: number; lastVisitAt: Date } }) => {
        const row: PassengerGiftRow = {
          createdAt: data.lastVisitAt, visits: 1, offers: 0, lastOfferVisit: null, lastOfferAt: null, declines: 0, declinedAt: null,
          phone: null, phoneAt: null, wantsMeeting: null, ...data,
        } as PassengerGiftRow;
        gifts.set(`${data.cityCode}|${data.clientId}`, row);
        return row;
      },
      update: async ({ where, data }: { where: { cityCode_clientId: { cityCode: string; clientId: string } }; data: Partial<PassengerGiftRow> }) => {
        const row = { ...gifts.get(gk(where))!, ...data };
        gifts.set(gk(where), row);
        return row;
      },
    },
    // база людей: людина 9; події й номер — у журнал
    person: { findUnique: async () => null, create: async ({ data }: { data: { phoneNormalized: string } }) => (phones.push(data.phoneNormalized), { id: 5, fullName: null }) },
    peopleVisitor: { findUnique: async () => ({ personId: null }), update: async () => ({}), create: async () => ({ id: 9 }) },
    peopleIdentity: { findUnique: async () => ({ visitorId: 9 }), create: async () => ({}) },
    peopleEvent: { createMany: async ({ data }: { data: Event[] }) => (events.push(...data), { count: data.length }) },
    $executeRaw: async () => 0,
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db: db as unknown as PrismaClient, gifts, events, phones };
}

async function app(clock: { now: Date }) {
  const f = fakeDb();
  const alerts: string[] = [];
  const server = await listenLocal(
    createApp({ prisma: f.db, adminPassword: 'gift-test', now: () => clock.now, notifyPassengerGift: async (html) => (alerts.push(html), true) }),
  );
  const post = (path: string, body: object) => request(server).post(path).set('Content-Type', 'application/json').send(body);
  const flush = () => new Promise((r) => setTimeout(r, 20));
  return { ...f, alerts, post, flush };
}

test('POST /transport/passenger-gift: тисячний — пропозиція й одне повідомлення власнику; інший браузер — нічого', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  const other = await a.post('/transport/passenger-gift', { clientId: OTHER }).expect(200);
  assert.deepEqual(other.body, { gift: null });
  assert.equal(a.gifts.size, 0);
  await a.post('/transport/passenger-gift', { clientId: 'x' }).expect(400);

  const first = await a.post('/transport/passenger-gift', { clientId: THOUSAND }).expect(200);
  assert.deepEqual(first.body, { gift: { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 } });
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.match(a.alerts[0]!, /Пасажир № 1000 \(Малин\)/);
  assert.match(a.alerts[0]!, /«Залізничний вокзал»/);
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer']);

  // перезавантаження до відповіді — та сама пропозиція, без нового повідомлення й події
  clock.now = at(5);
  assert.equal((await a.post('/transport/passenger-gift', { clientId: THOUSAND }).expect(200)).body.gift.offer, 'first');
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.equal(a.events.length, 1);
});

test('«Спершу розклад» → ще раз на третьому візиті після показу; номер → повідомлення з номером і зустріччю', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  const check = async () => (await a.post('/transport/passenger-gift', { clientId: THOUSAND }).expect(200)).body.gift;
  assert.equal((await check()).offer, 'first');
  assert.deepEqual((await a.post('/transport/passenger-gift/later', { clientId: THOUSAND }).expect(200)).body, { ok: true });
  assert.equal((await check()).offer, null);
  clock.now = at(60); // візит 2
  assert.equal((await check()).offer, null);
  clock.now = at(24 * 60); // візит 3
  assert.equal((await check()).offer, null);
  clock.now = at(48 * 60); // візит 4 — третій після показу
  assert.equal((await check()).offer, 'again');
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer', 'gift_later', 'gift_offer']);

  await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '067 955 19 52', meet: true }).expect(400);
  await a.post('/transport/passenger-gift/phone', { clientId: OTHER, phone: '0679551952', consent: true }).expect(404);
  assert.deepEqual((await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '067 955 19 52', meet: true, consent: true }).expect(201)).body, { ok: true });
  await a.flush();
  const alert = a.alerts.at(-1)!;
  assert.match(alert, /залишив номер/);
  assert.match(alert, /\+380 67 955 19 52/);
  assert.match(alert, /Хоче зустрітися/);
  assert.match(alert, /повторної пропозиції/);
  assert.deepEqual(a.phones, ['380679551952']);
  assert.deepEqual(a.events.at(-1)!.detail, { passenger: 1000, meet: true, offer: 'again' });
  const row = [...a.gifts.values()][0]!;
  assert.equal(row.phone, '380679551952');
  assert.equal(row.wantsMeeting, true);

  // повтор тієї самої форми — без другого повідомлення; після номера пропозиції нема
  const before = a.alerts.length;
  await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '0679551952', meet: true, consent: true }).expect(201);
  await a.flush();
  assert.equal(a.alerts.length, before);
  clock.now = at(30 * 24 * 60);
  assert.deepEqual(await check(), { number: 1000, offer: null, claimed: true, uah: 250, rides: 10 });
});
