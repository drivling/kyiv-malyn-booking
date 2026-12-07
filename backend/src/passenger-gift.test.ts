/**
 * Подарунок пасажирові № 1000 (passenger-gift.ts) без бази: коли показувати пропозицію (після ролика, на тому самому
 * візиті до відповіді, потім на двох наступних візитах і ще двічі через візит — пʼять показів, ніколи після номера), хто
 * отримує подарунок (лише браузер, який сервер сам рахує тисячним), і маршрути — з повідомленнями власнику.
 * Показ рахується лише з підтвердження сторінки (відповідь, що не дійшла, його не витрачає); дві вкладки разом —
 * одне повідомлення; збій посеред збереження номера не лишає власника без повідомлення; накрутка номера — попередження.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createHash } from 'node:crypto';
import { createApp } from './create-app';
import { browserIdHash, type MetaEvent } from './people/meta-capi';
import { GIFT_CROWD_SAMPLE, GIFT_VISIT_GAP_MS, checkGift, showGift, giftCrowd, giftDecision, siteGiftDecision, giftVisit, isGiftNumber, parseGiftClaim, phoneDisplay, spanText, type PassengerGiftRow } from './passenger-gift';

const T0 = new Date('2026-12-05T10:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

const base = { visits: 1, offers: 0, lastOfferVisit: null, lastOfferAt: null, declinedAt: null, phone: null } as const;

test('рішення: перший показ, той самий візит до відповіді, далі двічі поспіль і двічі через візит, після номера — нічого', () => {
  assert.deepEqual(giftDecision(base), { offer: 'first', isNew: true });
  const shown = { ...base, offers: 1, lastOfferVisit: 1, lastOfferAt: at(0) };
  // перезавантажив сторінку, не відповівши, — ще раз, але не новий показ
  assert.deepEqual(giftDecision(shown), { offer: 'first', isNew: false });
  // «Спершу розклад» — на цьому візиті більше нічого
  assert.equal(giftDecision({ ...shown, declinedAt: at(1) }), null);
  // наступний візит — знову
  assert.deepEqual(giftDecision({ ...shown, declinedAt: at(1), visits: 2 }), { offer: 'again', isNew: true });
  // пішов без відповіді — так само
  assert.deepEqual(giftDecision({ ...shown, visits: 2 }), { offer: 'again', isNew: true });
  // другий показ без відповіді, перезавантаження — `again` без нового показу
  const again = { ...shown, visits: 2, offers: 2, lastOfferVisit: 2, lastOfferAt: at(500) };
  assert.deepEqual(giftDecision(again), { offer: 'again', isNew: false });
  // третій показ — знову на наступному візиті
  assert.deepEqual(giftDecision({ ...again, declinedAt: at(501), visits: 3 }), { offer: 'again', isNew: true });
  // після третього й четвертого — через візит
  const third = { ...again, visits: 3, offers: 3, lastOfferVisit: 3, lastOfferAt: at(600), declinedAt: at(601) };
  assert.equal(giftDecision({ ...third, visits: 4 }), null);
  assert.deepEqual(giftDecision({ ...third, visits: 5 }), { offer: 'again', isNew: true });
  const fourth = { ...third, visits: 5, offers: 4, lastOfferVisit: 5, lastOfferAt: at(700), declinedAt: at(701) };
  assert.equal(giftDecision({ ...fourth, visits: 6 }), null);
  assert.deepEqual(giftDecision({ ...fourth, visits: 7 }), { offer: 'again', isNew: true });
  // пʼятий показ — останній
  const fifth = { ...fourth, visits: 7, offers: 5, lastOfferVisit: 7, lastOfferAt: at(800), declinedAt: at(801) };
  assert.equal(giftDecision({ ...fifth, visits: 8 }), null);
  assert.equal(giftDecision({ ...fifth, visits: 9 }), null);
  assert.equal(giftDecision({ ...fifth, visits: 50 }), null);
  // номер дали — нічого
  assert.equal(giftDecision({ ...base, phone: '380679551952' }), null);
});

test('поза табло: ще не бачив — звичайний перший показ; бачив — один додатковий, не на тому самому візиті', () => {
  const base2 = { ...base, siteOfferAt: null };
  assert.deepEqual(siteGiftDecision(base2, at(0)), { offer: 'first', isNew: true });
  const shown = { ...base2, offers: 1, lastOfferVisit: 1, lastOfferAt: at(0), declinedAt: at(1) };
  // щойно бачив на табло — не набридаємо
  assert.equal(siteGiftDecision(shown, at(10)), null);
  assert.deepEqual(siteGiftDecision(shown, at(40)), { offer: 'again', isNew: true });
  // показали на сайті: перезавантаження до відповіді — те саме без нового показу; відклав чи минув час — більше ніколи
  const site = { ...shown, siteOfferAt: at(40) };
  assert.deepEqual(siteGiftDecision(site, at(45)), { offer: 'again', isNew: false });
  assert.equal(siteGiftDecision({ ...site, declinedAt: at(46) }, at(47)), null);
  assert.equal(siteGiftDecision(site, at(24 * 60)), null);
  assert.equal(siteGiftDecision({ ...shown, phone: '380679551952' }, at(40)), null);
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

test('новенькі перед пасажиром: звичайний потік — без попередження, двадцять за кілька хвилин — накрутка', () => {
  const person = (minAgo: number, extra: Partial<{ scans: number; returns: number; teaserAt: Date | null }> = {}) => ({
    firstAt: at(-minAgo), scans: 1, returns: 0, teaserAt: null, ...extra,
  });
  // двадцять людей за добу, частина поверталась чи додивилась ролик
  const usual = Array.from({ length: GIFT_CROWD_SAMPLE }, (_, i) => person((i + 1) * 70, i % 3 === 0 ? { returns: 2 } : i % 3 === 1 ? { teaserAt: T0 } : {}));
  assert.deepEqual(giftCrowd(T0, usual), { count: 20, spanMs: 20 * 70 * 60_000, bare: 6, suspicious: false });
  // двадцять «порожніх» за десять хвилин
  const burst = Array.from({ length: GIFT_CROWD_SAMPLE }, (_, i) => person((i + 1) * 0.5));
  assert.deepEqual(giftCrowd(T0, burst), { count: 20, spanMs: 10 * 60_000, bare: 20, suspicious: true });
  // людей ще мало (нове місто) — швидкість нічого не каже
  assert.equal(giftCrowd(T0, burst.slice(0, 5)).suspicious, false);
  assert.equal(giftCrowd(T0, []).spanMs, 0);
  assert.equal(spanText(12 * 60_000), '12 хв');
  assert.equal(spanText(190 * 60_000), '3 год 10 хв');
  assert.equal(spanText(120 * 60_000), '2 год');
  assert.equal(spanText(5 * 24 * 3600_000), '5 діб');
});

// ---- Маршрути на заглушці бази

const THOUSAND = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
const OTHER = 'bb22cc33-dd44-ee55-ff66-778899001122';

type Event = { kind: string; externalEventId: string; detail: Record<string, unknown> };
type GiftKey = { cityCode_clientId: { cityCode: string; clientId: string } };
type PersonStub = { id: number; cityCode: string; clientId: string; firstStopId: string; firstAt: Date; scans: number; returns: number; teaserAt: Date | null; stopIds: string[] };

/**
 * Люди з наклейок Малина: id 1000 — тисячний (999 людей до нього), 1001 — наступний; `before` — новенькі перед
 * тисячним (id 999, 998…). `fail.phoneLookups` — стільки разів пошук Person за номером падає (збій бази людей).
 */
