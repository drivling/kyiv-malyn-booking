/**
 * «Маячок», фаза 3 (Docs/transport-rides-roadmap.md, «Калібрування й розрахунок „у тіні“»): живий шар із поїздок —
 * що табло показало б, якби поїздки були джерелом `GET /transport/live` (`source: 'rider'`). Поки його бачить лише
 * адмінка (`GET /admin/transport/live`); людям — у фазі 5, перемикачами `publicDelays` / `publicUnscheduled`.
 *
 * - Рахується лише останній відрізок поїздки: попередні рейси вже позаду (автобус поїхав далі через кінцеву).
 * - Відрізок, привʼязаний до рейсу `confident`, — поправка часу цього рейсу; `ambiguous` — у списку «не показали б».
 * - Два пасажири на одному рейсі, чиї автобуси за лінією далі ніж `CONFLICT_GAP_M` один від одного, — одна з
 *   привʼязок хибна: гірша (більша ціна привʼязки) теж іде в «не показали б» з причиною `conflict`. Відстань — за
 *   миттю проїзду спільної зупинки, а без неї — за зсувами, виміряними майже водночас (`busGapM`); інакше не знаємо.
 * - Пасажири одного рейсу, що погоджуються, — одна картка: найсвіжіша поправка, `riders` — скільки їх.
 * - Відрізок поза графіком — рейс поза графіком від останньої пройденої зупинки. Показали б його лише після порога
 *   `unscheduledConfidence`: `two_stops` — дві пройдені зупинки із зупинкою біля них, два пасажири в одному
 *   автобусі або такий самий рейс уже бачили в цей тип дня (`seenBefore`, знахідки графіка); `immediate` — одразу;
 *   `off` — ніколи.
 * - Фаза 5 (публічне табло): рейс несе `passed` — зупинки останнього відрізка з миттю проїзду (табло пише «проїхав о …»
 *   на кожній), рейс поза графіком — `ahead`: час на наступних зупинках до кінця лінії за нашим часом у дорозі.
 *
 * Чистий модуль: «зараз» — параметр.
 */
import type { Direction } from '../gtfs-stop-times';
import { kyivClock, minsToHhmm } from '../kyiv-time';
import { DEFAULT_ESTIMATE, type RideEstimateConfig, type UnscheduledConfidence } from './config';
import { delayAt, lastStopOf, liveExtra, liveTrip, type Freshness } from './estimate';
import { chainStops, findPlanTrip, planLines, tripTimeAtStop, type PlanTrip, type RidePlan } from './plan';
import type { RideSummary, RideSummaryLeg } from './session';

/** автобуси двох пасажирів «одного рейсу» далі за це один від одного за лінією — одна привʼязка хибна, м */
export const CONFLICT_GAP_M = 500;
/** звичайна швидкість міського автобуса з зупинками, коли рейс її не підказує, м/с (≈ 20 км/год) */
export const TYPICAL_SPEED_MPS = 5.5;
/** скільки пройдених зупинок із зупинкою біля них треба рейсу поза графіком на порозі `two_stops` */
export const EXTRA_DWELL_STOPS = 2;

export interface RideLiveSource {
  rideId: number;
  routeId: string;
  plan: RidePlan;
  summary: RideSummary;
}

export interface RiderTripView {
  serviceDate: string;
  tripId: string;
  routeId: string;
  /** обмежене запізнення найсвіжішого з пасажирів, с */
  delaySec: number;
  lastStopId: string | null;
  /** час рейсу на тій зупинці за розкладом, HH:MM */
  lastStopScheduled: string | null;
  /** коли автобус був на тій зупинці, ISO */
  lastStopAt: string | null;
  /** пройдені зупинки відрізка в порядку руху з миттю проїзду (відправлення, а без нього — прибуття), ISO */
  passed: StopAt[];
  lastSeenAt: string;
  freshness: Freshness;
  source: 'rider';
  rideIds: number[];
  riders: number;
}

/** Зупинка й мить на ній, ISO */
export interface StopAt {
  stopId: string;
  at: string;
}

