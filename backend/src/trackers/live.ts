/**
 * Живий час за трекерами (Docs/korosten-live-roadmap.md): автобуси з GPS-трекером у фіді ради (Коростень,
 * `transport-gps.ts`) через той самий розрахунок, що й «Маячок»: лінія — ланцюжки маршруту з плану (`rides/plan.ts`),
 * рейс — привʼязка на початку пробігу (`rides/bind.ts`), зсув від розкладу — у місці останнього руху
 * (`rides/estimate.ts`).
 *
 * Що інакше, ніж у поїздки пасажира:
 * - точка раз на ~5 хв, а не раз на 3 с: зупинок як таких не видно. «Пробіг» — низка точок одного автобуса на одному
 *   ланцюжку, де кожна наступна або далі лінією (рух: ≥ 150 м зі швидкістю 4–70 км/год), або на місці (стоїть на
 *   зупинці чи в заторі). Назад, з лінії, перерва довша за `maxStepSec` чи інший номер маршруту у фіді — пробіг
 *   скінчився;
 * - маршрут каже фід (`routeNo`), а ланцюжок («туди», «назад», варіант шляху) — рух: пробіг іде лише вперед своєю
 *   лінією. Кілька ланцюжків з однаковою геометрією (варіант на спільній ділянці) — вирішує ціна привʼязки;
 * - рейс привʼязуємо в першій точці руху пробігу — там, де автобус уже рушив, а не на кінцевій: стоянка перед
 *   відправленням — не рух;
 * - свіжість — від віку останньої точки руху: трекер шле пачкою раз на ~5 хв, тож «наживо» — до 7 хв;
 * - автобус, що після останньої точки руху стоїть (затор, зупинка), запізнюється там щонайменше на «мить стоянки −
 *   розклад» — зсув не менший за це; стоїть довше за `recentSec` — уже не рейс (`standing`);
 * - на табло — лише рейси розкладу; автобус без рейсу у вікні привʼязки («поза графіком») бачить тільки адмінка:
 *   мітка маршруту у фіді буває чужа (2Б), автобуси їздять і за місто.
 *
 * Чистий модуль: «зараз» — параметр.
 */
import type { Direction } from '../gtfs-stop-times';
import { kyivClock, minsToHhmm } from '../kyiv-time';
import { bindLeg, type LegBinding } from '../rides/bind';
import { DEFAULT_BIND, type RideBindConfig, type RideEstimateConfig } from '../rides/config';
import { clampDelaySec, delayAt, freshnessOf, type Freshness } from '../rides/estimate';
import type { StopAt } from '../rides/live';
import { chainStops, findPlanTrip, planLines, tripSecAt, tripTimeAt, tripTimeAtStop, type PlanTrip, type RidePlan } from '../rides/plan';
import { GPS_OFF_LINE_M, normalizeRouteNo, projectAllOnChain, toXY } from '../transport-gps-times';

export interface TrackerPoint {
  vehicleId: string;
  /** номер маршруту з фіду, як є («2Б») */
  routeNo: string;
  /** мить точки, UTC мс */
  at: number;
  lat: number;
  lng: number;
  /** коли сервер записав точку (опитування фіду), UTC мс — раніше табло про неї не знало; без нього — мить точки */
  knownAt?: number;
}

export interface TrackerConfig {
  /** точка далі від лінії — не на ній, м */
  offLineM: number;
  /** коротший крок між точками — повтор, а не рух: таку точку пропускаємо (`withoutRepeats`), с */
  minStepSec: number;
  /** довший крок — перерва: пробіг скінчився, с */
  maxStepSec: number;
  /** рух — щонайменше стільки лінією вперед, м */
  moveMinM: number;
  minKmh: number;
  maxKmh: number;
  /** назад лінією не більше за це — ще стоїть (шум GPS), м */
  standBackM: number;
  /** скільки хвилин точок автобуса бере живий шар (пробіг має бути видно від початку) */
  windowMin: number;
  /**
   * Згасання поправки вперед, с: зсув, виміряний зараз, на місці, до якого за розкладом ще `ahead` секунд, — зсув ×
   * e^(−ahead / fadeSec); 0 — без згасання (зсув до кінця рейсу, як у «Маячка»)
   */
  fadeSec: number;
  bind: RideBindConfig;
  estimate: RideEstimateConfig;
}

