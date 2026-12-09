/**
 * «Маячок» (Docs/transport-rides-roadmap.md): розбір треку пасажира. `matchRide(plan, fixes, …)` щоразу рахує стан
 * поїздки цілком із її точок — без памʼяті між викликами, тож повтори, запізнілі й переставлені пакети не страшні.
 *
 * Порядок уздовж лінії — не найближча проєкція, а прохід «лише вперед» за всіма кандидатами: кожна точка дає по
 * місцю на кожній ділянці кожного ланцюжка (`projectAllOnChain`), а шлях — послідовність місць, де наступне не
 * позаду попереднього (−40 м на шум) і не далі, ніж можна доїхати (vmax·Δt + 50 м; через пропущені точки — ще й не
 * далі двох відстаней, на які зсунувся сам телефон); через кінцеву шлях переходить на ланцюжок, що з неї
 * починається. Так розвʼязуються вулиця туди-назад, розворот і спільна ділянка напрямків. Де геометрія ліній не
 * розрізняє (обидві пояснюють трек до кінця), вирішує розклад і обрана людиною картка.
 *
 * Фази: `waiting` (людина ще не в автобусі) → `riding` → `ended`. Посадка — перша точка на лінії, від якої рух іде
 * зі швидкістю транспорту. Кінець: вийшов і пішов (`alighted`), звернув із маршруту (`off_route`), стоїть
 * (`stalled`), немає точок (`silent`), так і не сів (`no_boarding`), сам завершив (`user`).
 *
 * Зупинки, запізнення й збережений трек — лише до останнього місця, куди доїхали зі швидкістю транспорту: хто
 * вийшов між зупинками й пішов уздовж дороги, лишається «їде», але зупинок і часу рейсу вже не дає.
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

/** поправка годинника, спільна для поїздки, знімає з пакета не більше стільки затримки відправки */
const UPLOAD_LAG_MAX_MS = 30_000;

function batchSentAt(batch: FixBatch): number | null {
  const sent = Number(batch.sentAt);
  if (batch.sentAt == null || !Number.isFinite(sent) || !Number.isFinite(batch.receivedAt)) return null;
  const sane = batch.fixes.some((f) => {
    const waited = sent - Number(f.deviceAt);
    return waited >= -CLOCK_AHEAD_MS && waited <= FIX_MAX_WAIT_MS;
  });
  return sane ? sent : null;
}

/**
 * Різниця «годинник сервера − годинник телефона» для поїздки: найменша серед її пакетів. Різниця одного пакета —
 * це зсув годинника плюс час, який пакет ішов до сервера; зсув сталий, тож найменша різниця — найближча до нього.
 * null — жоден пакет не має придатного `sentAt`.
 */
export function clockOffsetMs(batches: FixBatch[]): number | null {
  let best: number | null = null;
  for (const batch of batches) {
    const sent = batchSentAt(batch);
    if (sent === null) continue;
    const offset = batch.receivedAt - sent;
    if (best === null || offset < best) best = offset;
  }
  return best;
}

/**
 * Час точок пакета за годинником сервера. Як у `scanEventTime` (sticker-scans.ts): `sentAt − deviceAt` — скільки
 * точка чекала відправки, і ця різниця не залежить від того, чи правильно йде годинник телефона. Без `sentAt` (або
 * з неможливим) — час телефона як є, але не з майбутнього.
 *
 * Сам пакет не знає, скільки він ішов до сервера, і ця затримка (секунди, у кожного пакета своя) потрапляє в час
 * його точок. `offsetMs` — поправка з усіх пакетів поїздки (`clockOffsetMs`): із нею час точки не пізніший, ніж за
 * власним пакетом, і раніший не більше ніж на 30 с (годинник телефона могли перевести посеред поїздки).
 */
export function correctFixTimes(batch: FixBatch, offsetMs?: number | null): RideFix[] {
  const sent = Number(batch.sentAt);
  const shared = offsetMs != null && Number.isFinite(offsetMs) ? offsetMs : null;
  const out: RideFix[] = [];
  for (const f of batch.fixes) {
    const device = Number(f.deviceAt);
    if (!Number.isFinite(device) || !Number.isFinite(f.lat) || !Number.isFinite(f.lng)) continue;
    const waited = sent - device;
    let t: number;
    if (Number.isFinite(sent) && waited >= -CLOCK_AHEAD_MS && waited <= FIX_MAX_WAIT_MS) {
      t = batch.receivedAt - Math.max(0, waited);
      if (shared !== null) t = Math.max(t - UPLOAD_LAG_MAX_MS, Math.min(t, device + shared));
    } else t = Math.min(device, batch.receivedAt);
    out.push({ t, lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? null });
  }
  return out;
}

