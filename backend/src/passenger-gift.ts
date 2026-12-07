/**
 * Подарунок пасажирові з наклейок із круглим номером (Docs/stop-stickers.md, «Подарунок тисячному»). Пасажир № 1000
 * свого міста бачить ролик «Тисяча крапок», а після нього — сторінку подарунка: 250 ₴ на мобільний (10 поїздок) і,
 * якщо захоче, зустріч, на якій передамо ще подарунок. Хто натиснув «Спершу розклад» (чи просто пішов), тому
 * пропозицію показуємо ще на кожному з двох наступних візитів, потім через візит ще двічі (`GIFT_REOFFER_GAPS`) — і
 * більше не нагадуємо: людина може бути рідкою, хай хоч раз іще прочитає. Візит — це відкриття табло зупинки (зі
 * скану чи ні) з перервою ≥ 30 хв. Окремо від цього розкладу — один додатковий показ, коли людина просто відкрила
 * сайт, не табло (`where: 'site'`, `siteGiftDecision`).
 *
 * Хто цей пасажир — вирішує лише сервер: номер рахується з StickerPerson (`passengerNumber`), браузер тільки питає
 * («я — № 1000?»). Стан — у таблиці PassengerGift (рядок на пасажира, не видаляється), події — у базі людей
 * (`gift_offer`, `gift_later`, `gift_phone`); номер, який дала людина, стає її номером там (`linkPhone`). Власнику в
 * адмін-чат бота: коли пасажир уперше побачив пропозицію і коли дав номер.
 *
 * Показ рахується, коли сторінка справді зʼявилась (`showGift` — браузер підтверджує), а не коли сервер відповів
 * «показати»: відповідь, що загубилась у слабкій мережі, пропозицію не витрачає. «Відклав» і «дав номер» теж
 * означають «бачив». Кожен запис іде так, щоб повтор після збою довів справу до кінця: спершу подія бази людей
 * (її id сталий, дубль пропускається), наприкінці — рядок подарунка.
 *
 * Номер пасажира — це порядок анонімних id браузера, і новий id може надіслати хто завгодно, тож номер можна
 * «накрутити». Сервер цього не забороняє (людей від скрипта він не відрізнить), але каже власникові, що бачить:
 * за скільки зʼявились останні новенькі перед цим пасажиром і скільки з них — один скан без повернень (`giftCrowd`).
 * Поповнює власник сам — рішення за ним.
 */
import type { PrismaClient } from '@prisma/client';
import { linkPhone, peoplePhone, recordPeopleEvents, type Identity } from './people/store';
import { SITES } from './site-domains';
import { passengerNumber, type StickerPersonRow } from './sticker-people';

/** Круглі номери з подарунком, за містом (TripPoint.code). Інше місто — додати сюди номер */
export const GIFT_NUMBERS: Readonly<Record<string, readonly number[]>> = { Malyn: [1000], Korosten: [1000] };
/** Сума поповнення і скільки це поїздок — у тексті сторінки (frontend gift/passengerGift.ts) і в сповіщенні */
export const GIFT_UAH = 250;
export const GIFT_RIDES = 10;
/** Перерва між візитами на табло, як у поверненнях з наклейок (stickerReturn.ts) */
export const GIFT_VISIT_GAP_MS = 30 * 60 * 1000;
/**
 * Через скільки візитів після n-го показу (індекс n − 1) показати знову: після першого й другого — на наступному
 * візиті, після третього й четвертого — через візит. Після останнього — більше ніколи
 */
export const GIFT_REOFFER_GAPS: readonly number[] = [1, 1, 2, 2];
/** Скільки всього разів показуємо пропозицію: після ролика, двічі поспіль і двічі через візит */
export const GIFT_MAX_OFFERS = GIFT_REOFFER_GAPS.length + 1;
/** Скільки новеньких перед пасажиром дивимось, щоб помітити накрутку номера */
export const GIFT_CROWD_SAMPLE = 20;
/** Стільки новеньких швидше, ніж за цей час, — не схоже на людей із зупинок (звичайно це близько доби) */
export const GIFT_CROWD_MIN_MS = 2 * 60 * 60 * 1000;

export type GiftOffer = 'first' | 'again';

export type PassengerGiftRow = {
  cityCode: string;
  number: number;
  clientId: string;
  createdAt: Date;
  visits: number;
  lastVisitAt: Date;
  offers: number;
  lastOfferVisit: number | null;
  lastOfferAt: Date | null;
  declines: number;
  declinedAt: Date | null;
  phone: string | null;
  phoneAt: Date | null;
  wantsMeeting: boolean | null;
  siteOfferAt: Date | null;
};