export const DEFAULT_TRACKER: TrackerConfig = {
  offLineM: GPS_OFF_LINE_M,
  minStepSec: 30,
  maxStepSec: 900,
  moveMinM: 150,
  minKmh: 4,
  maxKmh: 70,
  standBackM: 60,
  windowMin: 90,
  // рішення власника 2026-12-10 (Docs/korosten-live-roadmap.md): автобус, що запізнюється, часто наздоганяє розклад —
  // зсув до кінця рейсу частіше показує автобус пізніше, ніж він приходить (19 % проти 13 % у розкладу)
  fadeSec: 1800,
  bind: DEFAULT_BIND,
  // −8 хв: вікно привʼязки пускає випередження до 8 хв (як у позначок, transport-live.ts) — межа оцінки не має його
  // зрізати; трекер шле раз на ~5 хв, тож «наживо» — до 7 хв, далі «N хв тому» до 15
  estimate: { delayMinSec: -480, delayMaxSec: 1800, liveSec: 420, recentSec: 900 },
};

/**
 * Зсув для місця, до якого автобусові за розкладом ще `aheadSec`: згасає з часом, бо запізнення автобус частково
 * наздоганяє, а раннім він стоїть на зупинках (Docs/korosten-live-roadmap.md, «Як переносити зсув уперед»)
 */
export function fadedDelaySec(delaySec: number, aheadSec: number, fadeSec: number): number {
  if (!(fadeSec > 0)) return delaySec;
  return delaySec * Math.exp(-Math.max(0, aheadSec) / fadeSec);
}

/** Різниця до стількох хвилин у будь-який бік табло показує як «їде за графіком» (сторінка: `ONTIME_MIN`) */
export const BOARD_ONTIME_MIN = 1;

/**
 * Поправка, яку людина справді бачить: табло показує час цілими хвилинами, а різницю до `BOARD_ONTIME_MIN` включно —
 * часом розкладу (сторінка: `liveAt` у `live/transportLive.ts`). Звіт точності міряє саме це, а не неперервний зсув.
 */
export function boardDelaySec(delaySec: number): number {
  const min = Math.round(delaySec / 60);
  return Math.abs(min) <= BOARD_ONTIME_MIN ? 0 : min * 60;
}

/**
 * Точки автобуса (за часом) без повторів: трекер інколи шле дві точки майже поспіль (ближче ніж `minStepSec`) — друга
 * нічого не каже про рух, а як крок пробігу лише рвала б його. Лишається перша: рішення залежить тільки від минулих.
 */
export function withoutRepeats(points: TrackerPoint[], cfg: TrackerConfig = DEFAULT_TRACKER): TrackerPoint[] {
  const out: TrackerPoint[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && (p.at - prev.at) / 1000 < cfg.minStepSec) continue;
    out.push(p);
  }
  return out;
}

/** Точка пробігу: місце на лінії ланцюжка, мить і чи прийшов автобус сюди рухом (а не стояв) */
export interface RunPoint {
  /** номер точки в списку точок автобуса */
  i: number;
  t: number;
  s: number;
  moving: boolean;
}

/** Пробіг автобуса одним ланцюжком плану */
export interface TrackerRun {
  chain: number;
  points: RunPoint[];
}

type Step = 'move' | 'stand';

/** Крок пробігу від місця `fromS` точки `a` до місця `toS` точки `b`; null — це не продовження пробігу */
function stepKind(a: TrackerPoint, fromS: number, b: TrackerPoint, toS: number, lat0: number, cfg: TrackerConfig): Step | null {
  const sec = (b.at - a.at) / 1000;
  if (sec < cfg.minStepSec || sec > cfg.maxStepSec) return null;
  const m = toS - fromS;
  if (m < -cfg.standBackM) return null;
  if (m < cfg.moveMinM) return 'stand';
  const kmh = (m / sec) * 3.6;
  if (kmh > cfg.maxKmh) return null;
  if (kmh < cfg.minKmh) return 'stand';
  const [ax, ay] = toXY(a.lat, a.lng, lat0);
  const [bx, by] = toXY(b.lat, b.lng, lat0);
  const straight = Math.hypot(bx - ax, by - ay);
  // лінією не може бути коротше, ніж навпростець, і навряд чи втричі довше (проєкція стрибнула на інше місце лінії)
  if (m < straight * 0.9 || m > straight * 3 + 300) return null;
  return 'move';
}

