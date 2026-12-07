/**
 * Єдина база людей (Docs/people.md): запис подій, людина за ідентифікатором, склейка двох ідентифікаторів і номер
 * телефону. Таблиці PeopleVisitor / PeopleIdentity / PeopleEvent.
 *
 * - Ідентифікатор (source + externalId) належить рівно одній людині; невідомий — створює нову.
 * - Подія з тим самим (source, externalEventId) пишеться один раз (createMany skipDuplicates).
 * - Підсумки людини (перша подія, остання, подій, діб, джерела, види, міста) завжди перераховуються з PeopleEvent
 *   одним SQL (recomputeVisitors) — порядок надходження подій і злиття їх не псують.
 * - Склейка двох людей переносить ідентифікатори й події на ту, що зʼявилась раніше (менший id), другу видаляє.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { normalizePhone } from '../telegram';
import { isTechnicalPlaceholderPhone } from '../telegram-contact';

export type PeopleSource = 'web' | 'liveshop';
export type IdentitySource = PeopleSource | 'phone';
export type LinkVia = 'first' | 'hop' | 'phone' | 'link';

export type Identity = { source: IdentitySource; externalId: string };

export type PeopleEventInput = {
  identity: Identity;
  source: PeopleSource;
  kind: string;
  externalEventId: string;
  occurredAt: Date;
  cityCode?: string | null;
  placeType?: 'stop' | 'store' | null;
  placeId?: string | null;
  placeName?: string | null;
  detail?: Record<string, unknown> | null;
};

type Db = PrismaClient | Prisma.TransactionClient;

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';
const identityKey = (i: Identity) => `${i.source}\u0000${i.externalId}`;

/** Номер телефону для бази: 380XXXXXXXXX, інакше null (короткі, іноземні й сміття не беремо) */
export function peoplePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const p = normalizePhone(String(raw));
  return /^380\d{9}$/.test(p) ? p : null;
}

/**
 * Людина за ідентифікатором; немає — нова людина з цим ідентифікатором (перша подія — `at`). `raceFallback = false` —
 * для виклику всередині транзакції: гонку (P2002) тоді повторює той, хто відкрив транзакцію (linkIdentities).
 */
export async function visitorFor(db: Db, identity: Identity, at: Date, via: LinkVia = 'first', raceFallback = true): Promise<number> {
  const where = { source_externalId: { source: identity.source, externalId: identity.externalId } };
  const found = await db.peopleIdentity.findUnique({ where, select: { visitorId: true } });
  if (found) return found.visitorId;
  const visitor = await db.peopleVisitor.create({
    data: { firstSeenAt: at, lastSeenAt: at, firstSource: identity.source, firstKind: 'new', sources: [], kinds: [], cities: [] },
    select: { id: true },
  });
  try {
    await db.peopleIdentity.create({ data: { visitorId: visitor.id, source: identity.source, externalId: identity.externalId, linkedVia: via } });
    return visitor.id;
  } catch (e) {
    // Усередині транзакції Postgres після помилки далі нічого не виконує — кидаємо як є, зовнішній виклик повторить
    if (!raceFallback || !isUniqueViolation(e)) throw e;
    // інший запит щойно створив цей ідентифікатор — беремо його людину, свою порожню прибираємо
    await db.peopleVisitor.delete({ where: { id: visitor.id } }).catch(() => undefined);
    const again = await db.peopleIdentity.findUnique({ where, select: { visitorId: true } });
    if (!again) throw e;
    return again.visitorId;
  }
}

/** Перерахувати підсумки людей з їхніх подій (людина без подій лишається як є) */
export async function recomputeVisitors(db: Db, visitorIds: number[]): Promise<void> {
  const ids = [...new Set(visitorIds)].filter((id) => Number.isInteger(id));
  if (!ids.length) return;
  await db.$executeRaw`
    WITH agg AS (
      SELECT "visitorId",
             count(*)::int AS n,
             min("occurredAt") AS mn,
             max("occurredAt") AS mx,
             count(DISTINCT (("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Kyiv')::date)::int AS days,
             array_agg(DISTINCT source ORDER BY source) AS src,
             array_agg(DISTINCT kind ORDER BY kind) AS kinds,
             coalesce(array_agg(DISTINCT "cityCode" ORDER BY "cityCode") FILTER (WHERE "cityCode" IS NOT NULL), '{}') AS cities
      FROM "PeopleEvent" WHERE "visitorId" = ANY(${ids}) GROUP BY "visitorId"
    ), first AS (
      SELECT DISTINCT ON ("visitorId") "visitorId", source, kind, "placeType", "placeId", "placeName", "cityCode"
      FROM "PeopleEvent" WHERE "visitorId" = ANY(${ids}) ORDER BY "visitorId", "occurredAt", id
    )
    UPDATE "PeopleVisitor" v SET
      "firstSeenAt" = agg.mn, "lastSeenAt" = agg.mx, "events" = agg.n, "activeDays" = agg.days,
      "sources" = agg.src, "kinds" = agg.kinds, "cities" = agg.cities,
      "firstSource" = first.source, "firstKind" = first.kind, "firstPlaceType" = first."placeType",
      "firstPlaceId" = first."placeId", "firstPlaceName" = first."placeName", "firstCity" = first."cityCode",
      "updatedAt" = now()
    FROM agg JOIN first USING ("visitorId")
    WHERE v.id = agg."visitorId"`;
}

