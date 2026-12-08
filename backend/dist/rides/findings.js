"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NOT_SEEN_MIN_REPORTS = exports.SHIFT_EARLY_MIN = exports.SHIFT_LATE_MIN = exports.SHIFT_MIN_DATES = exports.CLUSTER_GAP_MIN = exports.DAY_TYPES = void 0;
exports.dayTypeOf = dayTypeOf;
exports.findingsModel = findingsModel;
exports.scheduleFindings = scheduleFindings;
exports.seenBeforeOf = seenBeforeOf;
const gtfs_stop_times_1 = require("../gtfs-stop-times");
const kyiv_time_1 = require("../kyiv-time");
const service_calendar_1 = require("../service-calendar");
const trip_timing_1 = require("../trip-timing");
const plan_1 = require("./plan");
exports.DAY_TYPES = ['weekday', 'saturday', 'sunday'];
/** свідчення «поза графіком», ближчі за це за часом відправлення, — один рейс, хв */
exports.CLUSTER_GAP_MIN = 10;
exports.SHIFT_MIN_DATES = 3;
exports.SHIFT_LATE_MIN = 5;
exports.SHIFT_EARLY_MIN = 3;
exports.NOT_SEEN_MIN_REPORTS = 2;
/** у знахідці — стільки номерів поїздок, не більше */
const RIDE_IDS_MAX = 10;
function dayTypeOf(serviceDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(serviceDate);
    if (!m)
        return 'weekday';
    const dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
    return dow === 6 ? 'saturday' : dow === 0 ? 'sunday' : 'weekday';
}
const runsOnDayType = (serviceId, day) => (0, service_calendar_1.tripRunsOn)(serviceId, day === 'weekday' ? 'weekday' : 'weekend');
function findingsModel(dataset) {
    const offsets = new Map();
    const trips = new Map();
    const defaultSec = Number(dataset.meta?.defaultSec) || gtfs_stop_times_1.DEFAULT_SEC;
    const segments = {};
    for (const seg of dataset.segments)
        segments[`${seg.routeId}|${seg.fromStopId}|${seg.toStopId}`] = seg.seconds;
    for (const route of dataset.routes) {
        const routeStops = dataset.routeStops.filter((x) => x.routeId === route.id);
        const variants = route.variants ?? [];
        const segSec = (0, gtfs_stop_times_1.makeSegSec)(segments, defaultSec, route.id);
        const lines = [
            { directionId: '1', variantId: null },
            { directionId: '0', variantId: null },
            ...variants.map((v) => ({ directionId: String(v.directionId ?? ''), variantId: v.id })),
        ];
        for (const line of lines) {
            const resolved = (0, gtfs_stop_times_1.resolveTripChain)({ id: '', routeId: route.id, directionId: line.directionId, variantId: line.variantId }, routeStops, variants);
            const timing = (0, trip_timing_1.computeTripTiming)(resolved.chainKeys, segSec, { departureMins: 0 });
            if (!timing)
                continue;
            const key = resolved.variantId ?? resolved.direction;
            offsets.set(`${route.id}|${key}`, new Map(Object.entries(timing.minsByStop).map(([id, mins]) => [id, Math.round(mins * 60)])));
        }
        for (const trip of dataset.trips) {
            if (trip.routeId !== route.id)
                continue;
            const mins = (0, trip_timing_1.parseClockMins)(trip.departureTime);
            if (mins === null)
                continue;
            const resolved = (0, gtfs_stop_times_1.resolveTripChain)(trip, routeStops, variants);
            const chainKey = resolved.variantId ?? resolved.direction;
            const startOffset = trip.startStopId ? (offsets.get(`${route.id}|${chainKey}`)?.get(trip.startStopId) ?? 0) : 0;
            trips.set(trip.id, {
                id: trip.id,
                routeId: route.id,
                chainKey,
                direction: (0, gtfs_stop_times_1.tripDirection)(trip.directionId),
                serviceId: trip.serviceId ?? null,
                departure: (0, kyiv_time_1.minsToHhmm)(mins),
                lineStartMins: mins - startOffset / 60,
            });
        }
    }
    return { offsets, trips };
}
const median = (values) => {
    const s = [...values].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** Мить → доба розкладу й хвилини від її півночі (до 03:00 — ще вчорашня доба, хвилини ≥ 1440) */
function serviceClock(ms) {
    const { date, mins } = (0, kyiv_time_1.kyivClock)(new Date(ms));
    return mins < plan_1.SERVICE_DAY_CARRY_MIN ? { serviceDate: (0, kyiv_time_1.shiftDate)(date, -1), mins: mins + 1440 } : { serviceDate: date, mins };
}
function scheduleFindings(model, rides, reports) {
    return {
        unscheduled: unscheduledFindings(model, rides, reports),
        shifts: shiftFindings(model, rides, reports),
        notSeen: notSeenFindings(model, rides, reports),
    };
}
function unscheduledFindings(model, rides, reports) {
    const sightings = [];
    const lineStart = (routeId, chainKey, stopId, at) => {
        const offset = model.offsets.get(`${routeId}|${chainKey}`)?.get(stopId);
        return offset === undefined ? null : serviceClock(at - offset * 1000);
    };
    for (const ride of rides) {
        for (const leg of ride.summary.legs) {
            if (leg.binding.status !== 'unscheduled' || !leg.passes.some((p) => p.counted))
                continue;
            const anchor = leg.passes.find((p) => !p.interpolated && (p.departedAt ?? p.arrivedAt) !== null);
            if (!anchor)
                continue;
            const at = anchor.departedAt ?? anchor.arrivedAt;
            const start = lineStart(ride.routeId, leg.key, anchor.stopId, at);
            if (start)
                sightings.push({ routeId: ride.routeId, chainKey: leg.key, direction: leg.direction, variantId: leg.variantId, ...start, rideId: ride.rideId });
        }
    }
    for (const r of reports) {
        if (r.kind !== 'arrived' || r.liveStatus !== 'other_bus')
            continue;
        const trip = model.trips.get(r.tripId);
        const direction = trip?.direction ?? (r.direction === 'there' ? 'there' : 'back');
        const chainKey = trip && trip.routeId === r.routeId ? trip.chainKey : direction;
        const start = lineStart(r.routeId, chainKey, r.stopId, r.at);
        if (start)
            sightings.push({ routeId: r.routeId, chainKey, direction, variantId: chainKey === direction ? null : chainKey, ...start, rideId: null });
    }
    const groups = new Map();
    for (const s of sightings) {
        const key = `${dayTypeOf(s.serviceDate)}|${s.routeId}|${s.chainKey}`;
        groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    const out = [];
    for (const [key, list] of groups) {
        const dayType = key.split('|')[0];
        list.sort((a, b) => a.mins - b.mins);
        let cluster = [];
        const flush = () => {
            if (!cluster.length)
                return;
            const head = cluster[0];
            const mid = Math.round(median(cluster.map((s) => s.mins)));
            const rideIds = [...new Set(cluster.map((s) => s.rideId).filter((id) => id !== null))].sort((a, b) => b - a);
            let nearest = null;
            for (const trip of model.trips.values()) {
                if (trip.routeId !== head.routeId || trip.chainKey !== head.chainKey || !runsOnDayType(trip.serviceId, dayType))
                    continue;
                const diffMin = Math.round(mid - trip.lineStartMins);
                if (!nearest || Math.abs(diffMin) < Math.abs(nearest.diffMin))
                    nearest = { tripId: trip.id, departure: trip.departure, diffMin };
            }
            out.push({
                kind: 'unscheduled',
                dayType,
                routeId: head.routeId,
                chainKey: head.chainKey,
                direction: head.direction,
                variantId: head.variantId,
                departure: (0, kyiv_time_1.minsToHhmm)(mid),
                earliest: (0, kyiv_time_1.minsToHhmm)(Math.round(cluster[0].mins)),
                latest: (0, kyiv_time_1.minsToHhmm)(Math.round(cluster[cluster.length - 1].mins)),
                dates: [...new Set(cluster.map((s) => s.serviceDate))].sort().reverse(),
                sightings: cluster.length,
                rides: cluster.filter((s) => s.rideId !== null).length,
                reports: cluster.filter((s) => s.rideId === null).length,
                rideIds: rideIds.slice(0, RIDE_IDS_MAX),
                nearest,
            });
            cluster = [];
        };
        for (const s of list) {
            if (cluster.length && s.mins - cluster[cluster.length - 1].mins > exports.CLUSTER_GAP_MIN)
                flush();
            cluster.push(s);
        }
        flush();
    }
    return out.sort((a, b) => b.dates.length - a.dates.length || b.sightings - a.sightings || exports.DAY_TYPES.indexOf(a.dayType) - exports.DAY_TYPES.indexOf(b.dayType) || a.routeId.localeCompare(b.routeId) || a.departure.localeCompare(b.departure));
}
/** Відстань між двома часами доби з переходом через північ, хв */
const clockGap = (a, b) => {
    const d = (((a - b) % 1440) + 1440) % 1440;
    return Math.min(d, 1440 - d);
};
/**
 * Фаза 5: чи рейс поза графіком, що їде зараз, уже бачили в цей тип дня. Відправлення від першої зупинки лінії
 * відновлюється назад нашими сегментами (як у знахідках); такий самий — та сама лінія й тип дня, відправлення не далі
 * `CLUSTER_GAP_MIN` від кластера знахідки, і бачили його в іншу дату, ніж сьогоднішня поїздка.
 */
function seenBeforeOf(model, found) {
    return (x) => {
        const offset = model.offsets.get(`${x.routeId}|${x.chainKey}`)?.get(x.stopId);
        if (offset === undefined)
            return false;
        const { serviceDate, mins } = serviceClock(x.at - offset * 1000);
        const dayType = dayTypeOf(serviceDate);
        return found.some((f) => f.dayType === dayType &&
            f.routeId === x.routeId &&
            f.chainKey === x.chainKey &&
            f.dates.some((d) => d !== serviceDate) &&
            [f.earliest, f.departure, f.latest].some((t) => {
                const m = (0, trip_timing_1.parseClockMins)(t);
                return m !== null && clockGap(m, mins) <= exports.CLUSTER_GAP_MIN;
            }));
    };
}
function shiftFindings(model, rides, reports) {
    // рейс + тип дня → дата → свідчення «факт − розклад», хв
    const groups = new Map();
    const add = (routeId, tripId, serviceDate, delayMin, fromRide) => {
        const dayType = dayTypeOf(serviceDate);
        const key = `${tripId}|${dayType}`;
        const g = groups.get(key) ?? { routeId, tripId, dayType, byDate: new Map(), rides: 0, reports: 0 };
        g.byDate.set(serviceDate, [...(g.byDate.get(serviceDate) ?? []), delayMin]);
        if (fromRide)
            g.rides++;
        else
            g.reports++;
        groups.set(key, g);
    };
    for (const ride of rides) {
        for (const leg of ride.summary.legs) {
            if (leg.binding.status !== 'confident' || !leg.binding.trip || leg.binding.lateMin === null)
                continue;
            add(ride.routeId, leg.binding.trip.tripId, leg.binding.trip.serviceDate, leg.binding.lateMin, true);
        }
    }
    for (const r of reports) {
        if (r.kind === 'arrived' && r.liveStatus === 'trip' && r.delayMin !== null)
            add(r.routeId, r.tripId, r.serviceDate, r.delayMin, false);
    }
    const out = [];
    for (const g of groups.values()) {
        if (g.byDate.size < exports.SHIFT_MIN_DATES)
            continue;
        const perDate = [...g.byDate.values()].map(median);
        const mid = median(perDate);
        if (mid < exports.SHIFT_LATE_MIN && mid > -exports.SHIFT_EARLY_MIN)
            continue;
        const trip = model.trips.get(g.tripId);
        const round = (v) => Math.round(v * 10) / 10;
        const departureMins = trip ? (0, trip_timing_1.parseClockMins)(trip.departure) : null;
        out.push({
            kind: 'shift',
            dayType: g.dayType,
            routeId: g.routeId,
            tripId: g.tripId,
            direction: trip?.direction ?? null,
            departure: trip?.departure ?? null,
            medianMin: round(mid),
            minMin: round(Math.min(...perDate)),
            maxMin: round(Math.max(...perDate)),
            dates: [...g.byDate.keys()].sort().reverse(),
            rides: g.rides,
            reports: g.reports,
            suggested: departureMins === null ? null : (0, kyiv_time_1.minsToHhmm)(Math.round(departureMins + mid)),
        });
    }
    return out.sort((a, b) => Math.abs(b.medianMin) - Math.abs(a.medianMin) || a.tripId.localeCompare(b.tripId));
}
function notSeenFindings(model, rides, reports) {
    const seen = new Set();
    for (const ride of rides) {
        for (const leg of ride.summary.legs) {
            if (leg.binding.trip && leg.binding.status !== 'unscheduled')
                seen.add(`${leg.binding.trip.serviceDate}|${leg.binding.trip.tripId}`);
        }
    }
    for (const r of reports) {
        if (r.kind === 'arrived' && r.liveStatus === 'trip')
            seen.add(`${r.serviceDate}|${r.tripId}`);
    }
    const groups = new Map();
    for (const r of reports) {
        if (r.kind !== 'missed' || seen.has(`${r.serviceDate}|${r.tripId}`))
            continue;
        const dayType = dayTypeOf(r.serviceDate);
        const key = `${r.tripId}|${dayType}`;
        const g = groups.get(key) ?? { routeId: r.routeId, tripId: r.tripId, dayType, dates: new Set(), people: new Set() };
        g.dates.add(r.serviceDate);
        // поріг — різні люди: одна людина, що позначила рейс у кілька дат, — одна; без id браузера — кожна позначка окремо
        g.people.add(r.clientId ?? `#${r.id}`);
        groups.set(key, g);
    }
    const out = [];
    for (const g of groups.values()) {
        if (g.people.size < exports.NOT_SEEN_MIN_REPORTS)
            continue;
        const trip = model.trips.get(g.tripId);
        out.push({
            kind: 'not_seen',
            dayType: g.dayType,
            routeId: g.routeId,
            tripId: g.tripId,
            direction: trip?.direction ?? null,
            departure: trip?.departure ?? null,
            dates: [...g.dates].sort().reverse(),
            reports: g.people.size,
        });
    }
    return out.sort((a, b) => b.reports - a.reports || a.tripId.localeCompare(b.tripId));
}
