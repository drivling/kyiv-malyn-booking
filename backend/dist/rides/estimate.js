"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DWELL_MIN_SEC = void 0;
exports.freshnessOf = freshnessOf;
exports.clampDelaySec = clampDelaySec;
exports.delayAt = delayAt;
exports.lastStopOf = lastStopOf;
exports.liveTrip = liveTrip;
exports.liveExtra = liveExtra;
exports.accuracySamples = accuracySamples;
const config_1 = require("./config");
const plan_1 = require("./plan");
function freshnessOf(ageSec, cfg = config_1.DEFAULT_ESTIMATE) {
    if (!(ageSec <= cfg.recentSec))
        return 'stale';
    return ageSec <= cfg.liveSec ? 'live' : 'recent';
}
function clampDelaySec(delaySec, cfg = config_1.DEFAULT_ESTIMATE) {
    return Math.round(Math.min(cfg.delayMaxSec, Math.max(cfg.delayMinSec, delaySec)));
}
/** «Факт − розклад» рейсу в місці `s` його лінії в мить `t`, с (без обмеження) */
function delayAt(plan, trip, s, t) {
    return (t - (0, plan_1.tripTimeAt)(plan, trip, s)) / 1000;
}
/** Остання пройдена зупинка відрізка (разом із зупинкою посадки) і мить, коли автобус був на ній */
function lastStopOf(leg) {
    for (let i = leg.passes.length - 1; i >= 0; i--) {
        const p = leg.passes[i];
        const at = p.departedAt ?? p.arrivedAt;
        if (at !== null)
            return { stopId: p.stopId, at };
    }
    return null;
}
/**
 * Поправка часу рейсу, до якого привʼязано відрізок. null — на відрізку ще не було руху зі швидкістю транспорту,
 * рейс не від цього ланцюжка або дані застаріли.
 */
function liveTrip(plan, trip, leg, now, cfg = config_1.DEFAULT_ESTIMATE) {
    if (trip.chain !== leg.chain || !leg.lastMoving)
        return null;
    const freshness = freshnessOf((now - leg.lastMoving.t) / 1000, cfg);
    if (freshness === 'stale')
        return null;
    return {
        serviceDate: trip.serviceDate,
        tripId: trip.tripId,
        delaySec: clampDelaySec(delayAt(plan, trip, leg.lastMoving.s, leg.lastMoving.t), cfg),
        lastStopId: lastStopOf(leg)?.stopId ?? null,
        lastSeenAt: leg.lastMoving.t,
        freshness,
    };
}
/**
 * зупинка «із зупинкою біля неї»: між входом у радіус зупинки й виходом із нього минуло не менше цього, с (проїзд
 * без зупинки на 30 км/год — 7 с)
 */
exports.DWELL_MIN_SEC = 15;
/**
 * Заготовка живого рейсу поза графіком із відрізка, для якого рейсу в розкладі не знайшлося. null — ще не пройдено
 * жодної зупинки або дані застаріли.
 */
function liveExtra(plan, leg, now, cfg = config_1.DEFAULT_ESTIMATE) {
    const chain = plan.chains[leg.chain];
    const anchor = lastStopOf(leg);
    if (!chain || !anchor || !leg.lastMoving)
        return null;
    const lastSeenAt = Math.max(leg.lastMoving.t, anchor.at);
    const freshness = freshnessOf((now - lastSeenAt) / 1000, cfg);
    if (freshness === 'stale')
        return null;
    return {
        routeId: plan.routeId,
        direction: chain.direction,
        variantId: chain.variantId,
        lastStopId: anchor.stopId,
        lastStopAt: anchor.at,
        lastSeenAt,
        freshness,
        stopsWithDwell: leg.passes.filter((p) => p.counted && p.arrivedAt !== null && p.departedAt !== null && p.departedAt - p.arrivedAt >= exports.DWELL_MIN_SEC * 1000).length,
    };
}
const passTime = (p, departing) => (departing ? p.departedAt ?? p.arrivedAt : p.arrivedAt ?? p.departedAt);
/**
 * Вибірки для звіту точності з одного відрізка, привʼязаного до рейсу: кожна пара «зупинка i → пізніша зупинка j»,
 * де обидва проїзди бачено напряму (не через прогалину). Прогноз — розклад j плюс зсув, виміряний на i.
 */
function accuracySamples(plan, trip, leg) {
    if (trip.chain !== leg.chain)
        return [];
    const seen = leg.passes
        .filter((p) => p.chain === leg.chain && !p.interpolated)
        .map((p) => ({ p, scheduled: (0, plan_1.tripTimeAtStop)(plan, trip, p.stopId) }))
        .filter((x) => x.scheduled !== null);
    const out = [];
    for (let i = 0; i < seen.length; i++) {
        const from = passTime(seen[i].p, true);
        if (from === null)
            continue;
        for (let j = i + 1; j < seen.length; j++) {
            const actual = seen[j].p.arrivedAt;
            if (actual === null)
                continue;
            const delay = from - seen[i].scheduled;
            out.push({
                fromStopId: seen[i].p.stopId,
                toStopId: seen[j].p.stopId,
                stopsAhead: j - i,
                horizonSec: Math.round((seen[j].scheduled - seen[i].scheduled) / 1000),
                errorSec: Math.round((actual - (seen[j].scheduled + delay)) / 1000),
                scheduleErrorSec: Math.round((actual - seen[j].scheduled) / 1000),
            });
        }
    }
    return out;
}
