/**
 * «Маячок» (Docs/transport-rides-roadmap.md): розбір треку пасажира. `matchRide(plan, fixes, …)` щоразу рахує стан
 * поїздки цілком із її точок — без памʼяті між викликами, тож повтори, запізнілі й переставлені пакети не страшні.
 *
 * Порядок уздовж лінії — не найближча проєкція, а прохід «лише вперед» за всіма кандидатами: кожна точка дає по
 * місцю на кожній ділянці кожного ланцюжка (`projectAllOnChain`), а шлях — послідовність місць, де наступне не
 * позаду попереднього (−40 м на шум) і не далі, ніж можна доїхати (vmax·Δt + 50 м); через кінцеву шлях переходить
 * на ланцюжок, що з неї починається. Так розвʼязуються вулиця туди-назад, розворот і спільна ділянка напрямків.
 * Де геометрія ліній не розрізняє (обидві пояснюють трек до кінця), вирішує розклад і обрана людиною картка.
 *
 * Фази: `waiting` (людина ще не в автобусі) → `riding` → `ended`. Посадка — перша точка на лінії, від якої рух іде
 * зі швидкістю транспорту. Кінець: вийшов і пішов (`alighted`), звернув із маршруту (`off_route`), стоїть
 * (`stalled`), немає точок (`silent`), так і не сів (`no_boarding`), сам завершив (`user`).
 *
 * Чистий модуль: без Prisma й без `Date.now()` — «зараз» приходить параметром.
 */
import { projectAllOnChain, toXY, type ChainLine } from '../transport-gps-times';
import { scheduleFit } from './bind';
import { DEFAULT_BIND, DEFAULT_MATCH, type RideBindConfig, type RideMatchConfig } from './config';
import { chainStops, linkedChains, planLines, type PlanStop, type RidePlan } from './plan';

export interface RideFix {
  /** мить точки, UTC мс (уже з поправкою годинника телефона — `correctFixTimes`) */
  t: number;
  lat: number;
  lng: number;
  /** точність GPS, м */
  accuracy?: number | null;
}

export interface FixBatch {
  /** годинник телефона в мить відправки пакета, мс */
  sentAt?: number | null;
  /** годинник сервера в мить отримання, мс */
  receivedAt: number;
  fixes: Array<{ deviceAt: number; lat: number; lng: number; accuracy?: number | null }>;
}

/** точка не могла чекати відправки довше за це — інакше годиннику телефона не віримо */
export const FIX_MAX_WAIT_MS = 6 * 60 * 60 * 1000;
const CLOCK_AHEAD_MS = 5_000;

/**
 * Час точок пакета за годинником сервера. Як у `scanEventTime` (sticker-scans.ts): `sentAt − deviceAt` — скільки
 * точка чекала відправки, і ця різниця не залежить від того, чи правильно йде годинник телефона. Без `sentAt` (або
 * з неможливим) — час телефона як є, але не з майбутнього.
 */
export function correctFixTimes(batch: FixBatch): RideFix[] {
  const sent = Number(batch.sentAt);
  const out: RideFix[] = [];
  for (const f of batch.fixes) {
    const device = Number(f.deviceAt);
    if (!Number.isFinite(device) || !Number.isFinite(f.lat) || !Number.isFinite(f.lng)) continue;
    const waited = sent - device;
    let t: number;
    if (Number.isFinite(sent) && waited >= -CLOCK_AHEAD_MS && waited <= FIX_MAX_WAIT_MS) t = batch.receivedAt - Math.max(0, waited);
    else t = Math.min(device, batch.receivedAt);
    out.push({ t, lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? null });
  }
  return out;
}

export type RidePhase = 'waiting' | 'riding' | 'ended';
export type RideEndReason = 'alighted' | 'off_route' | 'stalled' | 'silent' | 'no_boarding' | 'user';

export interface StopPass {
  stopId: string;
  /** номер ланцюжка плану й вершина в ньому */
  chain: number;
  index: number;
  /** мить, коли до зупинки лишилося `passRadiusM`; null — зупинка посадки */
  arrivedAt: number | null;
  /** мить, коли зупинка лишилася за `passRadiusM` позаду; null — далі не поїхав */
  departedAt: number | null;
  /** зараховано: на перегоні перед нею була швидкість транспорту */
  counted: boolean;
  /** час відновлено через прогалину між точками */
  interpolated: boolean;
  /** зупинка посадки (не рахується) */
  boarding: boolean;
}

