/**
 * «Маячок» (Docs/transport-rides-roadmap.md): знімок маршруту на мить старту поїздки. Усе, що потрібно розбору
 * треку й привʼязці до рейсу, без датасету: ланцюжки маршруту з координатами (туди, назад, варіанти шляху, разом із
 * технічними точками), звʼязки через кінцеві (остання зупинка одного ланцюжка — перша іншого) і рейси-кандидати
 * доби з секундами розкладу за вершинами ланцюжка. План — простий JSON: він зберігатиметься в поїздці разом із
 * ревізією датасету, тож пізніша правка розкладу не змінить уже розпочату поїздку.
 *
 * Чистий модуль: без Prisma й без `Date.now()`.
 */
import type { TransportDataset } from '../local-transport';
import { DEFAULT_SEC, makeSegSec, resolveTripChain, type Direction } from '../gtfs-stop-times';
import { kyivClock, kyivServiceTimeMs, shiftDate } from '../kyiv-time';
import { tripRunsOnDate } from '../service-calendar';
import { chainLinesForRoute } from '../transport-chains';
import { buildChainLine, type ChainLine } from '../transport-gps-times';
import { computeTripTiming, parseClockMins, parseTimepoints } from '../trip-timing';

export const RIDE_PLAN_VERSION = 1;
/** до цієї київської години кандидатами є ще й учорашні рейси */
export const SERVICE_DAY_CARRY_MIN = 180;
/** учорашній рейс — кандидат, якщо за розкладом закінчився не раніше ніж за стільки до старту, хв */
const CARRY_ENDED_AGO_MIN = 60;

export interface PlanChain {
  /** `there` | `back` | id варіанта шляху */
  key: string;
  direction: Direction;
  variantId: string | null;
  ids: string[];
  /** технічна точка (`mapOnly`): лише вигинає лінію, зупинкою не є */
  technical: boolean[];
  lat: number[];
  lng: number[];
}

export interface PlanTrip {
  tripId: string;
  /** київська доба розкладу, YYYY-MM-DD */
  serviceDate: string;
  /** номер ланцюжка в `chains` */
  chain: number;
  /** відправлення з першої обслуговуваної зупинки, UTC мс */
  departMs: number;
  /** перша й остання обслуговувані вершини ланцюжка (укорочений рейс — лише свій зріз) */
  from: number;
  to: number;
  /** секунди розкладу від відправлення для вершин `from..to` */
  sec: number[];
  /** вершини з офіційним часом: відправлення, опорні часи, прибуття (`arrivalTime`, коли воно стискає рейс) */
  anchors: number[];
}

export interface RidePlan {
  v: number;
  routeId: string;
  /** ревізія датасету, з якого знято план */
  revision: string | null;
  /** мить старту, UTC мс */
  at: number;
  chains: PlanChain[];
  /** [a, b]: остання зупинка ланцюжка a — перша зупинка ланцюжка b (їдемо далі через кінцеву) */
  links: Array<[number, number]>;
  trips: PlanTrip[];
  /** картка рейсу, яку обрала людина; null — «сідаю в інший автобус» або рейсу немає серед кандидатів */
  picked: { tripId: string; serviceDate: string } | null;
}

/**
 * План із рядка поїздки. null — плану цієї версії там немає: поїздку почали до деплою з іншим форматом плану або
 * рядок зіпсовано. Розбір такого плану не читає, тож сервер завершує поїздку з тим, що вже зараховано.
 */
export function readRidePlan(raw: unknown): RidePlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const plan = raw as Partial<RidePlan>;
  if (plan.v !== RIDE_PLAN_VERSION) return null;
  if (!Array.isArray(plan.chains) || !plan.chains.length || !Array.isArray(plan.links) || !Array.isArray(plan.trips)) return null;
  const chainsOk = plan.chains.every((c) => c && Array.isArray(c.ids) && Array.isArray(c.technical) && Array.isArray(c.lat) && Array.isArray(c.lng) && c.ids.length === c.lat.length && c.ids.length === c.lng.length);
  return chainsOk ? (plan as RidePlan) : null;
}

export interface BuildRidePlanOptions {
  routeId: string;
  /** мить старту поїздки */
  at: Date | number;
  pickedTripId?: string | null;
}

