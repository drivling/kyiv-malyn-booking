/**
 * «Маячок», фаза 5 (Docs/transport-rides-roadmap.md, «Фаза 5»): поїздки як друге джерело публічного живого табло
 * `GET /transport/live`. Тут лише читання й кеш; що показати, вирішують чисті `liveFromRides` (rides/live.ts) і
 * `mergeLive` (transport-live.ts).
 *
 * - Поїздки читаються лише коли поїздки ввімкнено, місто в `cities` і ввімкнено хоч один перемикач показу
 *   (`publicDelays`, `publicUnscheduled`). Результат міста живе `RIDERS_LIVE_TTL_MS`: табло всіх, хто дивиться,
 *   питає раз на 30 с, а план поїздки важить 12–24 КБ.
 * - Поріг `two_stops` піднімає ще й «такий самий рейс уже бачили в цей тип дня»: знахідки графіка за
 *   `SEEN_BEFORE_DAYS` днів рахуються лише тоді, коли є рейс поза графіком нижче порога, і живуть у кеші міста
 *   `SEEN_BEFORE_TTL_MS`. Збій знахідок табло не ламає: рейс просто лишається нижче порога, а наступна спроба — не
 *   раніше ніж за `SEEN_BEFORE_FAIL_TTL_MS` (важке читання за 56 днів не повторюється з кожним оновленням табло).
 */
import type { PrismaClient } from '@prisma/client';
import type { TransportDataset } from '../local-transport';
import { kyivClock } from '../kyiv-time';
import { reportAt } from '../transport-live';
import { findingsModel, scheduleFindings, seenBeforeOf, type FindingsModel, type FindingsReport, type FindingsRide } from './findings';
import { liveFromRides, type LiveFromRidesOptions, type RideLiveSource, type RiderLiveView } from './live';
import type { RidesSettings } from './settings';
import { listRideHistory, listRidesOnLine } from './store';

export const RIDERS_LIVE_TTL_MS = 10_000;
export const SEEN_BEFORE_TTL_MS = 30 * 60_000;
/** знахідки не порахувались — стільки вважаємо «не бачили», перш ніж спробувати знову */
export const SEEN_BEFORE_FAIL_TTL_MS = 5 * 60_000;
/** за скільки днів знахідки графіка кажуть «такий рейс уже бачили» — як типовий період звіту */
export const SEEN_BEFORE_DAYS = 56;
/** позначок «Факт прибуття» за період у знахідках не більше за це */
export const FINDINGS_REPORTS_MAX = 20_000;

export interface FindingsInput {
  model: FindingsModel;
  rides: FindingsRide[];
  reports: FindingsReport[];
  truncated: boolean;
}

/** Що беруть знахідки графіка: модель датасету, завершені поїздки й позначки міста від `since` */
export async function loadFindingsInput(
  prisma: PrismaClient,
  cityCode: string,
  since: Date,
  loadDataset: (cityCode: string) => Promise<TransportDataset>
): Promise<FindingsInput> {
  const [dataset, history, rows] = await Promise.all([
    loadDataset(cityCode),
    listRideHistory(prisma, cityCode, since),
    prisma.transportArrivalReport.findMany({
      where: { cityCode, serviceDate: { gte: kyivClock(since).date } },
      orderBy: { id: 'desc' },
      take: FINDINGS_REPORTS_MAX,
      select: {
        id: true,
        kind: true,
        routeId: true,
        tripId: true,
        direction: true,
        stopId: true,
        serviceDate: true,
        scheduledTime: true,
        actualTime: true,
        delayMin: true,
        liveStatus: true,
        clientId: true,
        occurredAt: true,
        createdAt: true,
      },
    }),
  ]);
  return {
    model: findingsModel(dataset),
    rides: history.rides.map((ride) => ({ rideId: ride.rideId, routeId: ride.routeId, summary: ride.summary })),
    reports: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      routeId: row.routeId,
      tripId: row.tripId,
      direction: row.direction,
      stopId: row.stopId,
      serviceDate: row.serviceDate,
      delayMin: row.delayMin,
      liveStatus: row.liveStatus,
      clientId: row.clientId,
      at: reportAt(row),
    })),
    truncated: history.truncated || rows.length >= FINDINGS_REPORTS_MAX,
  };
}

export interface RidersLiveResult {
  /** null — поїздки на табло не показуються (вимкнено, не це місто чи обидва перемикачі вимкнено) */
  view: RiderLiveView | null;
  delays: boolean;
  extra: boolean;
  /** участь відкрита всім, хто лишив номер (`access: 'phone'`) */
  open: boolean;
}