/** звичайна швидкість міського автобуса з зупинками, коли ланцюжок без рейсів, м/с (≈ 20 км/год) */
const FALLBACK_MPS = 5.5;

/**
 * Темп ланцюжка: секунди розкладу від його початку до місця `s` — за рейсом плану, що покриває ланцюжок найдовше
 * (сегменти маршруту спільні для всіх рейсів, тож темп однаковий); за межами рейсу й без рейсів — звичайною швидкістю.
 */
export function chainPace(plan: RidePlan, chain: number): (s: number) => number {
  const at = planLines(plan)[chain]?.at ?? [0];
  let best: PlanTrip | null = null;
  for (const t of plan.trips) if (t.chain === chain && (!best || t.to - t.from > best.to - best.from)) best = t;
  if (!best) return (s) => s / FALLBACK_MPS;
  const trip = best;
  const from = at[trip.from];
  const to = at[trip.to];
  return (s) => {
    if (s < from) return (s - from) / FALLBACK_MPS;
    if (s > to) return tripSecAt(plan, trip, to) - trip.sec[0] + (s - to) / FALLBACK_MPS;
    return tripSecAt(plan, trip, s) - trip.sec[0];
  };
}

/**
 * Пробіги автобуса одним ланцюжком. Точки — одного автобуса, за часом, без повторів (`withoutRepeats`); ті, що не
 * цього маршруту (`onRoute`), рвуть пробіг. Пробіг починається з кроку руху; далі кожна наступна точка — рух або стоянка. Коли лінія проходить біля
 * точки кілька разів (заїзд «туди й назад», петля), береться місце, куди автобус за розкладом доїхав би за час між
 * точками (`chainPace`): найближче за лінією помиляється на весь заїзд. Рішення про точку залежить лише від минулих, тож пробіги, пораховані
 * на всьому дні й обрізані до миті t, — ті самі, що порахував би живий шар у мить t (на цьому стоїть звіт точності).
 */
export function chainRuns(plan: RidePlan, chain: number, points: TrackerPoint[], onRoute: (p: TrackerPoint) => boolean, cfg: TrackerConfig = DEFAULT_TRACKER): TrackerRun[] {
  const line = planLines(plan)[chain];
  if (!line) return [];
  const proj = points.map((p) => (onRoute(p) ? projectAllOnChain(line, p.lat, p.lng, cfg.offLineM) : []));
  const pace = chainPace(plan, chain);
  // наскільки крок не схожий на розклад: різниця між часом розкладу на цей шлях і справжнім часом між точками, с
  const misfit = (fromS: number, toS: number, sec: number) => Math.abs(pace(toS) - pace(fromS) - sec);
  const runs: TrackerRun[] = [];
  let run: RunPoint[] | null = null;
  for (let k = 1; k < points.length; k++) {
    const b = points[k];
    if (run) {
      const last = run[run.length - 1];
      let best: { s: number; kind: Step; misfit: number } | null = null;
      if (last.i === k - 1) {
        const sec = (b.at - points[k - 1].at) / 1000;
        for (const c of proj[k]) {
          const kind = stepKind(points[k - 1], last.s, b, c.s, line.lat0, cfg);
          if (!kind) continue;
          const score = misfit(last.s, c.s, sec);
          if (!best || score < best.misfit) best = { s: c.s, kind, misfit: score };
        }
      }
      if (best) {
        run.push({ i: k, t: b.at, s: best.s, moving: best.kind === 'move' });
        continue;
      }
      runs.push({ chain, points: run });
      run = null;
    }
    // новий пробіг — лише з кроку руху
    let start: { from: number; to: number; misfit: number } | null = null;
    const sec = (b.at - points[k - 1].at) / 1000;
    for (const a of proj[k - 1]) {
      for (const c of proj[k]) {
        if (stepKind(points[k - 1], a.s, b, c.s, line.lat0, cfg) !== 'move') continue;
        const score = misfit(a.s, c.s, sec);
        if (!start || score < start.misfit) start = { from: a.s, to: c.s, misfit: score };
      }
    }
    if (start) {
      run = [
        { i: k - 1, t: points[k - 1].at, s: start.from, moving: false },
        { i: k, t: b.at, s: start.to, moving: true },
      ];
    }
  }
  if (run) runs.push({ chain, points: run });
  return runs;
}

