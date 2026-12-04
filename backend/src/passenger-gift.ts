/**
 * Подарунок пасажирові з наклейок із круглим номером (Docs/stop-stickers.md, «Подарунок тисячному»). Пасажир № 1000
 * свого міста бачить ролик «Тисяча крапок», а після нього — сторінку подарунка: 250 ₴ на мобільний (10 поїздок) і,
 * якщо захоче, зустріч, на якій передамо ще подарунок. Хто натиснув «Спершу розклад» (чи просто пішов), тому
 * пропозицію показуємо ще раз на третьому візиті після показу — і більше не нагадуємо.
 *
 * Хто цей пасажир — вирішує лише сервер: номер рахується з StickerPerson (`passengerNumber`), браузер тільки питає
 * («я — № 1000?»). Стан — у таблиці PassengerGift (рядок на пасажира, не видаляється), події — у базі людей
 * (`gift_offer`, `gift_later`, `gift_phone`); номер, який дала людина, стає її номером там (`linkPhone`). Власнику в
 * адмін-чат бота: коли пасажир уперше побачив пропозицію і коли дав номер.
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
/** На якому візиті після показу пропозицію показати знову */
export const GIFT_REOFFER_AFTER_VISITS = 3;
/** Скільки всього разів показуємо пропозицію: після ролика і ще раз */
export const GIFT_MAX_OFFERS = 2;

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
};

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
 * - показали менше `GIFT_MAX_OFFERS` разів і це третій візит після показу — `again`;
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
  if (row.offers < GIFT_MAX_OFFERS && row.visits >= row.lastOfferVisit + GIFT_REOFFER_AFTER_VISITS) return { offer: 'again', isNew: true };
  return null;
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

/** Візит на табло пасажира з круглим номером: рахує візит і каже, чи показати пропозицію; інший браузер — null */
export async function checkGift(
  db: Db,
  input: { cityCode: string; clientId: string },
  now = new Date(),
): Promise<{ state: GiftState; row: PassengerGiftRow; firstOffer: boolean } | null> {
  const found = await giftRow(db, input.cityCode, input.clientId, now);
  if (!found) return null;
  const { row: prev, created } = found;
  // перший візит — щойно створений рядок (visits 0 → 1)
  const visit = created ? { visits: 1, lastVisitAt: now } : giftVisit(prev, now);
  const decision = giftDecision({ ...prev, ...visit });
  const data = decision?.isNew
    ? { ...visit, offers: prev.offers + 1, lastOfferVisit: visit.visits, lastOfferAt: now }
    : visit;
  const row = (await db.passengerGift.update({ where: key(input.cityCode, input.clientId), data })) as PassengerGiftRow;
  if (decision?.isNew) {
    await recordPeopleEvents(db, [
      {
        identity: web(input.clientId),
        source: 'web',
        kind: 'gift_offer',
        externalEventId: `gift_offer:${input.cityCode}:${row.number}:${row.offers}`,
        occurredAt: now,
        cityCode: input.cityCode,
        detail: { passenger: row.number, offer: decision.offer, visit: row.visits },
      },
    ]);
  }
  return {
    state: { number: row.number, offer: decision?.offer ?? null, claimed: !!row.phone, uah: GIFT_UAH, rides: GIFT_RIDES },
    row,
    firstOffer: !!decision?.isNew && row.offers === 1,
  };
}

/** «Спершу розклад»: людина відклала подарунок; пропозиція повернеться на третьому візиті */
export async function postponeGift(db: Db, input: { cityCode: string; clientId: string }, now = new Date()): Promise<boolean> {
  const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) })) as PassengerGiftRow | null;
  if (!row || row.phone) return false;
  const next = (await db.passengerGift.update({
    where: key(input.cityCode, input.clientId),
    data: { declines: row.declines + 1, declinedAt: now },
  })) as PassengerGiftRow;
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'gift_later',
      externalEventId: `gift_later:${input.cityCode}:${row.number}:${next.declines}`,
      occurredAt: now,
      cityCode: input.cityCode,
      detail: { passenger: row.number, offer: row.offers > 1 ? 'again' : 'first' },
    },
  ]);
  return true;
}

export type GiftClaim = { clientId: string; phone: string; meet: boolean };

/** Тіло `POST /transport/passenger-gift/phone`: `{ clientId, phone, meet?, consent: true }`; інше — null (400) */
export function parseGiftClaim(body: unknown): GiftClaim | null {
  const b = (body ?? {}) as { clientId?: unknown; phone?: unknown; meet?: unknown; consent?: unknown };
  const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.clientId.trim()) ? b.clientId.trim() : null;
  const phone = peoplePhone(b.phone);
  if (!clientId || !phone || b.consent !== true) return null;
  return { clientId, phone, meet: b.meet === true };
}

/**
 * Людина дала номер для подарунка. `changed: false` — той самий номер і та сама відповідь про зустріч уже збережені
 * (повтор форми): сповіщати вдруге не треба. Не пасажир із подарунком — null.
 */
export async function claimGift(
  db: Db,
  input: GiftClaim & { cityCode: string },
  now = new Date(),
): Promise<{ row: PassengerGiftRow; changed: boolean; previousPhone: string | null } | null> {
  const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) })) as PassengerGiftRow | null;
  if (!row) return null;
  if (row.phone === input.phone && row.wantsMeeting === input.meet) return { row, changed: false, previousPhone: row.phone };
  const next = (await db.passengerGift.update({
    where: key(input.cityCode, input.clientId),
    data: { phone: input.phone, phoneAt: now, wantsMeeting: input.meet },
  })) as PassengerGiftRow;
  // номер — номер цієї людини в базі людей; заблокований (архів) туди не йде, але для подарунка лишається тут
  await linkPhone(db, web(input.clientId), input.phone);
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'gift_phone',
      externalEventId: `gift_phone:${input.cityCode}:${row.number}:${now.getTime()}`,
      occurredAt: now,
      cityCode: input.cityCode,
      detail: { passenger: row.number, meet: input.meet, offer: row.offers > 1 ? 'again' : 'first' },
    },
  ]);
  return { row: next, changed: true, previousPhone: row.phone };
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

/** Що відомо про пасажира з наклейок — для сповіщення: перша зупинка й скільки сканів */
async function passengerLine(db: Db, row: PassengerGiftRow): Promise<string> {
  const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode: row.cityCode, clientId: row.clientId } } })) as StickerPersonRow | null;
  if (!person) return '';
  const stop = await db.transportStop.findUnique({ where: { cityCode_id: { cityCode: row.cityCode, id: person.firstStopId } }, select: { name: true } });
  const where = stop?.name ? `«${esc(stop.name)}»` : esc(person.firstStopId);
  return `Перша наклейка: ${where}, ${KYIV_DATE.format(person.firstAt)} · сканів ${person.scans}, зупинок ${person.stopIds.length}`;
}

/** Пасажир із подарунком уперше побачив пропозицію */
export async function giftOfferAlertHtml(db: Db, row: PassengerGiftRow): Promise<string> {
  const lines = [
    `🎉 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) — щойно на табло</b>`,
    `Подивився ролик «Тисяча крапок» і бачить пропозицію: ${GIFT_UAH} ₴ на мобільний і зустріч.`,
    await passengerLine(db, row),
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
    row.offers > 1 ? `Дав номер з повторної пропозиції (візит ${row.visits}, відкладав ${row.declines} р.)` : 'Дав номер одразу після ролика',
    await passengerLine(db, row),
  ];
  return lines.filter(Boolean).join('\n');
}
