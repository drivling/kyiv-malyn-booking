"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NO_TRIP_COST = void 0;
exports.bindCandidates = bindCandidates;
exports.bindLeg = bindLeg;
exports.scheduleFit = scheduleFit;
/**
 * «Маячок» (Docs/transport-rides-roadmap.md, «Привʼязка поїздки до рейсу»): який рейс розкладу везе людину.
 * Вхід — місце й мить, де на відрізку поїздки почався рух (посадка або відправлення з кінцевої), лінію вже обрав
 * розбір треку. Кандидати — рейси цієї лінії, що обслуговують місце посадки.
 *
 * - Вікно: запізнення до 25 хв, але не більше 60 % інтервалу до наступного рейсу лінії; випередження 3–8 хв — що
 *   далі за розкладом від найближчого офіційного часу рейсу (відправлення, опорний час, прибуття), то терпиміше:
 *   посеред маршруту помиляється наша модель часу, а не автобус.
 * - Ціна: хвилина запізнення — 1, хвилина випередження — 3. Обрана людиною картка дає фору 4 хв і лише у вікні.
 * - Підсумок: `confident` (другого кандидата у вікні немає або він гірший на ≥ 8 хв), `ambiguous`, `unscheduled`.
 *
 * Чистий модуль.
 */
const config_1 = require("./config");
const plan_1 = require("./plan");
const MIN_MS = 60000;
/** рейсу має лишатися хоча б стільки лінії після місця посадки, м */
const SERVE_AHEAD_M = 30;
/** Усі рейси лінії, що обслуговують місце `ref.s`, із вікном і ціною; за часом розкладу в цьому місці */
function bindCandidates(plan, ref, cfg = config_1.DEFAULT_BIND) {
    const at = (0, plan_1.planLines)(plan)[ref.chain]?.at;
    if (!at)
        return [];
    const serving = [];
    for (const trip of plan.trips) {
        if (trip.chain !== ref.chain)
            continue;
        if (ref.s < at[trip.from] - cfg.serveSlackM || ref.s > at[trip.to] - SERVE_AHEAD_M)
            continue;
        const sec = (0, plan_1.tripSecAt)(plan, trip, ref.s);
        serving.push({ trip, sec, scheduledAt: trip.departMs + Math.round(sec * 1000) });
    }
    serving.sort((a, b) => a.scheduledAt - b.scheduledAt || a.trip.tripId.localeCompare(b.trip.tripId));
    return serving.map(({ trip, sec, scheduledAt }, i) => {
        const next = serving[i + 1];
        const headwayMin = next ? Math.max(0, (next.scheduledAt - scheduledAt) / MIN_MS) : Infinity;
        const lateMaxMin = Math.min(cfg.lateMaxMin, cfg.lateHeadwayShare * headwayMin);
        // хвилини розкладу до найближчого офіційного часу рейсу — і позаду, і попереду: між двома опорами час
        // затиснутий з обох боків, тож біля наступної опори (чи прибуття) модель помиляється так само мало
        let nearestSec = Math.abs(sec - trip.sec[0]);
        for (const index of trip.anchors)
            nearestSec = Math.min(nearestSec, Math.abs(sec - trip.sec[index - trip.from]));
        const sinceAnchorMin = nearestSec / 60;
        const earlyMaxMin = Math.min(cfg.earlyMaxMin, cfg.earlyBaseMin + sinceAnchorMin * cfg.earlyGrowPerMin);
        const lateMin = (ref.t - scheduledAt) / MIN_MS;
        const admissible = lateMin <= lateMaxMin && lateMin >= -earlyMaxMin;
        const picked = !!plan.picked && plan.picked.tripId === trip.tripId && plan.picked.serviceDate === trip.serviceDate;
        let cost = lateMin >= 0 ? lateMin : -lateMin * cfg.earlyCostFactor;
        if (picked && admissible)
            cost -= cfg.pickedBonusMin;
        return { tripId: trip.tripId, serviceDate: trip.serviceDate, scheduledAt, lateMin, lateMaxMin, earlyMaxMin, admissible, picked, cost };
    });
}
/** Привʼязка відрізка поїздки до рейсу */
function bindLeg(plan, ref, cfg = config_1.DEFAULT_BIND) {
    const candidates = bindCandidates(plan, ref, cfg)
        .filter((c) => c.admissible)
        .sort((a, b) => a.cost - b.cost || a.scheduledAt - b.scheduledAt);
    const best = candidates[0];
    if (!best)
        return { status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null, candidates };
    const second = candidates[1];
    return {
        status: !second || second.cost - best.cost >= cfg.confidentGapMin ? 'confident' : 'ambiguous',
        trip: { tripId: best.tripId, serviceDate: best.serviceDate },
        lateMin: best.lateMin,
        cost: best.cost,
        runnerUp: second ? { tripId: second.tripId, serviceDate: second.serviceDate, cost: second.cost } : null,
        candidates,
    };
}
/** ціна лінії, на якій немає жодного рейсу у вікні (для вибору між лініями зі спільною геометрією), хв */
exports.NO_TRIP_COST = 60;
/**
 * Наскільки розклад лінії пояснює рух у цьому місці й цю мить: ціна найкращого рейсу у вікні або `NO_TRIP_COST`.
 * Розбір треку бере це, лише коли геометрія не розрізняє лінії (спільна ділянка двох напрямків чи варіанта).
 */
function scheduleFit(plan, ref, cfg = config_1.DEFAULT_BIND) {
    let best = exports.NO_TRIP_COST;
    for (const c of bindCandidates(plan, ref, cfg))
        if (c.admissible && c.cost < best)
            best = c.cost;
    return best;
}
