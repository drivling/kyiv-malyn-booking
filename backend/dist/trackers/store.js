"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRACKERS_DATASET_TTL_MS = exports.TRACKERS_LIVE_TTL_MS = void 0;
exports.plansAt = plansAt;
exports.createTrackersLive = createTrackersLive;
const kyiv_time_1 = require("../kyiv-time");
const plan_1 = require("../rides/plan");
const transport_gps_1 = require("../transport-gps");
const accuracy_1 = require("./accuracy");
const live_1 = require("./live");
exports.TRACKERS_LIVE_TTL_MS = 15000;
exports.TRACKERS_DATASET_TTL_MS = 5 * 60000;
/** Значення з кешу, поки воно не старше `maxAge` (і годинник не пішов назад); збій не кешується */
function cached(map, key, at, maxAge, load) {
    const hit = map.get(key);
    if (hit && at >= hit.at && at - hit.at <= maxAge)
        return hit.value;
    const entry = { at, value: load() };
    entry.value.catch(() => {
        if (map.get(key) === entry)
            map.delete(key);
    });
    map.set(key, entry);
    return entry.value;
}
/** Плани всіх маршрутів міста на мить `at` (рейси тієї доби, до 03:00 — ще й учорашні) */
function plansAt(dataset, at) {
    const plans = new Map();
    for (const route of dataset.routes) {
        const plan = (0, plan_1.buildRidePlan)(dataset, { routeId: route.id, at });
        if (plan)
            plans.set(route.id, plan);
    }
    return plans;
}
function createTrackersLive(deps) {
    const cfg = deps.cfg ?? live_1.DEFAULT_TRACKER;
    const ttl = deps.ttlMs ?? exports.TRACKERS_LIVE_TTL_MS;
    const datasetTtl = deps.datasetTtlMs ?? exports.TRACKERS_DATASET_TTL_MS;
    const datasets = new Map();
    const views = new Map();
    const dataset = (cityCode, at) => cached(datasets, cityCode, at, datasetTtl, () => deps.loadDataset(cityCode));
    return {
        forCity(cityCode, now) {
            const at = now.getTime();
            return cached(views, cityCode, at, ttl, async () => {
                const [data, rows] = await Promise.all([
                    dataset(cityCode, at),
                    deps.prisma.transportVehiclePosition.findMany({
                        where: { cityCode, source: transport_gps_1.GPS_SOURCE_FEED, at: { gte: new Date(at - cfg.windowMin * 60000) } },
                        orderBy: [{ vehicleId: 'asc' }, { at: 'asc' }],
                        take: 20000,
                        select: { vehicleId: true, plate: true, routeNo: true, at: true, lat: true, lng: true },
                    }),
                ]);
                const plates = new Map(rows.map((r) => [r.vehicleId, r.plate]));
                const view = (0, live_1.trackersLive)({
                    plans: plansAt(data, at),
                    routeIdOf: (0, live_1.routeResolver)(data.routes),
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
            const since = new Date(now.getTime() - days * 86400000);
            const [data, rows] = await Promise.all([deps.loadDataset(cityCode), (0, transport_gps_1.listGpsPointsSince)(deps.prisma, { cityCode, since })]);
            const plans = new Map();
            // план доби: мить посеред дня — рейси саме цієї доби, без учорашніх
            const planFor = (routeId, serviceDate) => {
                const key = `${routeId}|${serviceDate}`;
                if (!plans.has(key)) {
                    const at = (0, kyiv_time_1.kyivServiceTimeMs)(serviceDate, 12 * 60);
                    plans.set(key, at === null ? null : (0, plan_1.buildRidePlan)(data, { routeId, at }));
                }
                return plans.get(key) ?? null;
            };
            let first = Infinity;
            let last = -Infinity;
            const points = rows.map((r) => {
                const t = r.at.getTime();
                if (t < first)
                    first = t;
                if (t > last)
                    last = t;
                return { vehicleId: r.vehicleId, routeNo: r.routeNo, at: t, lat: r.lat, lng: r.lng };
            });
            const report = (0, accuracy_1.trackerAccuracy)({ planFor, routeIdOf: (0, live_1.routeResolver)(data.routes), points, cfg });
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