export type HeldReason = 'ambiguous' | 'conflict';

/** Відрізок, якого табло не показало б: привʼязка непевна або суперечить іншому пасажирові */
export interface RiderHeldView {
  rideId: number;
  routeId: string;
  serviceDate: string;
  tripId: string;
  delaySec: number;
  lastSeenAt: string;
  freshness: Freshness;
  reason: HeldReason;
  /** другий кандидат (`ambiguous`) або пасажир, з яким не зійшлися (`conflict`) */
  other: { tripId: string; serviceDate: string } | { rideId: number } | null;
  /** на скільки метрів за лінією розійшлися автобуси (`conflict`) */
  gapM: number | null;
}

export interface RiderExtraView {
  rideIds: number[];
  routeId: string;
  direction: Direction;
  variantId: string | null;
  lastStopId: string;
  lastStopAt: string;
  lastSeenAt: string;
  freshness: Freshness;
  stopsWithDwell: number;
  riders: number;
  /** такий самий рейс уже бачили в цей тип дня (знахідки графіка) */
  seenBefore: boolean;
  /** кінець лінії, якою автобус їде */
  toStopId: string | null;
  /** наступні зупинки до кінця лінії з розрахунковим часом: мить на останній пройденій + наш час у дорозі */
  ahead: StopAt[];
  /** показали б людям за порогом `unscheduledConfidence` */
  shown: boolean;
}

/** Що треба знати, щоб спитати знахідки графіка, чи такий рейс уже бачили: лінія, зупинка й мить на ній */
export interface ExtraSighting {
  routeId: string;
  /** `there` | `back` | id варіанта шляху */
  chainKey: string;
  stopId: string;
  at: number;
}

export interface RiderLiveView {
  trips: RiderTripView[];
  held: RiderHeldView[];
  extra: RiderExtraView[];
}

export interface LiveFromRidesOptions {
  estimate?: RideEstimateConfig;
  unscheduledConfidence?: UnscheduledConfidence;
  /** чи такий самий рейс поза графіком уже бачили в цей тип дня; немає — не бачили */
  seenBefore?: (x: ExtraSighting) => boolean;
}

/** звичайна стоянка на зупинці, коли рейсу плану на цьому ланцюжку немає й час рахуємо за відстанню, с */
export const FALLBACK_DWELL_SEC = 20;

/**
 * Час рейсу поза графіком на наступних зупинках його ланцюжка — до кінця лінії: мить на останній пройденій + наш час у
 * дорозі між зупинками за рейсом плану того самого ланцюжка, найближчим за часом на цій зупинці. Рейс, що доходить до
 * кінця лінії, має перевагу над укороченим; за кінцем укороченого (чи коли рейсу, що обслуговує зупинку, немає) — за
 * відстанню зі звичайною швидкістю й стоянкою.
 */
export function aheadOf(plan: RidePlan, chain: number, lastStopId: string, lastStopAt: number): StopAt[] {
  const stops = chainStops(plan, chain);
  const i = stops.findIndex((x) => x.stopId === lastStopId);
  if (i < 0) return [];
  const index = stops[i].index;
  const endIndex = stops[stops.length - 1].index;
  let best: PlanTrip | null = null;
  let bestRank: [number, number] = [Infinity, Infinity];
  for (const t of plan.trips) {
    if (t.chain !== chain || index < t.from || index >= t.to) continue;
    // [0 — доходить до кінця лінії, 1 — укорочений; різниця часу на цій зупинці]
    const rank: [number, number] = [t.to >= endIndex ? 0 : 1, Math.abs(t.departMs + t.sec[index - t.from] * 1000 - lastStopAt)];
    if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
      best = t;
      bestRank = rank;
    }
  }
  const out: StopAt[] = [];
  // від якої зупинки рахуємо за відстанню: остання пройдена, а за кінцем укороченого рейсу — його кінцева
  let anchor = { s: stops[i].s, ms: lastStopAt, hops: 0 };
  for (const next of stops.slice(i + 1)) {
    let ms: number;
    if (best && next.index <= best.to) {
      ms = lastStopAt + (best.sec[next.index - best.from] - best.sec[index - best.from]) * 1000;
      anchor = { s: next.s, ms, hops: 0 };
    } else {
      anchor.hops += 1;
      ms = anchor.ms + Math.round(((next.s - anchor.s) / TYPICAL_SPEED_MPS + anchor.hops * FALLBACK_DWELL_SEC) * 1000);
    }
    out.push({ stopId: next.stopId, at: iso(ms) });
  }
  return out;
}

