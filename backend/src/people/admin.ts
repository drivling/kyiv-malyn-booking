/**
 * Вкладка «Люди» (/admin/people, Docs/people.md): фільтри по людях єдиної бази, плитки й розподіли першого візиту,
 * картка людини з повною історією, вивантаження аудиторії (хешовані номери) для Google Ads і Meta.
 *
 * Час першого візиту (дата, година, день тижня) рахується за Києвом. Фільтр — рядок запиту (`parsePeopleFilter`),
 * той самий для списку, плиток і вивантаження, тож вивантажується рівно те, що видно у вкладці.
 *
 * Події сайту транспорту несуть лише id зупинки (`st_…`), тож назву зупинки вкладка бере з датасету міста події
 * (`TransportStop` за `cityCode` + id) у момент показу: перейменована зупинка одразу видна під новою назвою, а
 * видалена лишається id-шником. Заклади LiveShop приходять уже з назвою.
 *
 * Номер людини в базі (`v.id`) наскрізний — і заклади, і сайт. Пасажир транспорту має ще свій номер у місті (порядок
 * появи з наклейок, `passengerNumber` у sticker-people.ts): `passengers` у списку й картці, пошук «№1100».
 */
import crypto from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

export type PeopleFilter = {
  /** Була активна за останні N діб (остання подія) */
  activeDays?: number;
  /** Перший візит з / по (київська дата YYYY-MM-DD, включно) */
  firstFrom?: string;
  firstTo?: string;
  /** Година першого візиту за Києвом, включно; from > to — через північ (22…3) */
  firstHourFrom?: number;
  firstHourTo?: number;
  /** День тижня першого візиту: 1 — понеділок … 7 — неділя */
  firstWeekdays?: number[];
  /** Якою подією людина зʼявилась і звідки */
  firstKind?: string;
  firstSource?: string;
  /** Мала хоч одну таку подію / джерело / місце / місто */
  kind?: string;
  source?: string;
  placeId?: string;
  city?: string;
  minEvents?: number;
  minDays?: number;
  /** yes — лише з номером, no — лише без */
  phone?: 'yes' | 'no';
  /** Лише ті, хто є і в транспорті (сайт), і в закладах LiveShop */
  both?: true;
  /** Номер (цифри), імʼя або номер людини (#12) */
  q?: string;
};

export type PeopleSort = 'last' | 'first' | 'events' | 'days';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

