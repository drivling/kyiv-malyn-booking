/**
 * Електрички з розкладу ПЗЗ (swrailway.gov.ua) → рядки `Schedule` для кожної пари міст на лінії.
 *
 * Одна сторінка розкладу — це один напрямок лінії Київ – Тетерів – Коростень з усіма зупинками кожного
 * поїзда, тож вона живить кілька пар: Київ → Малин, Київ → Коростень, Малин → Коростень (і зворотні з
 * другої сторінки). Кожен поїзд, що зупиняється в обох містах пари, — окремий рядок цієї пари: час
 * посадки й прибуття, станція в Києві та ціна в кожної пари свої (так влаштовані всі споживачі —
 * картки на сайті, «Доведе», бот). Проміжні точки `TripRouteStop.departureOffsetMinutes` тут не
 * годяться: зсув один на маршрут, а в поїздів до Малина він різний (117–148 хв).
 *
 * Синхронізація сама додає нові поїзди, оновлює змінені й прибирає скасовані — лише серед «своїх»
 * рядків (електричка, `timetableSourceUrl` = ця сторінка, маршрут пари без проміжних точок). Рядки,
 * додані вручну без посилання на сторінку, не чіпає. Обережність: зламана або порожня сторінка нічого
 * не змінює, а пару, де зникла б більша частина рейсів, пропускає (потрібен `force`).
 *
 * Святкові рейси на окремі дати (`Schedule.runDates`) додають міграцією без посилання на сторінку: у таблиці ПЗЗ їх
 * немає, лише в «Змінах руху». Після останньої дати синхронізація прибирає їх, щоб не займали час маршруту.
 */
import type { PrismaClient } from '@prisma/client';
import {
  durationMinutesBetween,
  fetchEltrainPage,
  normalizeStationName,
  parseEltrainTimetable,
  type EltrainTrain,
} from './swrailway-eltrain';
import { buildLegacyRouteKey, normalizeActiveWeekdays, runDatesExpired } from './schedule-trip';
import { kyivClock } from './kyiv-time';

export type EltrainPair = { from: string; to: string };
export type EltrainSource = { url: string; pairs: EltrainPair[] };

const RID68 = 'https://swrailway.gov.ua/timetable/eltrain/?gid=1&rid=68';

/** Лінія Київ – Тетерів – Коростень: `reverse=1` — з Києва, `reverse=2` — до Києва. */
export const ELTRAIN_SOURCES: EltrainSource[] = [
  {
    url: `${RID68}&reverse=1&half=1&count=4`,
    pairs: [
      { from: 'Kyiv', to: 'Malyn' },
      { from: 'Kyiv', to: 'Korosten' },
      { from: 'Malyn', to: 'Korosten' },
    ],
  },
  {
    url: `${RID68}&reverse=2&half=1&count=4`,
    pairs: [
      { from: 'Korosten', to: 'Malyn' },
      { from: 'Korosten', to: 'Kyiv' },
      { from: 'Malyn', to: 'Kyiv' },
    ],
  },
];

/** Сторінка, з якої розібрано менше поїздів, вважається зламаною. */
export const MIN_TRAINS_PER_PAGE = 3;

const lower = (s: string) => normalizeStationName(s).toLowerCase();

/**
 * Станції міста на лінії. Київ — будь-яка київська станція (поїзди починають і закінчують на різних:
 * Київ-Пас., Святошин, Борщагівка); посадка — перша з них у напрямку руху, висадка — остання.
 */
const CITY_STATION: Record<string, (station: string) => boolean> = {
  Kyiv: (s) => /київ|святошин|борщаг|караваєв|біличі/.test(lower(s)),
  Malyn: (s) => lower(s) === 'малин',
  Korosten: (s) => lower(s) === 'коростень',
};

export function cityHasStation(code: string): boolean {
  return code in CITY_STATION;
}

export type EltrainRow = {
  tripNumber: string;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number | null;
  activeWeekdays: number[];
  boardingPlace: string;
  alightingPlace: string;
};