/** Кінцева ланцюжка (остання справжня зупинка) */
function chainEnd(plan: RidePlan, chain: number): string | null {
  const stops = chainStops(plan, chain);
  return stops.length ? stops[stops.length - 1].stopId : null;
}

/** Середня швидкість рейсу за розкладом на його зрізі, м/с */
export function tripSpeedMps(plan: RidePlan, trip: PlanTrip): number {
  const at = planLines(plan)[trip.chain]?.at;
  const sec = trip.sec[trip.sec.length - 1] - trip.sec[0];
  if (!at || !(sec > 0)) return TYPICAL_SPEED_MPS;
  const v = (at[trip.to] - at[trip.from]) / sec;
  return Number.isFinite(v) && v > 0 ? v : TYPICAL_SPEED_MPS;
}

const iso = (ms: number) => new Date(ms).toISOString();
const hhmmAt = (ms: number | null) => (ms === null ? null : minsToHhmm(kyivClock(new Date(ms)).mins));

interface TripCandidate {
  rideId: number;
  routeId: string;
  serviceDate: string;
  tripId: string;
  delaySec: number;
  rawDelaySec: number;
  /** мить, у яку виміряно `rawDelaySec` (`leg.lastMoving.t`) */
  rawAt: number;
  speed: number;
  cost: number;
  /** прямо побачені проїзди зупинок відрізка, у порядку руху: стоп → [прибуття, відправлення] */
  seen: Map<string, [number | null, number | null]>;
  lastStopId: string | null;
  lastStopScheduled: string | null;
  lastStopAt: number | null;
  passed: StopAt[];
  lastSeenAt: number;
  freshness: Freshness;
}

/** Зсуви від розкладу, виміряні далі одне від одного за це, між собою не порівнюємо: запізнення автобуса за цей час могло вирости, с */
export const SAME_MOMENT_SEC = 120;

/**
 * Відстань між автобусами двох пасажирів «одного рейсу», м; null — сказати не можна.
 * - Обидва проїхали ту саму зупинку — порівнюємо мить проїзду останньої спільної: той самий автобус проїхав її в ту саму мить.
 * - Спільної зупинки немає, а зсуви виміряно майже водночас (`SAME_MOMENT_SEC`) — різниця зсувів × швидкість.
 * - Інакше (людина вийшла давно, запізнення відтоді могло вирости) — не знаємо, конфлікту не оголошуємо.
 */
function busGapM(a: TripCandidate, b: TripCandidate): number | null {
  const speed = (a.speed + b.speed) / 2;
  let dtSec: number | null = null;
  for (const [stopId, [arrA, depA]] of a.seen) {
    const other = b.seen.get(stopId);
    if (!other) continue;
    const [arrB, depB] = other;
    if (depA !== null && depB !== null) dtSec = (depA - depB) / 1000;
    else if (arrA !== null && arrB !== null) dtSec = (arrA - arrB) / 1000;
  }
  if (dtSec !== null) return Math.abs(dtSec) * speed;
  if (Math.abs(a.rawAt - b.rawAt) > SAME_MOMENT_SEC * 1000) return null;
  return Math.abs(a.rawDelaySec - b.rawDelaySec) * speed;
}