/** План поїздки маршрутом; null — маршруту немає або в нього немає жодної лінії з координатами */
export function buildRidePlan(dataset: TransportDataset, opts: BuildRidePlanOptions): RidePlan | null {
  const route = dataset.routes.find((r) => r.id === opts.routeId);
  const at = opts.at instanceof Date ? opts.at.getTime() : Number(opts.at);
  if (!route || !Number.isFinite(at)) return null;

  const stops = new Map(dataset.stops.map((s) => [s.id, s]));
  const routeStops = dataset.routeStops.filter((x) => x.routeId === route.id);
  const variants = route.variants ?? [];
  const chains: PlanChain[] = chainLinesForRoute(routeStops, variants, stops).map((c) => ({
    key: c.key,
    direction: c.direction,
    variantId: c.variantId,
    ids: c.points.map((p) => p.id),
    technical: c.points.map((p) => p.technical),
    lat: c.points.map((p) => p.lat),
    lng: c.points.map((p) => p.lng),
  }));
  if (!chains.length) return null;

  const links: Array<[number, number]> = [];
  chains.forEach((a, i) => {
    const last = lastStopId(a);
    chains.forEach((b, j) => {
      if (i !== j && last !== null && last === firstStopId(b)) links.push([i, j]);
    });
  });

  const segments: Record<string, number> = {};
  for (const seg of dataset.segments) {
    if (seg.routeId === route.id) segments[`${seg.routeId}|${seg.fromStopId}|${seg.toStopId}`] = seg.seconds;
  }
  const defaultSec = Number((dataset.meta as { defaultSec?: unknown })?.defaultSec) || DEFAULT_SEC;
  const segSec = makeSegSec(segments, defaultSec, route.id);

  const now = kyivClock(new Date(at));
  const dates = now.mins < SERVICE_DAY_CARRY_MIN ? [shiftDate(now.date, -1), now.date] : [now.date];
  const trips: PlanTrip[] = [];
  for (const serviceDate of dates) {
    for (const trip of dataset.trips) {
      if (trip.routeId !== route.id || !tripRunsOnDate(trip.serviceId, serviceDate)) continue;
      const departureMins = parseClockMins(trip.departureTime);
      if (departureMins === null) continue;
      const resolved = resolveTripChain(trip, routeStops, variants);
      const chain = chains.findIndex((c) => c.key === (resolved.variantId ?? resolved.direction));
      if (chain < 0) continue;
      const timing = computeTripTiming(resolved.chainKeys, segSec, {
        departureMins,
        arrivalMins: parseClockMins(trip.arrivalTime),
        startStopId: trip.startStopId || null,
        endStopId: trip.endStopId || null,
        timepoints: parseTimepoints(trip.timepoints),
      });
      if (!timing) continue;
      // вершини плану — лише точки з координатами, тож час беремо за id, а не за позицією в ланцюжку датасету
      const ids = chains[chain].ids;
      const served = ids.map((id) => Object.prototype.hasOwnProperty.call(timing.minsByStop, id));
      const from = served.indexOf(true);
      const to = served.lastIndexOf(true);
      if (from < 0 || to <= from || served.slice(from, to + 1).includes(false)) continue;
      const departMs = kyivServiceTimeMs(serviceDate, departureMins);
      if (departMs === null) continue;
      const sec = ids.slice(from, to + 1).map((id) => Math.round((timing.minsByStop[id] - departureMins) * 60));
      if (serviceDate !== now.date && departMs + sec[sec.length - 1] * 1000 < at - CARRY_ENDED_AGO_MIN * 60_000) continue;
      const anchorIds = new Set<string>([ids[from]]);
      for (const index of timing.timepointIndexes) anchorIds.add(resolved.chainKeys[index]);
      // прибуття — офіційний час, лише коли воно справді стиснуло рейс: сегменти, що вкладаються у вікно, не розтягуються
      if (!timing.timepointIndexes.length && timing.factor < 1) anchorIds.add(ids[to]);
      const anchors: number[] = [];
      for (let k = from; k <= to; k++) if (anchorIds.has(ids[k])) anchors.push(k);
      trips.push({ tripId: trip.id, serviceDate, chain, departMs, from, to, sec, anchors });
    }
  }
  trips.sort((a, b) => a.departMs - b.departMs || a.tripId.localeCompare(b.tripId));

  const pickedId = opts.pickedTripId ? String(opts.pickedTripId) : '';
  // та сама картка буває в учорашній і сьогоднішній добі — беремо ближчу до миті старту
  const pickedTrip = trips
    .filter((t) => t.tripId === pickedId)
    .sort((a, b) => Math.abs(a.departMs - at) - Math.abs(b.departMs - at))[0];

  return {
    v: RIDE_PLAN_VERSION,
    routeId: route.id,
    revision: dataset.revision ?? null,
    at,
    chains,
    links,
    trips,
    picked: pickedTrip ? { tripId: pickedTrip.tripId, serviceDate: pickedTrip.serviceDate } : null,
  };
}

