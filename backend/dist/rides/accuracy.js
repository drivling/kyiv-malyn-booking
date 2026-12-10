"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGREEMENT_PAIRS_MAX = exports.ACCURACY_MIN_SAMPLES = exports.HORIZON_BUCKETS = exports.HORIZON_EDGES_MIN = void 0;
exports.horizonBucket = horizonBucket;
exports.errorStats = errorStats;
exports.accuracyTable = accuracyTable;
exports.accuracyReport = accuracyReport;
/**
 * «Маячок», фаза 3 (Docs/transport-rides-roadmap.md): звіт точності з завершених поїздок. Публічний показ поправки
 * часу вмикаємо, лише якщо вона справді краща за «лише розклад».
 *
 * Три порівняння, усі з GPS пасажира як фактом:
 * - `ride` — прогноз із проїзду зупинки i (розклад зупинки j + зсув на i) проти факту на j тієї ж поїздки
 *   (`accuracySamples`) і «лише розклад» для тих самих пар;
 * - `reports` — те, що табло показує з позначки «Автобус тут» (PR 319: розклад j + запізнення позначки), проти факту
 *   на j поїздки того самого рейсу, що проїхала j пізніше за позначку;
 * - `agreement` — позначка «Автобус тут» проти проїзду тієї самої зупинки пасажиром того самого рейсу: наскільки
 *   позначкам можна вірити.
 *
 * Прогноз рахується за горизонтом — скільки хвилин розкладу між зупинкою, де виміряно зсув, і зупинкою прогнозу.
 * Чистий модуль.
 */
const estimate_1 = require("./estimate");
const plan_1 = require("./plan");
/** межі кошиків горизонту, хв: до 5, 5–10, 10–20, понад 20 */
exports.HORIZON_EDGES_MIN = [5, 10, 20];
exports.HORIZON_BUCKETS = ['0-5', '5-10', '10-20', '20+'];
/** менше пар — висновку «краще чи гірше за розклад» не робимо */
exports.ACCURACY_MIN_SAMPLES = 20;
/** у відповіді — стільки останніх пар «позначка — GPS» */
exports.AGREEMENT_PAIRS_MAX = 20;
function horizonBucket(horizonSec) {
    const min = horizonSec / 60;
    if (min <= exports.HORIZON_EDGES_MIN[0])
        return '0-5';
    if (min <= exports.HORIZON_EDGES_MIN[1])
        return '5-10';
    if (min <= exports.HORIZON_EDGES_MIN[2])
        return '10-20';
    return '20+';
}
function errorStats(errors) {
    const list = errors.filter((e) => Number.isFinite(e));
    if (!list.length)
        return { n: 0, maeSec: null, p90Sec: null, biasSec: null };
    const abs = list.map(Math.abs).sort((a, b) => a - b);
    const p90 = abs[Math.min(abs.length - 1, Math.ceil(abs.length * 0.9) - 1)];
    return {
        n: list.length,
        maeSec: Math.round(abs.reduce((s, v) => s + v, 0) / abs.length),
        p90Sec: Math.round(p90),
        biasSec: Math.round(list.reduce((s, v) => s + v, 0) / list.length),
    };
}
/** Таблиця точності за кошиками горизонту; її ж бере звіт трекерів (trackers/accuracy.ts) */
function accuracyTable(samples) {
    const row = (bucket, list) => ({
        bucket,
        model: errorStats(list.map((s) => s.errorSec)),
        schedule: errorStats(list.map((s) => s.scheduleErrorSec)),
    });
    const total = row('all', samples);
    const enough = total.model.n >= exports.ACCURACY_MIN_SAMPLES && total.model.maeSec !== null && total.schedule.maeSec !== null;
    return {
        rows: exports.HORIZON_BUCKETS.map((b) => row(b, samples.filter((s) => horizonBucket(s.horizonSec) === b))),
        total,
        better: enough ? total.model.maeSec < total.schedule.maeSec : null,
    };
}
/** Прямо побачений проїзд зупинки на ланцюжку рейсу: мить прибуття (або відправлення, якщо прибуття немає) */
function seenAt(p) {
    if (p.interpolated)
        return null;
    return p.arrivedAt ?? p.departedAt;
}
function boundLegs(rides) {
    const out = [];
    for (const ride of rides) {
        for (const leg of ride.summary.legs) {
            if (leg.binding.status !== 'confident' || !leg.binding.trip)
                continue;
            const trip = (0, plan_1.findPlanTrip)(ride.plan, leg.binding.trip.tripId, leg.binding.trip.serviceDate);
            if (trip && trip.chain === leg.chain)
                out.push({ rideId: ride.rideId, plan: ride.plan, trip, leg });
        }
    }
    return out;
}
/**
 * @param opts.reportTtlMin скільки хвилин табло тримає позначку (`arrivals.ttlMin` міста): зупинки, які автобус
 *   проїхав пізніше, табло вже показувало за розкладом, тож у порівняння `reports` вони не йдуть. Немає — без межі.
 */