/** Час точок усіх пакетів поїздки за годинником сервера, зі спільною поправкою годинника */
export function correctRideTimes(batches: FixBatch[]): RideFix[] {
  const offset = clockOffsetMs(batches);
  return batches.flatMap((batch) => correctFixTimes(batch, offset));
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
  /** зараховано: на перегоні перед нею була швидкість транспорту (зупинки далі за місце, куди доїхали транспортом, у проїзди не потрапляють) */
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
  /** точність GPS цієї точки, м; null — телефон не сказав */
  accuracy: number | null;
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
  /** точки, які варто зберегти: від посадки до останнього місця, куди доїхали транспортом; на лінії, проріджені */
  track: KeptFix[];
  /**
   * Вихід (`alighted`): зупинка й мить, коли точка вже далеко від місця, де автобус став, підтвердила, що людина йде
   * пішки. Від цієї миті сервер тримає «Схоже, ви вийшли», перш ніж завершити поїздку (`rides/store.ts`).
   */
  alight?: { stopId: string; at: number } | null;
}

export interface MatchRideOptions {
  /** зупинка, на табло якої людина натиснула «Я їду цим» */
  boardStopId?: string | null;
  /** «зараз» сервера, UTC мс */
  now: number;
  /** людина натиснула «Завершити» в цю мить */
  endedAt?: number | null;
  /**
   * Людина відповіла «Ні, я ще їду» на «Схоже, ви вийшли» в цю мить: вихід, підтверджений не пізніше, — не вихід
   * (автобус повз від зупинки в заторі). Новий вихід — від нового місця, де автобус став, — уже підтверджується після неї.
   */
  stillRidingAt?: number | null;
  /** мить старту поїздки (для «так і не сів», коли точок ще немає) */
  startedAt?: number | null;
  cfg?: Partial<RideMatchConfig>;
  bindCfg?: RideBindConfig;
}