/** Номер маршруту з фіду → id маршруту датасету: за id або номером для показу, без дефісів і пробілів («2-Б» = «2Б») */
export function routeResolver(routes: Array<{ id: string; shortName?: string | null }>): (routeNo: string) => string | null {
  const byNo = new Map<string, string>();
  for (const r of routes) {
    byNo.set(normalizeRouteNo(r.id), r.id);
    if (r.shortName) byNo.set(normalizeRouteNo(r.shortName), r.id);
  }
  return (routeNo) => byNo.get(normalizeRouteNo(routeNo)) ?? null;
}

/** Що з автобусом зараз */
export type TrackerState =
  /** привʼязано до рейсу впевнено — це йде на табло */
  | 'trip'
  /** два рейси (чи два ланцюжки) пояснюють рух майже однаково — не показуємо */
  | 'ambiguous'
  /** інший автобус уже везе цей рейс і привʼязаний краще — не показуємо */
  | 'conflict'
  /** рейсу у вікні привʼязки немає («поза графіком») — лише адмінка */
  | 'unscheduled'
  /** на лінії, але не їде (кінцева, відстій) */
  | 'standing'
  /** остання точка не на лінії свого маршруту (депо, за містом, інший шлях) */
  | 'off_line'
  /** номера маршруту з фіду немає в датасеті */
  | 'unknown_route';

export interface TrackerEval {
  state: TrackerState;
  chain: number | null;
  /** `there` | `back` | id варіанта шляху */
  chainKey: string | null;
  direction: Direction | null;
  trip: PlanTrip | null;
  binding: LegBinding | null;
  /**
   * «Факт − розклад», с, обмежено: в останній точці руху; якщо автобус після неї стоїть — не менше, ніж «мить
   * стоянки − розклад там» (`standing`)
   */
  delaySec: number | null;
  /** зсув саме в останній точці руху (без нижньої межі стоянки) — для миті проїзду зупинок позаду */
  movingDelaySec: number | null;
  /** остання точка руху: місце на лінії й мить */
  lastMoving: RunPoint | null;
  /** точка пробігу після останнього руху, де автобус стоїть зараз; null — остання точка і є рух */
  standing: RunPoint | null;
  /** точка пробігу перед нею — щоб знайти мить проїзду зупинки */
  beforeMoving: RunPoint | null;
  /** точок руху в пробігу до мірила включно */
  movingPoints: number;
  /** обраний пробіг (звіт точності бере з нього пізніші точки) */
  run: TrackerRun | null;
}

const EMPTY: Omit<TrackerEval, 'state'> = {
  chain: null,
  chainKey: null,
  direction: null,
  trip: null,
  binding: null,
  delaySec: null,
  movingDelaySec: null,
  lastMoving: null,
  standing: null,
  beforeMoving: null,
  movingPoints: 0,
  run: null,
};

/** Пробіги всіх ланцюжків плану для точок автобуса */
export function planRuns(plan: RidePlan, points: TrackerPoint[], onRoute: (p: TrackerPoint) => boolean, cfg: TrackerConfig = DEFAULT_TRACKER): TrackerRun[] {
  return plan.chains.flatMap((_, chain) => chainRuns(plan, chain, points, onRoute, cfg));
}

/**
 * Стан автобуса в точці `at` (номер у його списку точок): пробіги, що містять цю точку як точку руху, — кандидати;
 * кожен привʼязано в першій своїй точці руху. Обирається найдешевша привʼязка; інший ланцюжок із рейсом дешевший
 * менш ніж на `confidentGapMin` — `ambiguous`. Рейсу немає ні в кого — `unscheduled`.
 *
 * `standAt` — пізніша точка того самого пробігу, де автобус стоїть зараз: там він о цій миті ще не поїхав, тож
 * запізнюється щонайменше на «мить − розклад там» — зсув не менший за це. На кінці рейсу стоянка — не запізнення.
 */