function intIn(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  if (typeof v === 'string' && !/^\d+$/.test(v.trim())) return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

const token = (v: unknown) => (typeof v === 'string' && TOKEN_RE.test(v.trim()) ? v.trim() : undefined);
const date = (v: unknown) => (typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);

/** Фільтр з рядка запиту; незрозуміле значення просто не фільтрує */
export function parsePeopleFilter(q: Record<string, unknown>): PeopleFilter {
  const f: PeopleFilter = {};
  const set = <K extends keyof PeopleFilter>(k: K, v: PeopleFilter[K] | undefined) => {
    if (v !== undefined) f[k] = v;
  };
  set('activeDays', intIn(q.active, 1, 3660));
  set('firstFrom', date(q.firstFrom));
  set('firstTo', date(q.firstTo));
  set('firstHourFrom', intIn(q.hourFrom, 0, 23));
  set('firstHourTo', intIn(q.hourTo, 0, 23));
  if (typeof q.wd === 'string') {
    const days = [...new Set(q.wd.split(',').map((d) => intIn(d, 1, 7)).filter((d): d is number => d !== undefined))].sort();
    if (days.length && days.length < 7) f.firstWeekdays = days;
  }
  set('firstKind', token(q.firstKind));
  set('firstSource', token(q.firstSource));
  set('kind', token(q.kind));
  set('source', token(q.source));
  set('placeId', token(q.place));
  set('city', token(q.city));
  set('minEvents', intIn(q.minEvents, 2, 100000));
  set('minDays', intIn(q.minDays, 2, 10000));
  if (q.phone === 'yes' || q.phone === 'no') f.phone = q.phone;
  if (q.both === 'yes') f.both = true;
  if (typeof q.q === 'string' && q.q.trim()) f.q = q.q.trim().slice(0, 80);
  return f;
}

export function parsePeopleSort(v: unknown): PeopleSort {
  return v === 'first' || v === 'events' || v === 'days' ? v : 'last';
}

/** Київський час першого візиту людини `v` */
const FIRST_LOCAL = Prisma.sql`((v."firstSeenAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Kyiv')`;

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const likeAny = (s: string) => `%${likeEscape(s)}%`;

/**
 * Хвіст анонімного id браузера, як його показують віджет `/admin/wall` і адмінка наклейок: «#cd41» —
 * останні 4 знаки `clientId` (`sticker-people.ts`, `ad-events.ts`). Приймає й довший шматок або весь id.
 * «#…» з буквами — лише браузер; без «#» — лише схоже на шістнадцятковий шматок з цифрою (інакше це імʼя).
 */
export function browserTail(q: string): string | null {
  const m = /^#?([0-9a-z-]{4,64})$/i.exec(q);
  if (!m || !/[a-z]/i.test(m[1])) return null;
  if (!q.startsWith('#') && (!/^[0-9a-f-]+$/i.test(m[1]) || !/\d/.test(m[1]))) return null;
  return m[1].toLowerCase();
}

/** Людина `v` має веб-ідентичність (id браузера), що закінчується на `tail` */
function browserSql(tail: string): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM "PeopleIdentity" i WHERE i."visitorId" = v.id AND i."source" = 'web' AND lower(i."externalId") LIKE ${`%${likeEscape(tail)}`})`;
}

/** Умова WHERE для людей `v` (з LEFT JOIN "Person" p) */
export function peopleWhere(f: PeopleFilter, now = new Date()): Prisma.Sql {
  const c: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (f.activeDays) c.push(Prisma.sql`v."lastSeenAt" >= ${new Date(now.getTime() - f.activeDays * 86400_000)}`);
  if (f.firstFrom) c.push(Prisma.sql`${FIRST_LOCAL}::date >= ${f.firstFrom}::date`);
  if (f.firstTo) c.push(Prisma.sql`${FIRST_LOCAL}::date <= ${f.firstTo}::date`);
  const hFrom = f.firstHourFrom;
  const hTo = f.firstHourTo;
  const hour = Prisma.sql`extract(hour FROM ${FIRST_LOCAL})`;
  if (hFrom !== undefined && hTo !== undefined) {
    c.push(hFrom <= hTo ? Prisma.sql`${hour} BETWEEN ${hFrom} AND ${hTo}` : Prisma.sql`(${hour} >= ${hFrom} OR ${hour} <= ${hTo})`);
  } else if (hFrom !== undefined) c.push(Prisma.sql`${hour} >= ${hFrom}`);
  else if (hTo !== undefined) c.push(Prisma.sql`${hour} <= ${hTo}`);
  if (f.firstWeekdays?.length) c.push(Prisma.sql`extract(isodow FROM ${FIRST_LOCAL})::int = ANY(${f.firstWeekdays})`);
  if (f.firstKind) c.push(Prisma.sql`v."firstKind" = ${f.firstKind}`);
  if (f.firstSource) c.push(Prisma.sql`v."firstSource" = ${f.firstSource}`);
  if (f.kind) c.push(Prisma.sql`${f.kind} = ANY(v."kinds")`);
  if (f.source) c.push(Prisma.sql`${f.source} = ANY(v."sources")`);
  if (f.city) c.push(Prisma.sql`${f.city} = ANY(v."cities")`);
  if (f.placeId) c.push(Prisma.sql`EXISTS (SELECT 1 FROM "PeopleEvent" e WHERE e."visitorId" = v.id AND e."placeId" = ${f.placeId})`);
  if (f.minEvents) c.push(Prisma.sql`v."events" >= ${f.minEvents}`);
  if (f.minDays) c.push(Prisma.sql`v."activeDays" >= ${f.minDays}`);
  if (f.phone === 'yes') c.push(Prisma.sql`p."phoneNormalized" IS NOT NULL`);
  if (f.phone === 'no') c.push(Prisma.sql`p."phoneNormalized" IS NULL`);
  if (f.both) c.push(Prisma.sql`'web' = ANY(v."sources") AND 'liveshop' = ANY(v."sources")`);
  const passengerNo = f.q ? /^№\s*(\d{1,7})$/.exec(f.q) : null;
  if (passengerNo) {
    // номер пасажира транспорту в місті (у фільтрі міста — лише в ньому)
    c.push(Prisma.sql`EXISTS (SELECT 1 FROM "PeopleIdentity" i JOIN ${PASSENGERS} sp ON sp."clientId" = i."externalId"
      WHERE i."visitorId" = v.id AND i."source" = 'web' AND sp.n = ${Number(passengerNo[1])}
      ${f.city ? Prisma.sql`AND sp."cityCode" = ${f.city}` : Prisma.empty})`);
  } else if (f.q) {
    const idMatch = /^#(\d{1,9})$/.exec(f.q);
    const browser = browserTail(f.q);
    const digits = f.q.replace(/\D/g, '');
    if (idMatch && idMatch[1].length >= 4) c.push(Prisma.sql`(v.id = ${Number(idMatch[1])} OR ${browserSql(idMatch[1])})`);
    else if (idMatch) c.push(Prisma.sql`v.id = ${Number(idMatch[1])}`);
    else if (browser && f.q.startsWith('#')) c.push(browserSql(browser));
    else if (browser) c.push(Prisma.sql`(p."fullName" ILIKE ${likeAny(f.q)} OR ${browserSql(browser)})`);
    else if (/\p{L}/u.test(f.q)) c.push(Prisma.sql`p."fullName" ILIKE ${likeAny(f.q)}`);
    else if (digits.length >= 4) c.push(Prisma.sql`p."phoneNormalized" LIKE ${`%${digits}%`}`);
    else if (digits) c.push(Prisma.sql`v.id = ${Number(digits)}`);
  }
  return Prisma.join(c, ' AND ');
}

const FROM = Prisma.sql`FROM "PeopleVisitor" v LEFT JOIN "Person" p ON p.id = v."personId"`;
/** Пасажири з наклейок із номером у своєму місті — той самий, що `passengerNumber` (скільки людей міста не пізніше) */
const PASSENGERS = Prisma.sql`(SELECT "cityCode", "clientId", (row_number() OVER (PARTITION BY "cityCode" ORDER BY id))::int AS n FROM "StickerPerson")`;

/** Номер пасажира транспорту в місті */
export type PassengerNo = { city: string; number: number };

/** Номери пасажирів транспорту людей `ids` (за id браузера; у людини їх може бути кілька — по місту) */
export async function passengerNumbers(db: PrismaClient, ids: number[]): Promise<Map<number, PassengerNo[]>> {
  const out = new Map<number, PassengerNo[]>();
  if (!ids.length) return out;
  const rows = await db.$queryRaw<Array<{ visitorId: number; city: string; number: number }>>`
    SELECT i."visitorId", sp."cityCode" AS city, sp.n AS number
    FROM "PeopleIdentity" i JOIN ${PASSENGERS} sp ON sp."clientId" = i."externalId"
    WHERE i."source" = 'web' AND i."visitorId" = ANY(${ids}) ORDER BY sp."cityCode", sp.n`;
  for (const r of rows) out.set(r.visitorId, [...(out.get(r.visitorId) ?? []), { city: r.city, number: r.number }]);
  return out;
}
/** Зупинка першого візиту людини `v` у датасеті її міста — для назви замість id */
const FIRST_STOP = Prisma.sql`LEFT JOIN "TransportStop" s ON v."firstPlaceType" = 'stop' AND s."cityCode" = v."firstCity" AND s.id = v."firstPlaceId"`;
/** Зупинка події `e` у датасеті міста події */
const EVENT_STOP = Prisma.sql`LEFT JOIN "TransportStop" s ON e."placeType" = 'stop' AND s."cityCode" = e."cityCode" AND s.id = e."placeId"`;

const ORDER: Record<PeopleSort, Prisma.Sql> = {
  last: Prisma.sql`v."lastSeenAt" DESC, v.id DESC`,
  first: Prisma.sql`v."firstSeenAt" DESC, v.id DESC`,
  events: Prisma.sql`v."events" DESC, v."lastSeenAt" DESC`,
  days: Prisma.sql`v."activeDays" DESC, v."lastSeenAt" DESC`,
};

export type PeopleRow = {
  id: number;
  firstSeenAt: Date;
  firstSource: string;
  firstKind: string;
  firstPlaceType: string | null;
  firstPlaceId: string | null;
  firstPlaceName: string | null;
  firstCity: string | null;
  lastSeenAt: Date;
  events: number;
  activeDays: number;
  sources: string[];
  kinds: string[];
  cities: string[];
  personId: number | null;
  fullName: string | null;
  phone: string | null;
  /** Номер пасажира транспорту в кожному місті, де людина сканувала наклейки */
  passengers: PassengerNo[];
};

export async function listPeople(
  db: PrismaClient,
  f: PeopleFilter,
  opts: { sort?: PeopleSort; limit?: number; offset?: number; now?: Date } = {},
): Promise<{ total: number; rows: PeopleRow[] }> {
  const where = peopleWhere(f, opts.now);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const [found, count] = await Promise.all([
    db.$queryRaw<Array<Omit<PeopleRow, 'passengers'>>>`
      SELECT v.id, v."firstSeenAt", v."firstSource", v."firstKind", v."firstPlaceType", v."firstPlaceId",
             coalesce(v."firstPlaceName", s.name) AS "firstPlaceName",
             v."firstCity", v."lastSeenAt", v."events", v."activeDays", v."sources", v."kinds", v."cities", v."personId",
             p."fullName", p."phoneNormalized" AS phone
      ${FROM} ${FIRST_STOP} WHERE ${where} ORDER BY ${ORDER[opts.sort ?? 'last']} LIMIT ${limit} OFFSET ${offset}`,
    db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n ${FROM} WHERE ${where}`,
  ]);
  const numbers = await passengerNumbers(db, found.map((r) => r.id));
  return { total: count[0]?.n ?? 0, rows: found.map((r) => ({ ...r, passengers: numbers.get(r.id) ?? [] })) };
}