function fakeDb(before: PersonStub[] = []) {
  const persons: PersonStub[] = [
    ...before,
    { id: 1000, cityCode: 'Malyn', clientId: THOUSAND, firstStopId: 'st_0019', firstAt: T0, scans: 3, returns: 0, teaserAt: null, stopIds: ['st_0019', 'st_0004'] },
    { id: 1001, cityCode: 'Malyn', clientId: OTHER, firstStopId: 'st_0004', firstAt: T0, scans: 1, returns: 0, teaserAt: null, stopIds: ['st_0004'] },
  ];
  const gifts = new Map<string, PassengerGiftRow>();
  const events: Event[] = [];
  const phones: string[] = [];
  const fail = { phoneLookups: 0, blocked: false };
  const gk = (w: GiftKey) => `${w.cityCode_clientId.cityCode}|${w.cityCode_clientId.clientId}`;
  const db: Record<string, unknown> = {
    stickerPerson: {
      findUnique: async ({ where }: { where: GiftKey }) =>
        persons.find((p) => p.cityCode === where.cityCode_clientId.cityCode && p.clientId === where.cityCode_clientId.clientId) ?? null,
      // номер пасажира: людей міста з id не більшим (до тисячного їх 999, хоч у заглушці й не всі)
      count: async ({ where }: { where: { id: { lte: number } } }) => 999 + persons.filter((p) => p.id >= 1000 && p.id <= where.id.lte).length,
      findMany: async ({ where, take }: { where: { cityCode: string; id: { lt: number } }; take: number }) =>
        persons.filter((p) => p.cityCode === where.cityCode && p.id < where.id.lt).sort((a, b) => b.id - a.id).slice(0, take),
    },
    transportStop: { findUnique: async () => ({ name: 'Залізничний вокзал' }) },
    passengerGift: {
      findUnique: async ({ where }: { where: GiftKey }) => gifts.get(gk(where)) ?? null,
      create: async ({ data }: { data: Partial<PassengerGiftRow> & { cityCode: string; clientId: string; number: number; lastVisitAt: Date } }) => {
        const row: PassengerGiftRow = {
          createdAt: data.lastVisitAt, visits: 1, offers: 0, lastOfferVisit: null, lastOfferAt: null, declines: 0, declinedAt: null,
          phone: null, phoneAt: null, wantsMeeting: null, siteOfferAt: null, ...data,
        } as PassengerGiftRow;
        gifts.set(`${data.cityCode}|${data.clientId}`, row);
        return row;
      },
      update: async ({ where, data }: { where: GiftKey; data: Partial<PassengerGiftRow> }) => {
        const row = { ...gifts.get(gk(where))!, ...data };
        gifts.set(gk(where), row);
        return row;
      },
      // умовний запис: лише якщо `offers` (чи `siteOfferAt`) досі той, що читали
      updateMany: async ({ where, data }: { where: { cityCode: string; clientId: string; offers?: number; siteOfferAt?: null }; data: Partial<PassengerGiftRow> }) => {
        const k = `${where.cityCode}|${where.clientId}`;
        const row = gifts.get(k);
        if (!row || (where.offers !== undefined && row.offers !== where.offers)) return { count: 0 };
        if ('siteOfferAt' in where && (row.siteOfferAt ?? null) !== null) return { count: 0 };
        gifts.set(k, { ...row, ...data });
        return { count: 1 };
      },
    },
    // база людей: людина 9; події (дубль id пропускається, як у базі) й номер — у журнал
    person: {
      findUnique: async () => {
        if (fail.phoneLookups > 0) {
          fail.phoneLookups -= 1;
          throw new Error('people base is down');
        }
        return fail.blocked ? { id: 7, fullName: null, phoneBlockedAt: new Date(0) } : null;
      },
      create: async ({ data }: { data: { phoneNormalized: string } }) => (phones.push(data.phoneNormalized), { id: 5, fullName: null }),
    },
    peopleVisitor: { findUnique: async () => ({ personId: null }), update: async () => ({}), create: async () => ({ id: 9 }) },
    peopleIdentity: { findUnique: async () => ({ visitorId: 9 }), create: async () => ({}) },
    peopleEvent: {
      createMany: async ({ data }: { data: Event[] }) => {
        const fresh = data.filter((e) => !events.some((x) => x.externalEventId === e.externalEventId));
        events.push(...fresh);
        return { count: fresh.length };
      },
    },
    $executeRaw: async () => 0,
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db: db as unknown as PrismaClient, gifts, events, phones, fail };
}