export function evalAt(plan: RidePlan, runs: TrackerRun[], at: number, cfg: TrackerConfig = DEFAULT_TRACKER, standAt: number | null = null): TrackerEval | null {
  type Cand = { run: TrackerRun; pos: number; binding: LegBinding; moving: number };
  const cands: Cand[] = [];
  for (const run of runs) {
    const pos = run.points.findIndex((p) => p.i === at);
    if (pos < 0 || !run.points[pos].moving) continue;
    const first = run.points.find((p) => p.moving)!;
    const binding = bindLeg(plan, { chain: run.chain, s: first.s, t: first.t }, cfg.bind);
    cands.push({ run, pos, binding, moving: run.points.slice(0, pos + 1).filter((p) => p.moving).length });
  }
  if (!cands.length) return null;
  const withTrip = cands.filter((c) => c.binding.trip && c.binding.cost !== null);
  const pool = withTrip.length ? withTrip : cands;
  pool.sort((a, b) => (a.binding.cost ?? 0) - (b.binding.cost ?? 0) || b.moving - a.moving || a.run.chain - b.run.chain);
  const best = pool[0];
  const lastMoving = best.run.points[best.pos];
  const beforeMoving = best.pos > 0 ? best.run.points[best.pos - 1] : null;
  const standing = standAt !== null && standAt > lastMoving.i ? best.run.points.find((p) => p.i === standAt) ?? null : null;
  const chain = plan.chains[best.run.chain];
  const base = {
    chain: best.run.chain,
    chainKey: chain.key,
    direction: chain.direction,
    binding: best.binding,
    lastMoving,
    standing,
    beforeMoving,
    movingPoints: best.moving,
    run: best.run,
  };
  const trip = best.binding.trip ? findPlanTrip(plan, best.binding.trip.tripId, best.binding.trip.serviceDate) : null;
  if (!trip || trip.chain !== best.run.chain) return { ...EMPTY, ...base, state: 'unscheduled' };
  const rival = withTrip.find((c) => c !== best && c.run.chain !== best.run.chain && (c.binding.cost ?? Infinity) - (best.binding.cost ?? 0) < cfg.bind.confidentGapMin);
  const movingDelaySec = clampDelaySec(delayAt(plan, trip, lastMoving.s, lastMoving.t), cfg.estimate);
  // ближче до кінця рейсу, ніж крок руху, — автобус уже доїхав і відпочиває
  const tripEnd = planLines(plan)[trip.chain].at[trip.to];
  const standDelaySec = standing && standing.s < tripEnd - cfg.moveMinM ? clampDelaySec(delayAt(plan, trip, standing.s, standing.t), cfg.estimate) : null;
  const delaySec = standDelaySec === null ? movingDelaySec : Math.max(movingDelaySec, standDelaySec);
  const state: TrackerState = best.binding.status === 'confident' && !rival ? 'trip' : 'ambiguous';
  return { ...base, state, trip, delaySec, movingDelaySec };
}

/**
 * Стан автобуса, коли його остання точка — `j`: саме те, що живий шар бачить у ту мить. Кандидати — пробіги, що вже
 * тривають у точці `j` (обрізані до неї); мірило — остання точка руху серед них. Якщо після неї автобус стоїть довше
 * за `recentSec` (кінцева після рейсу, відстій, довгий затор) — це `standing`, а не рейс: на табло він уже не йде.
 * null — жоден пробіг через точку `j` не проходить.
 */