export type PeopleOverview = {
  total: number;
  withPhone: number;
  /** Зʼявлялись у кількох сервісах (сайт транспорту й кафе) */
  crossService: number;
  /** Були в різні доби */
  returning: number;
  /** Розподіл першого візиту: година 0–23, день тижня 1–7, київська дата, перша подія, перше місце */
  byHour: number[];
  byWeekday: number[];
  byDay: Array<{ day: string; n: number }>;
  byFirstKind: Array<{ kind: string; n: number }>;
  byFirstPlace: Array<{ placeType: string | null; placeId: string; placeName: string | null; city: string | null; n: number }>;
  /** Що є в базі — для списків фільтрів */
  kinds: string[];
  sources: string[];
  cities: string[];
};

export async function peopleOverview(db: PrismaClient, f: PeopleFilter, now = new Date()): Promise<PeopleOverview> {
  const where = peopleWhere(f, now);
  const [tot, hours, weekdays, days, firstKinds, places, all] = await Promise.all([
    db.$queryRaw<Array<{ total: number; withPhone: number; crossService: number; returning: number }>>`
      SELECT count(*)::int AS total,
             count(p."phoneNormalized")::int AS "withPhone",
             count(*) FILTER (WHERE cardinality(v."sources") > 1)::int AS "crossService",
             count(*) FILTER (WHERE v."activeDays" > 1)::int AS returning
      ${FROM} WHERE ${where}`,
    db.$queryRaw<Array<{ k: number; n: number }>>`
      SELECT extract(hour FROM ${FIRST_LOCAL})::int AS k, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1`,
    db.$queryRaw<Array<{ k: number; n: number }>>`
      SELECT extract(isodow FROM ${FIRST_LOCAL})::int AS k, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1`,
    db.$queryRaw<Array<{ day: string; n: number }>>`
      SELECT to_char(${FIRST_LOCAL}::date, 'YYYY-MM-DD') AS day, count(*)::int AS n ${FROM} WHERE ${where}
      GROUP BY 1 ORDER BY 1 DESC LIMIT 60`,
    db.$queryRaw<Array<{ kind: string; n: number }>>`
      SELECT v."firstKind" AS kind, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`,
    db.$queryRaw<PeopleOverview['byFirstPlace']>`
      SELECT v."firstPlaceType" AS "placeType", v."firstPlaceId" AS "placeId", v."firstCity" AS city,
             coalesce(max(v."firstPlaceName"), max(s.name)) AS "placeName", count(*)::int AS n
      ${FROM} ${FIRST_STOP} WHERE ${where} AND v."firstPlaceId" IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2 LIMIT 15`,
    db.$queryRaw<Array<{ kinds: string[] | null; sources: string[] | null; cities: string[] | null }>>`
      SELECT array(SELECT DISTINCT unnest("kinds") FROM "PeopleVisitor" ORDER BY 1) AS kinds,
             array(SELECT DISTINCT unnest("sources") FROM "PeopleVisitor" ORDER BY 1) AS sources,
             array(SELECT DISTINCT unnest("cities") FROM "PeopleVisitor" ORDER BY 1) AS cities`,
  ]);
  const byHour = Array.from({ length: 24 }, () => 0);
  for (const h of hours) if (h.k >= 0 && h.k < 24) byHour[h.k] = h.n;
  const byWeekday = Array.from({ length: 7 }, () => 0);
  for (const d of weekdays) if (d.k >= 1 && d.k <= 7) byWeekday[d.k - 1] = d.n;
  const t = tot[0] ?? { total: 0, withPhone: 0, crossService: 0, returning: 0 };
  return {
    ...t,
    byHour,
    byWeekday,
    byDay: days.reverse(),
    byFirstKind: firstKinds,
    byFirstPlace: places,
    kinds: all[0]?.kinds ?? [],
    sources: all[0]?.sources ?? [],
    cities: all[0]?.cities ?? [],
  };
}