export interface RideLeg {
  chain: number;
  fromS: number;
  toS: number;
  startAt: number;
  endAt: number;
  /** де й коли на відрізку почався рух — за цим відрізок привʼязується до рейсу */
  ref: { s: number; t: number };
  /** останнє місце відрізка зі швидкістю транспорту — за цим рахується запізнення */
  lastMoving: { s: number; t: number } | null;
  passes: StopPass[];
}

export interface KeptFix {
  t: number;
  lat: number;
  lng: number;
  /** швидкість уздовж лінії, км/год (як у фіді трекерів) */
  speedKmh: number;
  chain: number;
  s: number;
}

export interface RideMatch {
  phase: RidePhase;
  endReason: RideEndReason | null;
  /** остання мить, що належить поїздці; для `user` — мить натискання */
  endedAt: number | null;
  boarding: { t: number; chain: number; s: number; stopId: string | null; seated: boolean } | null;
  legs: RideLeg[];
  stopsCounted: number;
  /** останнє місце на лінії */
  last: { t: number; chain: number; s: number; lat: number; lng: number } | null;
  /** точки, які варто зберегти: від посадки до кінця поїздки, на лінії, проріджені */
  track: KeptFix[];
}

export interface MatchRideOptions {
  /** зупинка, на табло якої людина натиснула «Я їду цим» */
  boardStopId?: string | null;
  /** «зараз» сервера, UTC мс */
  now: number;
  /** людина натиснула «Завершити» в цю мить */
  endedAt?: number | null;
  /** мить старту поїздки (для «так і не сів», коли точок ще немає) */
  startedAt?: number | null;
  cfg?: Partial<RideMatchConfig>;
  bindCfg?: RideBindConfig;
}

interface Pt {
  t: number;
  lat: number;
  lng: number;
}

interface Node {
  /** номер точки */
  i: number;
  c: number;
  /** найдальше місце на ланцюжку, якого шлях досяг (назад шлях не йде) */
  h: number;
  /** метри, пройдені шляхом від його початку */
  adv: number;
  offSum: number;
  n: number;
  prev: Node | null;
  leaf: boolean;
}

const KMH = 3.6;

function distM(a: Pt, b: Pt): number {
  const [ax, ay] = toXY(a.lat, a.lng, a.lat);
  const [bx, by] = toXY(b.lat, b.lng, a.lat);
  return Math.hypot(bx - ax, by - ay);
}

function prepare(fixes: RideFix[], cfg: RideMatchConfig, until: number): { pts: Pt[]; silentCut: boolean } {
  const valid = fixes
    .filter((f) => Number.isFinite(f.t) && Number.isFinite(f.lat) && Number.isFinite(f.lng) && Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180)
    .filter((f) => f.accuracy == null || !(f.accuracy > cfg.maxAccuracyM))
    .filter((f) => f.t <= until)
    .sort((a, b) => a.t - b.t);
  let silentCut = false;
  let end = valid.length;
  for (let i = 1; i < valid.length; i++) {
    if (valid[i].t - valid[i - 1].t >= cfg.silentSec * 1000) {
      end = i;
      silentCut = true;
      break;
    }
  }
  const pts: Pt[] = [];
  for (let i = 0; i < end; i++) {
    const f = valid[i];
    const last = pts[pts.length - 1];
    if (last && f.t - last.t < cfg.minStepSec * 1000) continue;
    pts.push({ t: f.t, lat: f.lat, lng: f.lng });
  }
  return { pts, silentCut };
}