/** Де людина побачить пропозицію: на табло зупинки (розклад візитів) чи деінде на сайті (один додатковий показ) */
export type GiftWhere = 'board' | 'site';
export const parseGiftWhere = (v: unknown): GiftWhere => (v === 'site' ? 'site' : 'board');

/** Відповідь табло: пропозиція зараз (null — не показувати) і чи номер уже дали */
export type GiftState = { number: number; offer: GiftOffer | null; claimed: boolean; uah: number; rides: number };

type Db = PrismaClient;

export const isGiftNumber = (cityCode: string, number: number) => (GIFT_NUMBERS[cityCode] ?? []).includes(number);

const key = (cityCode: string, clientId: string) => ({ cityCode_clientId: { cityCode, clientId } });
const web = (clientId: string): Identity => ({ source: 'web', externalId: clientId });
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/** Візит на табло: новий, якщо від попереднього минуло ≥ 30 хв (чиста функція) */
export function giftVisit(row: Pick<PassengerGiftRow, 'visits' | 'lastVisitAt'>, now: Date): { visits: number; lastVisitAt: Date } {
  const fresh = now.getTime() - row.lastVisitAt.getTime() >= GIFT_VISIT_GAP_MS;
  return { visits: row.visits + (fresh ? 1 : 0), lastVisitAt: now };
}

/**
 * Що показати на цьому візиті (чиста функція; `row.visits` — уже з цим візитом):
 * - номер дали — нічого;
 * - ще не показували — `first`;
 * - показали на цьому ж візиті, а людина не відповіла (перезавантажила сторінку) — те саме ще раз, без нового показу;
 * - показали менше `GIFT_MAX_OFFERS` разів і від останнього показу минуло стільки візитів, скільки каже
 *   `GIFT_REOFFER_GAPS` (1, 1, 2, 2) — `again`;
 * `isNew` — це новий показ (його рахуємо й пишемо в базу людей).
 */
export function giftDecision(
  row: Pick<PassengerGiftRow, 'visits' | 'offers' | 'lastOfferVisit' | 'lastOfferAt' | 'declinedAt' | 'phone'>,
): { offer: GiftOffer; isNew: boolean } | null {
  if (row.phone) return null;
  if (row.offers === 0 || row.lastOfferVisit == null) return { offer: 'first', isNew: true };
  const kind: GiftOffer = row.offers > 1 ? 'again' : 'first';
  const answered = row.declinedAt != null && row.lastOfferAt != null && row.declinedAt >= row.lastOfferAt;
  if (row.visits === row.lastOfferVisit) return answered ? null : { offer: kind, isNew: false };
  const gap = GIFT_REOFFER_GAPS[row.offers - 1];
  if (gap != null && row.visits >= row.lastOfferVisit + gap) return { offer: 'again', isNew: true };
  return null;
}

/**
 * Показ поза табло — людина відкрила будь-яку іншу сторінку сайту (чиста функція; візитів табло не рахує):
 * - номер дали — нічого;
 * - пропозицію ще не показували ніде — звичайний перший показ (`giftDecision`, рахується в `offers`);
 * - інакше — один додатковий показ `again`, поза розкладом табло: не на тому самому візиті, що показ на табло
 *   (≥ 30 хв після нього); перезавантаження до відповіді — той самий показ ще раз, без нового.
 */
export function siteGiftDecision(
  row: Pick<PassengerGiftRow, 'visits' | 'offers' | 'lastOfferVisit' | 'lastOfferAt' | 'declinedAt' | 'phone' | 'siteOfferAt'>,
  now: Date,
): { offer: GiftOffer; isNew: boolean } | null {
  if (row.phone) return null;
  if (row.offers === 0 || row.lastOfferVisit == null) return giftDecision(row);
  if (row.siteOfferAt) {
    const answered = row.declinedAt != null && row.declinedAt >= row.siteOfferAt;
    return !answered && now.getTime() - row.siteOfferAt.getTime() < GIFT_VISIT_GAP_MS ? { offer: 'again', isNew: false } : null;
  }
  if (row.lastOfferAt && now.getTime() - row.lastOfferAt.getTime() < GIFT_VISIT_GAP_MS) return null;
  return { offer: 'again', isNew: true };
}

