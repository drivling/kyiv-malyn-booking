"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SERVICE_DAY_CARRY_MIN = exports.RIDE_PLAN_VERSION = void 0;
exports.readRidePlan = readRidePlan;
exports.buildRidePlan = buildRidePlan;
exports.planLines = planLines;
exports.chainLength = chainLength;
exports.chainStops = chainStops;
exports.linkedChains = linkedChains;
exports.tripSpan = tripSpan;
exports.tripSecAt = tripSecAt;
exports.tripTimeAt = tripTimeAt;
exports.tripTimeAtStop = tripTimeAtStop;
exports.findPlanTrip = findPlanTrip;
const gtfs_stop_times_1 = require("../gtfs-stop-times");
const kyiv_time_1 = require("../kyiv-time");
const service_calendar_1 = require("../service-calendar");
const transport_chains_1 = require("../transport-chains");
const transport_gps_times_1 = require("../transport-gps-times");
const trip_timing_1 = require("../trip-timing");
exports.RIDE_PLAN_VERSION = 1;
/** до цієї київської години кандидатами є ще й учорашні рейси */
exports.SERVICE_DAY_CARRY_MIN = 180;
/** учорашній рейс — кандидат, якщо за розкладом закінчився не раніше ніж за стільки до старту, хв */
const CARRY_ENDED_AGO_MIN = 60;
/**
 * План із рядка поїздки. null — плану цієї версії там немає: поїздку почали до деплою з іншим форматом плану або
 * рядок зіпсовано. Розбір такого плану не читає, тож сервер завершує поїздку з тим, що вже зараховано.
 */
