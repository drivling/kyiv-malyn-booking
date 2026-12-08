/**
 * «Маячок», фаза 3 (Docs/transport-rides-roadmap.md, «Знахідки графіка»): що поїздки й позначки «Факт прибуття»
 * кажуть про сам розклад — окремо для буднів, суботи й неділі. Датасет звіт не міняє: вирішує власник.
 *
 * - `unscheduled` — рейс, якого немає в графіку: відрізки поїздок поза графіком і позначки «Автобус тут», що не
 *   влізли у вікно привʼязки (`other_bus`). Час відправлення від першої зупинки лінії відновлюється назад за нашим
 *   часом у дорозі; близькі (≤ `CLUSTER_GAP_MIN`) — один рейс. Поруч — найближчий рейс розкладу тієї лінії: дуже
 *   запізнілий автобус теж опиняється «поза графіком».
 * - `shift` — рейс зі стійким зсувом: щонайменше `SHIFT_MIN_DATES` різних дат, медіана запізнення ≥ `SHIFT_LATE_MIN`
 *   або випередження ≥ `SHIFT_EARLY_MIN` хв. Кілька свідчень за одну дату — медіана цієї дати.
 * - `not_seen` — рейс, якого не бачили: позначки «автобуса не було» щонайменше від `NOT_SEEN_MIN_REPORTS` людей
 *   у дати, коли цього рейсу не бачила ні поїздка, ні позначка «Автобус тут». Із самої відсутності учасників висновку
 *   не робимо.
 *
 * Чистий модуль: датасет, поїздки й позначки приходять параметрами.
 */
import type { TransportDataset } from '../local-transport';
import { makeSegSec, resolveTripChain, tripDirection, type Direction, DEFAULT_SEC } from '../gtfs-stop-times';
import { kyivClock, minsToHhmm, shiftDate } from '../kyiv-time';
import { tripRunsOn } from '../service-calendar';
import { computeTripTiming, parseClockMins } from '../trip-timing';
import { SERVICE_DAY_CARRY_MIN } from './plan';
import type { RideSummary } from './session';

export type DayType = 'weekday' | 'saturday' | 'sunday';
export const DAY_TYPES: readonly DayType[] = ['weekday', 'saturday', 'sunday'];

/** свідчення «поза графіком», ближчі за це за часом відправлення, — один рейс, хв */
export const CLUSTER_GAP_MIN = 10;
export const SHIFT_MIN_DATES = 3;
export const SHIFT_LATE_MIN = 5;
export const SHIFT_EARLY_MIN = 3;
export const NOT_SEEN_MIN_REPORTS = 2;
/** у знахідці — стільки номерів поїздок, не більше */
const RIDE_IDS_MAX = 10;

export function dayTypeOf(serviceDate: string): DayType {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(serviceDate);
  if (!m) return 'weekday';
  const dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  return dow === 6 ? 'saturday' : dow === 0 ? 'sunday' : 'weekday';
}

const runsOnDayType = (serviceId: string | null | undefined, day: DayType) => tripRunsOn(serviceId, day === 'weekday' ? 'weekday' : 'weekend');

interface ModelTrip {
  id: string;
  routeId: string;
  /** `there` | `back` | id варіанта шляху */
  chainKey: string;
  direction: Direction;
  serviceId: string | null;
  /** відправлення з першої обслуговуваної зупинки, як у розкладі */
  departure: string;
  /** те саме відправлення, перенесене на першу зупинку лінії (укорочений рейс), хв від півночі */
  lineStartMins: number;
}

/** Що звіт бере з датасету: наш час від першої зупинки лінії до кожної зупинки й рейси розкладу */
export interface FindingsModel {
  /** `routeId|chainKey` → зупинка → секунди від першої зупинки лінії за нашими сегментами */
  offsets: Map<string, Map<string, number>>;
  trips: Map<string, ModelTrip>;
}