export function evalThrough(plan: RidePlan, runs: TrackerRun[], j: number, cfg: TrackerConfig = DEFAULT_TRACKER): TrackerEval | null {
  const through: TrackerRun[] = [];
  let latest = -1;
  for (const run of runs) {
    // пробіг починається з кроку руху: у своїй першій точці його ще немає
    const pos = run.points.findIndex((p) => p.i === j);
    if (pos < 1) continue;
    through.push(run);
    for (let k = pos; k >= 1; k--) {
      if (!run.points[k].moving) continue;
      latest = Math.max(latest, run.points[k].i);
      break;
    }
  }
  if (latest < 0) return null;
  const ev = evalAt(plan, through, latest, cfg, j);
  if (ev?.standing && ev.lastMoving && ev.standing.t - ev.lastMoving.t > cfg.estimate.recentSec * 1000) return { ...EMPTY, state: 'standing' };
  return ev;
}

/**
 * Стан автобуса зараз — за його останньою точкою: пробіг, що на ній закінчується, і остання точка руху в ньому
 * (`evalThrough`). Точки — одного автобуса, за часом, лише свіжі (`windowMin`); повтори відкидаються тут.
 */
export function trackerNow(plan: RidePlan, allPoints: TrackerPoint[], cfg: TrackerConfig = DEFAULT_TRACKER): TrackerEval {
  const points = withoutRepeats(allPoints, cfg);
  const last = points.length - 1;
  if (last < 0) return { ...EMPTY, state: 'off_line' };
  const onRoute = (p: TrackerPoint) => normalizeRouteNo(p.routeNo) === normalizeRouteNo(points[last].routeNo);
  const runs = planRuns(plan, points, onRoute, cfg);
  // пробіг, що триває: через останню точку автобуса; мірило — остання точка руху в ньому
  const ev = evalThrough(plan, runs, last, cfg);
  if (ev) return ev;
  const onLine = planLines(plan).some((line) => projectAllOnChain(line, points[last].lat, points[last].lng, cfg.offLineM).length > 0);
  return { ...EMPTY, state: onLine ? 'standing' : 'off_line' };
}

/**
 * Зупинки рейсу, які автобус проїхав за цим пробігом (до останньої точки руху включно), з миттю проїзду — між двома
 * сусідніми точками пробігу за відстанню. Точки — раз на ~5 хв, тож мить приблизна (стоянку на зупинці між точками
 * не видно): сторінка пише її з «≈». Зупинок, раніших за початок пробігу, трекер не бачив — їх тут немає.
 */
export function passedStopsOf(plan: RidePlan, ev: TrackerEval): Array<{ stopId: string; at: number }> {
  if (ev.chain === null || !ev.trip || !ev.run || !ev.lastMoving) return [];
  const trip = ev.trip;
  const upTo = ev.lastMoving.i;
  const pts = ev.run.points.filter((p) => p.i <= upTo);
  const out: Array<{ stopId: string; at: number }> = [];
  let k = 0;
  for (const st of chainStops(plan, ev.chain)) {
    if (st.index < trip.from || st.index > trip.to) continue;
    // пара точок, між якими зупинка (стоячи автобус може «відступити» на кілька метрів — тож шукаємо, а не рахуємо)
    while (k + 1 < pts.length && pts[k + 1].s < st.s) k += 1;
    if (k + 1 >= pts.length) break;
    const a = pts[k];
    const b = pts[k + 1];
    if (st.s <= a.s || st.s > b.s || b.s <= a.s) continue;
    out.push({ stopId: st.stopId, at: Math.round(a.t + ((st.s - a.s) / (b.s - a.s)) * (b.t - a.t)) });
  }
  return out;
}

/**
 * Остання зупинка рейсу, яку автобус уже проїхав, і мить проїзду: між двома точками пробігу — за відстанню
 * (`passedStopsOf`), а якщо зупинка раніша за початок пробігу — розклад зупинки плюс зсув, виміряний у русі.
 */
export function lastStopOf(plan: RidePlan, ev: TrackerEval): { stopId: string; at: number; scheduledAt: number } | null {
  if (ev.chain === null || !ev.trip || !ev.lastMoving || ev.movingDelaySec === null) return null;
  const trip = ev.trip;
  const lm = ev.lastMoving;
  let found: { stopId: string; s: number } | null = null;
  for (const st of chainStops(plan, ev.chain)) {
    if (st.index < trip.from || st.index > trip.to) continue;
    if (st.s <= lm.s) found = { stopId: st.stopId, s: st.s };
  }
  if (!found) return null;
  const scheduledAt = tripTimeAtStop(plan, trip, found.stopId);
  if (scheduledAt === null) return null;
  const stopId = found.stopId;
  const seen = passedStopsOf(plan, ev).find((p) => p.stopId === stopId);
  return { stopId, at: seen ? seen.at : Math.round(scheduledAt + ev.movingDelaySec * 1000), scheduledAt };
}

