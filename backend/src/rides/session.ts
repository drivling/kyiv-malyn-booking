/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): сесія поїздки без бази — розбір тіл запитів, сирі точки →
 * пакети для поправки годинника, повний перерахунок стану (`computeRide`) і те, що бачить браузер (`rideView`).
 * Чистий модуль: без Prisma й без `Date.now()`; базу веде `rides/store.ts`.
 */
import type { Direction } from '../gtfs-stop-times';
import { bindLeg, type BindStatus } from './bind';
import type { RidesConfig } from './config';
import type { RewardView } from './rewards';
import { lastStopOf } from './estimate';
import { chainStops, type RidePlan } from './plan';
import { FIX_MAX_WAIT_MS, clockOffsetMs, correctFixTimes, matchRide, silentCutAt, type FixBatch, type KeptFix, type RideEndReason, type RideLeg, type RideMatch, type RidePhase } from './track';

/**
 * Версія тексту згоди на поїздку; новий текст — нова версія (копія у фронтенді — `ride/rideSession.ts`, тест у `ride/rideText.test.ts` звіряє).
 * `rides-2026-12` — тестовий режим без балів (фаза 2б); `rides-2026-12-points` — бали, правила й «Мені вже є 14 років»
 * (фаза 4б, рішення власника 2026-12-08: від 14 років самостійно).
 */
export const RIDE_CONSENT_VERSION = 'rides-2026-12-points';
export const RIDE_SUMMARY_VERSION = 1;
/** точок в одному пакеті не більше за це (зайві — 400: браузер ділить сам) */
export const RIDE_BATCH_MAX = 240;

const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const RIDE_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const DATASET_ID_RE = /^[A-Za-z0-9_.:-]{1,60}$/;
const SECRET_RE = /^[a-f0-9]{32,64}$/;
/** годинник телефона, якому ще можна вірити як даті: 2020…2100 */
const CLOCK_MIN_MS = Date.UTC(2020, 0, 1);
const CLOCK_MAX_MS = Date.UTC(2100, 0, 1);

const clockMs = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v ? Date.parse(v) : NaN;
  return Number.isFinite(n) && n >= CLOCK_MIN_MS && n <= CLOCK_MAX_MS ? Math.round(n) : null;
};
const datasetId = (v: unknown): string | null => (typeof v === 'string' && DATASET_ID_RE.test(v) ? v : null);

export interface RideStartInput {
  clientId: string;
  clientRideId: string;
  routeId: string;
  /** картка рейсу, яку обрала людина; null — «сідаю в інший автобус» */
  tripId: string | null;
  /** зупинка, з табло якої натиснули «Я їду цим» */
  stopId: string | null;
}

/**
 * Тіло `POST /transport/rides`: `{ clientId, clientRideId, routeId, tripId?, stopId?, consent: true, age14: true,
 * consentVersion, city? }`. Без згоди, без «Мені вже є 14 років», без id браузера чи маршруту — null (400).
 * Версію згоди перевіряє `consentIsCurrent` окремо й раніше: стара вкладка (`consent: true` без поточної версії, навіть
 * без `age14`) — 409, а не 400.
 */
export function parseRideStart(body: unknown): RideStartInput | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const clientId = typeof b.clientId === 'string' && CLIENT_ID_RE.test(b.clientId.trim()) ? b.clientId.trim() : null;
  const clientRideId = typeof b.clientRideId === 'string' && RIDE_ID_RE.test(b.clientRideId) ? b.clientRideId : null;
  const routeId = datasetId(b.routeId);
  if (!clientId || !clientRideId || !routeId || b.consent !== true || b.age14 !== true) return null;
  return { clientId, clientRideId, routeId, tripId: datasetId(b.tripId), stopId: datasetId(b.stopId) };
}

/** Людина погодилась саме з тим текстом, який зараз на екрані згоди (`consentVersion` у тілі старту) */
export function consentIsCurrent(body: unknown): boolean {
  return ((body ?? {}) as Record<string, unknown>).consentVersion === RIDE_CONSENT_VERSION;
}

export interface RideKey {
  rideId: number;
  secret: string;
}