export function findingsModel(dataset: TransportDataset): FindingsModel {
  const offsets = new Map<string, Map<string, number>>();
  const trips = new Map<string, ModelTrip>();
  const defaultSec = Number((dataset.meta as { defaultSec?: unknown })?.defaultSec) || DEFAULT_SEC;
  const segments: Record<string, number> = {};
  for (const seg of dataset.segments) segments[`${seg.routeId}|${seg.fromStopId}|${seg.toStopId}`] = seg.seconds;

  for (const route of dataset.routes) {
    const routeStops = dataset.routeStops.filter((x) => x.routeId === route.id);
    const variants = route.variants ?? [];
    const segSec = makeSegSec(segments, defaultSec, route.id);
    const lines: Array<{ directionId: string; variantId: string | null }> = [
      { directionId: '1', variantId: null },
      { directionId: '0', variantId: null },
      ...variants.map((v) => ({ directionId: String(v.directionId ?? ''), variantId: v.id })),
    ];
    for (const line of lines) {
      const resolved = resolveTripChain({ id: '', routeId: route.id, directionId: line.directionId, variantId: line.variantId }, routeStops, variants);
      const timing = computeTripTiming(resolved.chainKeys, segSec, { departureMins: 0 });
      if (!timing) continue;
      const key = resolved.variantId ?? resolved.direction;
      offsets.set(`${route.id}|${key}`, new Map(Object.entries(timing.minsByStop).map(([id, mins]) => [id, Math.round(mins * 60)])));
    }
    for (const trip of dataset.trips) {
      if (trip.routeId !== route.id) continue;
      const mins = parseClockMins(trip.departureTime);
      if (mins === null) continue;
      const resolved = resolveTripChain(trip, routeStops, variants);
      const chainKey = resolved.variantId ?? resolved.direction;
      const startOffset = trip.startStopId ? (offsets.get(`${route.id}|${chainKey}`)?.get(trip.startStopId) ?? 0) : 0;
      trips.set(trip.id, {
        id: trip.id,
        routeId: route.id,
        chainKey,
        direction: tripDirection(trip.directionId),
        serviceId: trip.serviceId ?? null,
        departure: minsToHhmm(mins),
        lineStartMins: mins - startOffset / 60,
      });
    }
  }
  return { offsets, trips };
}

/** Поїздка для звіту: лише підсумок (план не потрібен) */
export interface FindingsRide {
  rideId: number;
  routeId: string;
  summary: RideSummary;
}

/** Позначка «Факт прибуття» з миттю події (`reportAt` у transport-live.ts) */
export interface FindingsReport {
  id: number;
  kind: string;
  routeId: string;
  tripId: string;
  direction: string;
  stopId: string;
  serviceDate: string;
  delayMin: number | null;
  liveStatus: string | null;
  clientId: string | null;
  at: number;
}

export interface UnscheduledFinding {
  kind: 'unscheduled';
  dayType: DayType;
  routeId: string;
  chainKey: string;
  direction: Direction;
  variantId: string | null;
  /** розрахункове відправлення від першої зупинки лінії: медіана, найраніше й найпізніше, HH:MM */
  departure: string;
  earliest: string;
  latest: string;
  /** різні дати, від нових до старих */
  dates: string[];
  sightings: number;
  rides: number;
  reports: number;
  rideIds: number[];
  /** найближчий рейс розкладу цієї лінії в цей тип дня і різниця «знахідка − він», хв */
  nearest: { tripId: string; departure: string; diffMin: number } | null;
}

export interface ShiftFinding {
  kind: 'shift';
  dayType: DayType;
  routeId: string;
  tripId: string;
  direction: Direction | null;
  /** відправлення рейсу за розкладом; null — рейсу вже немає в датасеті */
  departure: string | null;
  /** медіана, найменше й найбільше «факт − розклад» за датами, хв */
  medianMin: number;
  minMin: number;
  maxMin: number;
  dates: string[];
  rides: number;
  reports: number;
  /** запропонований час відправлення: розклад + медіана */
  suggested: string | null;
}

