/**
 * Номер телефону від відвідувача сайту (Docs/people.md, «Номер із сайту»): анонімний id браузера стає людиною з
 * номером у двох випадках —
 * - слот акцій на табло зупинки: людина сама лишає номер і погоджується на повідомлення про акції й нові функції
 *   (`POST /people/phone`, подія `phone_left` зі згодою `PHONE_CONSENT_VERSION`). Та сама форма з тим самим текстом
 *   згоди стоїть першим кроком екрана «Маячка» (`from: 'ride'`) — поїздки поки лише для тих, хто лишив номер;
 * - бронювання маршрутки на сайті: номер із форми бронювання привʼязується до браузера, з якого бронювали
 *   (`linkBookingVisitor` з `POST /bookings`, подія `booking`).
 * Заблокований номер (архів Person) не зберігається ніде. Номер ніхто не перевіряє кодом — це номер, який людина
 * назвала сама.
 */
import type { PrismaClient } from '@prisma/client';
import { linkPhone, peoplePhone, recordPeopleEvents, type Identity } from './store';

/** Версія тексту згоди під полем номера на табло; новий текст — нова версія */
export const PHONE_CONSENT_VERSION = 'promo-2026-12';

const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const STOP_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Анонімний id браузера сайту (visitorId.ts); інше — null */
export function siteClientId(v: unknown): string | null {
  return typeof v === 'string' && CLIENT_ID_RE.test(v.trim()) ? v.trim() : null;
}

/** Де лишили номер: слот акцій на табло чи екран «Маячка», який попросив номер, щоб почати поїздку */
export type PhoneLeftFrom = 'board' | 'ride';
export type PhoneLeft = { clientId: string; phone: string; stopId: string | null; from: PhoneLeftFrom };

/**
 * Тіло `POST /people/phone`: `{ clientId, phone, consent: true, stopId?, from? }`. Без згоди, без id браузера чи з номером
 * не українського формату — null (400).
 */
export function parsePhoneLeft(body: unknown): PhoneLeft | null {
  const b = (body ?? {}) as { clientId?: unknown; phone?: unknown; consent?: unknown; stopId?: unknown; from?: unknown };
  const clientId = siteClientId(b.clientId);
  const phone = peoplePhone(b.phone);
  if (!clientId || !phone || b.consent !== true) return null;
  const stopId = typeof b.stopId === 'string' && STOP_RE.test(b.stopId) ? b.stopId : null;
  return { clientId, phone, stopId, from: b.from === 'ride' ? 'ride' : 'board' };
}

/**
 * Обмежувач спроб у памʼяті процесу: не більше `limit` за `windowMs` на ключ. Захист форми номера від перебору —
 * не безпекова межа (контейнерів може бути кілька, памʼять у кожного своя).
 */
export function createAttemptLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    /** true — спробу зараховано й вона в межах; false — межу вичерпано */
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      // памʼять не росте безмежно: старі ключі прибираємо, коли їх стає багато
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((at) => t - at < windowMs)) hits.delete(k);
      return true;
    },
  };
}

const web = (clientId: string): Identity => ({ source: 'web', externalId: clientId });
const KYIV_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Id події «лишив номер»: одна на браузер за київську добу. `browser` — id браузера сайту (база людей) або його хеш
 * (Meta, people/meta-capi.ts: сам id браузера туди не йде, і в id події теж).
 */
export const phoneLeftEventId = (browser: string, now = new Date()) => `phone_left:${browser}:${KYIV_DAY.format(now)}`;

/**
 * Людина лишила номер у слоті акцій на табло чи на екрані «Маячка»: номер → Person і ідентифікатор `phone` цієї людини, в історії — подія
 * `phone_left` (одна на браузер за київську добу) зі згодою. Повертає id людини або null, коли номер заблоковано
 * (тоді не збережено нічого).
 */
export async function leaveSitePhone(db: PrismaClient, input: PhoneLeft & { cityCode: string }, now = new Date()): Promise<number | null> {
  const visitorId = await linkPhone(db, web(input.clientId), input.phone);
  if (visitorId === null) return null;
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'phone_left',
      externalEventId: phoneLeftEventId(input.clientId, now),
      occurredAt: now,
      cityCode: input.cityCode,
      ...(input.stopId ? { placeType: 'stop' as const, placeId: input.stopId } : {}),
      detail: { from: input.from, consent: PHONE_CONSENT_VERSION },
    },
  ]);
  return visitorId;
}

export type BookingForPeople = { id: number; route: string; date: Date; departureTime: string; seats: number; createdAt: Date };

/**
 * Бронювання маршрутки з сайту: номер із форми привʼязується до браузера, з якого бронювали, в історії людини —
 * подія `booking` (рейс, дата, час, місць). Викликається після створення бронювання й ніколи його не ламає: помилку
 * ловить той, хто викликав. Повертає id людини або null (номер не той чи заблокований).
 */
export async function linkBookingVisitor(
  db: PrismaClient,
  input: { clientId: string; phone: unknown; name?: string | null; booking: BookingForPeople },
): Promise<number | null> {
  const visitorId = await linkPhone(db, web(input.clientId), input.phone, input.name);
  if (visitorId === null) return null;
  const b = input.booking;
  await recordPeopleEvents(db, [
    {
      identity: web(input.clientId),
      source: 'web',
      kind: 'booking',
      externalEventId: `booking:${b.id}`,
      occurredAt: b.createdAt,
      detail: { trip: b.route, date: b.date.toISOString().slice(0, 10), time: b.departureTime, seats: b.seats },
    },
  ]);
  return visitorId;
}
