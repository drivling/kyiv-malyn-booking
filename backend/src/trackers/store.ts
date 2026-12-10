/**
 * Живий час за трекерами (Docs/korosten-live-roadmap.md): читання з бази для чистих `trackers/live.ts` і
 * `trackers/accuracy.ts`. Точки — лише фіду (`GPS_SOURCE_FEED`): поруч у тій самій таблиці лежать точки пасажирів
 * «Маячка». Датасет міста тримаємо 5 хв, живий шар — 15 с (його питатиме табло).
 */
import type { PrismaClient } from '@prisma/client';
import type { TransportDataset } from '../local-transport';
import { kyivServiceTimeMs } from '../kyiv-time';
import { buildRidePlan, type RidePlan } from '../rides/plan';
import { GPS_SOURCE_FEED, listGpsPointsSince } from '../transport-gps';
import { trackerAccuracy, type TrackerAccuracyReport } from './accuracy';
import { DEFAULT_TRACKER, routeResolver, trackersLive, type TrackerConfig, type TrackerLiveView, type TrackerVehicleView } from './live';

export const TRACKERS_LIVE_TTL_MS = 15_000;
export const TRACKERS_DATASET_TTL_MS = 5 * 60_000;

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
}

export interface TrackersLiveDeps {
  prisma: PrismaClient;
  loadDataset: (cityCode: string) => Promise<TransportDataset>;
  cfg?: TrackerConfig;
  ttlMs?: number;
  datasetTtlMs?: number;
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
  const views = new Map<string, Cached<TrackersAdminLiveView>>();

  const dataset = (cityCode: string, at: number) => cached(datasets, cityCode, at, datasetTtl, () => deps.loadDataset(cityCode));

  return {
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
        return { vehicleId: r.vehicleId, routeNo: r.routeNo, at: t, lat: r.lat, lng: r.lng };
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
  };
}