/** Номер і секрет поїздки з тіла запиту (не з адреси — шляхи пишуться в лог) */
export function parseRideKey(body: unknown): RideKey | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const rideId = Number(b.rideId);
  if (!Number.isInteger(rideId) || rideId < 1 || rideId > 2_147_483_647) return null;
  if (typeof b.secret !== 'string' || !SECRET_RE.test(b.secret)) return null;
  return { rideId, secret: b.secret };
}

export interface RideBatchInput {
  /** годинник телефона в мить відправки, мс; null — не сказано */
  sentAt: number | null;
  fixes: Array<{ deviceAt: number; lat: number; lng: number; accuracy: number | null }>;
  /** людина відповіла «Ні, я ще їду» на «Схоже, ви вийшли» — мить за годинником телефона; немає — не відповідала */
  stillRidingAt?: number | null;
}

/**
 * Пакет точок: `{ sentAt, fixes: [{ t, lat, lng, acc? }], stillRidingAt? }` (`t`, `sentAt` і `stillRidingAt` —
 * мілісекунди годинника телефона або ISO). Точка без часу чи з неможливими координатами пропускається; `fixes` не
 * масив або задовгий — null (400). Порожній пакет — теж пакет: сторінка жива, GPS мовчить. `stillRidingAt` — людина
 * відповіла «Ні, я ще їду» на «Схоже, ви вийшли» (час, якого не прочитати, — як без нього).
 */
export function parseRideBatch(body: unknown): RideBatchInput | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const raw = b.fixes === undefined ? [] : b.fixes;
  if (!Array.isArray(raw) || raw.length > RIDE_BATCH_MAX) return null;
  const seen = new Set<number>();
  const fixes: RideBatchInput['fixes'] = [];
  for (const item of raw) {
    const f = (item ?? {}) as Record<string, unknown>;
    const deviceAt = clockMs(f.t);
    const lat = Number(f.lat);
    const lng = Number(f.lng);
    if (deviceAt === null || typeof f.lat !== 'number' || typeof f.lng !== 'number') continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
    if (seen.has(deviceAt)) continue;
    seen.add(deviceAt);
    const acc = typeof f.acc === 'number' && Number.isFinite(f.acc) && f.acc >= 0 && f.acc <= 100_000 ? Math.round(f.acc * 10) / 10 : null;
    fixes.push({ deviceAt, lat, lng, accuracy: acc });
  }
  const stillRidingAt = clockMs(b.stillRidingAt);
  return { sentAt: clockMs(b.sentAt), fixes, ...(stillRidingAt === null ? {} : { stillRidingAt }) };
}

/**
 * Мить, коли людина натиснула «Завершити», за годинником сервера: як у точок, `sentAt − pressedAt` — скільки запит
 * чекав відправки (мережі не було), і ця різниця не залежить від годинника телефона. Без цих полів — мить отримання.
 */
export function pressedAtMs(body: unknown, receivedAt: number): number {
  const b = (body ?? {}) as Record<string, unknown>;
  return serverMomentMs(clockMs(b.pressedAt), clockMs(b.sentAt), receivedAt);
}

/**
 * Мить на телефоні (натиснули кнопку) за годинником сервера: `sentAt − at` — скільки вона чекала відправки. Без часу
 * чи з неймовірною різницею — мить отримання.
 */
export function serverMomentMs(at: number | null | undefined, sentAt: number | null | undefined, receivedAt: number): number {
  if (at == null || sentAt == null) return receivedAt;
  const waited = sentAt - at;
  return waited >= 0 && waited <= FIX_MAX_WAIT_MS ? receivedAt - waited : receivedAt;
}

/** Сира точка, як вона лежить у `TransportRideFix` */
export interface RawFix {
  deviceAt: Date;
  lat: number;
  lng: number;
  accuracy: number | null;
  sentAt: Date | null;
  receivedAt: Date;
}