export interface NotSeenFinding {
  kind: 'not_seen';
  dayType: DayType;
  routeId: string;
  tripId: string;
  direction: Direction | null;
  departure: string | null;
  dates: string[];
  /** різних людей, що позначили «автобуса не було» в ці дати */
  reports: number;
}

export interface ScheduleFindings {
  unscheduled: UnscheduledFinding[];
  shifts: ShiftFinding[];
  notSeen: NotSeenFinding[];
}

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Мить → доба розкладу й хвилини від її півночі (до 03:00 — ще вчорашня доба, хвилини ≥ 1440) */
function serviceClock(ms: number): { serviceDate: string; mins: number } {
  const { date, mins } = kyivClock(new Date(ms));
  return mins < SERVICE_DAY_CARRY_MIN ? { serviceDate: shiftDate(date, -1), mins: mins + 1440 } : { serviceDate: date, mins };
}

interface Sighting {
  routeId: string;
  chainKey: string;
  direction: Direction;
  variantId: string | null;
  serviceDate: string;
  /** розрахункове відправлення від першої зупинки лінії, хв від півночі доби розкладу */
  mins: number;
  rideId: number | null;
}

export function scheduleFindings(model: FindingsModel, rides: FindingsRide[], reports: FindingsReport[]): ScheduleFindings {
  return {
    unscheduled: unscheduledFindings(model, rides, reports),
    shifts: shiftFindings(model, rides, reports),
    notSeen: notSeenFindings(model, rides, reports),
  };
}