/**
 * Рядок подарунка цього браузера: є — повертаємо; нема — створюємо, якщо браузер справді пасажир із круглим номером
 * (StickerPerson міста). Не той пасажир (або не з наклейок) — null.
 */
async function giftRow(db: Db, cityCode: string, clientId: string, now: Date): Promise<{ row: PassengerGiftRow; created: boolean } | null> {
  if (!GIFT_NUMBERS[cityCode]?.length) return null;
  const known = (await db.passengerGift.findUnique({ where: key(cityCode, clientId) })) as PassengerGiftRow | null;
  if (known) return { row: known, created: false };
  const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode, clientId } } })) as StickerPersonRow | null;
  if (!person) return null;
  const number = await passengerNumber(db, cityCode, person.id);
  if (!isGiftNumber(cityCode, number)) return null;
  try {
    const row = (await db.passengerGift.create({ data: { cityCode, number, clientId, lastVisitAt: now, visits: 0 } })) as PassengerGiftRow;
    return { row, created: true };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const again = (await db.passengerGift.findUnique({ where: key(cityCode, clientId) })) as PassengerGiftRow | null;
    return again ? { row: again, created: false } : null;
  }
}

const offerKind = (row: Pick<PassengerGiftRow, 'offers'>): GiftOffer => (row.offers > 1 ? 'again' : 'first');

/**
 * Візит на табло пасажира з круглим номером: рахує візит і каже, чи показати пропозицію; інший браузер — null.
 * Показ тут не рахується — його підтверджує сторінка (`showGift`), тож до підтвердження відповідь та сама.
 * `where: 'site'` — людина відкрила не табло: візит не рахується, рішення — `siteGiftDecision`.
 */
export async function checkGift(
  db: Db,
  input: { cityCode: string; clientId: string; where?: GiftWhere },
  now = new Date(),
): Promise<{ state: GiftState; row: PassengerGiftRow } | null> {
  const found = await giftRow(db, input.cityCode, input.clientId, now);
  if (!found) return null;
  const { row: prev, created } = found;
  if (input.where === 'site') {
    const offer = siteGiftDecision(prev, now)?.offer ?? null;
    return { state: { number: prev.number, offer, claimed: !!prev.phone, uah: GIFT_UAH, rides: GIFT_RIDES }, row: prev };
  }
  // перший візит — щойно створений рядок (visits 0 → 1)
  const visit = created ? { visits: 1, lastVisitAt: now } : giftVisit(prev, now);
  const row = (await db.passengerGift.update({ where: key(input.cityCode, input.clientId), data: visit })) as PassengerGiftRow;
  // щойно бачив пропозицію на сайті (той самий візит) — на табло не повторюємо одразу
  const justOnSite = !!row.siteOfferAt && now.getTime() - row.siteOfferAt.getTime() < GIFT_VISIT_GAP_MS;
  const decision = justOnSite ? null : giftDecision(row);
  return {
    state: { number: row.number, offer: decision?.offer ?? null, claimed: !!row.phone, uah: GIFT_UAH, rides: GIFT_RIDES },
    row,
  };
}

/**
 * Зарахувати показ, якщо на цьому візиті він новий. Подія бази людей — перша (дубль пропускається), рядок — умовним
 * записом за старим `offers`: із двох одночасних запитів (дві вкладки) показ зараховує один, другий отримує
 * `counted: false`.
 */
async function countOffer(db: Db, row: PassengerGiftRow, now: Date): Promise<{ row: PassengerGiftRow; counted: boolean }> {
  const decision = giftDecision(row);
  if (!decision?.isNew) return { row, counted: false };
  const offers = row.offers + 1;
  await recordPeopleEvents(db, [
    {
      identity: web(row.clientId),
      source: 'web',
      kind: 'gift_offer',
      externalEventId: `gift_offer:${row.cityCode}:${row.number}:${offers}`,
      occurredAt: now,
      cityCode: row.cityCode,
      detail: { passenger: row.number, offer: decision.offer, visit: row.visits },
    },
  ]);
  const { count } = await db.passengerGift.updateMany({
    where: { cityCode: row.cityCode, clientId: row.clientId, offers: row.offers },
    data: { offers, lastOfferVisit: row.visits, lastOfferAt: now },
  });
  if (count === 0) {
    const current = (await db.passengerGift.findUnique({ where: key(row.cityCode, row.clientId) })) as PassengerGiftRow | null;
    return { row: current ?? row, counted: false };
  }
  return { row: { ...row, offers, lastOfferVisit: row.visits, lastOfferAt: now }, counted: true };
}