/** Автобус у живому шарі (адмінка): стан, рейс, зсув; без держномера — його додає читання з бази */
export interface TrackerVehicleView {
  vehicleId: string;
  routeNo: string;
  routeId: string | null;
  state: TrackerState;
  /** остання точка автобуса, ISO */
  lastPointAt: string;
  chainKey: string | null;
  direction: Direction | null;
  serviceDate: string | null;
  tripId: string | null;
  /** відправлення рейсу за розкладом, HH:MM */
  tripDeparture: string | null;
  delaySec: number | null;
  /** ціна привʼязки, хв (менша — краще) */
  cost: number | null;
  runnerUp: { tripId: string; serviceDate: string } | null;
  lastStopId: string | null;
  lastStopAt: string | null;
  /** остання точка руху, ISO */
  lastSeenAt: string | null;
  freshness: Freshness | null;
  movingPoints: number;
  /** `conflict`: рейс везе інший автобус */
  conflictWith: string | null;
}

/** Рейс із поправкою за трекером — те, що табло показало б */
export interface TrackerTripView {
  serviceDate: string;
  tripId: string;
  routeId: string;
  /** обмежене запізнення, с */
  delaySec: number;
  lastStopId: string;
  /** час рейсу на тій зупинці за розкладом, HH:MM */
  lastStopScheduled: string;
  /** коли автобус був на тій зупинці, ISO */
  lastStopAt: string;
  lastSeenAt: string;
  freshness: Exclude<Freshness, 'stale'>;
  /**
   * Згасання поправки вперед (`fadedDelaySec`): час рейсу за розкладом у місці виміру зсуву (HH:MM) і стала, с. Табло
   * на зупинці, до якої від цього місця за розкладом t секунд, показує зсув × e^(−t / fadeSec); 0 — без згасання
   */
  fadeFrom: string;
  fadeSec: number;
  /** зупинки рейсу, проїхані за цим пробігом, з приблизною миттю проїзду (між точками трекера — за відстанню) */
  passed: StopAt[];
  source: 'vehicle';
}

export interface TrackerLiveView {
  trips: TrackerTripView[];
  vehicles: TrackerVehicleView[];
}

export interface TrackersLiveInput {
  /** плани маршрутів міста на «зараз» (`buildRidePlan`), за id маршруту */
  plans: Map<string, RidePlan>;
  routeIdOf: (routeNo: string) => string | null;
  /** точки фіду міста за останні `windowMin` (усі автобуси) */
  points: TrackerPoint[];
  now: number;
  cfg?: TrackerConfig;
}

const iso = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const hhmm = (ms: number) => minsToHhmm(kyivClock(new Date(ms)).mins);

/**
 * Живий шар міста з трекерів: кожен автобус — стан за останньою точкою; рейс, який везуть два автобуси, лишається за
 * дешевшою привʼязкою, другий — `conflict`. На табло — лише `trip` зі свіжістю `live` / `recent`.
 */