function unscheduledFindings(model: FindingsModel, rides: FindingsRide[], reports: FindingsReport[]): UnscheduledFinding[] {
  const sightings: Sighting[] = [];
  const lineStart = (routeId: string, chainKey: string, stopId: string, at: number) => {
    const offset = model.offsets.get(`${routeId}|${chainKey}`)?.get(stopId);
    return offset === undefined ? null : serviceClock(at - offset * 1000);
  };
  for (const ride of rides) {
    for (const leg of ride.summary.legs) {
      if (leg.binding.status !== 'unscheduled' || !leg.passes.some((p) => p.counted)) continue;
      const anchor = leg.passes.find((p) => !p.interpolated && (p.departedAt ?? p.arrivedAt) !== null);
      if (!anchor) continue;
      const at = anchor.departedAt ?? anchor.arrivedAt!;
      const start = lineStart(ride.routeId, leg.key, anchor.stopId, at);
      if (start) sightings.push({ routeId: ride.routeId, chainKey: leg.key, direction: leg.direction, variantId: leg.variantId, ...start, rideId: ride.rideId });
    }
  }
  for (const r of reports) {
    if (r.kind !== 'arrived' || r.liveStatus !== 'other_bus') continue;
    const trip = model.trips.get(r.tripId);
    const direction: Direction = trip?.direction ?? (r.direction === 'there' ? 'there' : 'back');
    const chainKey = trip && trip.routeId === r.routeId ? trip.chainKey : direction;
    const start = lineStart(r.routeId, chainKey, r.stopId, r.at);
    if (start) sightings.push({ routeId: r.routeId, chainKey, direction, variantId: chainKey === direction ? null : chainKey, ...start, rideId: null });
  }

  const groups = new Map<string, Sighting[]>();
  for (const s of sightings) {
    const key = `${dayTypeOf(s.serviceDate)}|${s.routeId}|${s.chainKey}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: UnscheduledFinding[] = [];
  for (const [key, list] of groups) {
    const dayType = key.split('|')[0] as DayType;
    list.sort((a, b) => a.mins - b.mins);
    let cluster: Sighting[] = [];
    const flush = () => {
      if (!cluster.length) return;
      const head = cluster[0];
      const mid = Math.round(median(cluster.map((s) => s.mins)));
      const rideIds = [...new Set(cluster.map((s) => s.rideId).filter((id): id is number => id !== null))].sort((a, b) => b - a);
      let nearest: UnscheduledFinding['nearest'] = null;
      for (const trip of model.trips.values()) {
        if (trip.routeId !== head.routeId || trip.chainKey !== head.chainKey || !runsOnDayType(trip.serviceId, dayType)) continue;
        const diffMin = Math.round(mid - trip.lineStartMins);
        if (!nearest || Math.abs(diffMin) < Math.abs(nearest.diffMin)) nearest = { tripId: trip.id, departure: trip.departure, diffMin };
      }
      out.push({
        kind: 'unscheduled',
        dayType,
        routeId: head.routeId,
        chainKey: head.chainKey,
        direction: head.direction,
        variantId: head.variantId,
        departure: minsToHhmm(mid),
        earliest: minsToHhmm(Math.round(cluster[0].mins)),
        latest: minsToHhmm(Math.round(cluster[cluster.length - 1].mins)),
        dates: [...new Set(cluster.map((s) => s.serviceDate))].sort().reverse(),
        sightings: cluster.length,
        rides: cluster.filter((s) => s.rideId !== null).length,
        reports: cluster.filter((s) => s.rideId === null).length,
        rideIds: rideIds.slice(0, RIDE_IDS_MAX),
        nearest,
      });
      cluster = [];
    };
    for (const s of list) {
      if (cluster.length && s.mins - cluster[cluster.length - 1].mins > CLUSTER_GAP_MIN) flush();
      cluster.push(s);
    }
    flush();
  }
  return out.sort((a, b) => b.dates.length - a.dates.length || b.sightings - a.sightings || DAY_TYPES.indexOf(a.dayType) - DAY_TYPES.indexOf(b.dayType) || a.routeId.localeCompare(b.routeId) || a.departure.localeCompare(b.departure));
}

/** Відстань між двома часами доби з переходом через північ, хв */
const clockGap = (a: number, b: number): number => {
  const d = (((a - b) % 1440) + 1440) % 1440;
  return Math.min(d, 1440 - d);
};

/**
 * Фаза 5: чи рейс поза графіком, що їде зараз, уже бачили в цей тип дня. Відправлення від першої зупинки лінії
 * відновлюється назад нашими сегментами (як у знахідках); такий самий — та сама лінія й тип дня, відправлення не далі
 * `CLUSTER_GAP_MIN` від кластера знахідки, і бачили його в іншу дату, ніж сьогоднішня поїздка.
 */
export function seenBeforeOf(
  model: FindingsModel,
  found: UnscheduledFinding[]
): (x: { routeId: string; chainKey: string; stopId: string; at: number }) => boolean {
  return (x) => {
    const offset = model.offsets.get(`${x.routeId}|${x.chainKey}`)?.get(x.stopId);
    if (offset === undefined) return false;
    const { serviceDate, mins } = serviceClock(x.at - offset * 1000);
    const dayType = dayTypeOf(serviceDate);
    return found.some(
      (f) =>
        f.dayType === dayType &&
        f.routeId === x.routeId &&
        f.chainKey === x.chainKey &&
        f.dates.some((d) => d !== serviceDate) &&
        [f.earliest, f.departure, f.latest].some((t) => {
          const m = parseClockMins(t);
          return m !== null && clockGap(m, mins) <= CLUSTER_GAP_MIN;
        })
    );
  };
}

function shiftFindings(model: FindingsModel, rides: FindingsRide[], reports: FindingsReport[]): ShiftFinding[] {
  // рейс + тип дня → дата → свідчення «факт − розклад», хв
  const groups = new Map<string, { routeId: string; tripId: string; dayType: DayType; byDate: Map<string, number[]>; rides: number; reports: number }>();
  const add = (routeId: string, tripId: string, serviceDate: string, delayMin: number, fromRide: boolean) => {
    const dayType = dayTypeOf(serviceDate);
    const key = `${tripId}|${dayType}`;
    const g = groups.get(key) ?? { routeId, tripId, dayType, byDate: new Map<string, number[]>(), rides: 0, reports: 0 };
    g.byDate.set(serviceDate, [...(g.byDate.get(serviceDate) ?? []), delayMin]);
    if (fromRide) g.rides++;
    else g.reports++;
    groups.set(key, g);
  };
  for (const ride of rides) {
    for (const leg of ride.summary.legs) {
      if (leg.binding.status !== 'confident' || !leg.binding.trip || leg.binding.lateMin === null) continue;
      add(ride.routeId, leg.binding.trip.tripId, leg.binding.trip.serviceDate, leg.binding.lateMin, true);
    }
  }
  for (const r of reports) {
    if (r.kind === 'arrived' && r.liveStatus === 'trip' && r.delayMin !== null) add(r.routeId, r.tripId, r.serviceDate, r.delayMin, false);
  }
  const out: ShiftFinding[] = [];
  for (const g of groups.values()) {
    if (g.byDate.size < SHIFT_MIN_DATES) continue;
    const perDate = [...g.byDate.values()].map(median);
    const mid = median(perDate);
    if (mid < SHIFT_LATE_MIN && mid > -SHIFT_EARLY_MIN) continue;
    const trip = model.trips.get(g.tripId);
    const round = (v: number) => Math.round(v * 10) / 10;
    const departureMins = trip ? parseClockMins(trip.departure) : null;
    out.push({
      kind: 'shift',
      dayType: g.dayType,
      routeId: g.routeId,
      tripId: g.tripId,
      direction: trip?.direction ?? null,
      departure: trip?.departure ?? null,
      medianMin: round(mid),
      minMin: round(Math.min(...perDate)),
      maxMin: round(Math.max(...perDate)),
      dates: [...g.byDate.keys()].sort().reverse(),
      rides: g.rides,
      reports: g.reports,
      suggested: departureMins === null ? null : minsToHhmm(Math.round(departureMins + mid)),
    });
  }
  return out.sort((a, b) => Math.abs(b.medianMin) - Math.abs(a.medianMin) || a.tripId.localeCompare(b.tripId));
}

function notSeenFindings(model: FindingsModel, rides: FindingsRide[], reports: FindingsReport[]): NotSeenFinding[] {
  const seen = new Set<string>();
  for (const ride of rides) {
    for (const leg of ride.summary.legs) {
      if (leg.binding.trip && leg.binding.status !== 'unscheduled') seen.add(`${leg.binding.trip.serviceDate}|${leg.binding.trip.tripId}`);
    }
  }
  for (const r of reports) {
    if (r.kind === 'arrived' && r.liveStatus === 'trip') seen.add(`${r.serviceDate}|${r.tripId}`);
  }
  const groups = new Map<string, { routeId: string; tripId: string; dayType: DayType; dates: Set<string>; people: Set<string> }>();
  for (const r of reports) {
    if (r.kind !== 'missed' || seen.has(`${r.serviceDate}|${r.tripId}`)) continue;
    const dayType = dayTypeOf(r.serviceDate);
    const key = `${r.tripId}|${dayType}`;
    const g = groups.get(key) ?? { routeId: r.routeId, tripId: r.tripId, dayType, dates: new Set<string>(), people: new Set<string>() };
    g.dates.add(r.serviceDate);
    // поріг — різні люди: одна людина, що позначила рейс у кілька дат, — одна; без id браузера — кожна позначка окремо
    g.people.add(r.clientId ?? `#${r.id}`);
    groups.set(key, g);
  }
  const out: NotSeenFinding[] = [];
  for (const g of groups.values()) {
    if (g.people.size < NOT_SEEN_MIN_REPORTS) continue;
    const trip = model.trips.get(g.tripId);
    out.push({
      kind: 'not_seen',
      dayType: g.dayType,
      routeId: g.routeId,
      tripId: g.tripId,
      direction: trip?.direction ?? null,
      departure: trip?.departure ?? null,
      dates: [...g.dates].sort().reverse(),
      reports: g.people.size,
    });
  }
  return out.sort((a, b) => b.reports - a.reports || a.tripId.localeCompare(b.tripId));
}