/**
 * Показ поза табло. Ще не бачив пропозицію ніде — це звичайний перший показ (`countOffer`); інакше — додатковий:
 * подія бази людей зі сталим id і `siteOfferAt` умовним записом (дві вкладки — один показ). `regular` — показ
 * зараховано в `offers`.
 */
async function countSiteOffer(db: Db, row: PassengerGiftRow, now: Date): Promise<{ row: PassengerGiftRow; counted: boolean; regular: boolean }> {
  const decision = siteGiftDecision(row, now);
  if (!decision?.isNew) return { row, counted: false, regular: false };
  if (row.offers === 0 || row.lastOfferVisit == null) return { ...(await countOffer(db, row, now)), regular: true };
  await recordPeopleEvents(db, [
    {
      identity: web(row.clientId),
      source: 'web',
      kind: 'gift_offer',
      externalEventId: `gift_offer:${row.cityCode}:${row.number}:site`,
      occurredAt: now,
      cityCode: row.cityCode,
      detail: { passenger: row.number, offer: decision.offer, where: 'site' },
    },
  ]);
  const { count } = await db.passengerGift.updateMany({
    where: { cityCode: row.cityCode, clientId: row.clientId, siteOfferAt: null },
    data: { siteOfferAt: now },
  });
  if (count === 0) {
    const current = (await db.passengerGift.findUnique({ where: key(row.cityCode, row.clientId) })) as PassengerGiftRow | null;
    return { row: current ?? row, counted: false, regular: false };
  }
  return { row: { ...row, siteOfferAt: now }, counted: true, regular: false };
}

/** Зарахувати показ там, де людина його бачить; `firstOffer` — це перший показ узагалі (повідомлення власнику) */
async function countShown(db: Db, row: PassengerGiftRow, where: GiftWhere | undefined, now: Date): Promise<{ row: PassengerGiftRow; firstOffer: boolean }> {
  if (where === 'site') {
    const shown = await countSiteOffer(db, row, now);
    return { row: shown.row, firstOffer: shown.counted && shown.regular && shown.row.offers === 1 };
  }
  const shown = await countOffer(db, row, now);
  return { row: shown.row, firstOffer: shown.counted && shown.row.offers === 1 };
}

/**
 * Сторінка подарунка зʼявилась на екрані. `firstOffer` — це перший показ (повідомлення власнику); повтор на тому
 * самому візиті (перезавантаження) нічого не змінює. Не пасажир із подарунком — null.
 */
export async function showGift(
  db: Db,
  input: { cityCode: string; clientId: string; where?: GiftWhere },
  now = new Date(),
): Promise<{ row: PassengerGiftRow; firstOffer: boolean } | null> {
  const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) })) as PassengerGiftRow | null;
  if (!row) return null;
  return countShown(db, row, input.where, now);
}

/**
 * «Спершу розклад»: людина відклала подарунок; пропозиція повернеться на наступних візитах (`GIFT_REOFFER_GAPS`). Відклав — отже бачив:
 * якщо підтвердження показу не дійшло, показ рахується тут (`firstOffer` — тоді й повідомлення власнику).
 * Не пасажир із подарунком або номер уже є — null.
 */
export async function postponeGift(
  db: Db,
  input: { cityCode: string; clientId: string; where?: GiftWhere },
  now = new Date(),
): Promise<{ row: PassengerGiftRow; firstOffer: boolean } | null> {
  const found = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) })) as PassengerGiftRow | null;
  if (!found || found.phone) return null;
  const shown = await countShown(db, found, input.where, now);
  const row = shown.row;
  const declines = row.declines + 1;
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'gift_later',
      externalEventId: `gift_later:${input.cityCode}:${row.number}:${declines}`,
      occurredAt: now,
      cityCode: input.cityCode,
      detail: { passenger: row.number, offer: offerKind(row), ...(input.where === 'site' ? { where: 'site' } : {}) },
    },
  ]);
  const next = (await db.passengerGift.update({
    where: key(input.cityCode, input.clientId),
    data: { declines, declinedAt: now },
  })) as PassengerGiftRow;
  return { row: next, firstOffer: shown.firstOffer };
}

export type GiftClaim = { clientId: string; phone: string; meet: boolean };

/** Тіло `POST /transport/passenger-gift/phone`: `{ clientId, phone, meet?, consent: true }`; інше — null (400) */
/**
 * Текст згоди під полем номера на сторінці подарунка (PassengerGiftSheet.tsx): номер — для подарунка й наших акцій,
 * зокрема в рекламі. Іде в подію `gift_phone`; новий текст — нова версія. До `gift-2026-12` текст обіцяв «лише для
 * подарунка».
 */