/** Усі шляхи «лише вперед»; повертає листя — вузли, з яких жоден шлях не пішов далі */
function forwardPaths(plan: RidePlan, lines: ChainLine[], pts: Pt[], cfg: RideMatchConfig): Node[] {
  const vmax = cfg.vmaxKmh / KMH;
  const lens = lines.map((l) => l.at[l.at.length - 1] ?? 0);
  const linksTo = lines.map((_, c) => plan.links.filter(([, b]) => b === c).map(([a]) => a));
  const all: Node[] = [];
  let alive: Node[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const fresh: Node[] = [];
    for (let c = 0; c < lines.length; c++) {
      for (const cand of projectAllOnChain(lines[c], p.lat, p.lng, cfg.offLineM, cfg.backSlackM)) {
        let best: { prev: Node; h: number; adv: number } | null = null;
        for (const q of alive) {
          const reach = vmax * ((p.t - pts[q.i].t) / 1000) + cfg.forwardSlackM;
          let h: number;
          let adv: number;
          if (q.c === c) {
            if (cand.s < q.h - cfg.backSlackM || cand.s > q.h + reach) continue;
            h = Math.max(q.h, cand.s);
            adv = q.adv + (h - q.h);
          } else if (linksTo[c].includes(q.c)) {
            // через кінцеву: решта попереднього ланцюжка плюс початок цього
            const d = lens[q.c] - q.h + cand.s;
            if (d > reach) continue;
            h = cand.s;
            adv = q.adv + d;
          } else continue;
          // довша узгоджена історія, тоді ближча до лінії, тоді коротший шлях (не забігати вперед)
          if (
            !best ||
            q.n > best.prev.n ||
            (q.n === best.prev.n && (q.offSum < best.prev.offSum - 0.5 || (Math.abs(q.offSum - best.prev.offSum) <= 0.5 && adv < best.adv)))
          ) {
            best = { prev: q, h, adv };
          }
        }
        if (best) best.prev.leaf = false;
        fresh.push({
          i,
          c,
          h: best ? best.h : cand.s,
          adv: best ? best.adv : 0,
          offSum: (best ? best.prev.offSum : 0) + cand.off,
          n: (best ? best.prev.n : 0) + 1,
          prev: best ? best.prev : null,
          leaf: true,
        });
      }
    }
    all.push(...fresh);
    alive.push(...fresh);
    // шлях живий, доки точки, що на нього не лягли, — це шум: їх мало або вони йшли недовго
    if (i + 1 < pts.length) {
      alive = alive.filter((q) => {
        const skipped = i - q.i;
        return skipped < cfg.offRouteFixes || pts[i].t - pts[q.i + 1].t < cfg.offRouteSec * 1000;
      });
    }
  }
  return all.filter((q) => q.leaf);
}

function pathOf(leaf: Node): Node[] {
  const out: Node[] = [];
  for (let q: Node | null = leaf; q; q = q.prev) out.push(q);
  return out.reverse();
}

interface PathView {
  nodes: Node[];
  T: number[];
  H: number[];
  /** вузол посадки; −1 — руху зі швидкістю транспорту на шляху немає */
  b: number;
}

/** Швидкість на проміжку не коротшому за `windowSec`, що починається у вузлі k; null — такого проміжку немає */
function speedFrom(view: { T: number[]; H: number[] }, k: number, windowSec: number): number | null {
  for (let j = k + 1; j < view.T.length; j++) {
    const dt = (view.T[j] - view.T[k]) / 1000;
    if (dt >= windowSec) return (view.H[j] - view.H[k]) / dt;
  }
  return null;
}

/** Швидкість на проміжку не коротшому за `windowSec`, що закінчується у вузлі k (не раніше вузла `from`) */
function speedUntil(view: { T: number[]; H: number[] }, k: number, windowSec: number, from: number): number | null {
  for (let j = k - 1; j >= from; j--) {
    const dt = (view.T[k] - view.T[j]) / 1000;
    if (dt >= windowSec) return (view.H[k] - view.H[j]) / dt;
  }
  return null;
}

function viewOf(nodes: Node[], pts: Pt[], cfg: RideMatchConfig): PathView {
  const T = nodes.map((q) => pts[q.i].t);
  const H = nodes.map((q) => q.adv - nodes[0].adv);
  const view: PathView = { nodes, T, H, b: -1 };
  const vmin = cfg.vehicleKmh / KMH;
  // посадка — рух не просто швидкий, а стійкий: удвічі довший проміжок, ніж для швидкості на перегоні
  for (let k = 0; k < nodes.length - 1; k++) {
    const v = speedFrom(view, k, cfg.speedWindowSec * 2);
    if (v === null) break;
    if (v >= vmin) {
      view.b = k;
      break;
    }
  }
  return view;
}

