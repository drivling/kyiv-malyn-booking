"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOARD_VERDICT_FAIL_TTL_MS = exports.BOARD_VERDICT_TTL_MS = exports.BOARD_VERDICT_DAYS = exports.TRACKERS_DATASET_TTL_MS = exports.TRACKERS_LIVE_TTL_MS = void 0;
exports.boardVerdictOf = boardVerdictOf;
exports.plansAt = plansAt;
exports.createTrackersLive = createTrackersLive;
const kyiv_time_1 = require("../kyiv-time");
const plan_1 = require("../rides/plan");
const transport_gps_1 = require("../transport-gps");
const accuracy_1 = require("./accuracy");
const live_1 = require("./live");
exports.TRACKERS_LIVE_TTL_MS = 15000;
exports.TRACKERS_DATASET_TTL_MS = 5 * 60000;
/** за скільки діб звіт точності вирішує, які маршрути йдуть на табло */
exports.BOARD_VERDICT_DAYS = 7;
exports.BOARD_VERDICT_TTL_MS = 60 * 60000;
/** звіт не порахувався — стільки на табло нічого з трекерів, перш ніж спробувати знову */
exports.BOARD_VERDICT_FAIL_TTL_MS = 5 * 60000;
/** Звіт точності → вердикт табло (чиста) */
function boardVerdictOf(report, at, days = exports.BOARD_VERDICT_DAYS) {
    const routes = report.routes.map((r) => ({ routeId: r.routeId, better: r.table.better, pairs: r.table.total.model.n }));
    return { at: at.toISOString(), days, shown: routes.filter((r) => r.better === true).map((r) => r.routeId), routes, failed: false };
}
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
    const verdictTtl = deps.verdictTtlMs ?? exports.BOARD_VERDICT_TTL_MS;
    const verdictFailTtl = deps.verdictFailTtlMs ?? exports.BOARD_VERDICT_FAIL_TTL_MS;
    const views = new Map();
    const verdicts = new Map();
    const dataset = (cityCode, at) => cached(datasets, cityCode, at, datasetTtl, () => deps.loadDataset(cityCode));
    const api = {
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
                // точка, записана раніше за власну мить (годинник трекера спішить), відома з власної миті
                const knownAt = r.createdAt instanceof Date ? Math.max(t, r.createdAt.getTime()) : t;
                return { vehicleId: r.vehicleId, routeNo: r.routeNo, at: t, lat: r.lat, lng: r.lng, knownAt };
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
        boardVerdict(cityCode, now) {
            const at = now.getTime();
            const hit = verdicts.get(cityCode);
            if (hit && at >= hit.at && at - hit.at <= hit.maxAge)
                return hit.value;
            // збій кешується коротше: callback спрацює пізніше, коли `entry` вже в мапі
            const value = api.accuracy(cityCode, exports.BOARD_VERDICT_DAYS, now).then((report) => boardVerdictOf(report, now), (e) => {
                console.error('❌ trackers: звіт точності для табло не порахувався:', e instanceof Error ? e.message : e);
                entry.maxAge = verdictFailTtl;
                return { at: now.toISOString(), days: exports.BOARD_VERDICT_DAYS, shown: [], routes: [], failed: true };
            });
            const entry = { at, maxAge: verdictTtl, value };
            verdicts.set(cityCode, entry);
            return entry.value;
        },
        async forBoard(cityCode, now) {
            const verdict = await api.boardVerdict(cityCode, now);
            if (!verdict.shown.length)
                return [];
            const shown = new Set(verdict.shown);
            const view = await api.forCity(cityCode, now);
            return view.trips.filter((t) => shown.has(t.routeId));
        },
    };
    return api;
}