export const GIFT_CONSENT_VERSION = 'gift-2026-12';

/** Id події «дав номер для подарунка» для Meta: один на збережений номер; ні id браузера, ні номера в ньому нема */
export const giftPhoneMetaEventId = (row: Pick<PassengerGiftRow, 'cityCode' | 'number' | 'phoneAt'>) =>
  `gift_phone:${row.cityCode}:${row.number}:${row.phoneAt ? row.phoneAt.getTime() : 0}`;

export function parseGiftClaim(body: unknown): GiftClaim | null {
  const b = (body ?? {}) as { clientId?: unknown; phone?: unknown; meet?: unknown; consent?: unknown };
  const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.clientId.trim()) ? b.clientId.trim() : null;
  const phone = peoplePhone(b.phone);
  if (!clientId || !phone || b.consent !== true) return null;
  return { clientId, phone, meet: b.meet === true };
}

/**
 * Людина дала номер для подарунка. `changed: false` — той самий номер і та сама відповідь про зустріч уже збережені
 * (повтор форми): сповіщати вдруге не треба. Не пасажир із подарунком — null. `linked: false` — номер заблоковано
 * (архів): у базу людей і в Meta він не йде, для подарунка лишається.
 *
 * Номер у рядок подарунка пишеться останнім: якщо база людей не відповіла, запит падає, рядок лишається без номера,
 * і повтор форми проходить увесь шлях знову — з повідомленням власнику. Навпаки (спершу рядок) повтор виглядав би
 * як «уже збережено», і власник про номер не дізнався б.
 */
export async function claimGift(
  db: Db,
  input: GiftClaim & { cityCode: string },
  now = new Date(),
): Promise<{ row: PassengerGiftRow; changed: boolean; previousPhone: string | null; linked: boolean } | null> {
  const found = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) })) as PassengerGiftRow | null;
  if (!found) return null;
  if (found.phone === input.phone && found.wantsMeeting === input.meet) return { row: found, changed: false, previousPhone: found.phone, linked: false };
  // дав номер — отже сторінку бачив (підтвердження показу могло не дійти)
  const row = (await countOffer(db, found, now)).row;
  // номер — номер цієї людини в базі людей; заблокований (архів) туди не йде, але для подарунка лишається тут
  const linked = (await linkPhone(db, web(input.clientId), input.phone)) !== null;
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'gift_phone',
      // сталий для повтору після збою: час попереднього збереження номера (0 — номера ще не було) і відповідь про зустріч
      externalEventId: `gift_phone:${input.cityCode}:${row.number}:${row.phoneAt ? row.phoneAt.getTime() : 0}:${input.meet ? 1 : 0}`,
      occurredAt: now,
      cityCode: input.cityCode,
      detail: { passenger: row.number, meet: input.meet, offer: offerKind(row), consent: GIFT_CONSENT_VERSION },
    },
  ]);
  const next = (await db.passengerGift.update({
    where: key(input.cityCode, input.clientId),
    data: { phone: input.phone, phoneAt: now, wantsMeeting: input.meet },
  })) as PassengerGiftRow;
  return { row: next, changed: true, previousPhone: found.phone, linked };
}

// ---- Сповіщення власнику (адмін-чат бота, HTML)

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cityName = (cityCode: string) => Object.values(SITES).find((s) => s.cityCode === cityCode)?.cityNameUk ?? cityCode;

/** 380671234567 → +380 67 123 45 67 */
export function phoneDisplay(phone: string): string {
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${phone}`;
}

const KYIV_DATE = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long' });

type CrowdPerson = Pick<StickerPersonRow, 'firstAt' | 'scans' | 'returns' | 'teaserAt'>;

/**
 * Новенькі перед пасажиром із подарунком (чиста функція): за скільки вони зʼявились і скільки з них «порожні» —
 * один скан, без повернень і без досмотреного ролика. `suspicious` — повна вибірка швидше, ніж за `GIFT_CROWD_MIN_MS`:
 * так номер накручують скриптом, люди із зупинок приходять разів у десять повільніше.
 */
export function giftCrowd(firstAt: Date, before: readonly CrowdPerson[]): { count: number; spanMs: number; bare: number; suspicious: boolean } {
  const count = before.length;
  const oldest = before.reduce((m, p) => (p.firstAt < m ? p.firstAt : m), firstAt);
  const spanMs = Math.max(0, firstAt.getTime() - oldest.getTime());
  const bare = before.filter((p) => p.scans <= 1 && p.returns === 0 && !p.teaserAt).length;
  return { count, spanMs, bare, suspicious: count >= GIFT_CROWD_SAMPLE && spanMs < GIFT_CROWD_MIN_MS };
}

/** 754 000 мс → «12 хв»; 11 400 000 → «3 год 10 хв»; понад дві доби — «5 діб» */
export function spanText(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} хв`;
  const hours = Math.floor(min / 60);
  if (hours >= 48) return `${Math.round(hours / 24)} діб`;
  return min % 60 ? `${hours} год ${min % 60} хв` : `${hours} год`;
}