/** Рядок пари для одного поїзда: посадка — перша станція міста «звідки» з відправленням, висадка — остання станція «куди» після неї. */
export function rowForTrain(train: EltrainTrain, pair: EltrainPair): EltrainRow | null {
  const isFrom = CITY_STATION[pair.from];
  const isTo = CITY_STATION[pair.to];
  if (!isFrom || !isTo) return null;
  const boardIdx = train.stops.findIndex((s) => isFrom(s.name) && s.departure);
  if (boardIdx < 0) return null;
  let alightIdx = -1;
  for (let i = boardIdx + 1; i < train.stops.length; i++) {
    const s = train.stops[i]!;
    if (isTo(s.name) && (s.arrival || s.departure)) alightIdx = i;
  }
  if (alightIdx < 0) return null;
  const board = train.stops[boardIdx]!;
  const alight = train.stops[alightIdx]!;
  const departureTime = board.departure!;
  const arrivalTime = (alight.arrival || alight.departure)!;
  return {
    tripNumber: train.tripNumber,
    departureTime,
    arrivalTime,
    durationMinutes: durationMinutesBetween(departureTime, arrivalTime),
    activeWeekdays: normalizeActiveWeekdays(train.activeWeekdays),
    boardingPlace: normalizeStationName(board.name),
    alightingPlace: normalizeStationName(alight.name),
  };
}

/**
 * Усі рядки пари зі сторінки. Однакові рейси з різними днями зливаються в один (два 6621 — з Борщагівки
 * у вихідні й зі Святошина в будні — від Малина до Коростеня їдуть однаково: один рядок щодня).
 */
export function rowsForPair(trains: EltrainTrain[], pair: EltrainPair): EltrainRow[] {
  const byKey = new Map<string, EltrainRow>();
  for (const t of trains) {
    const row = rowForTrain(t, pair);
    if (!row) continue;
    const key = [row.tripNumber, row.departureTime, row.arrivalTime, row.boardingPlace, row.alightingPlace].join('|');
    const prev = byKey.get(key);
    if (prev) {
      prev.activeWeekdays = normalizeActiveWeekdays([...prev.activeWeekdays, ...row.activeWeekdays]);
    } else {
      byKey.set(key, row);
    }
  }
  return [...byKey.values()].sort((a, b) => a.departureTime.localeCompare(b.departureTime));
}

export type ExistingEltrainRow = EltrainRow & {
  id: number;
  priceUah: number | null;
  ticketPurchaseUrl: string | null;
};

export type EltrainUpdate = { id: number; before: EltrainRow; after: EltrainRow };
export type EltrainPlan = {
  create: EltrainRow[];
  update: EltrainUpdate[];
  remove: ExistingEltrainRow[];
  unchanged: number;
};

const FIELDS: Array<keyof EltrainRow> = [
  'tripNumber',
  'departureTime',
  'arrivalTime',
  'durationMinutes',
  'boardingPlace',
  'alightingPlace',
];

function sameRow(a: EltrainRow, b: EltrainRow): boolean {
  if (FIELDS.some((f) => (a[f] ?? null) !== (b[f] ?? null))) return false;
  const da = normalizeActiveWeekdays(a.activeWeekdays);
  const db = normalizeActiveWeekdays(b.activeWeekdays);
  return da.length === db.length && da.every((d, i) => d === db[i]);
}

function pickRow(r: EltrainRow): EltrainRow {
  return {
    tripNumber: r.tripNumber,
    departureTime: r.departureTime,
    arrivalTime: r.arrivalTime,
    durationMinutes: r.durationMinutes,
    activeWeekdays: normalizeActiveWeekdays(r.activeWeekdays),
    boardingPlace: r.boardingPlace,
    alightingPlace: r.alightingPlace,
  };
}

const digits = (s: string | null | undefined) => String(s ?? '').replace(/[^\d]/g, '');

/** Перенумерований поїзд їде майже тоді ж: відправлення або прибуття відрізняється не більш як на стільки хвилин. */
export const RENUMBER_MAX_SHIFT_MIN = 20;

/** Різниця двох часів доби в хвилинах (через північ — коротшим боком); null — часу немає. */
function shiftMinutes(a: string, b: string): number | null {
  const fwd = durationMinutesBetween(a, b);
  return fwd == null ? null : Math.min(fwd, 24 * 60 - fwd);
}

