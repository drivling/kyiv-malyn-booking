"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FINDINGS_REPORTS_MAX = exports.SEEN_BEFORE_DAYS = exports.SEEN_BEFORE_TTL_MS = exports.RIDERS_LIVE_TTL_MS = void 0;
exports.loadFindingsInput = loadFindingsInput;
exports.createRidersLive = createRidersLive;
const kyiv_time_1 = require("../kyiv-time");
const transport_live_1 = require("../transport-live");
const findings_1 = require("./findings");
const live_1 = require("./live");
const store_1 = require("./store");
exports.RIDERS_LIVE_TTL_MS = 10000;
exports.SEEN_BEFORE_TTL_MS = 30 * 60000;
/** за скільки днів знахідки графіка кажуть «такий рейс уже бачили» — як типовий період звіту */
exports.SEEN_BEFORE_DAYS = 56;
/** позначок «Факт прибуття» за період у знахідках не більше за це */
exports.FINDINGS_REPORTS_MAX = 20000;
/** Що беруть знахідки графіка: модель датасету, завершені поїздки й позначки міста від `since` */
async function loadFindingsInput(prisma, cityCode, since, loadDataset) {
    const [dataset, history, rows] = await Promise.all([
        loadDataset(cityCode),
        (0, store_1.listRideHistory)(prisma, cityCode, since),
        prisma.transportArrivalReport.findMany({
            where: { cityCode, serviceDate: { gte: (0, kyiv_time_1.kyivClock)(since).date } },
            orderBy: { id: 'desc' },
            take: exports.FINDINGS_REPORTS_MAX,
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
        model: (0, findings_1.findingsModel)(dataset),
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
            at: (0, transport_live_1.reportAt)(row),
        })),
        truncated: history.truncated || rows.length >= exports.FINDINGS_REPORTS_MAX,
    };
}
function createRidersLive(deps) {
    const ttl = deps.ttlMs ?? exports.RIDERS_LIVE_TTL_MS;
    const seenTtl = deps.seenTtlMs ?? exports.SEEN_BEFORE_TTL_MS;
    const views = new Map();
    const seen = new Map();
    /** Значення з кешу, поки воно не старше `maxAge` (і годинник не пішов назад); збій — не кешується */
    function cached(map, key, at, maxAge, load) {
        const hit = map.get(key);
        if (hit && at >= hit.at && at - hit.at <= maxAge)
            return hit.value;
        const value = load();
        map.set(key, { at, value });
        value.catch(() => {
            if (map.get(key)?.value === value)
                map.delete(key);
        });
        return value;
    }
    const seenBefore = (cityCode, now) => cached(seen, cityCode, now.getTime(), seenTtl, async () => {
        const input = await loadFindingsInput(deps.prisma, cityCode, new Date(now.getTime() - exports.SEEN_BEFORE_DAYS * 86400000), deps.loadDataset);
        return (0, findings_1.seenBeforeOf)(input.model, (0, findings_1.scheduleFindings)(input.model, input.rides, input.reports).unscheduled);
    });
    async function view(cityCode, now, sources, opts) {
        const first = (0, live_1.liveFromRides)(sources, now.getTime(), opts);
        if ((opts.unscheduledConfidence ?? 'two_stops') !== 'two_stops' || !first.extra.some((x) => !x.shown))
            return first;
        try {
            return (0, live_1.liveFromRides)(sources, now.getTime(), { ...opts, seenBefore: await seenBefore(cityCode, now) });
        }
        catch (e) {
            console.error('❌ rides/public-live: знахідки графіка не порахувались:', e instanceof Error ? e.message : e);
            return first;
        }
    }
    return {
        view,
        async forCity(cityCode, now) {
            const cfg = await deps.settings.get();
            const on = cfg.enabled && cfg.cities.includes(cityCode);
            const delays = on && cfg.publicDelays;
            const extra = on && cfg.publicUnscheduled;
            const open = on && cfg.access === 'phone';
            if (!delays && !extra)
                return { view: null, delays, extra, open };
            const value = await cached(views, cityCode, now.getTime(), ttl, async () => {
                const sources = await (0, store_1.listRidesOnLine)(deps.prisma, cityCode, now, cfg.estimate.recentSec);
                return view(cityCode, now, sources, { estimate: cfg.estimate, unscheduledConfidence: cfg.unscheduledConfidence });
            });
            return { view: value, delays, extra, open };
        },
    };
}