/** Записати події (повтори пропускаються); повертає, скільки записано нових і чиї підсумки перераховано */
export async function recordPeopleEvents(db: PrismaClient, events: PeopleEventInput[]): Promise<{ inserted: number; visitorIds: number[] }> {
  if (!events.length) return { inserted: 0, visitorIds: [] };
  const visitorOf = new Map<string, number>();
  for (const ev of events) {
    const key = identityKey(ev.identity);
    if (visitorOf.has(key)) continue;
    const firstAt = events.filter((e) => identityKey(e.identity) === key).reduce((m, e) => (e.occurredAt < m ? e.occurredAt : m), ev.occurredAt);
    visitorOf.set(key, await visitorFor(db, ev.identity, firstAt));
  }
  const { count } = await db.peopleEvent.createMany({
    data: events.map((ev) => ({
      visitorId: visitorOf.get(identityKey(ev.identity)) as number,
      source: ev.source,
      kind: ev.kind,
      externalEventId: ev.externalEventId,
      occurredAt: ev.occurredAt,
      cityCode: ev.cityCode ?? null,
      placeType: ev.placeType ?? null,
      placeId: ev.placeId ?? null,
      placeName: ev.placeName ?? null,
      ...(ev.detail ? { detail: ev.detail as Prisma.InputJsonValue } : {}),
    })),
    skipDuplicates: true,
  });
  const visitorIds = [...new Set(visitorOf.values())];
  await recomputeVisitors(db, visitorIds);
  return { inserted: count, visitorIds };
}

/** Злити людину `dropId` у `keepId`: ідентифікатори, події й номер переходять, `dropId` зникає */
async function mergeVisitors(tx: Prisma.TransactionClient, keepId: number, dropId: number): Promise<void> {
  const [keep, drop] = await Promise.all([
    tx.peopleVisitor.findUnique({ where: { id: keepId }, select: { personId: true } }),
    tx.peopleVisitor.findUnique({ where: { id: dropId }, select: { personId: true } }),
  ]);
  if (!keep || !drop) return;
  await tx.peopleIdentity.updateMany({ where: { visitorId: dropId }, data: { visitorId: keepId } });
  await tx.peopleEvent.updateMany({ where: { visitorId: dropId }, data: { visitorId: keepId } });
  if (keep.personId == null && drop.personId != null) {
    await tx.peopleVisitor.update({ where: { id: keepId }, data: { personId: drop.personId } });
  } else if (keep.personId != null && drop.personId != null && keep.personId !== drop.personId) {
    // дві людини з різними Person: лишається Person давнішої людини, другий звʼязок губиться — не мовчки
    console.warn(`👥 Склейка людей ${keepId} ← ${dropId}: різні Person (${keep.personId} і ${drop.personId}), лишається ${keep.personId}`);
  }
  await tx.peopleVisitor.delete({ where: { id: dropId } });
  await recomputeVisitors(tx, [keepId]);
}

/**
 * Два ідентифікатори — одна людина (склейка переходом, номер телефону, посилання між сайтами). Відсутній ідентифікатор
 * додається до людини першого; дві різні людини зливаються в ту, що зʼявилась раніше. Повертає id людини.
 */
export async function linkIdentities(db: PrismaClient, a: Identity, b: Identity, via: LinkVia, at = new Date()): Promise<number> {
  // Дві одночасні склейки одного нового ідентифікатора: програвша транзакція падає з P2002 і не може продовжити —
  // повторюємо її цілком, вона вже побачить ідентифікатор переможця
  for (let attempt = 0; ; attempt++) {
    try {
      return await linkIdentitiesOnce(db, a, b, via, at);
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= 2) throw e;
    }
  }
}