async function app(clock: { now: Date }, before: PersonStub[] = []) {
  const f = fakeDb(before);
  const alerts: string[] = [];
  const meta: MetaEvent[] = [];
  const metaSend = async (events: MetaEvent[]) => (meta.push(...events), { sent: events.length });
  const server = await listenLocal(
    createApp({ prisma: f.db, adminPassword: 'gift-test', now: () => clock.now, notifyPassengerGift: async (html) => (alerts.push(html), true), metaSend }),
  );
  const post = (path: string, body: object) => request(server).post(path).set('Content-Type', 'application/json').send(body);
  const flush = () => new Promise((r) => setTimeout(r, 20));
  const check = async () => (await post('/transport/passenger-gift', { clientId: THOUSAND }).expect(200)).body.gift;
  const shown = (extra: object = {}) => post('/transport/passenger-gift/shown', { clientId: THOUSAND, ...extra }).expect(200);
  return { ...f, alerts, meta, post, flush, check, shown };
}

test('POST /transport/passenger-gift: тисячний — пропозиція; показ і повідомлення власнику — лише коли сторінка зʼявилась', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  const other = await a.post('/transport/passenger-gift', { clientId: OTHER }).expect(200);
  assert.deepEqual(other.body, { gift: null });
  assert.equal(a.gifts.size, 0);
  await a.post('/transport/passenger-gift', { clientId: 'x' }).expect(400);
  assert.deepEqual((await a.post('/transport/passenger-gift/shown', { clientId: OTHER }).expect(200)).body, { ok: false });

  const first = await a.post('/transport/passenger-gift', { clientId: THOUSAND }).expect(200);
  assert.deepEqual(first.body, { gift: { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 } });
  await a.flush();
  // сервер лише відповів «показати» — показу ще нема
  assert.equal(a.alerts.length, 0);
  assert.equal(a.events.length, 0);
  assert.equal([...a.gifts.values()][0]!.offers, 0);

  assert.deepEqual((await a.shown({ watched: true })).body, { ok: true });
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.match(a.alerts[0]!, /Пасажир № 1000 \(Малин\)/);
  assert.match(a.alerts[0]!, /Подивився ролик «Тисяча крапок»/);
  assert.match(a.alerts[0]!, /«Залізничний вокзал»/);
  assert.doesNotMatch(a.alerts[0]!, /накрутку/);
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer']);
  assert.deepEqual(a.events[0]!.detail, { passenger: 1000, offer: 'first', visit: 1 });

  // перезавантаження до відповіді — та сама пропозиція, без нового показу, повідомлення й події
  clock.now = at(5);
  assert.equal((await a.check()).offer, 'first');
  await a.shown();
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.equal(a.events.length, 1);
  assert.equal([...a.gifts.values()][0]!.offers, 1);
});