/** Останній вузол шляху (не далі за `e`), до якого ще їхали зі швидкістю транспорту; посадка, якщо такого немає */
function lastVehicleNode(view: PathView, e: number, cfg: RideMatchConfig): number {
  const vmin = cfg.vehicleKmh / KMH;
  for (let k = e; k > view.b; k--) {
    const speed = speedUntil(view, k, cfg.speedWindowSec, view.b);
    if (speed !== null && speed >= vmin) return k;
  }
  return view.b;
}

/**
 * Де почалася поїздка. Людина, що чекала на кінцевій, стоїть водночас у кінці одного ланцюжка й на початку
 * наступного: якщо від посадки до кінця ланцюжка лишалося менше радіуса зупинки, поїздка почалася на наступному.
 */
function boardRef(view: PathView, lens: number[], cfg: RideMatchConfig): { chain: number; s: number } {
  const start = view.nodes[view.b];
  if (lens[start.c] - start.h < cfg.passRadiusM) {
    const next = view.nodes.slice(view.b + 1).find((q) => q.c !== start.c);
    if (next) return { chain: next.c, s: 0 };
  }
  return { chain: start.c, s: start.h };
}

/** З усіх шляхів — та поїздка, що почалася першою, пояснює трек найдовше й найкраще лягає на розклад */
function chooseRide(plan: RidePlan, lines: ChainLine[], pts: Pt[], cfg: RideMatchConfig, bindCfg: RideBindConfig): PathView | null {
  const views = forwardPaths(plan, lines, pts, cfg)
    .map((leaf) => viewOf(pathOf(leaf), pts, cfg))
    .filter((v) => v.b >= 0 && v.H[v.H.length - 1] - v.H[v.b] >= cfg.minRideM);
  if (!views.length) return null;
  const lens = lines.map((l) => l.at[l.at.length - 1] ?? 0);
  const firstBoard = Math.min(...views.map((v) => v.T[v.b]));
  let pool = views.filter((v) => v.T[v.b] <= firstBoard + 60_000);
  const lastEnd = Math.max(...pool.map((v) => v.T[v.T.length - 1]));
  pool = pool.filter((v) => v.T[v.T.length - 1] >= lastEnd - cfg.offRouteSec * 1000);
  const scored = pool.map((v) => {
    const start = boardRef(v, lens, cfg);
    // відстань до лінії — лише поки їхав: хвіст після виходу (пішки вбік) про лінію нічого не каже
    const end = v.nodes[lastVehicleNode(v, v.nodes.length - 1, cfg)];
    const before = v.b > 0 ? v.nodes[v.b - 1] : null;
    const rideOff = (end.offSum - (before ? before.offSum : 0)) / (end.n - (before ? before.n : 0));
    const fit = scheduleFit(plan, { chain: start.chain, s: start.s, t: v.T[v.b] }, bindCfg);
    return { v, score: fit + rideOff / 5, adv: v.H[v.H.length - 1] - v.H[v.b], chain: start.chain };
  });
  scored.sort((a, b) => a.score - b.score || a.adv - b.adv || a.chain - b.chain);
  return scored[0].v;
}

function nearestStop(stops: PlanStop[], s: number, maxM: number): PlanStop | null {
  let best: PlanStop | null = null;
  for (const stop of stops) {
    const d = Math.abs(stop.s - s);
    if (d <= maxM && (!best || d < Math.abs(best.s - s))) best = stop;
  }
  return best;
}

function waitingResult(pts: Pt[], silentCut: boolean, opts: MatchRideOptions, cfg: RideMatchConfig): RideMatch {
  const base: RideMatch = { phase: 'waiting', endReason: null, endedAt: null, boarding: null, legs: [], stopsCounted: 0, last: null, track: [] };
  const first = pts.length ? pts[0].t : opts.startedAt ?? null;
  const last = pts.length ? pts[pts.length - 1].t : opts.startedAt ?? null;
  const started = opts.startedAt ?? first;
  const end = (reason: RideEndReason, at: number | null): RideMatch => ({ ...base, phase: 'ended', endReason: reason, endedAt: at });
  if (opts.endedAt != null && Number.isFinite(opts.endedAt)) return end('user', opts.endedAt);
  if (silentCut) return end('silent', last);
  if (started !== null && opts.now - started >= cfg.noBoardingSec * 1000) return end('no_boarding', last);
  if (last !== null && opts.now - last >= cfg.silentSec * 1000) return end('silent', last);
  return base;
}

