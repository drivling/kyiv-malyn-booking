/**
 * Живий час за трекерами (Docs/korosten-live-roadmap.md): звіт точності з уже записаних точок фіду. Табло покаже
 * поправку часу людям лише тоді, коли вона справді краща за «лише розклад» — так само, як у «Маячка»
 * (`rides/accuracy.ts`, ті самі кошики горизонту й та сама таблиця).
 *
 * Для кожної точки руху автобуса рахуємо те, що живий шар показав би в ту мить (`evalAt` — пробіги будуються лише з
 * минулих точок, тож пробіги цілого дня, обрізані до миті, ті самі, що бачив би живий шар). Якщо автобус привʼязано
 * до рейсу (`trip`), прогноз на кожне пізніше місце того самого пробігу = розклад там + зсув, виміряний зараз, що
 * згасає з горизонтом (`fadedDelaySec`, `cfg.fadeSec` — та сама модель, яку побачать люди); факт —
 * мить, коли автобус там справді був. Поруч — «лише розклад» для тих самих пар. Горизонт — хвилини розкладу між
 * місцем виміру й місцем прогнозу.
 *
 * Середня похибка не все: прогноз зсуває час пізніше, коли автобус запізнюється, а він інколи наздоганяє розклад —
 * людина, що прийшла за табло, його пропустить. Тому звіт каже й частку пар, де автобус прийшов раніше за показане
 * більш ніж на хвилину (`earlier`), — для прогнозу й для розкладу.
 *
 * Ще звіт каже, як часто автобус узагалі можна привʼязати (частка `trip` серед точок руху) і наскільки маршрути
 * запізнюються (медіана й межі зсуву) — це звірка розкладу, а не лише живого шару.
 *
 * Чистий модуль.
 */
import { kyivClock } from '../kyiv-time';
import { accuracyTable, type AccuracyTable, type Sample } from '../rides/accuracy';
import { planLines, tripTimeAt, type RidePlan } from '../rides/plan';
import { DEFAULT_TRACKER, evalAt, fadedDelaySec, planRuns, type TrackerConfig, type TrackerPoint } from './live';

export interface DelayStats {
  n: number;
  medianSec: number | null;
  /** 10-й і 90-й перцентилі зсуву, с */
  p10Sec: number | null;
  p90Sec: number | null;
}

/** автобус прийшов раніше за показане більш ніж на стільки — людина за табло могла його пропустити, с */
export const EARLIER_SEC = 60;

/** Частка пар, де автобус прийшов раніше за показане більш ніж на `EARLIER_SEC`, %; null — пар немає */
export interface EarlierShare {
  model: number | null;
  schedule: number | null;
}

export interface TrackerRouteAccuracy {
  routeId: string;
  /** точок руху автобусів цього маршруту */
  movingPoints: number;
  trip: number;
  ambiguous: number;
  unscheduled: number;
  /** зсув від розкладу в точках `trip`: плюс — запізнюється */
  delay: DelayStats;
  table: AccuracyTable;
  earlier: EarlierShare;
}

export interface TrackerAccuracyReport {
  points: number;
  vehicles: number;
  /** пар «автобус — доба» */
  vehicleDays: number;
  /** номери маршрутів з фіду, яких немає в датасеті */
  unknownRouteNos: string[];
  movingPoints: number;
  states: { trip: number; ambiguous: number; unscheduled: number };
  delay: DelayStats;
  table: AccuracyTable;
  earlier: EarlierShare;
  routes: TrackerRouteAccuracy[];
}

export interface TrackerAccuracyInput {
  /** план маршруту на київську добу розкладу (рейси саме тієї доби); null — маршруту немає */
  planFor: (routeId: string, serviceDate: string) => RidePlan | null;
  routeIdOf: (routeNo: string) => string | null;
  points: TrackerPoint[];
  cfg?: TrackerConfig;
}

function delayStats(values: number[]): DelayStats {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return { n: 0, medianSec: null, p10Sec: null, p90Sec: null };
  const at = (q: number) => list[Math.min(list.length - 1, Math.max(0, Math.round((list.length - 1) * q)))];
  return { n: list.length, medianSec: Math.round(at(0.5)), p10Sec: Math.round(at(0.1)), p90Sec: Math.round(at(0.9)) };
}

export function earlierShare(samples: Sample[]): EarlierShare {
  if (!samples.length) return { model: null, schedule: null };
  const pct = (n: number) => Math.round((n / samples.length) * 100);
  return {
    model: pct(samples.filter((x) => x.errorSec < -EARLIER_SEC).length),
    schedule: pct(samples.filter((x) => x.scheduleErrorSec < -EARLIER_SEC).length),
  };
}

