"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HISTORY_LIMIT = void 0;
exports.parsePeopleFilter = parsePeopleFilter;
exports.parsePeopleSort = parsePeopleSort;
exports.browserTail = browserTail;
exports.peopleWhere = peopleWhere;
exports.passengerNumbers = passengerNumbers;
exports.listPeople = listPeople;
exports.peopleOverview = peopleOverview;
exports.peoplePlaces = peoplePlaces;
exports.personHistory = personHistory;
exports.audienceCsv = audienceCsv;
exports.audiencePhones = audiencePhones;
exports.peopleForPhone = peopleForPhone;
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
const node_crypto_1 = __importDefault(require("node:crypto"));
const client_1 = require("@prisma/client");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
function intIn(v, min, max) {
    if (typeof v !== 'string' && typeof v !== 'number')
        return undefined;
    if (typeof v === 'string' && !/^\d+$/.test(v.trim()))
        return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}
const token = (v) => (typeof v === 'string' && TOKEN_RE.test(v.trim()) ? v.trim() : undefined);
const date = (v) => (typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);
/** Фільтр з рядка запиту; незрозуміле значення просто не фільтрує */
function parsePeopleFilter(q) {
    const f = {};
    const set = (k, v) => {
        if (v !== undefined)
            f[k] = v;
    };
    set('activeDays', intIn(q.active, 1, 3660));
    set('firstFrom', date(q.firstFrom));
    set('firstTo', date(q.firstTo));
    set('firstHourFrom', intIn(q.hourFrom, 0, 23));
    set('firstHourTo', intIn(q.hourTo, 0, 23));
    if (typeof q.wd === 'string') {
        const days = [...new Set(q.wd.split(',').map((d) => intIn(d, 1, 7)).filter((d) => d !== undefined))].sort();
        if (days.length && days.length < 7)
            f.firstWeekdays = days;
    }
    set('firstKind', token(q.firstKind));
    set('firstSource', token(q.firstSource));
    set('kind', token(q.kind));
    set('source', token(q.source));
    set('placeId', token(q.place));
    set('city', token(q.city));
    set('minEvents', intIn(q.minEvents, 2, 100000));
    set('minDays', intIn(q.minDays, 2, 10000));
    if (q.phone === 'yes' || q.phone === 'no')
        f.phone = q.phone;
    if (q.both === 'yes')
        f.both = true;
    if (typeof q.q === 'string' && q.q.trim())
        f.q = q.q.trim().slice(0, 80);
    return f;
}
function parsePeopleSort(v) {
    return v === 'first' || v === 'events' || v === 'days' ? v : 'last';
}
/** Київський час першого візиту людини `v` */
const FIRST_LOCAL = client_1.Prisma.sql `((v."firstSeenAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Kyiv')`;
const likeEscape = (s) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const likeAny = (s) => `%${likeEscape(s)}%`;
/**
 * Хвіст анонімного id браузера, як його показують віджет `/admin/wall` і адмінка наклейок: «#cd41» —
 * останні 4 знаки `clientId` (`sticker-people.ts`, `ad-events.ts`). Приймає й довший шматок або весь id.
 * «#…» з буквами — лише браузер; без «#» — лише схоже на шістнадцятковий шматок з цифрою (інакше це імʼя).
 */