function firstStopId(chain: PlanChain): string | null {
  const i = chain.technical.indexOf(false);
  return i < 0 ? null : chain.ids[i];
}

function lastStopId(chain: PlanChain): string | null {
  const i = chain.technical.lastIndexOf(false);
  return i < 0 ? null : chain.ids[i];
}

const LINES = new WeakMap<RidePlan, ChainLine[]>();

/** Лінії ланцюжків плану (метри на площині, відстань уздовж лінії); рахуються один раз на план */
export function planLines(plan: RidePlan): ChainLine[] {
  let lines = LINES.get(plan);
  if (!lines) {
    lines = plan.chains.map((c) => buildChainLine(c.ids.map((id, i) => ({ id, lat: c.lat[i], lng: c.lng[i], technical: c.technical[i] }))));
    LINES.set(plan, lines);
  }
  return lines;
}

/** Довжина ланцюжка, м */
export function chainLength(plan: RidePlan, chain: number): number {
  const at = planLines(plan)[chain].at;
  return at[at.length - 1] ?? 0;
}

export interface PlanStop {
  stopId: string;
  /** вершина ланцюжка */
  index: number;
  /** відстань від початку лінії, м */
  s: number;
}

/** Справжні зупинки ланцюжка в порядку руху */
export function chainStops(plan: RidePlan, chain: number): PlanStop[] {
  const c = plan.chains[chain];
  const at = planLines(plan)[chain].at;
  const out: PlanStop[] = [];
  c.ids.forEach((stopId, index) => {
    if (!c.technical[index]) out.push({ stopId, index, s: at[index] });
  });
  return out;
}

/** Ланцюжки, якими можна їхати далі після кінцевої цього */
export function linkedChains(plan: RidePlan, chain: number): number[] {
  return plan.links.filter(([a]) => a === chain).map(([, b]) => b);
}

/** Межі зрізу рейсу вздовж лінії його ланцюжка, м */
export function tripSpan(plan: RidePlan, trip: PlanTrip): { from: number; to: number } {
  const at = planLines(plan)[trip.chain].at;
  return { from: at[trip.from], to: at[trip.to] };
}

/**
 * Секунди розкладу від відправлення рейсу в місці `s` його лінії: між вершинами — за відстанню. Місце поза зрізом
 * рейсу притискається до його краю.
 */
export function tripSecAt(plan: RidePlan, trip: PlanTrip, s: number): number {
  const at = planLines(plan)[trip.chain].at;
  if (s <= at[trip.from]) return trip.sec[0];
  if (s >= at[trip.to]) return trip.sec[trip.sec.length - 1];
  let k = trip.from + 1;
  while (k < trip.to && at[k] < s) k++;
  const a = at[k - 1];
  const b = at[k];
  const share = b > a ? (s - a) / (b - a) : 0;
  const before = trip.sec[k - 1 - trip.from];
  return before + share * (trip.sec[k - trip.from] - before);
}

/** Час рейсу за розкладом у місці `s` його лінії, UTC мс */
export function tripTimeAt(plan: RidePlan, trip: PlanTrip, s: number): number {
  return trip.departMs + Math.round(tripSecAt(plan, trip, s) * 1000);
}

/** Час рейсу за розкладом на зупинці, UTC мс; null — рейс її не обслуговує */
export function tripTimeAtStop(plan: RidePlan, trip: PlanTrip, stopId: string): number | null {
  const index = plan.chains[trip.chain].ids.indexOf(stopId);
  if (index < trip.from || index > trip.to) return null;
  return trip.departMs + trip.sec[index - trip.from] * 1000;
}

/** Рейс плану за номером і добою розкладу */
export function findPlanTrip(plan: RidePlan, tripId: string, serviceDate: string): PlanTrip | null {
  return plan.trips.find((t) => t.tripId === tripId && t.serviceDate === serviceDate) ?? null;
}
