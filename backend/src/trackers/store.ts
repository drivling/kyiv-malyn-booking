/**
 * Живий час за трекерами (Docs/korosten-live-roadmap.md): читання з бази для чистих `trackers/live.ts` і
 * `trackers/accuracy.ts`. Точки — лише фіду (`GPS_SOURCE_FEED`): поруч у тій самій таблиці лежать точки пасажирів
 * «Маячка». Датасет міста тримаємо 5 хв, живий шар — 15 с (його питає табло).
 *
 * Фаза 2 (табло): людям ідуть лише маршрути, де звіт точності за `BOARD_VERDICT_DAYS` діб каже «краще» (рішення
 * власника 2026-12-10) — маршрут сам зʼявляється на табло, щойно звіт це скаже, і зникає, коли перестане. Звіт за 7 діб
 * рахується ~0,4 с, тож вердикт живе годину; збій — на табло нічого, наступна спроба за 5 хв.
 */
import type { PrismaClient } from '@prisma/client';
import type { TransportDataset } from '../local-transport';
import { kyivServiceTimeMs } from '../kyiv-time';
import { buildRidePlan, type RidePlan } from '../rides/plan';
import { GPS_SOURCE_FEED, listGpsPointsSince } from '../transport-gps';
import { trackerAccuracy, type TrackerAccuracyReport } from './accuracy';
import { DEFAULT_TRACKER, routeResolver, trackersLive, type TrackerConfig, type TrackerLiveView, type TrackerTripView, type TrackerVehicleView } from './live';

export const TRACKERS_LIVE_TTL_MS = 15_000;
export const TRACKERS_DATASET_TTL_MS = 5 * 60_000;
/** за скільки діб звіт точності вирішує, які маршрути йдуть на табло */
export const BOARD_VERDICT_DAYS = 7;
export const BOARD_VERDICT_TTL_MS = 60 * 60_000;
/** звіт не порахувався — стільки на табло нічого з трекерів, перш ніж спробувати знову */
export const BOARD_VERDICT_FAIL_TTL_MS = 5 * 60_000;

/** Вердикт звіту точності для одного маршруту */
export interface BoardRouteVerdict {
  routeId: string;
  /** прогноз точніший за розклад; null — пар замало (`ACCURACY_MIN_SAMPLES`) */
  better: boolean | null;
  /** пар «прогноз — факт» за період */
  pairs: number;
}

/** Які маршрути табло показує з трекерів */
export interface BoardVerdict {
  /** коли пораховано, ISO */
  at: string;
  days: number;
  /** id маршрутів, де звіт каже «краще», — лише їх рейси йдуть на табло */
  shown: string[];
  routes: BoardRouteVerdict[];
  /** звіт не порахувався: на табло нічого, наступна спроба за `BOARD_VERDICT_FAIL_TTL_MS` */
  failed: boolean;
}

/** Звіт точності → вердикт табло (чиста) */
export function boardVerdictOf(report: Pick<TrackerAccuracyReport, 'routes'>, at: Date, days = BOARD_VERDICT_DAYS): BoardVerdict {
  const routes = report.routes.map((r) => ({ routeId: r.routeId, better: r.table.better, pairs: r.table.total.model.n }));
  return { at: at.toISOString(), days, shown: routes.filter((r) => r.better === true).map((r) => r.routeId), routes, failed: false };
}

/** Автобус для адмінки — з держномером (людям держномери не показуємо) */
export type TrackerVehicleAdminView = TrackerVehicleView & { plate: string };

export interface TrackersAdminLiveView extends TrackerLiveView {
  vehicles: TrackerVehicleAdminView[];
  revision: string | null;
}

export interface TrackersAccuracyView extends TrackerAccuracyReport {
  days: number;
  from: string | null;
  to: string | null;
  revision: string | null;
}

export interface TrackersLive {
  /** живий шар міста зараз (кеш `TRACKERS_LIVE_TTL_MS`) */
  forCity(cityCode: string, now: Date): Promise<TrackersAdminLiveView>;
  /** звіт точності за `days` діб записаних точок */
  accuracy(cityCode: string, days: number, now: Date): Promise<TrackersAccuracyView>;
  /** які маршрути йдуть на табло (звіт за `BOARD_VERDICT_DAYS` діб, кеш `BOARD_VERDICT_TTL_MS`); не кидає */
  boardVerdict(cityCode: string, now: Date): Promise<BoardVerdict>;
  /** рейси з поправкою для публічного табло: лише маршрути з вердиктом «краще», без держномерів */
  forBoard(cityCode: string, now: Date): Promise<TrackerTripView[]>;
}

export interface TrackersLiveDeps {
  prisma: PrismaClient;
  loadDataset: (cityCode: string) => Promise<TransportDataset>;
  cfg?: TrackerConfig;
  ttlMs?: number;
  datasetTtlMs?: number;
  verdictTtlMs?: number;
  verdictFailTtlMs?: number;
}

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

/** Значення з кешу, поки воно не старше `maxAge` (і годинник не пішов назад); збій не кешується */
function cached<T>(map: Map<string, Cached<T>>, key: string, at: number, maxAge: number, load: () => Promise<T>): Promise<T> {
  const hit = map.get(key);
  if (hit && at >= hit.at && at - hit.at <= maxAge) return hit.value;
  const entry: Cached<T> = { at, value: load() };
  entry.value.catch(() => {
    if (map.get(key) === entry) map.delete(key);
  });
  map.set(key, entry);
  return entry.value;
}