test('відповідь не дійшла до браузера — показ не витрачено: наступного візиту знову перша пропозиція', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  assert.equal((await a.check()).offer, 'first'); // браузер відповіді не отримав, сторінку не показав
  clock.now = at(60); // візит 2
  assert.equal((await a.check()).offer, 'first');
  clock.now = at(24 * 60); // візит 3
  assert.equal((await a.check()).offer, 'first');
  await a.shown({ watched: false });
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.match(a.alerts[0]!, /Ролик «Тисяча крапок» не додивився/);
  assert.deepEqual(a.events.map((e) => e.detail.visit), [3]);
  // далі — як після звичайного показу: на наступному візиті знову
  clock.now = at(48 * 60);
  assert.equal((await a.check()).offer, 'again');
});

test('два підтвердження показу читають рядок до запису одне одного — показ зараховує лише одне (умовний запис)', async () => {
  const { db, gifts, events } = fakeDb();
  await checkGift(db, { cityCode: 'Malyn', clientId: THOUSAND }, T0);
  const both = await Promise.all([
    showGift(db, { cityCode: 'Malyn', clientId: THOUSAND }, T0),
    showGift(db, { cityCode: 'Malyn', clientId: THOUSAND }, T0),
  ]);
  assert.deepEqual(both.map((r) => r?.firstOffer).sort(), [false, true]);
  assert.equal([...gifts.values()][0]!.offers, 1);
  assert.equal(events.length, 1);
});

test('дві вкладки підтверджують показ одночасно — один показ і одне повідомлення власнику', async () => {
  const a = await app({ now: T0 });
  await a.check();
  await Promise.all([a.shown(), a.shown(), a.shown()]);
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.equal(a.events.length, 1);
  assert.equal([...a.gifts.values()][0]!.offers, 1);
});

test('«Спершу розклад» без підтвердженого показу — показ рахується тут, власник дізнається, пропозиція не повторюється', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  assert.equal((await a.check()).offer, 'first');
  assert.deepEqual((await a.post('/transport/passenger-gift/later', { clientId: THOUSAND }).expect(200)).body, { ok: true });
  await a.flush();
  assert.equal(a.alerts.length, 1);
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer', 'gift_later']);
  assert.equal((await a.check()).offer, null);
  assert.deepEqual((await a.post('/transport/passenger-gift/later', { clientId: OTHER }).expect(200)).body, { ok: false });
});