export type PeoplePlace = { placeType: string | null; placeId: string; placeName: string | null; city: string | null; people: number };

/** Усі місця бази (зупинки з назвами, заклади) з кількістю людей — для списку фільтра «Місце» */
export async function peoplePlaces(db: PrismaClient): Promise<PeoplePlace[]> {
  return db.$queryRaw<PeoplePlace[]>`
    SELECT e."placeType", e."placeId", e."cityCode" AS city, coalesce(max(e."placeName"), max(s.name)) AS "placeName",
           count(DISTINCT e."visitorId")::int AS people
    FROM "PeopleEvent" e ${EVENT_STOP}
    WHERE e."placeId" IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2 LIMIT 500`;
}

type PlaceRef = { cityCode: string | null; placeType: string | null; placeId: string | null; placeName: string | null };

/** Назви зупинок для місць без власної назви: ключ «місто\u0000id» → назва з датасету цього міста */
async function stopNames(db: PrismaClient, refs: PlaceRef[]): Promise<Map<string, string>> {
  const byCity = new Map<string, Set<string>>();
  for (const r of refs) {
    if (r.placeType !== 'stop' || !r.placeId || !r.cityCode || r.placeName) continue;
    if (!byCity.has(r.cityCode)) byCity.set(r.cityCode, new Set());
    byCity.get(r.cityCode)?.add(r.placeId);
  }
  const names = new Map<string, string>();
  for (const [cityCode, ids] of byCity) {
    const stops = await db.transportStop.findMany({ where: { cityCode, id: { in: [...ids] } }, select: { id: true, name: true } });
    for (const st of stops) names.set(`${cityCode}\u0000${st.id}`, st.name);
  }
  return names;
}