/** Сирі точки → пакети, якими вони прийшли (той самий `sentAt` і `receivedAt`) */
export function fixBatches(rows: RawFix[]): FixBatch[] {
  const batches = new Map<string, FixBatch>();
  for (const row of rows) {
    const sentAt = row.sentAt ? row.sentAt.getTime() : null;
    const receivedAt = row.receivedAt.getTime();
    const key = `${sentAt ?? ''}|${receivedAt}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { sentAt, receivedAt, fixes: [] };
      batches.set(key, batch);
    }
    batch.fixes.push({ deviceAt: row.deviceAt.getTime(), lat: row.lat, lng: row.lng, accuracy: row.accuracy });
  }
  return [...batches.values()];
}

export interface RideLegBinding {
  status: BindStatus;
  trip: { tripId: string; serviceDate: string } | null;
  lateMin: number | null;
  cost: number | null;
  runnerUp: { tripId: string; serviceDate: string; cost: number } | null;
}

export interface RideSummaryLeg extends RideLeg {
  /** `there` | `back` | id варіанта шляху — ланцюжок плану за номером `chain` */
  key: string;
  direction: Direction;
  variantId: string | null;
  binding: RideLegBinding;
}

/** Підсумок розбору, що лежить у `TransportRide.summary` */
export interface RideSummary {
  v: number;
  phase: RidePhase;
  endReason: RideEndReason | null;
  endedAt: number | null;
  boarding: RideMatch['boarding'];
  last: RideMatch['last'];
  stopsCounted: number;
  legs: RideSummaryLeg[];
  /** лінія, якою поїздка їде зараз (або їхала наприкінці) */
  line: { key: string; direction: Direction; variantId: string | null } | null;
  /** остання пройдена зупинка й наступна на цій лінії */
  lastStopId: string | null;
  nextStopId: string | null;
  /** сирих точок у розрахунку */
  fixes: number;
  /**
   * Вихід (`alighted`): зупинка й мить, коли його підтвердили (`RideMatch.alight`); до цього поля — немає.
   * `seenAt` — мить сервера, коли цей вихід уперше потрапив у підсумок (`rides/store.ts` `alightSeenAt`): від неї, а
   * не від точки GPS, рахується строк питання «Схоже, ви вийшли» — пакет із тією точкою міг прийти із запізненням.
   */
  alight?: { stopId: string; at: number; seenAt?: number } | null;
}

export interface ComputeRideOptions {
  boardStopId: string | null;
  /** «зараз» сервера, мс */
  now: number;
  startedAt: number;
  /** мить «Завершити» (або рішення сервера завершити), мс; null — поїздка триває */
  endedAt: number | null;
  /**
   * У пакеті, що щойно прийшов, були точки — телефон на звʼязку, тож трек оцінюється станом на його останню точку, а
   * не на «зараз». Точки, що копились без мережі, приходять кількома пакетами (у пакеті їх не більше
   * `RIDE_BATCH_MAX`), і найстарший не має завершити поїздку «тишею». Діє, лише поки сервер чув від телефона **нову**
   * точку менш ніж `silentSec` тому: пакети з самих повторів (сторінка шле те саме, а GPS мовчить) поїздку не тримають,
   * а повтор пакета, перша спроба якого дійшла, — ще «на звʼязку». Коли пакетів немає зовсім, тишу бачить сторож.
   */
  flushing?: boolean;
  /** людина відповіла «Ні, я ще їду» в цю мить (`TransportRide.stillRidingAt`), мс; null — не відповідала */
  stillRidingAt?: number | null;
  cfg: Pick<RidesConfig, 'match' | 'bind'>;
}

/**
 * Дірка в треку: розрив, не коротший за `silentSec`, після якого точки є. Розбір далі дірки не слухає, тож поїздка
 * для нього скінчилась на `at`; `heardAt` — коли сервер уперше отримав точку з-за дірки. Якщо накопичені без мережі
 * пакети прийшли не по порядку, дірку за мить закриє старший пакет — сервер чекає його (`rides/store.ts`).
 */
export interface RideHole {
  at: number;
  heardAt: number;
}

/** Стан поїздки з усіх її сирих точок: поправка годинника → розбір треку → привʼязка відрізків до рейсів */
export function computeRide(plan: RidePlan, rows: RawFix[], opts: ComputeRideOptions): { match: RideMatch; summary: RideSummary; hole: RideHole | null } {
  const batches = fixBatches(rows);
  const offset = clockOffsetMs(batches);
  const timed = batches.flatMap((batch) => correctFixTimes(batch, offset).map((fix) => ({ fix, receivedAt: batch.receivedAt })));
  const fixes = timed.map((x) => x.fix);
  const lastFixAt = fixes.reduce((max, f) => (f.t > max ? f.t : max), opts.startedAt);
  const heardAt = timed.reduce((max, x) => (x.receivedAt > max ? x.receivedAt : max), 0);
  const online = !!opts.flushing && fixes.length > 0 && opts.now - heardAt < opts.cfg.match.silentSec * 1000;
  const match = matchRide(plan, fixes, {
    boardStopId: opts.boardStopId,
    now: online ? Math.min(opts.now, lastFixAt) : opts.now,
    startedAt: opts.startedAt,
    endedAt: opts.endedAt,
    stillRidingAt: opts.stillRidingAt ?? null,
    cfg: opts.cfg.match,
    bindCfg: opts.cfg.bind,
  });
  const legs: RideSummaryLeg[] = match.legs.map((leg) => {
    const chain = plan.chains[leg.chain];
    const bound = bindLeg(plan, { chain: leg.chain, s: leg.ref.s, t: leg.ref.t }, opts.cfg.bind);
    return {
      ...leg,
      key: chain.key,
      direction: chain.direction,
      variantId: chain.variantId,
      binding: { status: bound.status, trip: bound.trip, lateMin: bound.lateMin === null ? null : Math.round(bound.lateMin * 10) / 10, cost: bound.cost === null ? null : Math.round(bound.cost * 10) / 10, runnerUp: bound.runnerUp },
    };
  });
  const lastChain = match.last ? plan.chains[match.last.chain] : null;
  const lastLeg = match.legs[match.legs.length - 1];
  const lastStop = lastLeg ? lastStopOf(lastLeg) : null;
  const ahead = match.last ? chainStops(plan, match.last.chain).find((stop) => stop.s > match.last!.s) : undefined;
  // після «Завершити» (і рішення сервера завершити) дірку вже не чекають: поїздка скінчилась у названу мить
  const cutAt = match.phase === 'ended' && opts.endedAt === null ? silentCutAt(fixes, opts.cfg.match.silentSec) : null;
  const beyond = cutAt === null ? [] : timed.filter((x) => x.fix.t > cutAt);
  const hole: RideHole | null = cutAt !== null && beyond.length ? { at: cutAt, heardAt: beyond.reduce((min, x) => (x.receivedAt < min ? x.receivedAt : min), Infinity) } : null;
  return {
    match,
    hole,
    summary: {
      v: RIDE_SUMMARY_VERSION,
      phase: match.phase,
      endReason: match.endReason,
      endedAt: match.endedAt,
      boarding: match.boarding,
      last: match.last,
      stopsCounted: match.stopsCounted,
      legs,
      line: lastChain ? { key: lastChain.key, direction: lastChain.direction, variantId: lastChain.variantId } : null,
      lastStopId: lastStop?.stopId ?? match.boarding?.stopId ?? null,
      nextStopId: match.boarding ? (ahead?.stopId ?? null) : null,
      fixes: rows.length,
      alight: match.alight ?? null,
    },
  };
}

/** Підсумок із рядка поїздки; іншої версії чи зіпсований — null (звіти його пропускають) */
export function readRideSummary(raw: unknown): RideSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const summary = raw as Partial<RideSummary>;
  if (summary.v !== RIDE_SUMMARY_VERSION || !Array.isArray(summary.legs)) return null;
  const legsOk = summary.legs.every((leg) => leg && Array.isArray(leg.passes) && leg.binding && typeof leg.key === 'string');
  return legsOk ? (summary as RideSummary) : null;
}

/** Проріджений трек для `TransportRide.track`: [мить мс, lat, lng, км/год, точність м | null] */
export type TrackPoint = [number, number, number, number, number | null];
export const compactTrack = (track: KeptFix[]): TrackPoint[] => track.map((p) => [p.t, p.lat, p.lng, p.speedKmh, p.accuracy]);

/** Причини кінця, які вирішує сервер, а не розбір треку: задовга поїздка; людина почала іншу */
export type ServerEndCause = 'expired' | 'replaced';
export type RideFinalReason = RideEndReason | ServerEndCause;
export const isServerEndCause = (v: unknown): v is ServerEndCause => v === 'expired' || v === 'replaced';

/**
 * Остаточна причина кінця: що сказав розбір треку; якщо він каже лише «завершено в цю мить» (`user`), а завершити
 * вирішив сервер, — причина сервера. Людина, що вийшла раніше, ніж сервер обірвав поїздку, лишається `alighted`.
 */
export function finalReason(matchReason: RideEndReason | null, cause: unknown): RideFinalReason {
  if (isServerEndCause(cause) && (matchReason === 'user' || matchReason === null)) return cause;
  return matchReason ?? 'user';
}

/** Рядок поїздки — стільки, скільки треба для відповіді браузеру */
export interface RideRowView {
  id: number;
  status: string;
  phase: string;
  endReason: string | null;
  startedAt: Date;
  endedAt: Date | null;
  stopsCounted: number;
  routeId: string;
  summary: unknown;
}

export interface RideView {
  rideId: number;
  /** active — надсилати точки далі; ended — поїздку завершено (і тоді `endReason`) */
  status: 'active' | 'ended';
  phase: RidePhase;
  endReason: RideFinalReason | null;
  routeId: string;
  startedAt: string;
  endedAt: string | null;
  stopsCounted: number;
  /** зупинок до першого балу */
  minStops: number;
  board: { stopId: string | null; at: string; seated: boolean } | null;
  line: RideSummary['line'];
  lastStopId: string | null;
  nextStopId: string | null;
  /** рейс, до якого привʼязано останній відрізок */
  trip: { tripId: string; serviceDate: string; status: BindStatus } | null;
  /**
   * «Схоже, ви вийшли»: розбір бачить вихід на `stopId`, але сервер тримає поїздку до `until` — автобус міг просто
   * повзти в заторі. Людина відповідає «Так» (`/transport/rides/end`) або «Ні, я ще їду» (`stillRidingAt` у пакеті);
   * без відповіді поїздка завершиться сама. `at` — мить, коли вихід підтвердився (ним людина й відповідає); `since` —
   * коли сервер уперше його побачив: строк `until` — це `since` + `alightHoldSec`.
   */
  alighting: { stopId: string; at: string; since: string; until: string } | null;
  /** як часто надсилати пакет, с */
  sendEverySec: number;
  /** що поїздка дала в балах (фаза 4) — лише завершена поїздка людини з номером; інакше null */
  reward: RewardView | null;
}

/** Що бачить браузер: без координат і без секрету; `reward` — нагорода завершеної поїздки (rides/rewards.ts) */
export function rideView(row: RideRowView, cfg: Pick<RidesConfig, 'reward' | 'session'>, reward: RewardView | null = null): RideView {
  const summary = (row.summary && typeof row.summary === 'object' ? row.summary : null) as RideSummary | null;
  const active = row.status === 'active';
  const lastLeg = summary?.legs[summary.legs.length - 1];
  const trip = lastLeg?.binding.trip ? { ...lastLeg.binding.trip, status: lastLeg.binding.status } : null;
  const alight = active && summary?.endReason === 'alighted' ? (summary.alight ?? null) : null;
  return {
    rideId: row.id,
    status: active ? 'active' : 'ended',
    phase: active ? ((row.phase === 'riding' ? 'riding' : 'waiting') as RidePhase) : 'ended',
    endReason: active ? null : ((row.endReason as RideFinalReason | null) ?? 'user'),
    routeId: row.routeId,
    startedAt: row.startedAt.toISOString(),
    endedAt: active || !row.endedAt ? null : row.endedAt.toISOString(),
    stopsCounted: row.stopsCounted,
    minStops: cfg.reward.tiers[0]?.minStops ?? 0,
    board: summary?.boarding ? { stopId: summary.boarding.stopId, at: new Date(summary.boarding.t).toISOString(), seated: summary.boarding.seated } : null,
    line: summary?.line ?? null,
    lastStopId: summary?.lastStopId ?? null,
    nextStopId: active ? (summary?.nextStopId ?? null) : null,
    trip,
    alighting: alight
      ? {
          stopId: alight.stopId,
          at: new Date(alight.at).toISOString(),
          since: new Date(alight.seenAt ?? alight.at).toISOString(),
          until: new Date((alight.seenAt ?? alight.at) + cfg.session.alightHoldSec * 1000).toISOString(),
        }
      : null,
    sendEverySec: cfg.session.sendEverySec,
    reward: active ? null : reward,
  };
}
