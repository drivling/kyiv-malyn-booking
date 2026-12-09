"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SAME_MOMENT_SEC = exports.FALLBACK_DWELL_SEC = exports.EXTRA_DWELL_STOPS = exports.TYPICAL_SPEED_MPS = exports.CONFLICT_GAP_M = void 0;
exports.aheadOf = aheadOf;
exports.tripSpeedMps = tripSpeedMps;
exports.liveFromRides = liveFromRides;
const kyiv_time_1 = require("../kyiv-time");
const config_1 = require("./config");
const estimate_1 = require("./estimate");
const plan_1 = require("./plan");
/** автобуси двох пасажирів «одного рейсу» далі за це один від одного за лінією — одна привʼязка хибна, м */
exports.CONFLICT_GAP_M = 500;
/** звичайна швидкість міського автобуса з зупинками, коли рейс її не підказує, м/с (≈ 20 км/год) */
exports.TYPICAL_SPEED_MPS = 5.5;
/** скільки пройдених зупинок із зупинкою біля них треба рейсу поза графіком на порозі `two_stops` */
exports.EXTRA_DWELL_STOPS = 2;
/** звичайна стоянка на зупинці, коли рейсу плану на цьому ланцюжку немає й час рахуємо за відстанню, с */
exports.FALLBACK_DWELL_SEC = 20;
/**
 * Час рейсу поза графіком на наступних зупинках його ланцюжка — до кінця лінії: мить на останній пройденій + наш час у
 * дорозі між зупинками за рейсом плану того самого ланцюжка, найближчим за часом на цій зупинці. Рейс, що доходить до
 * кінця лінії, має перевагу над укороченим; за кінцем укороченого (чи коли рейсу, що обслуговує зупинку, немає) — за
 * відстанню зі звичайною швидкістю й стоянкою.
 */
function aheadOf(plan, chain, lastStopId, lastStopAt) {
    const stops = (0, plan_1.chainStops)(plan, chain);
    const i = stops.findIndex((x) => x.stopId === lastStopId);
    if (i < 0)
        return [];
    const index = stops[i].index;
    const endIndex = stops[stops.length - 1].index;
    let best = null;
    let bestRank = [Infinity, Infinity];
    for (const t of plan.trips) {
        if (t.chain !== chain || index < t.from || index >= t.to)
            continue;
        // [0 — доходить до кінця лінії, 1 — укорочений; різниця часу на цій зупинці]
        const rank = [t.to >= endIndex ? 0 : 1, Math.abs(t.departMs + t.sec[index - t.from] * 1000 - lastStopAt)];
        if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
            best = t;
            bestRank = rank;
        }
    }
    const out = [];
    // від якої зупинки рахуємо за відстанню: остання пройдена, а за кінцем укороченого рейсу — його кінцева
    let anchor = { s: stops[i].s, ms: lastStopAt, hops: 0 };
    for (const next of stops.slice(i + 1)) {
        let ms;
        if (best && next.index <= best.to) {
            ms = lastStopAt + (best.sec[next.index - best.from] - best.sec[index - best.from]) * 1000;
            anchor = { s: next.s, ms, hops: 0 };
        }
        else {
            anchor.hops += 1;
            ms = anchor.ms + Math.round(((next.s - anchor.s) / exports.TYPICAL_SPEED_MPS + anchor.hops * exports.FALLBACK_DWELL_SEC) * 1000);
        }
        out.push({ stopId: next.stopId, at: iso(ms) });
    }
    return out;
}
/** Кінцева ланцюжка (остання справжня зупинка) */
function chainEnd(plan, chain) {
    const stops = (0, plan_1.chainStops)(plan, chain);
    return stops.length ? stops[stops.length - 1].stopId : null;
}
/** Середня швидкість рейсу за розкладом на його зрізі, м/с */
function tripSpeedMps(plan, trip) {
    const at = (0, plan_1.planLines)(plan)[trip.chain]?.at;
    const sec = trip.sec[trip.sec.length - 1] - trip.sec[0];
    if (!at || !(sec > 0))
        return exports.TYPICAL_SPEED_MPS;
    const v = (at[trip.to] - at[trip.from]) / sec;
    return Number.isFinite(v) && v > 0 ? v : exports.TYPICAL_SPEED_MPS;
}
const iso = (ms) => new Date(ms).toISOString();
const hhmmAt = (ms) => (ms === null ? null : (0, kyiv_time_1.minsToHhmm)((0, kyiv_time_1.kyivClock)(new Date(ms)).mins));
/** Зсуви від розкладу, виміряні далі одне від одного за це, між собою не порівнюємо: запізнення автобуса за цей час могло вирости, с */
exports.SAME_MOMENT_SEC = 120;
/**
 * Відстань між автобусами двох пасажирів «одного рейсу», м; null — сказати не можна.
 * - Обидва проїхали ту саму зупинку — порівнюємо мить проїзду останньої спільної: той самий автобус проїхав її в ту саму мить.
 * - Спільної зупинки немає, а зсуви виміряно майже водночас (`SAME_MOMENT_SEC`) — різниця зсувів × швидкість.
 * - Інакше (людина вийшла давно, запізнення відтоді могло вирости) — не знаємо, конфлікту не оголошуємо.
 */