const stopNameOf = (names: Map<string, string>, r: PlaceRef) => r.placeName ?? (r.placeType === 'stop' && r.cityCode && r.placeId ? (names.get(`${r.cityCode}\u0000${r.placeId}`) ?? null) : null);

export const HISTORY_LIMIT = 1000;

/** Картка людини: підсумки, ідентифікатори, номер і повна історія подій (найновіші першими, до HISTORY_LIMIT) */
export async function personHistory(db: PrismaClient, id: number) {
  const visitor = await db.peopleVisitor.findUnique({
    where: { id },
    include: {
      person: { select: { id: true, fullName: true, phoneNormalized: true, telegramUsername: true } },
      identities: { select: { source: true, externalId: true, linkedVia: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!visitor) return null;
  const events = await db.peopleEvent.findMany({
    where: { visitorId: id },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: { id: true, source: true, kind: true, occurredAt: true, cityCode: true, placeType: true, placeId: true, placeName: true, detail: true },
  });
  // анонімний id браузера — службовий; в адмінці показуємо лише його початок
  const identities = visitor.identities.map((i) => ({ ...i, externalId: i.source === 'phone' ? i.externalId : `${i.externalId.slice(0, 8)}…` }));
  // зупинки подій сайту — назвами з датасету міста події
  const first: PlaceRef = { cityCode: visitor.firstCity, placeType: visitor.firstPlaceType, placeId: visitor.firstPlaceId, placeName: visitor.firstPlaceName };
  const [names, numbers] = await Promise.all([stopNames(db, [first, ...events]), passengerNumbers(db, [id])]);
  // `events` у картці — сама історія; лічильник подій людини — `eventCount`
  const { events: eventCount, ...rest } = visitor;
  return {
    ...rest,
    firstPlaceName: stopNameOf(names, first),
    eventCount,
    passengers: numbers.get(id) ?? [],
    identities,
    events: events.map((e) => ({ ...e, placeName: stopNameOf(names, e) })),
    eventsShown: events.length,
  };
}

export type AudienceFormat = 'google' | 'meta';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Аудиторія для реклами з номерів відфільтрованих людей, хешована SHA-256 як вимагають платформи:
 * Google Customer Match — E.164 з «+» (колонка Phone), Meta — лише цифри з кодом країни (колонка phone).
 */
export function audienceCsv(phones: string[], format: AudienceFormat): string {
  const uniq = [...new Set(phones.filter((p) => /^380\d{9}$/.test(p)))];
  const header = format === 'google' ? 'Phone' : 'phone';
  const lines = uniq.map((p) => sha256(format === 'google' ? `+${p}` : p));
  return `${header}\n${lines.join('\n')}${lines.length ? '\n' : ''}`;
}

export async function audiencePhones(db: PrismaClient, f: PeopleFilter, now = new Date()): Promise<string[]> {
  const where = peopleWhere({ ...f, phone: 'yes' }, now);
  const rows = await db.$queryRaw<Array<{ phone: string }>>`SELECT DISTINCT p."phoneNormalized" AS phone ${FROM} WHERE ${where}`;
  return rows.map((r) => r.phone);
}

/** Для пошуку людини за номером: що про цей номер знає база людей (сервіси, місця, перша й остання подія) */
export type PhonePeopleSummary = {
  visitorId: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  events: number;
  activeDays: number;
  sources: string[];
  places: Array<{ placeType: string | null; placeId: string; placeName: string | null; events: number }>;
};

export async function peopleForPhone(db: PrismaClient, phone: string): Promise<PhonePeopleSummary | null> {
  const ident = await db.peopleIdentity.findUnique({ where: { source_externalId: { source: 'phone', externalId: phone } }, select: { visitorId: true } });
  if (!ident) return null;
  const v = await db.peopleVisitor.findUnique({ where: { id: ident.visitorId } });
  if (!v) return null;
  const places = await db.$queryRaw<PhonePeopleSummary['places']>`
    SELECT e."placeType", e."placeId", coalesce(max(e."placeName"), max(s.name)) AS "placeName", count(*)::int AS events
    FROM "PeopleEvent" e ${EVENT_STOP} WHERE e."visitorId" = ${v.id} AND e."placeId" IS NOT NULL
    GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 10`;
  return { visitorId: v.id, firstSeenAt: v.firstSeenAt, lastSeenAt: v.lastSeenAt, events: v.events, activeDays: v.activeDays, sources: v.sources, places };
}