interface RouteAcc {
  moving: number;
  trip: number;
  ambiguous: number;
  unscheduled: number;
  delays: number[];
  samples: Sample[];
}

export function trackerAccuracy(input: TrackerAccuracyInput): TrackerAccuracyReport {
  const cfg = input.cfg ?? DEFAULT_TRACKER;
  const unknown = new Set<string>();
  const groups = new Map<string, TrackerPoint[]>();
  const vehicles = new Set<string>();
  for (const p of input.points) {
    vehicles.add(p.vehicleId);
    const key = `${p.vehicleId}|${kyivClock(new Date(p.at)).date}`;
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  const byRoute = new Map<string, RouteAcc>();
  const acc = (routeId: string): RouteAcc => {
    let a = byRoute.get(routeId);
    if (!a) {
      a = { moving: 0, trip: 0, ambiguous: 0, unscheduled: 0, delays: [], samples: [] };
      byRoute.set(routeId, a);
    }
    return a;
  };

  for (const [key, list] of groups) {
    const serviceDate = key.slice(key.lastIndexOf('|') + 1);
    list.sort((a, b) => a.at - b.at);
    const routeIds = new Set<string>();
    for (const p of list) {
      const id = input.routeIdOf(p.routeNo);
      if (id) routeIds.add(id);
      else if (p.routeNo) unknown.add(p.routeNo);
    }
    for (const routeId of routeIds) {
      const plan = input.planFor(routeId, serviceDate);
      if (!plan) continue;
      const runs = planRuns(plan, list, (p) => input.routeIdOf(p.routeNo) === routeId, cfg);
      const movingAt = new Set<number>();
      for (const run of runs) for (const p of run.points) if (p.moving) movingAt.add(p.i);
      const a = acc(routeId);
      for (const j of [...movingAt].sort((x, y) => x - y)) {
        const ev = evalAt(plan, runs, j, cfg);
        if (!ev) continue;
        a.moving += 1;
        if (ev.state === 'unscheduled') a.unscheduled += 1;
        if (ev.state === 'ambiguous') a.ambiguous += 1;
        if (ev.state !== 'trip' || !ev.trip || !ev.run || !ev.lastMoving || ev.delaySec === null) continue;
        a.trip += 1;
        a.delays.push(ev.delaySec);
        const trip = ev.trip;
        const from = ev.lastMoving;
        const end = planLines(plan)[trip.chain].at[trip.to];
        const schedFrom = tripTimeAt(plan, trip, from.s);
        for (const p of ev.run.points) {
          if (!p.moving || p.i <= from.i || p.s <= from.s || p.s > end) continue;
          const sched = tripTimeAt(plan, trip, p.s);
          const horizonSec = (sched - schedFrom) / 1000;
          a.samples.push({
            horizonSec: Math.round(horizonSec),
            errorSec: Math.round((p.t - (sched + fadedDelaySec(ev.delaySec, horizonSec, cfg.fadeSec) * 1000)) / 1000),
            scheduleErrorSec: Math.round((p.t - sched) / 1000),
          });
        }
      }
    }
  }

  const routes: TrackerRouteAccuracy[] = [...byRoute.entries()]
    .map(([routeId, a]) => ({
      routeId,
      movingPoints: a.moving,
      trip: a.trip,
      ambiguous: a.ambiguous,
      unscheduled: a.unscheduled,
      delay: delayStats(a.delays),
      table: accuracyTable(a.samples),
      earlier: earlierShare(a.samples),
    }))
    .sort((x, y) => x.routeId.localeCompare(y.routeId, 'uk', { numeric: true }));
  const all = [...byRoute.values()];
  const samples = all.flatMap((a) => a.samples);
  return {
    points: input.points.length,
    vehicles: vehicles.size,
    vehicleDays: groups.size,
    unknownRouteNos: [...unknown].sort(),
    movingPoints: all.reduce((n, a) => n + a.moving, 0),
    states: {
      trip: all.reduce((n, a) => n + a.trip, 0),
      ambiguous: all.reduce((n, a) => n + a.ambiguous, 0),
      unscheduled: all.reduce((n, a) => n + a.unscheduled, 0),
    },
    delay: delayStats(all.flatMap((a) => a.delays)),
    table: accuracyTable(samples),
    earlier: earlierShare(samples),
    routes,
  };
}