interface ExtraCandidate {
  rideId: number;
  routeId: string;
  plan: RidePlan;
  chain: number;
  key: string;
  direction: Direction;
  variantId: string | null;
  lastStopId: string;
  lastStopAt: number;
  lastSeenAt: number;
  freshness: Freshness;
  stopsWithDwell: number;
  /** останнє місце руху на лінії: за ним вирішуємо, чи два пасажири в одному автобусі */
  s: number;
  t: number;
}

const lastLeg = (summary: RideSummary): RideSummaryLeg | undefined => summary.legs[summary.legs.length - 1];

/**
 * Пройдені зупинки відрізка з миттю проїзду, у порядку руху. Лише ті, які телефон справді бачив: мить проїзду
 * всередині прогалини GPS (`interpolated`) — розрахунок, а табло пише «проїхав о …» як факт.
 */
function passedOf(leg: RideSummaryLeg): StopAt[] {
  const out: StopAt[] = [];
  for (const p of leg.passes) {
    const at = p.departedAt ?? p.arrivedAt;
    if (p.chain === leg.chain && !p.interpolated && at !== null) out.push({ stopId: p.stopId, at: iso(at) });
  }
  return out;
}

/** Чи два пасажири поза графіком в одному автобусі: та сама лінія, і за `TYPICAL_SPEED_MPS` вони поруч */
function sameBus(a: ExtraCandidate, b: ExtraCandidate): boolean {
  if (a.routeId !== b.routeId || a.key !== b.key) return false;
  const projected = b.s + (TYPICAL_SPEED_MPS * (a.t - b.t)) / 1000;
  return Math.abs(a.s - projected) <= CONFLICT_GAP_M;
}

