/**
 * «Маячок» (Docs/transport-rides-roadmap.md): розрахунок для табло з уже розібраної поїздки.
 *
 * - Запізнення рейсу — лише з місць, де людина їхала зі швидкістю транспорту (`leg.lastMoving`): той, хто вийшов і
 *   стоїть на зупинці, запізнення не нарощує. Обмежене −5…+30 хв.
 * - Свіжість: `live` (дані не старші 90 с), `recent` (до 15 хв — «за GPS N хв тому»), `stale` (не показуємо).
 * - Рейс поза графіком живе від останньої пройденої зупинки: табло саме рахує час далі за лінією.
 * - Вибірки точності: з проїзду зупинки i прогнозуємо зупинку j тим самим зсувом і порівнюємо з фактом тієї ж
 *   поїздки — і з «лише розкладом».
 *
 * Чистий модуль: «зараз» приходить параметром.
 */
import type { Direction } from '../gtfs-stop-times';
import { DEFAULT_ESTIMATE, type RideEstimateConfig } from './config';
import { tripTimeAt, tripTimeAtStop, type PlanTrip, type RidePlan } from './plan';
import type { RideLeg, StopPass } from './track';

export type Freshness = 'live' | 'recent' | 'stale';

export function freshnessOf(ageSec: number, cfg: RideEstimateConfig = DEFAULT_ESTIMATE): Freshness {
  if (!(ageSec <= cfg.recentSec)) return 'stale';
  return ageSec <= cfg.liveSec ? 'live' : 'recent';
}

export function clampDelaySec(delaySec: number, cfg: RideEstimateConfig = DEFAULT_ESTIMATE): number {
  return Math.round(Math.min(cfg.delayMaxSec, Math.max(cfg.delayMinSec, delaySec)));
}

/** «Факт − розклад» рейсу в місці `s` його лінії в мить `t`, с (без обмеження) */
export function delayAt(plan: RidePlan, trip: PlanTrip, s: number, t: number): number {
  return (t - tripTimeAt(plan, trip, s)) / 1000;
}

/** Остання пройдена зупинка відрізка (разом із зупинкою посадки) і мить, коли автобус був на ній */
export function lastStopOf(leg: RideLeg): { stopId: string; at: number } | null {
  for (let i = leg.passes.length - 1; i >= 0; i--) {
    const p = leg.passes[i];
    const at = p.departedAt ?? p.arrivedAt;
    if (at !== null) return { stopId: p.stopId, at };
  }
  return null;
}

export interface LiveTrip {
  serviceDate: string;
  tripId: string;
  /** на скільки рейс відстає від розкладу (мінус — випереджає), обмежено */
  delaySec: number;
  lastStopId: string | null;
  lastSeenAt: number;
  freshness: Freshness;
}

/**
 * Поправка часу рейсу, до якого привʼязано відрізок. null — на відрізку ще не було руху зі швидкістю транспорту,
 * рейс не від цього ланцюжка або дані застаріли.
 */
export function liveTrip(plan: RidePlan, trip: PlanTrip, leg: RideLeg, now: number, cfg: RideEstimateConfig = DEFAULT_ESTIMATE): LiveTrip | null {
  if (trip.chain !== leg.chain || !leg.lastMoving) return null;
  const freshness = freshnessOf((now - leg.lastMoving.t) / 1000, cfg);
  if (freshness === 'stale') return null;
  return {
    serviceDate: trip.serviceDate,
    tripId: trip.tripId,
    delaySec: clampDelaySec(delayAt(plan, trip, leg.lastMoving.s, leg.lastMoving.t), cfg),
    lastStopId: lastStopOf(leg)?.stopId ?? null,
    lastSeenAt: leg.lastMoving.t,
    freshness,
  };
}

export interface LiveExtra {
  routeId: string;
  direction: Direction;
  variantId: string | null;
  /** остання пройдена зупинка й мить на ній — від неї табло рахує час до кінця лінії */
  lastStopId: string;
  lastStopAt: number;
  lastSeenAt: number;
  freshness: Freshness;
  /** скільки зупинок пройдено зі зупинкою біля них (поріг упевненості «після двох») */
  stopsWithDwell: number;
}

/**
 * зупинка «із зупинкою біля неї»: між входом у радіус зупинки й виходом із нього минуло не менше цього, с (проїзд
 * без зупинки на 30 км/год — 7 с)
 */
export const DWELL_MIN_SEC = 15;

/**
 * Заготовка живого рейсу поза графіком із відрізка, для якого рейсу в розкладі не знайшлося. null — ще не пройдено
 * жодної зупинки або дані застаріли.
 */
export function liveExtra(plan: RidePlan, leg: RideLeg, now: number, cfg: RideEstimateConfig = DEFAULT_ESTIMATE): LiveExtra | null {
  const chain = plan.chains[leg.chain];
  const anchor = lastStopOf(leg);
  if (!chain || !anchor || !leg.lastMoving) return null;
  const lastSeenAt = Math.max(leg.lastMoving.t, anchor.at);
  const freshness = freshnessOf((now - lastSeenAt) / 1000, cfg);
  if (freshness === 'stale') return null;
  return {
    routeId: plan.routeId,
    direction: chain.direction,
    variantId: chain.variantId,
    lastStopId: anchor.stopId,
    lastStopAt: anchor.at,
    lastSeenAt,
    freshness,
    stopsWithDwell: leg.passes.filter((p) => p.counted && p.arrivedAt !== null && p.departedAt !== null && p.departedAt - p.arrivedAt >= DWELL_MIN_SEC * 1000).length,
  };
}

export interface AccuracySample {
  fromStopId: string;
  toStopId: string;
  /** на скільки зупинок уперед прогноз */
  stopsAhead: number;
  /** на скільки секунд розкладу вперед прогноз */
  horizonSec: number;
  /** «факт − прогноз із поправкою», с */
  errorSec: number;
  /** «факт − лише розклад», с */
  scheduleErrorSec: number;
}

const passTime = (p: StopPass, departing: boolean): number | null => (departing ? p.departedAt ?? p.arrivedAt : p.arrivedAt ?? p.departedAt);

/**
 * Вибірки для звіту точності з одного відрізка, привʼязаного до рейсу: кожна пара «зупинка i → пізніша зупинка j»,
 * де обидва проїзди бачено напряму (не через прогалину). Прогноз — розклад j плюс зсув, виміряний на i.
 */
export function accuracySamples(plan: RidePlan, trip: PlanTrip, leg: RideLeg): AccuracySample[] {
  if (trip.chain !== leg.chain) return [];
  const seen = leg.passes
    .filter((p) => p.chain === leg.chain && !p.interpolated)
    .map((p) => ({ p, scheduled: tripTimeAtStop(plan, trip, p.stopId) }))
    .filter((x): x is { p: StopPass; scheduled: number } => x.scheduled !== null);
  const out: AccuracySample[] = [];
  for (let i = 0; i < seen.length; i++) {
    const from = passTime(seen[i].p, true);
    if (from === null) continue;
    for (let j = i + 1; j < seen.length; j++) {
      const actual = seen[j].p.arrivedAt;
      if (actual === null) continue;
      const delay = from - seen[i].scheduled;
      out.push({
        fromStopId: seen[i].p.stopId,
        toStopId: seen[j].p.stopId,
        stopsAhead: j - i,
        horizonSec: Math.round((seen[j].scheduled - seen[i].scheduled) / 1000),
        errorSec: Math.round((actual - (seen[j].scheduled + delay)) / 1000),
        scheduleErrorSec: Math.round((actual - seen[j].scheduled) / 1000),
      });
    }
  }
  return out;
}