function browserTail(q) {
    const m = /^#?([0-9a-z-]{4,64})$/i.exec(q);
    if (!m || !/[a-z]/i.test(m[1]))
        return null;
    if (!q.startsWith('#') && (!/^[0-9a-f-]+$/i.test(m[1]) || !/\d/.test(m[1])))
        return null;
    return m[1].toLowerCase();
}
/** Людина `v` має веб-ідентичність (id браузера), що закінчується на `tail` */
function browserSql(tail) {
    return client_1.Prisma.sql `EXISTS (SELECT 1 FROM "PeopleIdentity" i WHERE i."visitorId" = v.id AND i."source" = 'web' AND lower(i."externalId") LIKE ${`%${likeEscape(tail)}`})`;
}
/** Умова WHERE для людей `v` (з LEFT JOIN "Person" p) */
function peopleWhere(f, now = new Date()) {
    const c = [client_1.Prisma.sql `TRUE`];
    if (f.activeDays)
        c.push(client_1.Prisma.sql `v."lastSeenAt" >= ${new Date(now.getTime() - f.activeDays * 86400000)}`);
    if (f.firstFrom)
        c.push(client_1.Prisma.sql `${FIRST_LOCAL}::date >= ${f.firstFrom}::date`);
    if (f.firstTo)
        c.push(client_1.Prisma.sql `${FIRST_LOCAL}::date <= ${f.firstTo}::date`);
    const hFrom = f.firstHourFrom;
    const hTo = f.firstHourTo;
    const hour = client_1.Prisma.sql `extract(hour FROM ${FIRST_LOCAL})`;
    if (hFrom !== undefined && hTo !== undefined) {
        c.push(hFrom <= hTo ? client_1.Prisma.sql `${hour} BETWEEN ${hFrom} AND ${hTo}` : client_1.Prisma.sql `(${hour} >= ${hFrom} OR ${hour} <= ${hTo})`);
    }
    else if (hFrom !== undefined)
        c.push(client_1.Prisma.sql `${hour} >= ${hFrom}`);
    else if (hTo !== undefined)
        c.push(client_1.Prisma.sql `${hour} <= ${hTo}`);
    if (f.firstWeekdays?.length)
        c.push(client_1.Prisma.sql `extract(isodow FROM ${FIRST_LOCAL})::int = ANY(${f.firstWeekdays})`);
    if (f.firstKind)
        c.push(client_1.Prisma.sql `v."firstKind" = ${f.firstKind}`);
    if (f.firstSource)
        c.push(client_1.Prisma.sql `v."firstSource" = ${f.firstSource}`);
    if (f.kind)
        c.push(client_1.Prisma.sql `${f.kind} = ANY(v."kinds")`);
    if (f.source)
        c.push(client_1.Prisma.sql `${f.source} = ANY(v."sources")`);
    if (f.city)
        c.push(client_1.Prisma.sql `${f.city} = ANY(v."cities")`);
    if (f.placeId)
        c.push(client_1.Prisma.sql `EXISTS (SELECT 1 FROM "PeopleEvent" e WHERE e."visitorId" = v.id AND e."placeId" = ${f.placeId})`);
    if (f.minEvents)
        c.push(client_1.Prisma.sql `v."events" >= ${f.minEvents}`);
    if (f.minDays)
        c.push(client_1.Prisma.sql `v."activeDays" >= ${f.minDays}`);
    if (f.phone === 'yes')
        c.push(client_1.Prisma.sql `p."phoneNormalized" IS NOT NULL`);
    if (f.phone === 'no')
        c.push(client_1.Prisma.sql `p."phoneNormalized" IS NULL`);
    if (f.both)
        c.push(client_1.Prisma.sql `'web' = ANY(v."sources") AND 'liveshop' = ANY(v."sources")`);
    const passengerNo = f.q ? /^№\s*(\d{1,7})$/.exec(f.q) : null;
    if (passengerNo) {
        // номер пасажира транспорту в місті (у фільтрі міста — лише в ньому)
        c.push(client_1.Prisma.sql `EXISTS (SELECT 1 FROM "PeopleIdentity" i JOIN ${PASSENGERS} sp ON sp."clientId" = i."externalId"
      WHERE i."visitorId" = v.id AND i."source" = 'web' AND sp.n = ${Number(passengerNo[1])}
      ${f.city ? client_1.Prisma.sql `AND sp."cityCode" = ${f.city}` : client_1.Prisma.empty})`);
    }
    else if (f.q) {
        const idMatch = /^#(\d{1,9})$/.exec(f.q);
        const browser = browserTail(f.q);
        const digits = f.q.replace(/\D/g, '');
        if (idMatch && idMatch[1].length >= 4)
            c.push(client_1.Prisma.sql `(v.id = ${Number(idMatch[1])} OR ${browserSql(idMatch[1])})`);
        else if (idMatch)
            c.push(client_1.Prisma.sql `v.id = ${Number(idMatch[1])}`);
        else if (browser && f.q.startsWith('#'))
            c.push(browserSql(browser));
        else if (browser)
            c.push(client_1.Prisma.sql `(p."fullName" ILIKE ${likeAny(f.q)} OR ${browserSql(browser)})`);
        else if (/\p{L}/u.test(f.q))
            c.push(client_1.Prisma.sql `p."fullName" ILIKE ${likeAny(f.q)}`);
        else if (digits.length >= 4)
            c.push(client_1.Prisma.sql `p."phoneNormalized" LIKE ${`%${digits}%`}`);
        else if (digits)
            c.push(client_1.Prisma.sql `v.id = ${Number(digits)}`);
    }
    return client_1.Prisma.join(c, ' AND ');
}
const FROM = client_1.Prisma.sql `FROM "PeopleVisitor" v LEFT JOIN "Person" p ON p.id = v."personId"`;
/** Пасажири з наклейок із номером у своєму місті — той самий, що `passengerNumber` (скільки людей міста не пізніше) */
const PASSENGERS = client_1.Prisma.sql `(SELECT "cityCode", "clientId", (row_number() OVER (PARTITION BY "cityCode" ORDER BY id))::int AS n FROM "StickerPerson")`;
/** Номери пасажирів транспорту людей `ids` (за id браузера; у людини їх може бути кілька — по місту) */
async function passengerNumbers(db, ids) {
    const out = new Map();
    if (!ids.length)
        return out;
    const rows = await db.$queryRaw `
    SELECT i."visitorId", sp."cityCode" AS city, sp.n AS number
    FROM "PeopleIdentity" i JOIN ${PASSENGERS} sp ON sp."clientId" = i."externalId"
    WHERE i."source" = 'web' AND i."visitorId" = ANY(${ids}) ORDER BY sp."cityCode", sp.n`;
    for (const r of rows)
        out.set(r.visitorId, [...(out.get(r.visitorId) ?? []), { city: r.city, number: r.number }]);
    return out;
}
/** Зупинка першого візиту людини `v` у датасеті її міста — для назви замість id */
const FIRST_STOP = client_1.Prisma.sql `LEFT JOIN "TransportStop" s ON v."firstPlaceType" = 'stop' AND s."cityCode" = v."firstCity" AND s.id = v."firstPlaceId"`;
/** Зупинка події `e` у датасеті міста події */
const EVENT_STOP = client_1.Prisma.sql `LEFT JOIN "TransportStop" s ON e."placeType" = 'stop' AND s."cityCode" = e."cityCode" AND s.id = e."placeId"`;
const ORDER = {
    last: client_1.Prisma.sql `v."lastSeenAt" DESC, v.id DESC`,
    first: client_1.Prisma.sql `v."firstSeenAt" DESC, v.id DESC`,
    events: client_1.Prisma.sql `v."events" DESC, v."lastSeenAt" DESC`,
    days: client_1.Prisma.sql `v."activeDays" DESC, v."lastSeenAt" DESC`,
};
async function listPeople(db, f, opts = {}) {
    const where = peopleWhere(f, opts.now);
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const offset = Math.max(opts.offset ?? 0, 0);
    const [found, count] = await Promise.all([
        db.$queryRaw `
      SELECT v.id, v."firstSeenAt", v."firstSource", v."firstKind", v."firstPlaceType", v."firstPlaceId",
             coalesce(v."firstPlaceName", s.name) AS "firstPlaceName",
             v."firstCity", v."lastSeenAt", v."events", v."activeDays", v."sources", v."kinds", v."cities", v."personId",
             p."fullName", p."phoneNormalized" AS phone
      ${FROM} ${FIRST_STOP} WHERE ${where} ORDER BY ${ORDER[opts.sort ?? 'last']} LIMIT ${limit} OFFSET ${offset}`,
        db.$queryRaw `SELECT count(*)::int AS n ${FROM} WHERE ${where}`,
    ]);
    const numbers = await passengerNumbers(db, found.map((r) => r.id));
    return { total: count[0]?.n ?? 0, rows: found.map((r) => ({ ...r, passengers: numbers.get(r.id) ?? [] })) };
}
async function peopleOverview(db, f, now = new Date()) {
    const where = peopleWhere(f, now);
    const [tot, hours, weekdays, days, firstKinds, places, all] = await Promise.all([
        db.$queryRaw `
      SELECT count(*)::int AS total,
             count(p."phoneNormalized")::int AS "withPhone",
             count(*) FILTER (WHERE cardinality(v."sources") > 1)::int AS "crossService",
             count(*) FILTER (WHERE v."activeDays" > 1)::int AS returning
      ${FROM} WHERE ${where}`,
        db.$queryRaw `
      SELECT extract(hour FROM ${FIRST_LOCAL})::int AS k, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1`,
        db.$queryRaw `
      SELECT extract(isodow FROM ${FIRST_LOCAL})::int AS k, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1`,
        db.$queryRaw `
      SELECT to_char(${FIRST_LOCAL}::date, 'YYYY-MM-DD') AS day, count(*)::int AS n ${FROM} WHERE ${where}
      GROUP BY 1 ORDER BY 1 DESC LIMIT 60`,
        db.$queryRaw `
      SELECT v."firstKind" AS kind, count(*)::int AS n ${FROM} WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`,
        db.$queryRaw `
      SELECT v."firstPlaceType" AS "placeType", v."firstPlaceId" AS "placeId", v."firstCity" AS city,
             coalesce(max(v."firstPlaceName"), max(s.name)) AS "placeName", count(*)::int AS n
      ${FROM} ${FIRST_STOP} WHERE ${where} AND v."firstPlaceId" IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2 LIMIT 15`,
        db.$queryRaw `
      SELECT array(SELECT DISTINCT unnest("kinds") FROM "PeopleVisitor" ORDER BY 1) AS kinds,
             array(SELECT DISTINCT unnest("sources") FROM "PeopleVisitor" ORDER BY 1) AS sources,
             array(SELECT DISTINCT unnest("cities") FROM "PeopleVisitor" ORDER BY 1) AS cities`,
    ]);
    const byHour = Array.from({ length: 24 }, () => 0);
    for (const h of hours)
        if (h.k >= 0 && h.k < 24)
            byHour[h.k] = h.n;
    const byWeekday = Array.from({ length: 7 }, () => 0);
    for (const d of weekdays)
        if (d.k >= 1 && d.k <= 7)
            byWeekday[d.k - 1] = d.n;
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
/** Усі місця бази (зупинки з назвами, заклади) з кількістю людей — для списку фільтра «Місце» */
async function peoplePlaces(db) {
    return db.$queryRaw `
    SELECT e."placeType", e."placeId", e."cityCode" AS city, coalesce(max(e."placeName"), max(s.name)) AS "placeName",
           count(DISTINCT e."visitorId")::int AS people
    FROM "PeopleEvent" e ${EVENT_STOP}
    WHERE e."placeId" IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2 LIMIT 500`;
}
/** Назви зупинок для місць без власної назви: ключ «місто\u0000id» → назва з датасету цього міста */
async function stopNames(db, refs) {
    const byCity = new Map();
    for (const r of refs) {
        if (r.placeType !== 'stop' || !r.placeId || !r.cityCode || r.placeName)
            continue;
        if (!byCity.has(r.cityCode))
            byCity.set(r.cityCode, new Set());
        byCity.get(r.cityCode)?.add(r.placeId);
    }
    const names = new Map();
    for (const [cityCode, ids] of byCity) {
        const stops = await db.transportStop.findMany({ where: { cityCode, id: { in: [...ids] } }, select: { id: true, name: true } });
        for (const st of stops)
            names.set(`${cityCode}\u0000${st.id}`, st.name);
    }
    return names;
}
const stopNameOf = (names, r) => r.placeName ?? (r.placeType === 'stop' && r.cityCode && r.placeId ? (names.get(`${r.cityCode}\u0000${r.placeId}`) ?? null) : null);
exports.HISTORY_LIMIT = 1000;
/** Картка людини: підсумки, ідентифікатори, номер і повна історія подій (найновіші першими, до HISTORY_LIMIT) */
async function personHistory(db, id) {
    const visitor = await db.peopleVisitor.findUnique({
        where: { id },
        include: {
            person: { select: { id: true, fullName: true, phoneNormalized: true, telegramUsername: true } },
            identities: { select: { source: true, externalId: true, linkedVia: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
    });
    if (!visitor)
        return null;
    const events = await db.peopleEvent.findMany({
        where: { visitorId: id },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: exports.HISTORY_LIMIT,
        select: { id: true, source: true, kind: true, occurredAt: true, cityCode: true, placeType: true, placeId: true, placeName: true, detail: true },
    });
    // анонімний id браузера — службовий; в адмінці показуємо лише його початок
    const identities = visitor.identities.map((i) => ({ ...i, externalId: i.source === 'phone' ? i.externalId : `${i.externalId.slice(0, 8)}…` }));
    // зупинки подій сайту — назвами з датасету міста події
    const first = { cityCode: visitor.firstCity, placeType: visitor.firstPlaceType, placeId: visitor.firstPlaceId, placeName: visitor.firstPlaceName };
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
const sha256 = (s) => node_crypto_1.default.createHash('sha256').update(s).digest('hex');
/**
 * Аудиторія для реклами з номерів відфільтрованих людей, хешована SHA-256 як вимагають платформи:
 * Google Customer Match — E.164 з «+» (колонка Phone), Meta — лише цифри з кодом країни (колонка phone).
 */
function audienceCsv(phones, format) {
    const uniq = [...new Set(phones.filter((p) => /^380\d{9}$/.test(p)))];
    const header = format === 'google' ? 'Phone' : 'phone';
    const lines = uniq.map((p) => sha256(format === 'google' ? `+${p}` : p));
    return `${header}\n${lines.join('\n')}${lines.length ? '\n' : ''}`;
}
async function audiencePhones(db, f, now = new Date()) {
    const where = peopleWhere({ ...f, phone: 'yes' }, now);
    const rows = await db.$queryRaw `SELECT DISTINCT p."phoneNormalized" AS phone ${FROM} WHERE ${where}`;
    return rows.map((r) => r.phone);
}
async function peopleForPhone(db, phone) {
    const ident = await db.peopleIdentity.findUnique({ where: { source_externalId: { source: 'phone', externalId: phone } }, select: { visitorId: true } });
    if (!ident)
        return null;
    const v = await db.peopleVisitor.findUnique({ where: { id: ident.visitorId } });
    if (!v)
        return null;
    const places = await db.$queryRaw `
    SELECT e."placeType", e."placeId", coalesce(max(e."placeName"), max(s.name)) AS "placeName", count(*)::int AS events
    FROM "PeopleEvent" e ${EVENT_STOP} WHERE e."visitorId" = ${v.id} AND e."placeId" IS NOT NULL
    GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 10`;
    return { visitorId: v.id, firstSeenAt: v.firstSeenAt, lastSeenAt: v.lastSeenAt, events: v.events, activeDays: v.activeDays, sources: v.sources, places };
}