test('«Спершу розклад» → ще раз на наступному візиті; номер → повідомлення з номером і зустріччю', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  assert.equal((await a.check()).offer, 'first');
  await a.shown();
  assert.deepEqual((await a.post('/transport/passenger-gift/later', { clientId: THOUSAND }).expect(200)).body, { ok: true });
  assert.equal((await a.check()).offer, null);
  clock.now = at(20); // той самий візит (< 30 хв) — ні
  assert.equal((await a.check()).offer, null);
  clock.now = at(60); // візит 2 — наступний після показу
  assert.equal((await a.check()).offer, 'again');
  await a.shown();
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
  assert.deepEqual(a.events.at(-1)!.detail, { passenger: 1000, meet: true, offer: 'again', consent: 'gift-2026-12' });
  const row = [...a.gifts.values()][0]!;
  assert.equal(row.phone, '380679551952');
  assert.equal(row.wantsMeeting, true);

  // повтор тієї самої форми — без другого повідомлення; після номера пропозиції нема
  const before = a.alerts.length;
  await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '0679551952', meet: true, consent: true }).expect(201);
  await a.flush();
  assert.equal(a.alerts.length, before);
  clock.now = at(30 * 24 * 60);
  assert.deepEqual(await a.check(), { number: 1000, offer: null, claimed: true, uah: 250, rides: 10 });
});

test('збій посеред збереження номера: рядок без номера, повтор форми доводить справу й сповіщає власника', async () => {
  const a = await app({ now: T0 });
  await a.check();
  await a.shown();
  await a.flush();
  const claim = { clientId: THOUSAND, phone: '067 955 19 52', meet: false, consent: true };
  a.fail.phoneLookups = 1;
  await a.post('/transport/passenger-gift/phone', claim).expect(500);
  await a.flush();
  assert.equal([...a.gifts.values()][0]!.phone, null);
  assert.equal(a.alerts.length, 1); // лише про показ
  assert.deepEqual(a.phones, []);

  await a.post('/transport/passenger-gift/phone', claim).expect(201);
  await a.flush();
  assert.equal(a.alerts.length, 2);
  assert.match(a.alerts[1]!, /залишив номер/);
  assert.match(a.alerts[1]!, /Зустріч: поки не хоче/);
  assert.deepEqual(a.phones, ['380679551952']);
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer', 'gift_phone']);
  assert.equal([...a.gifts.values()][0]!.phone, '380679551952');
});

test('номер без підтвердженого показу (підтвердження не дійшло) — показ зараховано разом із номером', async () => {
  const a = await app({ now: T0 });
  await a.check();
  await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '0679551952', meet: true, consent: true }).expect(201);
  await a.flush();
  assert.deepEqual(a.events.map((e) => e.kind), ['gift_offer', 'gift_phone']);
  assert.equal(a.alerts.length, 1);
  assert.match(a.alerts[0]!, /Дав номер одразу після першої пропозиції/);
  assert.equal([...a.gifts.values()][0]!.offers, 1);
});

test('двадцять нових «пасажирів» за десять хвилин перед тисячним — власник бачить попередження про накрутку', async () => {
  const farmed: PersonStub[] = Array.from({ length: 20 }, (_, i) => ({
    id: 999 - i, cityCode: 'Malyn', clientId: `farm-${String(i).padStart(4, '0')}-aaaa`, firstStopId: 'st_0019', firstAt: at(-(i + 1) * 0.5), scans: 1, returns: 0, teaserAt: null, stopIds: ['st_0019'],
  }));
  const a = await app({ now: T0 }, farmed);
  await a.check();
  await a.shown();
  await a.flush();
  assert.match(a.alerts[0]!, /останні 20 нових пасажирів зʼявились за 10 хв; з них 20 — один скан/);
  assert.match(a.alerts[0]!, /⚠️ <b>Схоже на накрутку номера<\/b>/);
  await a.post('/transport/passenger-gift/phone', { clientId: THOUSAND, phone: '0679551952', consent: true }).expect(201);
  await a.flush();
  assert.match(a.alerts[1]!, /Перевірте, перш ніж поповнювати/);
});