/**
 * Наскільки рядок сторінки схожий на рядок бази з іншим номером (менше — ближче), null — це різні поїзди.
 * Той самий поїзд: клас номера той самий (3 цифри — регіональний, 4 — приміський), є спільні дні, а
 * відправлення або прибуття майже не змінилось (з новим розкладом поїзд може починати з іншої станції Києва).
 */
function renumberDistance(d: EltrainRow, e: EltrainRow): number | null {
  if (digits(d.tripNumber).length !== digits(e.tripNumber).length) return null;
  const days = normalizeActiveWeekdays(e.activeWeekdays);
  if (!normalizeActiveWeekdays(d.activeWeekdays).some((x) => days.includes(x))) return null;
  const dep = shiftMinutes(d.departureTime, e.departureTime);
  const arr = shiftMinutes(d.arrivalTime, e.arrivalTime);
  const near = [dep, arr].filter((x): x is number => x != null);
  if (!near.length || Math.min(...near) > RENUMBER_MAX_SHIFT_MIN) return null;
  return near.reduce((sum, x) => sum + x, 0);
}

/**
 * Що змінити в рядках пари. Зіставлення: номер + час відправлення → номер + станція посадки → номер,
 * коли з таким номером лишився один рядок з кожного боку → перенумеровані: номера сторінки немає в базі,
 * номера бази немає на сторінці, а час майже той самий (найближчі пари першими). Решта сторінки — нові,
 * решта бази — скасовані.
 */
export function planPair(desired: EltrainRow[], existing: ExistingEltrainRow[]): EltrainPlan {
  const leftD = desired.map((r) => pickRow(r));
  const leftE = [...existing];
  const pairs: Array<[EltrainRow, ExistingEltrainRow]> = [];
  const take = (match: (d: EltrainRow, e: ExistingEltrainRow) => boolean, onlySingle = false) => {
    for (let i = 0; i < leftD.length; ) {
      const d = leftD[i]!;
      const candidates = leftE.filter((e) => match(d, e));
      const sameNumberD = leftD.filter((x) => digits(x.tripNumber) === digits(d.tripNumber));
      if (candidates.length === 1 && (!onlySingle || sameNumberD.length === 1)) {
        pairs.push([d, candidates[0]!]);
        leftE.splice(leftE.indexOf(candidates[0]!), 1);
        leftD.splice(i, 1);
      } else {
        i++;
      }
    }
  };
  const sameNumber = (d: EltrainRow, e: ExistingEltrainRow) => digits(d.tripNumber) === digits(e.tripNumber);
  take((d, e) => sameNumber(d, e) && d.departureTime === e.departureTime);
  take((d, e) => sameNumber(d, e) && lower(d.boardingPlace) === lower(e.boardingPlace ?? ''));
  take(sameNumber, true);

  // УЗ час від часу змінює номери (26.12.2026: 6613 → 6609, 6621 → 6615) — це той самий поїзд, а не скасований і новий
  const pageNumbers = new Set(desired.map((r) => digits(r.tripNumber)));
  const baseNumbers = new Set(existing.map((r) => digits(r.tripNumber)));
  const renumbered = leftD
    .filter((d) => !baseNumbers.has(digits(d.tripNumber)))
    .flatMap((d) =>
      leftE
        .filter((e) => !pageNumbers.has(digits(e.tripNumber)))
        .map((e) => ({ d, e, distance: renumberDistance(d, e) }))
    )
    .filter((x): x is { d: EltrainRow; e: ExistingEltrainRow; distance: number } => x.distance != null)
    .sort((a, b) => a.distance - b.distance);
  for (const { d, e } of renumbered) {
    if (!leftD.includes(d) || !leftE.includes(e)) continue;
    pairs.push([d, e]);
    leftD.splice(leftD.indexOf(d), 1);
    leftE.splice(leftE.indexOf(e), 1);
  }

  const update: EltrainUpdate[] = [];
  let unchanged = 0;
  for (const [d, e] of pairs) {
    const before = pickRow(e);
    if (sameRow(before, d)) unchanged++;
    else update.push({ id: e.id, before, after: d });
  }
  return { create: leftD, update, remove: leftE, unchanged };
}