export function liveFromRides(sources: RideLiveSource[], now: number, opts: LiveFromRidesOptions = {}): RiderLiveView {
  const est = opts.estimate ?? DEFAULT_ESTIMATE;
  const threshold = opts.unscheduledConfidence ?? 'two_stops';
  const confident: TripCandidate[] = [];
  const extras: ExtraCandidate[] = [];
  const held: RiderHeldView[] = [];

  for (const src of sources) {
    const leg = lastLeg(src.summary);
    if (!leg) continue;
    if (leg.binding.status === 'unscheduled' || !leg.binding.trip) {
      const extra = liveExtra(src.plan, leg, now, est);
      if (!extra || !leg.lastMoving) continue;
      extras.push({ rideId: src.rideId, plan: src.plan, chain: leg.chain, key: leg.key, ...extra, s: leg.lastMoving.s, t: leg.lastMoving.t });
      continue;
    }
    const trip = findPlanTrip(src.plan, leg.binding.trip.tripId, leg.binding.trip.serviceDate);
    if (!trip) continue;
    const live = liveTrip(src.plan, trip, leg, now, est);
    if (!live || !leg.lastMoving) continue;
    const cand: TripCandidate = {
      rideId: src.rideId,
      routeId: src.routeId,
      serviceDate: live.serviceDate,
      tripId: live.tripId,
      delaySec: live.delaySec,
      rawDelaySec: delayAt(src.plan, trip, leg.lastMoving.s, leg.lastMoving.t),
      rawAt: leg.lastMoving.t,
      speed: tripSpeedMps(src.plan, trip),
      cost: leg.binding.cost ?? 0,
      seen: new Map(leg.passes.filter((p) => p.chain === leg.chain && !p.interpolated).map((p): [string, [number | null, number | null]] => [p.stopId, [p.arrivedAt, p.departedAt]])),
      lastStopId: live.lastStopId,
      lastStopScheduled: live.lastStopId ? hhmmAt(tripTimeAtStop(src.plan, trip, live.lastStopId)) : null,
      lastStopAt: lastStopOf(leg)?.at ?? null,
      passed: passedOf(leg),
      lastSeenAt: live.lastSeenAt,
      freshness: live.freshness,
    };
    if (leg.binding.status === 'ambiguous') {
      held.push({ ...heldOf(cand, 'ambiguous'), other: leg.binding.runnerUp ? { tripId: leg.binding.runnerUp.tripId, serviceDate: leg.binding.runnerUp.serviceDate } : null });
      continue;
    }
    confident.push(cand);
  }

  const trips: RiderTripView[] = [];
  const byTrip = new Map<string, TripCandidate[]>();
  for (const c of confident) {
    const key = `${c.serviceDate}|${c.tripId}`;
    byTrip.set(key, [...(byTrip.get(key) ?? []), c]);
  }
  for (const group of byTrip.values()) {
    group.sort((a, b) => a.cost - b.cost || b.lastSeenAt - a.lastSeenAt || a.rideId - b.rideId);
    const best = group[0];
    const agree: TripCandidate[] = [best];
    for (const c of group.slice(1)) {
      const gapM = busGapM(c, best);
      if (gapM !== null && gapM > CONFLICT_GAP_M) held.push({ ...heldOf(c, 'conflict'), other: { rideId: best.rideId }, gapM: Math.round(gapM) });
      else agree.push(c);
    }
    const fresh = agree.reduce((a, b) => (b.lastSeenAt > a.lastSeenAt ? b : a));
    trips.push({
      serviceDate: fresh.serviceDate,
      tripId: fresh.tripId,
      routeId: fresh.routeId,
      delaySec: fresh.delaySec,
      lastStopId: fresh.lastStopId,
      lastStopScheduled: fresh.lastStopScheduled,
      lastStopAt: fresh.lastStopAt === null ? null : iso(fresh.lastStopAt),
      passed: fresh.passed,
      lastSeenAt: iso(fresh.lastSeenAt),
      freshness: fresh.freshness,
      source: 'rider',
      rideIds: agree.map((c) => c.rideId).sort((a, b) => a - b),
      riders: agree.length,
    });
  }

  const extra: RiderExtraView[] = [];
  const left = [...extras].sort((a, b) => b.lastSeenAt - a.lastSeenAt || a.rideId - b.rideId);
  while (left.length) {
    const head = left.shift()!;
    const group = [head, ...left.filter((c) => sameBus(head, c))];
    for (const c of group.slice(1)) left.splice(left.indexOf(c), 1);
    const stopsWithDwell = Math.max(...group.map((c) => c.stopsWithDwell));
    const sure = stopsWithDwell >= EXTRA_DWELL_STOPS || group.length >= 2;
    // знахідки графіка питаємо лише тоді, коли від них щось залежить
    const seenBefore = threshold !== 'off' && !sure && opts.seenBefore
      ? opts.seenBefore({ routeId: head.routeId, chainKey: head.key, stopId: head.lastStopId, at: head.lastStopAt })
      : false;
    const shown = threshold === 'immediate' || (threshold === 'two_stops' && (sure || seenBefore));
    extra.push({
      rideIds: group.map((c) => c.rideId).sort((a, b) => a - b),
      routeId: head.routeId,
      direction: head.direction,
      variantId: head.variantId,
      lastStopId: head.lastStopId,
      lastStopAt: iso(head.lastStopAt),
      lastSeenAt: iso(head.lastSeenAt),
      freshness: head.freshness,
      stopsWithDwell,
      riders: group.length,
      seenBefore,
      toStopId: chainEnd(head.plan, head.chain),
      ahead: aheadOf(head.plan, head.chain, head.lastStopId, head.lastStopAt),
      shown,
    });
  }

  const byKey = (a: { serviceDate: string; tripId: string }, b: { serviceDate: string; tripId: string }) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
  return {
    trips: trips.sort(byKey),
    held: held.sort((a, b) => byKey(a, b) || a.rideId - b.rideId),
    extra: extra.sort((a, b) => a.routeId.localeCompare(b.routeId) || a.lastStopAt.localeCompare(b.lastStopAt)),
  };
}

function heldOf(c: TripCandidate, reason: HeldReason): RiderHeldView {
  return {
    rideId: c.rideId,
    routeId: c.routeId,
    serviceDate: c.serviceDate,
    tripId: c.tripId,
    delaySec: c.delaySec,
    lastSeenAt: iso(c.lastSeenAt),
    freshness: c.freshness,
    reason,
    other: null,
    gapM: null,
  };
}