function accuracyReport(rides, reports, opts = {}) {
    const ttlMs = opts.reportTtlMin !== undefined ? opts.reportTtlMin * 60000 : Infinity;
    const legs = boundLegs(rides);
    const rideSamples = legs.flatMap((b) => (0, estimate_1.accuracySamples)(b.plan, b.trip, b.leg)).map((s) => ({ horizonSec: s.horizonSec, errorSec: s.errorSec, scheduleErrorSec: s.scheduleErrorSec }));
    const byTrip = new Map();
    for (const b of legs) {
        const key = `${b.trip.serviceDate}|${b.trip.tripId}`;
        byTrip.set(key, [...(byTrip.get(key) ?? []), b]);
    }
    const reportSamples = [];
    // мить позначки — щоб показати найсвіжіші пари
    const pairs = [];
    for (const r of reports) {
        for (const b of byTrip.get(`${r.serviceDate}|${r.tripId}`) ?? []) {
            const schedFrom = (0, plan_1.tripTimeAtStop)(b.plan, b.trip, r.stopId);
            if (schedFrom === null)
                continue;
            for (const p of b.leg.passes) {
                if (p.chain !== b.leg.chain)
                    continue;
                const fact = seenAt(p);
                if (fact === null)
                    continue;
                const sched = (0, plan_1.tripTimeAtStop)(b.plan, b.trip, p.stopId);
                if (sched === null)
                    continue;
                if (p.stopId === r.stopId) {
                    pairs.push({ serviceDate: r.serviceDate, tripId: r.tripId, stopId: r.stopId, rideId: b.rideId, diffSec: Math.round((r.at - fact) / 1000), at: r.at });
                    continue;
                }
                // прогноз табло з позначки — лише для зупинок далі за нею, які автобус проїхав уже після позначки, поки табло її ще тримало
                if (sched <= schedFrom || p.arrivedAt === null || p.arrivedAt <= r.at || p.arrivedAt - r.at > ttlMs)
                    continue;
                const predicted = sched + r.delayMin * 60000;
                reportSamples.push({ horizonSec: Math.round((sched - schedFrom) / 1000), errorSec: Math.round((p.arrivedAt - predicted) / 1000), scheduleErrorSec: Math.round((p.arrivedAt - sched) / 1000) });
            }
        }
    }
    pairs.sort((a, b) => b.at - a.at || a.rideId - b.rideId);
    return {
        rides: rides.length,
        legs: legs.length,
        ride: accuracyTable(rideSamples),
        reports: accuracyTable(reportSamples),
        agreement: { ...errorStats(pairs.map((p) => p.diffSec)), pairs: pairs.slice(0, exports.AGREEMENT_PAIRS_MAX).map(({ at: _at, ...pair }) => pair) },
    };
}