export function trackersLive(input: TrackersLiveInput): TrackerLiveView {
  const cfg = input.cfg ?? DEFAULT_TRACKER;
  const since = input.now - cfg.windowMin * 60_000;
  const byVehicle = new Map<string, TrackerPoint[]>();
  for (const p of input.points) {
    if (p.at < since || p.at > input.now + 5 * 60_000) continue;
    const list = byVehicle.get(p.vehicleId) ?? [];
    list.push(p);
    byVehicle.set(p.vehicleId, list);
  }
  type Row = { view: TrackerVehicleView; plan: RidePlan | null; ev: TrackerEval | null };
  const rows: Row[] = [];
  for (const [vehicleId, all] of byVehicle) {
    all.sort((a, b) => a.at - b.at);
    const list = withoutRepeats(all, cfg);
    const last = list[list.length - 1];
    const routeId = input.routeIdOf(last.routeNo);
    const plan = routeId ? input.plans.get(routeId) ?? null : null;
    const ev = plan ? trackerNow(plan, list, cfg) : null;
    const trip = ev?.trip ?? null;
    const stop = plan && ev ? lastStopOf(plan, ev) : null;
    const lastSeen = ev?.lastMoving?.t ?? null;
    rows.push({
      plan,
      ev,
      view: {
        vehicleId,
        routeNo: last.routeNo,
        routeId,
        state: ev ? ev.state : 'unknown_route',
        lastPointAt: new Date(last.at).toISOString(),
        chainKey: ev?.chainKey ?? null,
        direction: ev?.direction ?? null,
        serviceDate: trip?.serviceDate ?? null,
        tripId: trip?.tripId ?? null,
        tripDeparture: trip ? hhmm(trip.departMs) : null,
        delaySec: ev?.delaySec ?? null,
        cost: ev?.binding?.cost ?? null,
        runnerUp: ev?.binding?.runnerUp ? { tripId: ev.binding.runnerUp.tripId, serviceDate: ev.binding.runnerUp.serviceDate } : null,
        lastStopId: stop?.stopId ?? null,
        lastStopAt: iso(stop?.at),
        lastSeenAt: iso(lastSeen),
        freshness: lastSeen === null ? null : freshnessOf((input.now - lastSeen) / 1000, cfg.estimate),
        movingPoints: ev?.movingPoints ?? 0,
        conflictWith: null,
      },
    });
  }
  // один рейс — один автобус: лишається дешевша привʼязка (рівні — свіжіша точка руху)
  const byTrip = new Map<string, Row>();
  for (const row of rows) {
    if (row.view.state !== 'trip' || row.view.freshness === 'stale') continue;
    const key = `${row.view.serviceDate}|${row.view.tripId}`;
    const other = byTrip.get(key);
    if (!other) {
      byTrip.set(key, row);
      continue;
    }
    const better = (row.view.cost ?? 0) < (other.view.cost ?? 0) || ((row.view.cost ?? 0) === (other.view.cost ?? 0) && (row.view.lastSeenAt ?? '') > (other.view.lastSeenAt ?? ''));
    const [keep, drop] = better ? [row, other] : [other, row];
    drop.view.state = 'conflict';
    drop.view.conflictWith = keep.view.vehicleId;
    byTrip.set(key, keep);
  }
  const trips: TrackerTripView[] = [];
  for (const row of byTrip.values()) {
    const v = row.view;
    if (!row.plan || !row.ev || v.freshness === null || v.freshness === 'stale') continue;
    const stop = lastStopOf(row.plan, row.ev);
    const trip = row.ev.trip;
    const measured = row.ev.lastMoving;
    if (!stop || !trip || !measured || v.delaySec === null || !v.lastSeenAt || !v.routeId || !v.tripId || !v.serviceDate) continue;
    trips.push({
      serviceDate: v.serviceDate,
      tripId: v.tripId,
      routeId: v.routeId,
      delaySec: v.delaySec,
      lastStopId: stop.stopId,
      lastStopScheduled: hhmm(stop.scheduledAt),
      lastStopAt: new Date(stop.at).toISOString(),
      lastSeenAt: v.lastSeenAt,
      freshness: v.freshness,
      fadeFrom: hhmm(tripTimeAt(row.plan, trip, measured.s)),
      fadeSec: cfg.fadeSec,
      passed: passedStopsOf(row.plan, row.ev).map((p) => ({ stopId: p.stopId, at: new Date(p.at).toISOString() })),
      source: 'vehicle',
    });
  }
  const order: Record<TrackerState, number> = { trip: 0, ambiguous: 1, conflict: 2, unscheduled: 3, standing: 4, off_line: 5, unknown_route: 6 };
  rows.sort((a, b) => order[a.view.state] - order[b.view.state] || (a.view.routeId ?? '').localeCompare(b.view.routeId ?? '', 'uk', { numeric: true }) || a.view.vehicleId.localeCompare(b.view.vehicleId));
  trips.sort((a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId));
  return { trips, vehicles: rows.map((r) => r.view) };
}