function busGapM(a, b) {
    const speed = (a.speed + b.speed) / 2;
    let dtSec = null;
    for (const [stopId, [arrA, depA]] of a.seen) {
        const other = b.seen.get(stopId);
        if (!other)
            continue;
        const [arrB, depB] = other;
        if (depA !== null && depB !== null)
            dtSec = (depA - depB) / 1000;
        else if (arrA !== null && arrB !== null)
            dtSec = (arrA - arrB) / 1000;
    }
    if (dtSec !== null)
        return Math.abs(dtSec) * speed;
    if (Math.abs(a.rawAt - b.rawAt) > exports.SAME_MOMENT_SEC * 1000)
        return null;
    return Math.abs(a.rawDelaySec - b.rawDelaySec) * speed;
}
const lastLeg = (summary) => summary.legs[summary.legs.length - 1];
/**
 * Пройдені зупинки відрізка з миттю проїзду, у порядку руху. Лише ті, які телефон справді бачив: мить проїзду
 * всередині прогалини GPS (`interpolated`) — розрахунок, а табло пише «проїхав о …» як факт.
 */
function passedOf(leg) {
    const out = [];
    for (const p of leg.passes) {
        const at = p.departedAt ?? p.arrivedAt;
        if (p.chain === leg.chain && !p.interpolated && at !== null)
            out.push({ stopId: p.stopId, at: iso(at) });
    }
    return out;
}
/** Чи два пасажири поза графіком в одному автобусі: та сама лінія, і за `TYPICAL_SPEED_MPS` вони поруч */
function sameBus(a, b) {
    if (a.routeId !== b.routeId || a.key !== b.key)
        return false;
    const projected = b.s + (exports.TYPICAL_SPEED_MPS * (a.t - b.t)) / 1000;
    return Math.abs(a.s - projected) <= exports.CONFLICT_GAP_M;
}
function liveFromRides(sources, now, opts = {}) {
    const est = opts.estimate ?? config_1.DEFAULT_ESTIMATE;
    const threshold = opts.unscheduledConfidence ?? 'two_stops';
    const confident = [];
    const extras = [];
    const held = [];
    for (const src of sources) {
        const leg = lastLeg(src.summary);
        if (!leg)
            continue;
        if (leg.binding.status === 'unscheduled' || !leg.binding.trip) {
            const extra = (0, estimate_1.liveExtra)(src.plan, leg, now, est);
            if (!extra || !leg.lastMoving)
                continue;
            extras.push({ rideId: src.rideId, plan: src.plan, chain: leg.chain, key: leg.key, ...extra, s: leg.lastMoving.s, t: leg.lastMoving.t });
            continue;
        }
        const trip = (0, plan_1.findPlanTrip)(src.plan, leg.binding.trip.tripId, leg.binding.trip.serviceDate);
        if (!trip)
            continue;
        const live = (0, estimate_1.liveTrip)(src.plan, trip, leg, now, est);
        if (!live || !leg.lastMoving)
            continue;
        const cand = {
            rideId: src.rideId,
            routeId: src.routeId,
            serviceDate: live.serviceDate,
            tripId: live.tripId,
            delaySec: live.delaySec,
            rawDelaySec: (0, estimate_1.delayAt)(src.plan, trip, leg.lastMoving.s, leg.lastMoving.t),
            rawAt: leg.lastMoving.t,
            speed: tripSpeedMps(src.plan, trip),
            cost: leg.binding.cost ?? 0,
            seen: new Map(leg.passes.filter((p) => p.chain === leg.chain && !p.interpolated).map((p) => [p.stopId, [p.arrivedAt, p.departedAt]])),
            lastStopId: live.lastStopId,
            lastStopScheduled: live.lastStopId ? hhmmAt((0, plan_1.tripTimeAtStop)(src.plan, trip, live.lastStopId)) : null,
            lastStopAt: (0, estimate_1.lastStopOf)(leg)?.at ?? null,
            passed: passedOf(leg),
            lastSeenAt: live.lastSeenAt,
            freshness: live.freshness,
        };
        if (leg.binding.status === 'ambiguous') {
            held.push({ ...heldOf(cand, 'ambiguous'), other: leg.binding.runnerUp ? { tripId: leg.binding.runnerUp.tripId, serviceDate: leg.binding.runnerUp.serviceDate } : null });
            continue;
        }
        confident.push(cand);
    }
    const trips = [];
    const byTrip = new Map();
    for (const c of confident) {
        const key = `${c.serviceDate}|${c.tripId}`;
        byTrip.set(key, [...(byTrip.get(key) ?? []), c]);
    }
    for (const group of byTrip.values()) {
        group.sort((a, b) => a.cost - b.cost || b.lastSeenAt - a.lastSeenAt || a.rideId - b.rideId);
        const best = group[0];
        const agree = [best];
        for (const c of group.slice(1)) {
            const gapM = busGapM(c, best);
            if (gapM !== null && gapM > exports.CONFLICT_GAP_M)
                held.push({ ...heldOf(c, 'conflict'), other: { rideId: best.rideId }, gapM: Math.round(gapM) });
            else
                agree.push(c);
        }
        const fresh = agree.reduce((a, b) => (b.lastSeenAt > a.lastSeenAt ? b : a));
        trips.push({
            serviceDate: fresh.serviceDate,
            tripId: fresh.tripId,
            routeId: fresh.routeId,
            delaySec: fresh.delaySec,
            lastStopId: fresh.lastStopId,
            lastStopScheduled: fresh.lastStopScheduled,
            lastStopAt: fresh.lastStopAt === null ? null : iso(fresh.lastStopAt),
            passed: fresh.passed,
            lastSeenAt: iso(fresh.lastSeenAt),
            freshness: fresh.freshness,
            source: 'rider',
            rideIds: agree.map((c) => c.rideId).sort((a, b) => a - b),
            riders: agree.length,
        });
    }
    const extra = [];
    const left = [...extras].sort((a, b) => b.lastSeenAt - a.lastSeenAt || a.rideId - b.rideId);
    while (left.length) {
        const head = left.shift();
        const group = [head, ...left.filter((c) => sameBus(head, c))];
        for (const c of group.slice(1))
            left.splice(left.indexOf(c), 1);
        const stopsWithDwell = Math.max(...group.map((c) => c.stopsWithDwell));
        const sure = stopsWithDwell >= exports.EXTRA_DWELL_STOPS || group.length >= 2;
        // знахідки графіка питаємо лише тоді, коли від них щось залежить
        const seenBefore = threshold !== 'off' && !sure && opts.seenBefore
            ? opts.seenBefore({ routeId: head.routeId, chainKey: head.key, stopId: head.lastStopId, at: head.lastStopAt })
            : false;
        const shown = threshold === 'immediate' || (threshold === 'two_stops' && (sure || seenBefore));
        extra.push({
            rideIds: group.map((c) => c.rideId).sort((a, b) => a - b),
            routeId: head.routeId,
            direction: head.direction,
            variantId: head.variantId,
            lastStopId: head.lastStopId,
            lastStopAt: iso(head.lastStopAt),
            lastSeenAt: iso(head.lastSeenAt),
            freshness: head.freshness,
            stopsWithDwell,
            riders: group.length,
            seenBefore,
            toStopId: chainEnd(head.plan, head.chain),
            ahead: aheadOf(head.plan, head.chain, head.lastStopId, head.lastStopAt),
            shown,
        });
    }
    const byKey = (a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
    return {
        trips: trips.sort(byKey),
        held: held.sort((a, b) => byKey(a, b) || a.rideId - b.rideId),
        extra: extra.sort((a, b) => a.routeId.localeCompare(b.routeId) || a.lastStopAt.localeCompare(b.lastStopAt)),
    };
}
function heldOf(c, reason) {
    return {
        rideId: c.rideId,
        routeId: c.routeId,
        serviceDate: c.serviceDate,
        tripId: c.tripId,
        delaySec: c.delaySec,
        lastSeenAt: iso(c.lastSeenAt),
        freshness: c.freshness,
        reason,
        other: null,
        gapM: null,
    };
}
