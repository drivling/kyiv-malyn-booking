/**
 * Приймання подій людей від інших сервісів (Docs/people.md): POST /people/events. Зараз пише LiveShop (QR-меню кафе,
 * замовлення гостей, магазини). Тіло підписане спільним секретом PEOPLE_INGEST_SECRET (однаковий в обох проєктах
 * Railway):
 *
 *   X-People-Timestamp: <unix-секунди>
 *   X-People-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<сире тіло>")>
 *
 * Підпис старший за 5 хвилин відхиляється. Тіло — `{ events: [...] }`, до 200 подій (формат — parsePeopleBatch; погані події пропускаються).
 */
import crypto from 'node:crypto';
import { peoplePhone, type Identity, type PeopleEventInput } from './store';

export const MAX_BATCH = 200;
export const SIGNATURE_TTL_SEC = 300;

export function peopleSignature(secret: string, timestamp: string, rawBody: string | Buffer): string {
  const h = crypto.createHmac('sha256', secret);
  h.update(`${timestamp}.`);
  h.update(rawBody);
  return `v1=${h.digest('hex')}`;
}

export function verifyPeopleSignature(
  secret: string,
  headers: { timestamp?: unknown; signature?: unknown },
  rawBody: Buffer | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const ts = typeof headers.timestamp === 'string' ? headers.timestamp : '';
  const sig = typeof headers.signature === 'string' ? headers.signature : '';
  if (!secret || !rawBody || !/^\d{9,11}$/.test(ts) || !sig) return false;
  if (Math.abs(nowSec - Number(ts)) > SIGNATURE_TTL_SEC) return false;
  const want = Buffer.from(peopleSignature(secret, ts, rawBody));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

const ID_RE = /^[A-Za-z0-9_.:-]{6,80}$/;
const KIND_RE = /^[a-z][a-z0-9_]{1,39}$/;
const PLACE_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const CITY_RE = /^[A-Za-z]{2,40}$/;

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Подія з LiveShop після перевірки, плюс склейка й номер, якщо подія їх несе */
export type IngestItem = {
  event: PeopleEventInput;
  /** Анонімний id браузера сайту транспорту, отриманий переходом через malin.kiev.ua (hop) */
  linkWeb: string | null;
  phone: string | null;
  name: string | null;
  /**
   * `User-Agent` браузера покупця на вітрині магазину (`ua` події; лише для Meta, у базу не пишеться). Без нього Meta
   * не бере подію як `website`, тож дії вітрини без `ua` ідуть як `other`
   */
  userAgent?: string | null;
};

/** Скільки знаків `User-Agent` беремо (так само обрізає подія сайту в meta-capi.ts) */
const MAX_USER_AGENT = 512;
/** Лише друковані ASCII-знаки: справжній `User-Agent` інших не має */
const UA_RE = /^[\x20-\x7e]+$/;

function detailOf(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const json = JSON.stringify(v);
  return json.length <= 2000 ? (JSON.parse(json) as Record<string, unknown>) : null;
}

/** Одна подія LiveShop; невалідна — null, формально правильна, але давніша за рік — 'stale' (пропускається) */
export function parseIngestEvent(raw: unknown, now = new Date()): IngestItem | 'stale' | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : null;
  const guestId = typeof r.guestId === 'string' && ID_RE.test(r.guestId) ? r.guestId : null;
  const kind = typeof r.kind === 'string' && KIND_RE.test(r.kind) ? r.kind : null;
  const at = typeof r.at === 'string' ? new Date(r.at) : null;
  if (!id || !guestId || !kind || !at || Number.isNaN(at.getTime())) return null;
  // подія з майбутнього (годинник відправника) — на «зараз»; давніше року — пропускаємо, але це не помилка відправника
  if (at.getTime() < now.getTime() - 366 * 24 * 3600_000) return 'stale';
  const occurredAt = at.getTime() > now.getTime() + 5 * 60_000 ? now : at;
  const place = r.place && typeof r.place === 'object' ? (r.place as Record<string, unknown>) : null;
  const placeId = place && typeof place.id === 'string' && PLACE_RE.test(place.id) ? place.id : null;
  const cityCode = place && typeof place.city === 'string' && CITY_RE.test(place.city) ? place.city : null;
  const ua = typeof r.ua === 'string' ? r.ua.trim().slice(0, MAX_USER_AGENT) : '';
  const linkWeb = typeof r.webId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(r.webId) ? r.webId : null;
  const identity: Identity = { source: 'liveshop', externalId: guestId };
  return {
    event: {
      identity,
      source: 'liveshop',
      kind,
      externalEventId: id,
      occurredAt,
      cityCode,
      ...(placeId ? { placeType: 'store' as const, placeId, placeName: str(place?.name, 120) } : {}),
      detail: detailOf(r.detail),
    },
    linkWeb,
    phone: peoplePhone(r.phone),
    name: str(r.name, 120),
    userAgent: ua && UA_RE.test(ua) ? ua : null,
  };
}

export type PeopleBatch = {
  items: IngestItem[];
  /** Індекси подій пачки, що не пройшли перевірку формату */
  rejected: number[];
  /** Скільки подій давніші за рік і пропущені */
  stale: number;
};

/**
 * Пачка: події, що не пройшли перевірку, пропускаються й повертаються індексами (одна погана подія не блокує решту
 * назавжди). null — тіло не того вигляду, порожня / завелика пачка, або жодна подія не має правильного формату
 * (помилка відправника, його треба показати 400-кою).
 */
export function parsePeopleBatch(body: unknown, now = new Date()): PeopleBatch | null {
  const list = body && typeof body === 'object' ? (body as { events?: unknown }).events : null;
  if (!Array.isArray(list) || !list.length || list.length > MAX_BATCH) return null;
  const items: IngestItem[] = [];
  const rejected: number[] = [];
  let stale = 0;
  list.forEach((e, i) => {
    const r = parseIngestEvent(e, now);
    if (r === 'stale') stale++;
    else if (r) items.push(r);
    else rejected.push(i);
  });
  return items.length || stale ? { items, rejected, stale } : null;
}