test('номер для подарунка → у Meta подія GiftPhone з хешем номера, раз на збережений номер; заблокований номер не йде', async () => {
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
  const FBP = 'fb.1.1764750000000.1234567890';
  const sha = (v: string) => createHash('sha256').update(v).digest('hex');
  const clock = { now: T0 };
  const a = await app(clock);
  await a.check();
  // показ і «відклав» у Meta з сервера не йдуть — їх шле піксель у браузері
  await a.shown();
  await a.post('/transport/passenger-gift/later', { clientId: THOUSAND }).expect(200);
  const claim = { clientId: THOUSAND, phone: '067 955 19 52', meet: true, consent: true, fbp: FBP, fbc: 'not-a-cookie' };
  const send = () => a.post('/transport/passenger-gift/phone', claim).set('User-Agent', UA).set('Origin', 'https://malin.kiev.ua').expect(201);
  await send();
  await a.flush();
  assert.equal(a.meta.length, 1);
  const ev = a.meta[0]!;
  assert.equal(ev.event_name, 'GiftPhone');
  assert.equal(ev.action_source, 'website');
  assert.equal(ev.event_source_url, 'https://malin.kiev.ua/');
  assert.equal(ev.event_id, `gift_phone:Malyn:1000:${T0.getTime()}`);
  assert.deepEqual(ev.user_data, { ph: [sha('380679551952')], external_id: [browserIdHash(THOUSAND)], client_user_agent: UA, fbp: FBP });
  assert.deepEqual(ev.custom_data, { content_name: 'passenger_gift', passenger: 1000, meet: 1 });
  // ні самого номера, ні самого id браузера
  assert.ok(!JSON.stringify(ev).includes('679551952'));
  assert.ok(!JSON.stringify(ev).includes(THOUSAND));

  // повтор тієї самої форми — без другої події
  await send();
  await a.flush();
  assert.equal(a.meta.length, 1);

  // заблокований номер (архів): подарунок і повідомлення власнику — так, Meta — ні
  const b = await app({ now: T0 });
  b.fail.blocked = true;
  await b.check();
  await b.post('/transport/passenger-gift/phone', claim).set('User-Agent', UA).expect(201);
  await b.flush();
  assert.equal([...b.gifts.values()][0]!.phone, '380679551952');
  assert.match(b.alerts.at(-1)!, /залишив номер/);
  assert.deepEqual(b.meta, []);
});

test('сайт (не табло): один додатковий показ поза розкладом, візити табло не рахує; ще не бачив — це перший показ із повідомленням', async () => {
  const clock = { now: T0 };
  const a = await app(clock);
  const site = async () => (await a.post('/transport/passenger-gift', { clientId: THOUSAND, where: 'site' }).expect(200)).body.gift;
  const siteShown = () => a.post('/transport/passenger-gift/shown', { clientId: THOUSAND, where: 'site' }).expect(200);

  // ролик не додивився й табло не відкривав — на сайті звичайний перший показ, власник дізнається
  assert.equal((await site()).offer, 'first');
  await siteShown();
  await a.post('/transport/passenger-gift/later', { clientId: THOUSAND, where: 'site' }).expect(200);
  await a.flush();
  assert.equal(a.alerts.length, 1);
  let row = [...a.gifts.values()][0]!;
  assert.equal(row.offers, 1);
  assert.equal(row.siteOfferAt, null);
  assert.equal(row.visits, 0); // табло ще не відкривав

  // через годину знову сайт — додатковий показ (раз); візит табло не рахується
  clock.now = at(60);
  assert.equal((await site()).offer, 'again');
  await siteShown();
  await a.post('/transport/passenger-gift/later', { clientId: THOUSAND, where: 'site' }).expect(200);
  await a.flush();
  row = [...a.gifts.values()][0]!;
  assert.equal(row.offers, 1);
  assert.equal(row.visits, 0);
  assert.deepEqual(row.siteOfferAt, at(60));
  assert.equal(a.alerts.length, 1);
  assert.deepEqual(a.events.slice(-2).map((e) => [e.kind, e.detail.where]), [['gift_offer', 'site'], ['gift_later', 'site']]);

  // одразу після показу на сайті табло не повторює його
  clock.now = at(70);
  assert.equal((await a.check()).offer, null);
  // більше на сайті — ніколи; табло йде своїм розкладом
  clock.now = at(24 * 60);
  assert.equal((await site()).offer, null);
  assert.equal((await a.check()).offer, 'again');
});