/** Ціна нового рейсу — найчастіша ціна пари серед поїздів того ж класу (3 цифри — регіональний, 4 — приміський). */
export function inheritPrice(tripNumber: string, existing: Array<{ tripNumber: string; priceUah: number | null }>): number | null {
  const cls = digits(tripNumber).length;
  const counts = new Map<number, number>();
  for (const e of existing) {
    if (e.priceUah == null || digits(e.tripNumber).length !== cls) continue;
    counts.set(e.priceUah, (counts.get(e.priceUah) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [price, n] of counts) {
    if (n > bestCount) {
      best = price;
      bestCount = n;
    }
  }
  return best;
}

/** Пара втратила б більшу частину рейсів — найімовірніше, сторінку розібрано не так. */
export function looksLikeBadParse(plan: EltrainPlan, existingCount: number): boolean {
  if (existingCount === 0) return false;
  return plan.remove.length > Math.max(2, Math.floor(existingCount / 2));
}

export type EltrainPairReport = {
  url: string;
  route: string;
  status: 'ok' | 'skipped' | 'error';
  reason?: string;
  created: EltrainRow[];
  updated: EltrainUpdate[];
  removed: EltrainRow[];
  unchanged: number;
  /** Рейси, які не вдалося записати (час зайнятий іншим рядком маршруту тощо). */
  conflicts: Array<{ row: EltrainRow; error: string }>;
};

export type EltrainSyncReport = {
  dryRun: boolean;
  pairs: EltrainPairReport[];
  errors: Array<{ url: string; error: string }>;
};

export type EltrainSyncDeps = {
  fetchPage?: (url: string) => Promise<string>;
  sources?: EltrainSource[];
  dryRun?: boolean;
  /** Застосувати навіть там, де зникла б більша частина рейсів пари. */
  force?: boolean;
  now?: () => Date;
  log?: (m: string) => void;
};

const MANAGED_SELECT = {
  id: true,
  tripNumber: true,
  departureTime: true,
  arrivalTime: true,
  durationMinutes: true,
  activeWeekdays: true,
  boardingPlace: true,
  alightingPlace: true,
  priceUah: true,
  ticketPurchaseUrl: true,
} as const;

function toExisting(s: {
  id: number;
  tripNumber: string | null;
  departureTime: string;
  arrivalTime: string | null;
  durationMinutes: number | null;
  activeWeekdays: unknown;
  boardingPlace: string | null;
  alightingPlace: string | null;
  priceUah: number | null;
  ticketPurchaseUrl: string | null;
}): ExistingEltrainRow {
  return {
    id: s.id,
    tripNumber: s.tripNumber ?? '',
    departureTime: s.departureTime,
    arrivalTime: s.arrivalTime ?? '',
    durationMinutes: s.durationMinutes,
    activeWeekdays: normalizeActiveWeekdays(s.activeWeekdays),
    boardingPlace: s.boardingPlace ?? '',
    alightingPlace: s.alightingPlace ?? '',
    priceUah: s.priceUah,
    ticketPurchaseUrl: s.ticketPurchaseUrl,
  };
}

/** Час рейсу, поки інший рейс того ж маршруту переїжджає на його місце (унікальність tripRouteId + час). */
const parkedTime = (id: number) => `~${id}`;

async function syncPair(
  prisma: PrismaClient,
  url: string,
  pair: EltrainPair,
  trains: EltrainTrain[],
  opts: { dryRun: boolean; force: boolean; fallbackTicketUrl: string | null }
): Promise<EltrainPairReport> {
  const slug = buildLegacyRouteKey(pair.from, pair.to, []);
  const report: EltrainPairReport = {
    url,
    route: slug,
    status: 'ok',
    created: [],
    updated: [],
    removed: [],
    unchanged: 0,
    conflicts: [],
  };
  const tripRoute = await prisma.tripRoute.findUnique({ where: { slug } });
  if (!tripRoute) {
    return { ...report, status: 'error', reason: `Маршруту ${slug} немає в базі (адмінка → «Маршрути»)` };
  }

  const desired = rowsForPair(trains, pair);
  const managed = await prisma.schedule.findMany({
    where: { tripRouteId: tripRoute.id, vehicleType: 'elektrichka', timetableSourceUrl: url },
    select: MANAGED_SELECT,
    orderBy: { departureTime: 'asc' },
  });
  const existing = managed.map(toExisting);
  if (desired.length === 0) {
    return existing.length
      ? { ...report, status: 'skipped', reason: 'на сторінці жодного поїзда цієї пари — нічого не чіпаю' }
      : report;
  }

  const plan = planPair(desired, existing);
  report.unchanged = plan.unchanged;
  if (!opts.force && looksLikeBadParse(plan, existing.length)) {
    const gone = plan.remove.map((r) => `№${r.tripNumber} ${r.departureTime}`).join(', ');
    return {
      ...report,
      status: 'skipped',
      reason: `зникло б ${plan.remove.length} з ${existing.length} рейсів (${gone}) — схоже на збій сторінки, нічого не змінено; застосувати можна вручну з force`,
    };
  }

  // Час, зайнятий рядком того ж маршруту, якого синхронізація не веде (маршрутка, ручна електричка)
  const foreign = await prisma.schedule.findMany({
    where: { tripRouteId: tripRoute.id, NOT: { id: { in: managed.map((m) => m.id) } } },
    select: { id: true, departureTime: true, vehicleType: true },
  });
  const foreignAt = new Map(foreign.map((f) => [f.departureTime, f]));
  const clash = (row: EltrainRow) => {
    const f = foreignAt.get(row.departureTime);
    return f ? `час ${row.departureTime} уже зайнятий рядком #${f.id} (${f.vehicleType}) цього маршруту` : null;
  };

  const updates = plan.update.filter((u) => {
    const err = clash(u.after);
    if (err) report.conflicts.push({ row: u.after, error: err });
    return !err;
  });
  const creates = plan.create.filter((row) => {
    const err = clash(row);
    if (err) report.conflicts.push({ row, error: err });
    return !err;
  });
  // Бронювань на електрички немає (сайт їх не приймає), але FK Restrict — перевіряємо
  const removable: ExistingEltrainRow[] = [];
  for (const r of plan.remove) {
    const bookings = await prisma.booking.count({ where: { scheduleId: r.id } });
    if (bookings > 0) report.conflicts.push({ row: pickRow(r), error: `рейс скасовано, але має ${bookings} бронювань — не видаляю` });
    else removable.push(r);
  }

  report.created = creates;
  report.updated = updates;
  report.removed = removable.map(pickRow);
  if (opts.dryRun || (!creates.length && !updates.length && !removable.length)) return report;

  const ticketPurchaseUrl = existing.find((e) => e.ticketPurchaseUrl)?.ticketPurchaseUrl ?? opts.fallbackTicketUrl;
  if (creates.length && !ticketPurchaseUrl) {
    return { ...report, status: 'error', reason: 'немає посилання на квитки для нових рейсів (ticketPurchaseUrl)', created: [] };
  }

  await prisma.$transaction(async (tx) => {
    if (removable.length) await tx.schedule.deleteMany({ where: { id: { in: removable.map((r) => r.id) } } });
    const moving = updates.filter((u) => u.before.departureTime !== u.after.departureTime);
    for (const u of moving) {
      await tx.schedule.update({ where: { id: u.id }, data: { departureTime: parkedTime(u.id) } });
    }
    for (const u of updates) {
      await tx.schedule.update({
        where: { id: u.id },
        data: {
          tripNumber: u.after.tripNumber,
          // у старих рядках тут підпис «Електричка 6613» — з новим номером він хибний
          ...(digits(u.before.tripNumber) !== digits(u.after.tripNumber) ? { supportPhone: null } : {}),
          departureTime: u.after.departureTime,
          arrivalTime: u.after.arrivalTime,
          durationMinutes: u.after.durationMinutes,
          activeWeekdays: u.after.activeWeekdays,
          boardingPlace: u.after.boardingPlace,
          alightingPlace: u.after.alightingPlace,
        },
      });
    }
    for (const row of creates) {
      await tx.schedule.create({
        data: {
          route: slug,
          tripRouteId: tripRoute.id,
          startPointId: tripRoute.startPointId,
          endPointId: tripRoute.endPointId,
          viaPointIds: [],
          vehicleType: 'elektrichka',
          tripNumber: row.tripNumber,
          departureTime: row.departureTime,
          arrivalTime: row.arrivalTime,
          durationMinutes: row.durationMinutes,
          activeWeekdays: row.activeWeekdays,
          boardingPlace: row.boardingPlace,
          alightingPlace: row.alightingPlace,
          priceUah: inheritPrice(row.tripNumber, existing),
          ticketPurchaseUrl,
          timetableSourceUrl: url,
        },
      });
    }
  });
  return report;
}

/** Прибирає електрички на окремі дати, остання з яких минула. Рядок із бронюваннями лишає (FK Restrict). */
async function removeExpiredDatedTrains(prisma: PrismaClient, now: Date): Promise<string[]> {
  const today = kyivClock(now).date;
  const manual = await prisma.schedule.findMany({
    where: { vehicleType: 'elektrichka', timetableSourceUrl: null },
    select: { id: true, route: true, tripNumber: true, departureTime: true, runDates: true },
  });
  const removed: string[] = [];
  for (const s of manual.filter((x) => runDatesExpired(x.runDates, today))) {
    if ((await prisma.booking.count({ where: { scheduleId: s.id } })) > 0) continue;
    await prisma.schedule.deleteMany({ where: { id: { in: [s.id] } } });
    removed.push(`№${s.tripNumber ?? '?'} ${s.route} ${s.departureTime}`);
  }
  return removed;
}

/** Синхронізує всі пари всіх сторінок. Помилка однієї сторінки не зупиняє інші. */
export async function runEltrainSync(prisma: PrismaClient, deps: EltrainSyncDeps = {}): Promise<EltrainSyncReport> {
  const sources = deps.sources ?? ELTRAIN_SOURCES;
  const fetchPage = deps.fetchPage ?? fetchEltrainPage;
  const dryRun = Boolean(deps.dryRun);
  const force = Boolean(deps.force);
  const report: EltrainSyncReport = { dryRun, pairs: [], errors: [] };
  if (!dryRun) {
    const expired = await removeExpiredDatedTrains(prisma, deps.now?.() ?? new Date());
    if (expired.length) (deps.log ?? console.log)(`🚆 Електрички на окремі дати минули, прибрано: ${expired.join(', ')}`);
  }
  const anyTicket = await prisma.schedule.findFirst({
    where: { vehicleType: 'elektrichka', NOT: { ticketPurchaseUrl: null } },
    select: { ticketPurchaseUrl: true },
    orderBy: { id: 'asc' },
  });
  for (const source of sources) {
    let trains: EltrainTrain[];
    try {
      trains = parseEltrainTimetable(await fetchPage(source.url));
    } catch (e) {
      report.errors.push({ url: source.url, error: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (trains.length < MIN_TRAINS_PER_PAGE) {
      report.errors.push({ url: source.url, error: `розібрано лише ${trains.length} поїздів — сторінка змінилась або не завантажилась` });
      continue;
    }
    for (const pair of source.pairs) {
      try {
        report.pairs.push(
          await syncPair(prisma, source.url, pair, trains, {
            dryRun,
            force,
            fallbackTicketUrl: anyTicket?.ticketPurchaseUrl ?? null,
          })
        );
      } catch (e) {
        report.pairs.push({
          url: source.url,
          route: buildLegacyRouteKey(pair.from, pair.to, []),
          status: 'error',
          reason: e instanceof Error ? e.message : String(e),
          created: [],
          updated: [],
          removed: [],
          unchanged: 0,
          conflicts: [],
        });
      }
    }
  }
  return report;
}

export function reportHasChanges(r: EltrainSyncReport): boolean {
  return r.pairs.some((p) => p.created.length || p.updated.length || p.removed.length);
}

export function reportHasProblems(r: EltrainSyncReport): boolean {
  return r.errors.length > 0 || r.pairs.some((p) => p.status !== 'ok' || p.conflicts.length > 0);
}

const ROUTE_UK: Record<string, string> = { Kyiv: 'Київ', Malyn: 'Малин', Korosten: 'Коростень' };
const DAY_UK = ['', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'];

function routeUk(slug: string): string {
  const [a, b] = slug.split('-');
  return `${ROUTE_UK[a!] ?? a} → ${ROUTE_UK[b!] ?? b}`;
}

function daysUk(days: number[]): string {
  const d = normalizeActiveWeekdays(days);
  if (d.length === 7) return 'щодня';
  return d.map((x) => DAY_UK[x]).join(',');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function rowLine(r: EltrainRow): string {
  return `№${esc(r.tripNumber)} ${r.departureTime}→${r.arrivalTime || '?'} (${daysUk(r.activeWeekdays)}, ${esc(r.boardingPlace)} → ${esc(r.alightingPlace || '?')})`;
}

/** Повідомлення в адмін-чат: що змінилось і що не вдалось. */
export function eltrainSyncAlertHtml(r: EltrainSyncReport): string {
  const title = reportHasChanges(r)
    ? r.dryRun
      ? '🚆 <b>Розклад електричок (ПЗЗ): що змінилось би</b>'
      : '🚆 <b>Розклад електричок (ПЗЗ) оновлено</b>'
    : '⚠️ <b>Розклад електричок (ПЗЗ): не все вдалось оновити</b>';
  const lines: string[] = [title];
  for (const p of r.pairs) {
    const part: string[] = [];
    for (const c of p.created) part.push(`  ➕ ${rowLine(c)}`);
    for (const u of p.updated) part.push(`  ✏️ ${rowLine(u.before)} → ${rowLine(u.after)}`);
    for (const x of p.removed) part.push(`  ➖ ${rowLine(x)}`);
    for (const c of p.conflicts) part.push(`  ⚠️ ${rowLine(c.row)}: ${esc(c.error)}`);
    if (p.status !== 'ok') part.push(`  ⚠️ ${esc(p.reason ?? p.status)}`);
    if (part.length) lines.push('', `<b>${routeUk(p.route)}</b>`, ...part);
  }
  for (const e of r.errors) lines.push('', `⚠️ ${esc(e.url)}: ${esc(e.error)}`);
  return lines.join('\n');
}

export function eltrainSyncSummary(r: EltrainSyncReport): string {
  const sum = (f: (p: EltrainPairReport) => number) => r.pairs.reduce((n, p) => n + f(p), 0);
  return (
    `нових ${sum((p) => p.created.length)}, змінено ${sum((p) => p.updated.length)}, ` +
    `прибрано ${sum((p) => p.removed.length)}, без змін ${sum((p) => p.unchanged)}, ` +
    `проблем ${r.errors.length + r.pairs.filter((p) => p.status !== 'ok' || p.conflicts.length).length}`
  );
}

/** Відбиток проблем звіту: та сама проблема на кожному тіку не шле повідомлення повторно. */
export function problemSignature(r: EltrainSyncReport): string {
  const parts = [
    ...r.errors.map((e) => `${e.url}:${e.error}`),
    ...r.pairs.filter((p) => p.status !== 'ok').map((p) => `${p.route}:${p.status}:${p.reason ?? ''}`),
    ...r.pairs.flatMap((p) => p.conflicts.map((c) => `${p.route}:${c.row.tripNumber}:${c.row.departureTime}:${c.error}`)),
  ];
  return parts.sort().join('\n');
}

/**
 * Тік фонової задачі: синхронізує й повідомляє адмін-чат про зміни; про проблеми — лише коли їхній склад
 * змінився з минулого повідомлення (стан у пам'яті процесу, після деплою — одне повторне).
 */
export function createEltrainSyncTick(
  prisma: PrismaClient,
  deps: { notify: (html: string) => Promise<unknown>; fetchPage?: (url: string) => Promise<string>; log?: (m: string) => void }
): () => Promise<EltrainSyncReport> {
  let lastProblems = '';
  const log = deps.log ?? ((m: string) => console.log(m));
  return async () => {
    const report = await runEltrainSync(prisma, { fetchPage: deps.fetchPage, log });
    const problems = problemSignature(report);
    const newProblems = problems !== '' && problems !== lastProblems;
    if (reportHasChanges(report) || newProblems) {
      log(`🚆 Електрички ПЗЗ: ${eltrainSyncSummary(report)}`);
      await deps.notify(eltrainSyncAlertHtml(report));
    }
    lastProblems = problems;
    return report;
  };
}