/**
 * Що відомо про пасажира з наклейок — для сповіщення: перша зупинка, скільки сканів, і хто зʼявився перед ним
 * (із попередженням, коли це схоже на накрутку номера)
 */
async function passengerLines(db: Db, row: PassengerGiftRow): Promise<string[]> {
  const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode: row.cityCode, clientId: row.clientId } } })) as StickerPersonRow | null;
  if (!person) return [];
  const stop = await db.transportStop.findUnique({ where: { cityCode_id: { cityCode: row.cityCode, id: person.firstStopId } }, select: { name: true } });
  const where = stop?.name ? `«${esc(stop.name)}»` : esc(person.firstStopId);
  const lines = [`Перша наклейка: ${where}, ${KYIV_DATE.format(person.firstAt)} · сканів ${person.scans}, зупинок ${person.stopIds.length}`];
  const before = (await db.stickerPerson.findMany({
    where: { cityCode: row.cityCode, id: { lt: person.id } },
    orderBy: { id: 'desc' },
    take: GIFT_CROWD_SAMPLE,
    select: { firstAt: true, scans: true, returns: true, teaserAt: true },
  })) as CrowdPerson[];
  if (!before.length) return lines;
  const crowd = giftCrowd(person.firstAt, before);
  lines.push(`Перед ним: останні ${crowd.count} нових пасажирів зʼявились за ${spanText(crowd.spanMs)}; з них ${crowd.bare} — один скан, без повернень і ролика`);
  if (crowd.suspicious) {
    lines.push(`⚠️ <b>Схоже на накрутку номера</b>: ${crowd.count} нових «пасажирів» за ${spanText(crowd.spanMs)}. Перевірте, перш ніж поповнювати.`);
  }
  return lines;
}

/**
 * Пасажир із подарунком уперше побачив пропозицію. `watched` — чи досмотрів він ролик «Тисяча крапок» (каже браузер;
 * ролика могло не бути — табло відкрили не з наклейки, або він не завантажився); не сказано — про ролик мовчимо.
 */
export async function giftOfferAlertHtml(db: Db, row: PassengerGiftRow, watched?: boolean): Promise<string> {
  const video = watched === true ? 'Подивився ролик «Тисяча крапок». ' : watched === false ? 'Ролик «Тисяча крапок» не додивився. ' : '';
  const lines = [
    `🎉 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) — бачить сторінку подарунка</b>`,
    `${video}Пропозиція: ${GIFT_UAH} ₴ на мобільний і зустріч.`,
    ...(await passengerLines(db, row)),
    'Коли дасть номер — напишу сюди.',
  ];
  return lines.filter(Boolean).join('\n');
}

/** Пасажир дав номер для подарунка */
export async function giftPhoneAlertHtml(db: Db, row: PassengerGiftRow, previousPhone: string | null): Promise<string> {
  const phone = row.phone ? phoneDisplay(row.phone) : '—';
  const lines = [
    `🎁 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) залишив номер</b>`,
    `Телефон: <code>${esc(phone)}</code>${previousPhone && previousPhone !== row.phone ? ` (замість ${esc(phoneDisplay(previousPhone))})` : ''}`,
    `Поповнити: <b>${GIFT_UAH} ₴</b> (${GIFT_RIDES} поїздок)`,
    row.wantsMeeting ? '🤝 <b>Хоче зустрітися</b> — передати подарунок' : 'Зустріч: поки не хоче',
    row.offers > 1 ? `Дав номер з повторної пропозиції (візит ${row.visits}, відкладав ${row.declines} р.)` : 'Дав номер одразу після першої пропозиції',
    ...(await passengerLines(db, row)),
  ];
  return lines.filter(Boolean).join('\n');
}