/** Плани всіх маршрутів міста на мить `at` (рейси тієї доби, до 03:00 — ще й учорашні) */
export function plansAt(dataset: TransportDataset, at: number): Map<string, RidePlan> {
  const plans = new Map<string, RidePlan>();
  for (const route of dataset.routes) {
    const plan = buildRidePlan(dataset, { routeId: route.id, at });
    if (plan) plans.set(route.id, plan);
  }
  return plans;
}

export function createTrackersLive(deps: TrackersLiveDeps): TrackersLive {
  const cfg = deps.cfg ?? DEFAULT_TRACKER;
  const ttl = deps.ttlMs ?? TRACKERS_LIVE_TTL_MS;
  const datasetTtl = deps.datasetTtlMs ?? TRACKERS_DATASET_TTL_MS;
  const datasets = new Map<string, Cached<TransportDataset>>();
  const verdictTtl = deps.verdictTtlMs ?? BOARD_VERDICT_TTL_MS;
  const verdictFailTtl = deps.verdictFailTtlMs ?? BOARD_VERDICT_FAIL_TTL_MS;
  const views = new Map<string, Cached<TrackersAdminLiveView>>();
  const verdicts = new Map<string, { at: number; maxAge: number; value: Promise<BoardVerdict> }>();

  const dataset = (cityCode: string, at: number) => cached(datasets, cityCode, at, datasetTtl, () => deps.loadDataset(cityCode));

  const api: TrackersLive = {
    forCity(cityCode, now) {
      const at = now.getTime();
      return cached(views, cityCode, at, ttl, async () => {
        const [data, rows] = await Promise.all([
          dataset(cityCode, at),
          deps.prisma.transportVehiclePosition.findMany({
            where: { cityCode, source: GPS_SOURCE_FEED, at: { gte: new Date(at - cfg.windowMin * 60_000) } },
            orderBy: [{ vehicleId: 'asc' }, { at: 'asc' }],
            take: 20_000,
            select: { vehicleId: true, plate: true, routeNo: true, at: true, lat: true, lng: true },
          }),
        ]);
        const plates = new Map(rows.map((r) => [r.vehicleId, r.plate]));
        const view = trackersLive({
          plans: plansAt(data, at),
          routeIdOf: routeResolver(data.routes),
          points: rows.map((r) => ({ vehicleId: r.vehicleId, routeNo: r.routeNo, at: r.at.getTime(), lat: r.lat, lng: r.lng })),
          now: at,
          cfg,
        });
        return {
          ...view,
          vehicles: view.vehicles.map((v) => ({ ...v, plate: plates.get(v.vehicleId) ?? '' })),
          revision: data.revision ?? null,
        };
      });
    },

    async accuracy(cityCode, days, now) {
      const since = new Date(now.getTime() - days * 86_400_000);
      const [data, rows] = await Promise.all([deps.loadDataset(cityCode), listGpsPointsSince(deps.prisma, { cityCode, since })]);
      const plans = new Map<string, RidePlan | null>();
      // план доби: мить посеред дня — рейси саме цієї доби, без учорашніх
      const planFor = (routeId: string, serviceDate: string) => {
        const key = `${routeId}|${serviceDate}`;
        if (!plans.has(key)) {
          const at = kyivServiceTimeMs(serviceDate, 12 * 60);
          plans.set(key, at === null ? null : buildRidePlan(data, { routeId, at }));
        }
        return plans.get(key) ?? null;
      };
      let first = Infinity;
      let last = -Infinity;
      const points = rows.map((r) => {
        const t = r.at.getTime();
        if (t < first) first = t;
        if (t > last) last = t;
        // точка, записана раніше за власну мить (годинник трекера спішить), відома з власної миті
        const knownAt = r.createdAt instanceof Date ? Math.max(t, r.createdAt.getTime()) : t;
        return { vehicleId: r.vehicleId, routeNo: r.routeNo, at: t, lat: r.lat, lng: r.lng, knownAt };
      });
      const report = trackerAccuracy({ planFor, routeIdOf: routeResolver(data.routes), points, cfg });
      return {
        ...report,
        days,
        from: points.length ? new Date(first).toISOString() : null,
        to: points.length ? new Date(last).toISOString() : null,
        revision: data.revision ?? null,
      };
    },

    boardVerdict(cityCode, now) {
      const at = now.getTime();
      const hit = verdicts.get(cityCode);
      if (hit && at >= hit.at && at - hit.at <= hit.maxAge) return hit.value;
      // збій кешується коротше: callback спрацює пізніше, коли `entry` вже в мапі
      const value = api.accuracy(cityCode, BOARD_VERDICT_DAYS, now).then(
        (report) => boardVerdictOf(report, now),
        (e: unknown): BoardVerdict => {
          console.error('❌ trackers: звіт точності для табло не порахувався:', e instanceof Error ? e.message : e);
          entry.maxAge = verdictFailTtl;
          return { at: now.toISOString(), days: BOARD_VERDICT_DAYS, shown: [], routes: [], failed: true };
        }
      );
      const entry = { at, maxAge: verdictTtl, value };
      verdicts.set(cityCode, entry);
      return entry.value;
    },

    async forBoard(cityCode, now) {
      const verdict = await api.boardVerdict(cityCode, now);
      if (!verdict.shown.length) return [];
      const shown = new Set(verdict.shown);
      const view = await api.forCity(cityCode, now);
      return view.trips.filter((t) => shown.has(t.routeId));
    },
  };
  return api;
}