interface Pt {
  t: number;
  lat: number;
  lng: number;
  acc?: number | null;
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
/** у стрибку через пропущені точки шлях уздовж лінії — не більше стільки відстаней навпростець (вигини дороги) */
const BRIDGE_STRETCH = 2;

function distM(a: Pt, b: Pt): number {
  const [ax, ay] = toXY(a.lat, a.lng, a.lat);
  const [bx, by] = toXY(b.lat, b.lng, a.lat);
  return Math.hypot(bx - ax, by - ay);
}

interface Prepared {
  pts: Pt[];
  silentCut: boolean;
  /** перша й остання мить, коли телефон був на звʼязку (до розриву), — за всіма точками, і неточними теж */
  firstSeen: number | null;
  lastSeen: number | null;
}

/** Точки, які розбір узагалі бере до уваги (і неточні теж), за часом, не пізніші за `until` */
function validFixes(fixes: RideFix[], until: number): RideFix[] {
  return fixes
    .filter((f) => Number.isFinite(f.t) && Number.isFinite(f.lat) && Number.isFinite(f.lng) && Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180)
    .filter((f) => f.t <= until)
    .sort((a, b) => a.t - b.t);
}

/** Номер першої точки після розриву, не коротшого за `silentSec`; розриву немає — довжина масиву */
function silentCutIndex(valid: RideFix[], silentSec: number): number {
  for (let i = 1; i < valid.length; i++) if (valid[i].t - valid[i - 1].t >= silentSec * 1000) return i;
  return valid.length;
}

/**
 * Мить останньої точки перед першим розривом у треку, не коротшим за `silentSec`: далі розбір точок не слухає
 * (`prepare`). null — розриву немає. Сервер питає про це, щоб не завершити поїздку через дірку, яку ще може
 * закрити пакет, що запізнився (`rides/store.ts`).
 */
export function silentCutAt(fixes: RideFix[], silentSec: number, until = Infinity): number | null {
  const valid = validFixes(fixes, until);
  const end = silentCutIndex(valid, silentSec);
  return end < valid.length ? valid[end - 1].t : null;
}

function prepare(fixes: RideFix[], cfg: RideMatchConfig, until: number): Prepared {
  const valid = validFixes(fixes, until);
  // тиша — це коли точок немає зовсім: неточна точка (у приміщенні, під навісом) каже, що телефон на звʼязку
  const end = silentCutIndex(valid, cfg.silentSec);
  const silentCut = end < valid.length;
  const pts: Pt[] = [];
  for (let i = 0; i < end; i++) {
    const f = valid[i];
    if (f.accuracy != null && f.accuracy > cfg.maxAccuracyM) continue;
    const last = pts[pts.length - 1];
    if (last && f.t - last.t < cfg.minStepSec * 1000) continue;
    pts.push({ t: f.t, lat: f.lat, lng: f.lng, acc: f.accuracy != null && Number.isFinite(f.accuracy) ? f.accuracy : null });
  }
  return { pts, silentCut, firstSeen: end ? valid[0].t : null, lastSeen: end ? valid[end - 1].t : null };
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
    // Стрибок через пропущені точки (шум GPS): уздовж лінії не далі, ніж зсунувся сам телефон. Без цього вузол
    // 30-секундної давності дозволяв «проїхати» vmax·Δt, поки автобус стояв чи людина йшла пішки, — і там, де
    // лінія проходить вулицю двічі або повертає назад, поїздка перескакувала на сотні метрів уперед.
    const bridge = alive.map((q) => (q.i < i - 1 ? BRIDGE_STRETCH * distM(pts[q.i], p) + cfg.forwardSlackM : Infinity));
    for (let c = 0; c < lines.length; c++) {
      for (const cand of projectAllOnChain(lines[c], p.lat, p.lng, cfg.offLineM, cfg.backSlackM)) {
        let best: { prev: Node; h: number; adv: number } | null = null;
        for (let a = 0; a < alive.length; a++) {
          const q = alive[a];
          const reach = Math.min(vmax * ((p.t - pts[q.i].t) / 1000) + cfg.forwardSlackM, bridge[a]);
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
  /**
   * метри для швидкості: як `H`, але крок між сусідніми точками — не більше двох відстаней, на які зсунувся сам
   * телефон. Пішки навпростець через вигин лінії місце на ній стрибає на десятки метрів за крок — це не швидкість
   * транспорту
   */
  V: number[];
  /** вузол посадки; −1 — руху зі швидкістю транспорту на шляху немає */
  b: number;
}

/** Швидкість на проміжку не коротшому за `windowSec`, що починається у вузлі k; null — такого проміжку немає */
function speedFrom(view: { T: number[]; V: number[] }, k: number, windowSec: number): number | null {
  for (let j = k + 1; j < view.T.length; j++) {
    const dt = (view.T[j] - view.T[k]) / 1000;
    if (dt >= windowSec) return (view.V[j] - view.V[k]) / dt;
  }
  return null;
}

/** Швидкість на проміжку не коротшому за `windowSec`, що закінчується у вузлі k (не раніше вузла `from`) */
function speedUntil(view: { T: number[]; V: number[] }, k: number, windowSec: number, from: number): number | null {
  for (let j = k - 1; j >= from; j--) {
    const dt = (view.T[k] - view.T[j]) / 1000;
    if (dt >= windowSec) return (view.V[k] - view.V[j]) / dt;
  }
  return null;
}

function viewOf(nodes: Node[], pts: Pt[], cfg: RideMatchConfig): PathView {
  const T = nodes.map((q) => pts[q.i].t);
  const H = nodes.map((q) => q.adv - nodes[0].adv);
  const V = [0];
  for (let k = 1; k < nodes.length; k++) {
    const step = H[k] - H[k - 1];
    // через прогалину між точками телефон міг проїхати вулицю туди й назад — там відстань навпростець нічого не каже
    const direct = T[k] - T[k - 1] <= cfg.interpolateSec * 1000 ? BRIDGE_STRETCH * distM(pts[nodes[k - 1].i], pts[nodes[k].i]) : Infinity;
    V.push(V[k - 1] + Math.min(step, direct));
  }
  const view: PathView = { nodes, T, H, V, b: -1 };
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

/** оцінки шляхів, ближчі за це, вважаються рівними: тоді вирішує, який шлях пояснює трек довше */
const SCORE_TIE = 1;

/** Чи почалася поїздка шляху біля зупинки, яку назвала людина */
function boardsAt(plan: RidePlan, view: PathView, lens: number[], stopId: string, cfg: RideMatchConfig): boolean {
  const start = boardRef(view, lens, cfg);
  const stop = chainStops(plan, start.chain).find((s) => s.stopId === stopId);
  return !!stop && Math.abs(stop.s - start.s) <= cfg.boardStopM * 1.5;
}

/**
 * Людина назвала зупинку посадки, а рух зі швидкістю транспорту на шляху почався деінде, і вже після нього шлях
 * стояв біля названої зупинки не менше `boardWaitSec`: до зупинки людину підвезли вздовж лінії. Поїздка — рух, що
 * почався від цієї стоянки; поки його немає, поїздки ще немає (`b = −1`, людина чекає). Повертає мить, з якої шлях
 * стояв біля зупинки, або null, якщо такої стоянки не було.
 */
function reboardAtHint(plan: RidePlan, view: PathView, lens: number[], stopId: string, cfg: RideMatchConfig): number | null {
  if (view.b < 0 || boardsAt(plan, view, lens, stopId, cfg)) return null;
  const { nodes, T, H } = view;
  const radius = cfg.boardStopM * 1.5;
  const vmin = cfg.vehicleKmh / KMH;
  const stopAt = new Map<number, number | null>();
  const near = (k: number): boolean => {
    const c = nodes[k].c;
    if (!stopAt.has(c)) stopAt.set(c, chainStops(plan, c).find((s) => s.stopId === stopId)?.s ?? null);
    const s = stopAt.get(c);
    return s != null && Math.abs(nodes[k].h - s) <= radius;
  };
  let k0 = -1;
  for (let k = view.b + 1; k < nodes.length; k++) {
    if (!near(k)) {
      k0 = -1;
      continue;
    }
    if (k0 < 0) k0 = k;
    while (H[k] - H[k0] > cfg.stallM) k0++;
    if (T[k] - T[k0] < cfg.boardWaitSec * 1000) continue;
    for (let j = k0; j < nodes.length - 1; j++) {
      const v = speedFrom(view, j, cfg.speedWindowSec * 2);
      if (v === null) break;
      if (v >= vmin) {
        // рух почався не від названої зупинки — лишаємо як було
        if (!near(j)) return null;
        view.b = j;
        return T[k0];
      }
    }
    view.b = -1;
    return T[k0];
  }
  return null;
}

/** З усіх шляхів — та поїздка, що почалася першою, пояснює трек найдовше й найкраще лягає на розклад */
function chooseRide(
  plan: RidePlan,
  lines: ChainLine[],
  pts: Pt[],
  cfg: RideMatchConfig,
  bindCfg: RideBindConfig,
  boardStopId: string | null
): PathView | null {
  const lens = lines.map((l) => l.at[l.at.length - 1] ?? 0);
  let views = forwardPaths(plan, lines, pts, cfg).map((leaf) => viewOf(pathOf(leaf), pts, cfg));
  let stoodAt: number | null = null;
  if (boardStopId) {
    for (const v of views) {
      const at = reboardAtHint(plan, v, lens, boardStopId, cfg);
      if (at !== null && (stoodAt === null || at < stoodAt)) stoodAt = at;
    }
  }
  views = views.filter((v) => v.b >= 0 && v.H[v.H.length - 1] - v.H[v.b] >= cfg.minRideM);
  // гілки того самого руху, що обірвалися ще до стоянки біля названої зупинки, — теж не поїздка
  if (boardStopId && stoodAt !== null) {
    const from = stoodAt;
    views = views.filter((v) => v.T[v.b] >= from || boardsAt(plan, v, lens, boardStopId, cfg));
  }
  if (!views.length) return null;
  // поїздки, що почалися на названій зупинці, важать більше за ранній рух деінде (приїхав до зупинки зустрічним)
  const hinted = boardStopId ? views.filter((v) => boardsAt(plan, v, lens, boardStopId, cfg)) : [];
  const from = hinted.length ? hinted : views;
  const firstBoard = Math.min(...from.map((v) => v.T[v.b]));
  let pool = from.filter((v) => v.T[v.b] <= firstBoard + 60_000);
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
  // Оцінки двох гілок одного треку різняться на соті частки (середня відстань до лінії): за такою різницею гілка,
  // що не доїхала до зупинки, обходила повнішу. Серед майже рівних — та, на яку лягло більше точок, тоді коротша.
  const bestScore = Math.min(...scored.map((x) => x.score));
  const near = scored.filter((x) => x.score <= bestScore + SCORE_TIE);
  near.sort((a, b) => b.v.nodes.length - a.v.nodes.length || a.adv - b.adv || a.score - b.score || a.chain - b.chain);
  return near[0].v;
}

function nearestStop(stops: PlanStop[], s: number, maxM: number): PlanStop | null {
  let best: PlanStop | null = null;
  for (const stop of stops) {
    const d = Math.abs(stop.s - s);
    if (d <= maxM && (!best || d < Math.abs(best.s - s))) best = stop;
  }
  return best;
}

function waitingResult(seen: Prepared, opts: MatchRideOptions, cfg: RideMatchConfig): RideMatch {
  const base: RideMatch = { phase: 'waiting', endReason: null, endedAt: null, boarding: null, legs: [], stopsCounted: 0, last: null, track: [] };
  const first = seen.firstSeen ?? opts.startedAt ?? null;
  const last = seen.lastSeen ?? opts.startedAt ?? null;
  const started = opts.startedAt ?? first;
  const end = (reason: RideEndReason, at: number | null): RideMatch => ({ ...base, phase: 'ended', endReason: reason, endedAt: at });
  if (opts.endedAt != null && Number.isFinite(opts.endedAt)) return end('user', opts.endedAt);
  if (seen.silentCut) return end('silent', last);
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
  const seen = prepare(fixes, cfg, userEnd ?? Infinity);
  const { pts, silentCut } = seen;
  const lines = planLines(plan);
  const view = pts.length ? chooseRide(plan, lines, pts, cfg, bindCfg, opts.boardStopId || null) : null;
  if (!view) return waitingResult(seen, opts, cfg);

  const { nodes, T, H, V, b } = view;
  const vmin = cfg.vehicleKmh / KMH;
  const lens = lines.map((l) => l.at[l.at.length - 1] ?? 0);
  // остання мить, коли телефон був на звʼязку (неточні точки теж): від неї рахуються «стоїть» і «немає точок»
  const lastT = seen.lastSeen ?? pts[pts.length - 1].t;
  const stallLimitMs = (k: number) => {
    const q = nodes[k];
    const terminal = q.h <= cfg.terminalM || lens[q.c] - q.h <= cfg.terminalM;
    return (terminal ? cfg.terminalStallSec : cfg.stallSec) * 1000;
  };

  let e = nodes.length - 1;
  let reason: RideEndReason | null = null;
  let endedAt: number | null = null;
  let alightStop: PlanStop | null = null;
  let alightAt: number | null = null;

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
    // повільно відійшов від місця, де автобус став: вийшов (якщо людина цей вихід не заперечила)
    let walked = false;
    let leftAt = T[v];
    for (let i = nodes[v].i + 1; i < pts.length; i++) {
      const d = distM(stand, pts[i]);
      if (d < cfg.alightWalkM / 2.5) leftAt = pts[i].t;
      if (d < cfg.alightWalkM) continue;
      const dt = (pts[i].t - leftAt) / 1000;
      if (dt >= cfg.alightConfirmSec && d / dt < vmin) {
        walked = opts.stillRidingAt == null || pts[i].t > opts.stillRidingAt;
        if (walked) alightAt = pts[i].t;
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
    } else if (silentCut || (userEnd ?? opts.now) - lastT >= cfg.silentSec * 1000) {
      // після «Завершити» тиша рахується до миті натискання, а не до «зараз»: пізніший перерахунок дає те саме
      reason = 'silent';
    } else if (userEnd !== null) {
      reason = 'user';
      endedAt = userEnd;
    }
  }
  if (reason && endedAt === null) endedAt = T[e];
  // Останнє місце, куди доїхали зі швидкістю транспорту. Що далі — людина могла пройти пішки (вийшла між
  // зупинками й пішла вздовж дороги): зупинок там не рахуємо й у треку цього шляху не лишаємо. Якщо то автобус
  // повз у заторі, зупинки зарахуються, щойно він знову поїде, — стан щоразу рахується наново.
  const vEnd = lastVehicleNode(view, e, cfg);
  const reachedH = H[vEnd] - H[b] + cfg.alightNearM;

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
  const poly: Array<{ t: number; h: number; v: number }> = [{ t: T[b], h: 0, v: 0 }];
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
      const share = T[k] > T[k - 1] ? (cross - T[k - 1]) / (T[k] - T[k - 1]) : 1;
      poly.push({ t: cross, h: hCross, v: V[k - 1] - V[b] + share * (V[k] - V[k - 1]) });
      leg.toS = lens[prev.c];
      leg.endAt = cross;
      drafts.push({ chain: cur.c, fromS: 0, toS: cur.h, h0: hCross, startAt: cross, endAt: T[k], first: k, last: k });
    } else {
      leg.toS = cur.h;
      leg.endAt = T[k];
      leg.last = k;
    }
    poly.push({ t: T[k], h: hNow, v: V[k] - V[b] });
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
  /** метри для швидкості (`V`) у мить t */
  const vAt = (t: number): number => {
    for (let k = 1; k < poly.length; k++) {
      if (poly[k].t >= t) {
        const a = poly[k - 1];
        const c = poly[k];
        return c.t > a.t ? a.v + (Math.max(0, t - a.t) / (c.t - a.t)) * (c.v - a.v) : c.v;
      }
    }
    return poly[poly.length - 1].v;
  };
  /** найбільша швидкість на проміжках не коротших за вікно всередині перегону (або середня, якщо він коротший) */
  const peakBetween = (t0: number, t1: number): number => {
    const v0 = vAt(t0);
    const v1 = vAt(t1);
    const span = [{ t: t0, v: v0 }, ...poly.filter((p) => p.t > t0 && p.t < t1), { t: t1, v: v1 }];
    let peak = (v1 - v0) / Math.max(0.001, (t1 - t0) / 1000);
    for (let i = 0; i < span.length; i++) {
      for (let j = i + 1; j < span.length; j++) {
        const dt = (span[j].t - span[i].t) / 1000;
        if (dt < cfg.speedWindowSec) continue;
        peak = Math.max(peak, (span[j].v - span[i].v) / dt);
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
      // зупинка посадки не рахується, хоч би рух почався й за десятки метрів до її позначки
      const boards = legIndex === 0 && !!boardStop && stop.stopId === boardStop.stopId;
      if (boards || stop.s - cfg.passRadiusM <= leg.fromS) {
        // зупинка, з якої відрізок починається (або вже позаду): посадка чи та сама кінцева, що закрила попередній
        if (boards && stop.s >= leg.fromS - cfg.boardStopM * 1.5) {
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
      if (hs - cfg.passRadiusM > reachedH) break;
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
        peakBetween(refT, arr.t) >= vmin;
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
  for (let k = b; k <= vEnd; k++) {
    const lastKept = track[track.length - 1];
    if (lastKept && k !== vEnd && T[k] - lastKept.t < cfg.keepEverySec * 1000) continue;
    const p = pts[nodes[k].i];
    const speed = speedUntil(view, k, cfg.speedWindowSec, b) ?? speedFrom(view, k, cfg.speedWindowSec) ?? 0;
    track.push({ t: T[k], lat: p.lat, lng: p.lng, speedKmh: Math.round(Math.max(0, speed) * KMH * 10) / 10, chain: nodes[k].c, s: Math.round(nodes[k].h), accuracy: p.acc ?? null });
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
    alight: reason === 'alighted' && alightStop && alightAt !== null ? { stopId: alightStop.stopId, at: Math.round(alightAt) } : null,
  };
}

/** Ланцюжки, якими поїздка могла б їхати далі з останнього місця (для екрана поїздки й рейсу поза графіком) */
export function onwardChains(plan: RidePlan, match: RideMatch): number[] {
  return match.last ? [match.last.chain, ...linkedChains(plan, match.last.chain)] : [];
}