export interface RidersLive {
  /** Що поїздки дають публічному табло міста зараз */
  forCity(cityCode: string, now: Date): Promise<RidersLiveResult>;
  /** Живий шар із готових поїздок з урахуванням «уже бачили в цей тип дня» (адмінка «у тіні» — те саме) */
  view(cityCode: string, now: Date, sources: RideLiveSource[], opts: Omit<LiveFromRidesOptions, 'seenBefore'>): Promise<RiderLiveView>;
}

export interface RidersLiveDeps {
  prisma: PrismaClient;
  settings: RidesSettings;
  loadDataset: (cityCode: string) => Promise<TransportDataset>;
  ttlMs?: number;
  seenTtlMs?: number;
  seenFailTtlMs?: number;
}

type SeenBefore = NonNullable<LiveFromRidesOptions['seenBefore']>;

interface Cached<T> {
  at: number;
  maxAge: number;
  value: Promise<T>;
}

/** Збій: що повернути замість значення, скільки його тримати й що написати в журнал */
interface OnFail<T> {
  value: T;
  maxAge: number;
  log: string;
}

const NEVER_SEEN: SeenBefore = () => false;

export function createRidersLive(deps: RidersLiveDeps): RidersLive {
  const ttl = deps.ttlMs ?? RIDERS_LIVE_TTL_MS;
  const seenTtl = deps.seenTtlMs ?? SEEN_BEFORE_TTL_MS;
  const seenFailTtl = deps.seenFailTtlMs ?? SEEN_BEFORE_FAIL_TTL_MS;
  const views = new Map<string, Cached<RiderLiveView>>();
  const seen = new Map<string, Cached<SeenBefore>>();

  /**
   * Значення з кешу, поки воно не старше свого `maxAge` (і годинник не пішов назад). Збій без `fail` не кешується;
   * з `fail` — кешується його значення на `fail.maxAge`.
   */
  function cached<T>(map: Map<string, Cached<T>>, key: string, at: number, maxAge: number, load: () => Promise<T>, fail?: OnFail<T>): Promise<T> {
    const hit = map.get(key);
    if (hit && at >= hit.at && at - hit.at <= hit.maxAge) return hit.value;
    const entry: Cached<T> = { at, maxAge, value: load() };
    if (fail) {
      entry.value = entry.value.catch((e: unknown) => {
        console.error(fail.log, e instanceof Error ? e.message : e);
        entry.maxAge = fail.maxAge;
        return fail.value;
      });
    } else {
      entry.value.catch(() => {
        if (map.get(key) === entry) map.delete(key);
      });
    }
    map.set(key, entry);
    return entry.value;
  }

  const seenBefore = (cityCode: string, now: Date): Promise<SeenBefore> =>
    cached(
      seen,
      cityCode,
      now.getTime(),
      seenTtl,
      async () => {
        const input = await loadFindingsInput(deps.prisma, cityCode, new Date(now.getTime() - SEEN_BEFORE_DAYS * 86_400_000), deps.loadDataset);
        return seenBeforeOf(input.model, scheduleFindings(input.model, input.rides, input.reports).unscheduled);
      },
      { value: NEVER_SEEN, maxAge: seenFailTtl, log: '❌ rides/public-live: знахідки графіка не порахувались:' }
    );

  async function view(cityCode: string, now: Date, sources: RideLiveSource[], opts: Omit<LiveFromRidesOptions, 'seenBefore'>): Promise<RiderLiveView> {
    const first = liveFromRides(sources, now.getTime(), opts);
    if ((opts.unscheduledConfidence ?? 'two_stops') !== 'two_stops' || !first.extra.some((x) => !x.shown)) return first;
    const seenFn = await seenBefore(cityCode, now);
    return seenFn === NEVER_SEEN ? first : liveFromRides(sources, now.getTime(), { ...opts, seenBefore: seenFn });
  }

  return {
    view,
    async forCity(cityCode, now) {
      const cfg = await deps.settings.get();
      const on = cfg.enabled && cfg.cities.includes(cityCode);
      const delays = on && cfg.publicDelays;
      const extra = on && cfg.publicUnscheduled;
      const open = on && cfg.access === 'phone';
      if (!delays && !extra) return { view: null, delays, extra, open };
      const value = await cached(views, cityCode, now.getTime(), ttl, async () => {
        const sources = await listRidesOnLine(deps.prisma, cityCode, now, cfg.estimate.recentSec);
        return view(cityCode, now, sources, { estimate: cfg.estimate, unscheduledConfidence: cfg.unscheduledConfidence });
      });
      return { view: value, delays, extra, open };
    },
  };
}