function readRidePlan(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    const plan = raw;
    if (plan.v !== exports.RIDE_PLAN_VERSION)
        return null;
    if (!Array.isArray(plan.chains) || !plan.chains.length || !Array.isArray(plan.links) || !Array.isArray(plan.trips))
        return null;
    const chainsOk = plan.chains.every((c) => c && Array.isArray(c.ids) && Array.isArray(c.technical) && Array.isArray(c.lat) && Array.isArray(c.lng) && c.ids.length === c.lat.length && c.ids.length === c.lng.length);
    return chainsOk ? plan : null;
}
/** План поїздки маршрутом; null — маршруту немає або в нього немає жодної лінії з координатами */
function buildRidePlan(dataset, opts) {
    const route = dataset.routes.find((r) => r.id === opts.routeId);
    const at = opts.at instanceof Date ? opts.at.getTime() : Number(opts.at);
    if (!route || !Number.isFinite(at))
        return null;
    const stops = new Map(dataset.stops.map((s) => [s.id, s]));
    const routeStops = dataset.routeStops.filter((x) => x.routeId === route.id);
    const variants = route.variants ?? [];
    const chains = (0, transport_chains_1.chainLinesForRoute)(routeStops, variants, stops).map((c) => ({
        key: c.key,
        direction: c.direction,
        variantId: c.variantId,
        ids: c.points.map((p) => p.id),
        technical: c.points.map((p) => p.technical),
        lat: c.points.map((p) => p.lat),
        lng: c.points.map((p) => p.lng),
    }));
    if (!chains.length)
        return null;
    const links = [];
    chains.forEach((a, i) => {
        const last = lastStopId(a);
        chains.forEach((b, j) => {
            if (i !== j && last !== null && last === firstStopId(b))
                links.push([i, j]);
        });
    });
    const segments = {};
    for (const seg of dataset.segments) {
        if (seg.routeId === route.id)
            segments[`${seg.routeId}|${seg.fromStopId}|${seg.toStopId}`] = seg.seconds;
    }
    const defaultSec = Number(dataset.meta?.defaultSec) || gtfs_stop_times_1.DEFAULT_SEC;
    const segSec = (0, gtfs_stop_times_1.makeSegSec)(segments, defaultSec, route.id);
    const now = (0, kyiv_time_1.kyivClock)(new Date(at));
    const dates = now.mins < exports.SERVICE_DAY_CARRY_MIN ? [(0, kyiv_time_1.shiftDate)(now.date, -1), now.date] : [now.date];
    const trips = [];
    for (const serviceDate of dates) {
        for (const trip of dataset.trips) {
            if (trip.routeId !== route.id || !(0, service_calendar_1.tripRunsOnDate)(trip.serviceId, serviceDate))
                continue;
            const departureMins = (0, trip_timing_1.parseClockMins)(trip.departureTime);
            if (departureMins === null)
                continue;
            const resolved = (0, gtfs_stop_times_1.resolveTripChain)(trip, routeStops, variants);
            const chain = chains.findIndex((c) => c.key === (resolved.variantId ?? resolved.direction));
            if (chain < 0)
                continue;
            const timing = (0, trip_timing_1.computeTripTiming)(resolved.chainKeys, segSec, {
                departureMins,
                arrivalMins: (0, trip_timing_1.parseClockMins)(trip.arrivalTime),
                startStopId: trip.startStopId || null,
                endStopId: trip.endStopId || null,
                timepoints: (0, trip_timing_1.parseTimepoints)(trip.timepoints),
            });
            if (!timing)
                continue;
            // вершини плану — лише точки з координатами, тож час беремо за id, а не за позицією в ланцюжку датасету
            const ids = chains[chain].ids;
            const served = ids.map((id) => Object.prototype.hasOwnProperty.call(timing.minsByStop, id));
            const from = served.indexOf(true);
            const to = served.lastIndexOf(true);
            if (from < 0 || to <= from || served.slice(from, to + 1).includes(false))
                continue;
            const departMs = (0, kyiv_time_1.kyivServiceTimeMs)(serviceDate, departureMins);
            if (departMs === null)
                continue;
            const sec = ids.slice(from, to + 1).map((id) => Math.round((timing.minsByStop[id] - departureMins) * 60));
            if (serviceDate !== now.date && departMs + sec[sec.length - 1] * 1000 < at - CARRY_ENDED_AGO_MIN * 60000)
                continue;
            const anchorIds = new Set([ids[from]]);
            for (const index of timing.timepointIndexes)
                anchorIds.add(resolved.chainKeys[index]);
            // прибуття — офіційний час, лише коли воно справді стиснуло рейс: сегменти, що вкладаються у вікно, не розтягуються
            if (!timing.timepointIndexes.length && timing.factor < 1)
                anchorIds.add(ids[to]);
            const anchors = [];
            for (let k = from; k <= to; k++)
                if (anchorIds.has(ids[k]))
                    anchors.push(k);
            trips.push({ tripId: trip.id, serviceDate, chain, departMs, from, to, sec, anchors });
        }
    }
    trips.sort((a, b) => a.departMs - b.departMs || a.tripId.localeCompare(b.tripId));
    const pickedId = opts.pickedTripId ? String(opts.pickedTripId) : '';
    // та сама картка буває в учорашній і сьогоднішній добі — беремо ближчу до миті старту
    const pickedTrip = trips
        .filter((t) => t.tripId === pickedId)
        .sort((a, b) => Math.abs(a.departMs - at) - Math.abs(b.departMs - at))[0];
    return {
        v: exports.RIDE_PLAN_VERSION,
        routeId: route.id,
        revision: dataset.revision ?? null,
        at,
        chains,
        links,
        trips,
        picked: pickedTrip ? { tripId: pickedTrip.tripId, serviceDate: pickedTrip.serviceDate } : null,
    };
}
function firstStopId(chain) {
    const i = chain.technical.indexOf(false);
    return i < 0 ? null : chain.ids[i];
}
function lastStopId(chain) {
    const i = chain.technical.lastIndexOf(false);
    return i < 0 ? null : chain.ids[i];
}
const LINES = new WeakMap();
/** Лінії ланцюжків плану (метри на площині, відстань уздовж лінії); рахуються один раз на план */
function planLines(plan) {
    let lines = LINES.get(plan);
    if (!lines) {
        lines = plan.chains.map((c) => (0, transport_gps_times_1.buildChainLine)(c.ids.map((id, i) => ({ id, lat: c.lat[i], lng: c.lng[i], technical: c.technical[i] }))));
        LINES.set(plan, lines);
    }
    return lines;
}
/** Довжина ланцюжка, м */
function chainLength(plan, chain) {
    const at = planLines(plan)[chain].at;
    return at[at.length - 1] ?? 0;
}
/** Справжні зупинки ланцюжка в порядку руху */
function chainStops(plan, chain) {
    const c = plan.chains[chain];
    const at = planLines(plan)[chain].at;
    const out = [];
    c.ids.forEach((stopId, index) => {
        if (!c.technical[index])
            out.push({ stopId, index, s: at[index] });
    });
    return out;
}
/** Ланцюжки, якими можна їхати далі після кінцевої цього */
function linkedChains(plan, chain) {
    return plan.links.filter(([a]) => a === chain).map(([, b]) => b);
}
/** Межі зрізу рейсу вздовж лінії його ланцюжка, м */
function tripSpan(plan, trip) {
    const at = planLines(plan)[trip.chain].at;
    return { from: at[trip.from], to: at[trip.to] };
}
/**
 * Секунди розкладу від відправлення рейсу в місці `s` його лінії: між вершинами — за відстанню. Місце поза зрізом
 * рейсу притискається до його краю.
 */
function tripSecAt(plan, trip, s) {
    const at = planLines(plan)[trip.chain].at;
    if (s <= at[trip.from])
        return trip.sec[0];
    if (s >= at[trip.to])
        return trip.sec[trip.sec.length - 1];
    let k = trip.from + 1;
    while (k < trip.to && at[k] < s)
        k++;
    const a = at[k - 1];
    const b = at[k];
    const share = b > a ? (s - a) / (b - a) : 0;
    const before = trip.sec[k - 1 - trip.from];
    return before + share * (trip.sec[k - trip.from] - before);
}
/** Час рейсу за розкладом у місці `s` його лінії, UTC мс */
function tripTimeAt(plan, trip, s) {
    return trip.departMs + Math.round(tripSecAt(plan, trip, s) * 1000);
}
/** Час рейсу за розкладом на зупинці, UTC мс; null — рейс її не обслуговує */
function tripTimeAtStop(plan, trip, stopId) {
    const index = plan.chains[trip.chain].ids.indexOf(stopId);
    if (index < trip.from || index > trip.to)
        return null;
    return trip.departMs + trip.sec[index - trip.from] * 1000;
}
/** Рейс плану за номером і добою розкладу */
function findPlanTrip(plan, tripId, serviceDate) {
    return plan.trips.find((t) => t.tripId === tripId && t.serviceDate === serviceDate) ?? null;
}