function linkIdentitiesOnce(db: PrismaClient, a: Identity, b: Identity, via: LinkVia, at: Date): Promise<number> {
  return db.$transaction(async (tx) => {
    const find = (i: Identity) =>
      tx.peopleIdentity.findUnique({ where: { source_externalId: { source: i.source, externalId: i.externalId } }, select: { visitorId: true } });
    const [ia, ib] = await Promise.all([find(a), find(b)]);
    if (ia && ib) {
      if (ia.visitorId === ib.visitorId) return ia.visitorId;
      const keep = Math.min(ia.visitorId, ib.visitorId);
      const drop = Math.max(ia.visitorId, ib.visitorId);
      await mergeVisitors(tx, keep, drop);
      const moved = ia.visitorId === drop ? a : b;
      await tx.peopleIdentity.update({ where: { source_externalId: { source: moved.source, externalId: moved.externalId } }, data: { linkedVia: via } });
      return keep;
    }
    // жодного ще нема (новий браузер одразу лишає номер): нова людина з `a`, і до неї додається `b`
    const owner = ia ?? ib;
    const missing = ia || !ib ? b : a;
    const visitorId = owner ? owner.visitorId : await visitorFor(tx, a, at, 'first', false);
    await tx.peopleIdentity.create({ data: { visitorId, source: missing.source, externalId: missing.externalId, linkedVia: via } });
    return visitorId;
  });
}

/**
 * Номер телефону людини: ідентифікатор phone (інша людина з тим самим номером — злиття) і Person з цим номером
 * (немає — створюється; ім'я ставиться лише новому Person або порожньому). Повертає id людини або null для сміття.
 */
export async function linkPhone(db: PrismaClient, identity: Identity, rawPhone: unknown, name?: string | null): Promise<number | null> {
  const phone = peoplePhone(rawPhone);
  if (!phone) return null;
  const existing = await db.person.findUnique({ where: { phoneNormalized: phone }, select: { id: true, fullName: true, phoneBlockedAt: true } });
  // Номер заблоковано (архів Person): його не повертаємо в базу й не привʼязуємо до людини
  if (existing?.phoneBlockedAt) return null;
  const visitorId = await linkIdentities(db, identity, { source: 'phone', externalId: phone }, 'phone');
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null;
  let person: { id: number; fullName: string | null } | null = existing;
  if (!person) {
    try {
      person = await db.person.create({ data: { phoneNormalized: phone, fullName: cleanName }, select: { id: true, fullName: true } });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      person = await db.person.findUnique({ where: { phoneNormalized: phone }, select: { id: true, fullName: true } });
    }
  } else if (!person.fullName && cleanName) {
    await db.person.update({ where: { id: person.id }, data: { fullName: cleanName } });
  }
  if (person) {
    // Існуючий звʼязок з іншим Person не перезаписуємо: перший номер людини лишається, другий — лише в журнал
    const current = await db.peopleVisitor.findUnique({ where: { id: visitorId }, select: { personId: true } });
    if (current?.personId == null) await db.peopleVisitor.update({ where: { id: visitorId }, data: { personId: person.id } });
    else if (current.personId !== person.id) console.warn(`👥 Людина ${visitorId}: уже привʼязана до Person ${current.personId}, номер належить Person ${person.id}`);
  }
  return visitorId;
}

/**
 * Людина з номером за анонімним id браузера сайту — лише читання (нічого не створює й не зливає): ідентифікатор
 * `web` → людина бази → її Person. null — браузер невідомий, номера не лишав, номер заблоковано (архів) або він
 * технічний. Для доступу до «Маячка» (rides/store.ts): у поїздці зберігається саме `personId`, бо номер людини
 * бази (PeopleVisitor.id) міняється при злитті.
 */
export async function phonePersonOf(db: PrismaClient, clientId: string): Promise<{ personId: number; phone: string } | null> {
  const identity = await db.peopleIdentity.findUnique({ where: { source_externalId: { source: 'web', externalId: clientId } }, select: { visitorId: true } });
  if (!identity) return null;
  const visitor = await db.peopleVisitor.findUnique({ where: { id: identity.visitorId }, select: { personId: true } });
  if (visitor?.personId == null) return null;
  const person = await db.person.findUnique({ where: { id: visitor.personId }, select: { id: true, phoneNormalized: true, phoneBlockedAt: true } });
  if (!person || person.phoneBlockedAt || !/^380\d{9}$/.test(person.phoneNormalized) || isTechnicalPlaceholderPhone(person.phoneNormalized)) return null;
  return { personId: person.id, phone: person.phoneNormalized };
}