/**
 * Стан поїздки з усіх її точок.
 * @param fixes точки в будь-якому порядку, час — за годинником сервера (`correctFixTimes`)
 */
export function matchRide(plan: RidePlan, fixes: RideFix[], opts: MatchRideOptions): RideMatch {
  const cfg: RideMatchConfig = { ...DEFAULT_MATCH, ...opts.cfg };
  const bindCfg = opts.bindCfg ?? DEFAULT_BIND;
  const userEnd = opts.endedAt != null && Number.isFinite(opts.endedAt) ? opts.endedAt : null;
  const { pts, silentCut } = prepare(fixes, cfg, userEnd ?? Infinity);
  const lines = planLines(plan);
  const view = pts.length ? chooseRide(plan, lines, pts, cfg, bindCfg) : null;
  if (!view) return waitingResult(pts, silentCut, opts, cfg);

  const { nodes, T, H, b } = view;
  const vmin = cfg.vehicleKmh / KMH;
  const lens = lines.map((l) => l.at[l.at.length - 1] ?? 0);
  const lastT = pts[pts.length - 1].t;
  const stallLimitMs = (k: number) => {
    const q = nodes[k];
    const terminal = q.h <= cfg.terminalM || lens[q.c] - q.h <= cfg.terminalM;
    return (terminal ? cfg.terminalStallSec : cfg.stallSec) * 1000;
  };

  let e = nodes.length - 1;
  let reason: RideEndReason | null = null;
  let endedAt: number | null = null;
  let alightStop: PlanStop | null = null;

  // стоїть посеред поїздки довше, ніж можна: далі точок не слухаємо
  let anchor = b;
  for (let k = b + 1; k <= e; k++) {
    if (H[k] - H[anchor] >= cfg.stallM) anchor = k;
    else if (T[k] - T[anchor] >= stallLimitMs(anchor)) {
      reason = 'stalled';
      e = anchor;
      break;
    }
  }

  if (!reason) {
    const v = lastVehicleNode(view, e, cfg);
    const stand = pts[nodes[v].i];
    const stop = nearestStop(chainStops(plan, nodes[v].c), nodes[v].h, cfg.alightNearM);
    // повільно відійшов від місця, де автобус став: вийшов
    let walked = false;
    let leftAt = T[v];
    for (let i = nodes[v].i + 1; i < pts.length; i++) {
      const d = distM(stand, pts[i]);
      if (d < cfg.alightWalkM / 2.5) leftAt = pts[i].t;
      if (d < cfg.alightWalkM) continue;
      const dt = (pts[i].t - leftAt) / 1000;
      if (dt >= cfg.alightConfirmSec && d / dt < vmin) {
        walked = true;
        break;
      }
    }
    const unmatched = pts.slice(nodes[e].i + 1);
    const offRoute = unmatched.length >= cfg.offRouteFixes && unmatched[unmatched.length - 1].t - unmatched[0].t >= cfg.offRouteSec * 1000;
    if (stop && walked) {
      reason = 'alighted';
      alightStop = stop;
      e = v;
    } else if (offRoute) {
      reason = 'off_route';
    } else if (lastT - T[anchor] >= stallLimitMs(anchor)) {
      reason = 'stalled';
      e = anchor;
    } else if (silentCut || opts.now - lastT >= cfg.silentSec * 1000) {
      reason = 'silent';
    } else if (userEnd !== null) {
      reason = 'user';
      endedAt = userEnd;
    }
  }
  if (reason && endedAt === null) endedAt = T[e];

  // ламана «час → метри від посадки» з точками переходу через кінцеві
  interface LegDraft {
    chain: number;
    fromS: number;
    toS: number;
    h0: number;
    startAt: number;
    endAt: number;
    first: number;
    last: number;
  }
  const poly: Array<{ t: number; h: number }> = [{ t: T[b], h: 0 }];
  const drafts: LegDraft[] = [{ chain: nodes[b].c, fromS: nodes[b].h, toS: nodes[b].h, h0: 0, startAt: T[b], endAt: T[b], first: b, last: b }];
  for (let k = b + 1; k <= e; k++) {
    const prev = nodes[k - 1];
    const cur = nodes[k];
    const leg = drafts[drafts.length - 1];
    const hNow = H[k] - H[b];
    if (cur.c !== prev.c) {
      const d1 = lens[prev.c] - prev.h;
      const d2 = cur.h;
      const cross = T[k - 1] + (d1 + d2 > 0 ? ((T[k] - T[k - 1]) * d1) / (d1 + d2) : T[k] - T[k - 1]);
      const hCross = H[k - 1] - H[b] + d1;
      poly.push({ t: cross, h: hCross });
      leg.toS = lens[prev.c];
      leg.endAt = cross;
      drafts.push({ chain: cur.c, fromS: 0, toS: cur.h, h0: hCross, startAt: cross, endAt: T[k], first: k, last: k });
    } else {
      leg.toS = cur.h;
      leg.endAt = T[k];
      leg.last = k;
    }
    poly.push({ t: T[k], h: hNow });
  }
  // чекав на кінцевій: хвіст попереднього ланцюжка — не відрізок поїздки
  if (drafts.length > 1 && drafts[0].toS - drafts[0].fromS < cfg.passRadiusM) drafts.shift();
  if (alightStop) {
    // вийшов трохи не доїхавши до стовпа — зупинка все одно пройдена
    const leg = drafts[drafts.length - 1];
    const need = leg.h0 + (alightStop.s - leg.fromS) - cfg.passRadiusM;
    const tail = poly[poly.length - 1];
    if (tail.h < need) tail.h = need;
  }

  const crossing = (x: number, strict: boolean): { t: number; stepSec: number } | null => {
    for (let k = 0; k < poly.length; k++) {
      if (strict ? poly[k].h > x : poly[k].h >= x) {
        if (k === 0) return { t: poly[0].t, stepSec: 0 };
        const a = poly[k - 1];
        const c = poly[k];
        const share = c.h > a.h ? Math.max(0, (x - a.h) / (c.h - a.h)) : 1;
        return { t: a.t + share * (c.t - a.t), stepSec: (c.t - a.t) / 1000 };
      }
    }
    return null;
  };
  /** найбільша швидкість на проміжках не коротших за вікно всередині перегону (або середня, якщо він коротший) */
  const peakBetween = (t0: number, h0: number, t1: number, h1: number): number => {
    const span = [{ t: t0, h: h0 }, ...poly.filter((p) => p.t > t0 && p.t < t1), { t: t1, h: h1 }];
    let peak = (h1 - h0) / Math.max(0.001, (t1 - t0) / 1000);
    for (let i = 0; i < span.length; i++) {
      for (let j = i + 1; j < span.length; j++) {
        const dt = (span[j].t - span[i].t) / 1000;
        if (dt < cfg.speedWindowSec) continue;
        peak = Math.max(peak, (span[j].h - span[i].h) / dt);
        break;
      }
    }
    return peak;
  };

  const first = { c: drafts[0].chain, h: drafts[0].fromS };
  const firstStops = chainStops(plan, first.c);
  const hinted = opts.boardStopId ? firstStops.find((s) => s.stopId === opts.boardStopId && Math.abs(s.s - first.h) <= cfg.boardStopM * 1.5) : undefined;
  const boardStop = hinted ?? nearestStop(firstStops, first.h, cfg.boardStopM);
  const boarding = { t: T[b], chain: first.c, s: Math.round(first.h), stopId: boardStop ? boardStop.stopId : null, seated: b === 0 };

  const passes: StopPass[] = [];
  const passLeg: number[] = [];
  let refT = T[b];
  let refH = 0;
  drafts.forEach((leg, legIndex) => {
    for (const stop of chainStops(plan, leg.chain)) {
      const hs = leg.h0 + (stop.s - leg.fromS);
      if (stop.s - cfg.passRadiusM <= leg.fromS) {
        // зупинка, з якої відрізок починається (або вже позаду): посадка чи та сама кінцева, що закрила попередній
        if (legIndex === 0 && boardStop && stop.stopId === boardStop.stopId && stop.s >= leg.fromS - cfg.boardStopM * 1.5) {
          const dep = crossing(hs + cfg.passRadiusM, true);
          passes.push({ stopId: stop.stopId, chain: leg.chain, index: stop.index, arrivedAt: null, departedAt: dep ? Math.round(dep.t) : null, counted: false, interpolated: false, boarding: true });
          passLeg.push(legIndex);
          if (dep) {
            refT = dep.t;
            refH = hs + cfg.passRadiusM;
          }
        }
        continue;
      }
      const arr = crossing(hs - cfg.passRadiusM, false);
      if (!arr) break;
      const dep = crossing(hs + cfg.passRadiusM, true);
      const hArr = hs - cfg.passRadiusM;
      const dt = (arr.t - refT) / 1000;
      const avg = dt > 0 ? (hArr - refH) / dt : Infinity;
      const counted =
        arr.stepSec <= cfg.maxGapSec &&
        dt > 0 &&
        avg <= cfg.vehicleMaxAvgKmh / KMH &&
        peakBetween(refT, refH, arr.t, hArr) >= vmin;
      passes.push({
        stopId: stop.stopId,
        chain: leg.chain,
        index: stop.index,
        arrivedAt: Math.round(arr.t),
        departedAt: dep ? Math.round(dep.t) : null,
        counted,
        interpolated: arr.stepSec > cfg.interpolateSec,
        boarding: false,
      });
      passLeg.push(legIndex);
      refT = dep ? dep.t : arr.t;
      refH = dep ? hs + cfg.passRadiusM : hArr;
    }
  });

  const legs: RideLeg[] = [];
  drafts.forEach((leg, legIndex) => {
    let ref: { s: number; t: number } | null = null;
    if (legIndex === 0) ref = { s: Math.round(first.h), t: T[b] };
    else {
      // після кінцевої рух починається, коли вона лишилася позаду
      const dep = crossing(leg.h0 + cfg.passRadiusM, true);
      if (dep) ref = { s: cfg.passRadiusM, t: Math.round(dep.t) };
    }
    const own = passes.filter((_, i) => passLeg[i] === legIndex);
    if (!ref) {
      // на кінцевій поїздка стала й далі не рушила: окремого відрізка немає
      if (legs.length) legs[legs.length - 1].passes.push(...own);
      return;
    }
    let lastMoving: { s: number; t: number } | null = null;
    for (let k = leg.last; k >= leg.first; k--) {
      const speed = speedUntil(view, k, cfg.speedWindowSec, b);
      if (speed !== null && speed >= vmin) {
        lastMoving = { s: Math.round(nodes[k].h), t: T[k] };
        break;
      }
    }
    legs.push({
      chain: leg.chain,
      fromS: Math.round(leg.fromS),
      toS: Math.round(leg.toS),
      startAt: Math.round(leg.startAt),
      endAt: Math.round(leg.endAt),
      ref,
      lastMoving,
      passes: own,
    });
  });

  const track: KeptFix[] = [];
  for (let k = b; k <= e; k++) {
    const lastKept = track[track.length - 1];
    if (lastKept && k !== e && T[k] - lastKept.t < cfg.keepEverySec * 1000) continue;
    const p = pts[nodes[k].i];
    const speed = speedUntil(view, k, cfg.speedWindowSec, b) ?? speedFrom(view, k, cfg.speedWindowSec) ?? 0;
    track.push({ t: T[k], lat: p.lat, lng: p.lng, speedKmh: Math.round(Math.max(0, speed) * KMH * 10) / 10, chain: nodes[k].c, s: Math.round(nodes[k].h) });
  }

  const tailNode = nodes[e];
  const tailPt = pts[tailNode.i];
  return {
    phase: reason ? 'ended' : 'riding',
    endReason: reason,
    endedAt: endedAt === null ? null : Math.round(endedAt),
    boarding,
    legs,
    stopsCounted: passes.filter((p) => p.counted).length,
    last: { t: T[e], chain: tailNode.c, s: Math.round(tailNode.h), lat: tailPt.lat, lng: tailPt.lng },
    track,
  };
}

/** Ланцюжки, якими поїздка могла б їхати далі з останнього місця (для екрана поїздки й рейсу поза графіком) */
export function onwardChains(plan: RidePlan, match: RideMatch): number[] {
  return match.last ? [match.last.chain, ...linkedChains(plan, match.last.chain)] : [];
}
