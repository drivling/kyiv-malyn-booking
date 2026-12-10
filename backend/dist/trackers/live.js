"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOARD_ONTIME_MIN = exports.DEFAULT_TRACKER = void 0;
exports.fadedDelaySec = fadedDelaySec;
exports.boardDelaySec = boardDelaySec;
exports.withoutRepeats = withoutRepeats;
exports.chainPace = chainPace;
exports.chainRuns = chainRuns;
exports.routeResolver = routeResolver;
exports.planRuns = planRuns;
exports.evalAt = evalAt;
exports.evalThrough = evalThrough;
exports.trackerNow = trackerNow;
exports.passedStopsOf = passedStopsOf;
exports.lastStopOf = lastStopOf;
exports.trackersLive = trackersLive;
const kyiv_time_1 = require("../kyiv-time");
const bind_1 = require("../rides/bind");
const config_1 = require("../rides/config");
const estimate_1 = require("../rides/estimate");
const plan_1 = require("../rides/plan");
const transport_gps_times_1 = require("../transport-gps-times");
exports.DEFAULT_TRACKER = {
    offLineM: transport_gps_times_1.GPS_OFF_LINE_M,
    minStepSec: 30,
    maxStepSec: 900,
    moveMinM: 150,
    minKmh: 4,
    maxKmh: 70,
    standBackM: 60,
    windowMin: 90,
    // рішення власника 2026-12-10 (Docs/korosten-live-roadmap.md): автобус, що запізнюється, часто наздоганяє розклад —
    // зсув до кінця рейсу частіше показує автобус пізніше, ніж він приходить (19 % проти 13 % у розкладу)
    fadeSec: 1800,
    bind: config_1.DEFAULT_BIND,
    // −8 хв: вікно привʼязки пускає випередження до 8 хв (як у позначок, transport-live.ts) — межа оцінки не має його
    // зрізати; трекер шле раз на ~5 хв, тож «наживо» — до 7 хв, далі «N хв тому» до 15
    estimate: { delayMinSec: -480, delayMaxSec: 1800, liveSec: 420, recentSec: 900 },
};
/**
 * Зсув для місця, до якого автобусові за розкладом ще `aheadSec`: згасає з часом, бо запізнення автобус частково
 * наздоганяє, а раннім він стоїть на зупинках (Docs/korosten-live-roadmap.md, «Як переносити зсув уперед»)
 */
function fadedDelaySec(delaySec, aheadSec, fadeSec) {
    if (!(fadeSec > 0))
        return delaySec;
    return delaySec * Math.exp(-Math.max(0, aheadSec) / fadeSec);
}
/** Різниця до стількох хвилин у будь-який бік табло показує як «їде за графіком» (сторінка: `ONTIME_MIN`) */
exports.BOARD_ONTIME_MIN = 1;
/**
 * Поправка, яку людина справді бачить: табло показує час цілими хвилинами, а різницю до `BOARD_ONTIME_MIN` включно —
 * часом розкладу (сторінка: `liveAt` у `live/transportLive.ts`). Звіт точності міряє саме це, а не неперервний зсув.
 */
function boardDelaySec(delaySec) {
    const min = Math.round(delaySec / 60);
    return Math.abs(min) <= exports.BOARD_ONTIME_MIN ? 0 : min * 60;
}
/**
 * Точки автобуса (за часом) без повторів: трекер інколи шле дві точки майже поспіль (ближче ніж `minStepSec`) — друга
 * нічого не каже про рух, а як крок пробігу лише рвала б його. Лишається перша: рішення залежить тільки від минулих.
 */
function withoutRepeats(points, cfg = exports.DEFAULT_TRACKER) {
    const out = [];
    for (const p of points) {
        const prev = out[out.length - 1];
        if (prev && (p.at - prev.at) / 1000 < cfg.minStepSec)
            continue;
        out.push(p);
    }
    return out;
}
/** Крок пробігу від місця `fromS` точки `a` до місця `toS` точки `b`; null — це не продовження пробігу */
function stepKind(a, fromS, b, toS, lat0, cfg) {
    const sec = (b.at - a.at) / 1000;
    if (sec < cfg.minStepSec || sec > cfg.maxStepSec)
        return null;
    const m = toS - fromS;
    if (m < -cfg.standBackM)
        return null;
    if (m < cfg.moveMinM)
        return 'stand';
    const kmh = (m / sec) * 3.6;
    if (kmh > cfg.maxKmh)
        return null;
    if (kmh < cfg.minKmh)
        return 'stand';
    const [ax, ay] = (0, transport_gps_times_1.toXY)(a.lat, a.lng, lat0);
    const [bx, by] = (0, transport_gps_times_1.toXY)(b.lat, b.lng, lat0);
    const straight = Math.hypot(bx - ax, by - ay);
    // лінією не може бути коротше, ніж навпростець, і навряд чи втричі довше (проєкція стрибнула на інше місце лінії)
    if (m < straight * 0.9 || m > straight * 3 + 300)
        return null;
    return 'move';
}
/** звичайна швидкість міського автобуса з зупинками, коли ланцюжок без рейсів, м/с (≈ 20 км/год) */
const FALLBACK_MPS = 5.5;
/**
 * Темп ланцюжка: секунди розкладу від його початку до місця `s` — за рейсом плану, що покриває ланцюжок найдовше
 * (сегменти маршруту спільні для всіх рейсів, тож темп однаковий); за межами рейсу й без рейсів — звичайною швидкістю.
 */
function chainPace(plan, chain) {
    const at = (0, plan_1.planLines)(plan)[chain]?.at ?? [0];
    let best = null;
    for (const t of plan.trips)
        if (t.chain === chain && (!best || t.to - t.from > best.to - best.from))
            best = t;
    if (!best)
        return (s) => s / FALLBACK_MPS;
    const trip = best;
    const from = at[trip.from];
    const to = at[trip.to];
    return (s) => {
        if (s < from)
            return (s - from) / FALLBACK_MPS;
        if (s > to)
            return (0, plan_1.tripSecAt)(plan, trip, to) - trip.sec[0] + (s - to) / FALLBACK_MPS;
        return (0, plan_1.tripSecAt)(plan, trip, s) - trip.sec[0];
    };
}
/**
 * Пробіги автобуса одним ланцюжком. Точки — одного автобуса, за часом, без повторів (`withoutRepeats`); ті, що не
 * цього маршруту (`onRoute`), рвуть пробіг. Пробіг починається з кроку руху; далі кожна наступна точка — рух або стоянка. Коли лінія проходить біля
 * точки кілька разів (заїзд «туди й назад», петля), береться місце, куди автобус за розкладом доїхав би за час між
 * точками (`chainPace`): найближче за лінією помиляється на весь заїзд. Рішення про точку залежить лише від минулих, тож пробіги, пораховані
 * на всьому дні й обрізані до миті t, — ті самі, що порахував би живий шар у мить t (на цьому стоїть звіт точності).
 */
function chainRuns(plan, chain, points, onRoute, cfg = exports.DEFAULT_TRACKER) {
    const line = (0, plan_1.planLines)(plan)[chain];
    if (!line)
        return [];
    const proj = points.map((p) => (onRoute(p) ? (0, transport_gps_times_1.projectAllOnChain)(line, p.lat, p.lng, cfg.offLineM) : []));
    const pace = chainPace(plan, chain);
    // наскільки крок не схожий на розклад: різниця між часом розкладу на цей шлях і справжнім часом між точками, с
    const misfit = (fromS, toS, sec) => Math.abs(pace(toS) - pace(fromS) - sec);
    const runs = [];
    let run = null;
    for (let k = 1; k < points.length; k++) {
        const b = points[k];
        if (run) {
            const last = run[run.length - 1];
            let best = null;
            if (last.i === k - 1) {
                const sec = (b.at - points[k - 1].at) / 1000;
                for (const c of proj[k]) {
                    const kind = stepKind(points[k - 1], last.s, b, c.s, line.lat0, cfg);
                    if (!kind)
                        continue;
                    const score = misfit(last.s, c.s, sec);
                    if (!best || score < best.misfit)
                        best = { s: c.s, kind, misfit: score };
                }
            }
            if (best) {
                run.push({ i: k, t: b.at, s: best.s, moving: best.kind === 'move' });
                continue;
            }
            runs.push({ chain, points: run });
            run = null;
        }
        // новий пробіг — лише з кроку руху
        let start = null;
        const sec = (b.at - points[k - 1].at) / 1000;
        for (const a of proj[k - 1]) {
            for (const c of proj[k]) {
                if (stepKind(points[k - 1], a.s, b, c.s, line.lat0, cfg) !== 'move')
                    continue;
                const score = misfit(a.s, c.s, sec);
                if (!start || score < start.misfit)
                    start = { from: a.s, to: c.s, misfit: score };
            }
        }
        if (start) {
            run = [
                { i: k - 1, t: points[k - 1].at, s: start.from, moving: false },
                { i: k, t: b.at, s: start.to, moving: true },
            ];
        }
    }
    if (run)
        runs.push({ chain, points: run });
    return runs;
}
/** Номер маршруту з фіду → id маршруту датасету: за id або номером для показу, без дефісів і пробілів («2-Б» = «2Б») */
function routeResolver(routes) {
    const byNo = new Map();
    for (const r of routes) {
        byNo.set((0, transport_gps_times_1.normalizeRouteNo)(r.id), r.id);
        if (r.shortName)
            byNo.set((0, transport_gps_times_1.normalizeRouteNo)(r.shortName), r.id);
    }
    return (routeNo) => byNo.get((0, transport_gps_times_1.normalizeRouteNo)(routeNo)) ?? null;
}
const EMPTY = {
    chain: null,
    chainKey: null,
    direction: null,
    trip: null,
    binding: null,
    delaySec: null,
    movingDelaySec: null,
    lastMoving: null,
    standing: null,
    beforeMoving: null,
    movingPoints: 0,
    run: null,
};
/** Пробіги всіх ланцюжків плану для точок автобуса */
function planRuns(plan, points, onRoute, cfg = exports.DEFAULT_TRACKER) {
    return plan.chains.flatMap((_, chain) => chainRuns(plan, chain, points, onRoute, cfg));
}
/**
 * Стан автобуса в точці `at` (номер у його списку точок): пробіги, що містять цю точку як точку руху, — кандидати;
 * кожен привʼязано в першій своїй точці руху. Обирається найдешевша привʼязка; інший ланцюжок із рейсом дешевший
 * менш ніж на `confidentGapMin` — `ambiguous`. Рейсу немає ні в кого — `unscheduled`.
 *
 * `standAt` — пізніша точка того самого пробігу, де автобус стоїть зараз: там він о цій миті ще не поїхав, тож
 * запізнюється щонайменше на «мить − розклад там» — зсув не менший за це. На кінці рейсу стоянка — не запізнення.
 */
function evalAt(plan, runs, at, cfg = exports.DEFAULT_TRACKER, standAt = null) {
    const cands = [];
    for (const run of runs) {
        const pos = run.points.findIndex((p) => p.i === at);
        if (pos < 0 || !run.points[pos].moving)
            continue;
        const first = run.points.find((p) => p.moving);
        const binding = (0, bind_1.bindLeg)(plan, { chain: run.chain, s: first.s, t: first.t }, cfg.bind);
        cands.push({ run, pos, binding, moving: run.points.slice(0, pos + 1).filter((p) => p.moving).length });
    }
    if (!cands.length)
        return null;
    const withTrip = cands.filter((c) => c.binding.trip && c.binding.cost !== null);
    const pool = withTrip.length ? withTrip : cands;
    pool.sort((a, b) => (a.binding.cost ?? 0) - (b.binding.cost ?? 0) || b.moving - a.moving || a.run.chain - b.run.chain);
    const best = pool[0];
    const lastMoving = best.run.points[best.pos];
    const beforeMoving = best.pos > 0 ? best.run.points[best.pos - 1] : null;
    const standing = standAt !== null && standAt > lastMoving.i ? best.run.points.find((p) => p.i === standAt) ?? null : null;
    const chain = plan.chains[best.run.chain];
    const base = {
        chain: best.run.chain,
        chainKey: chain.key,
        direction: chain.direction,
        binding: best.binding,
        lastMoving,
        standing,
        beforeMoving,
        movingPoints: best.moving,
        run: best.run,
    };
    const trip = best.binding.trip ? (0, plan_1.findPlanTrip)(plan, best.binding.trip.tripId, best.binding.trip.serviceDate) : null;
    if (!trip || trip.chain !== best.run.chain)
        return { ...EMPTY, ...base, state: 'unscheduled' };
    const rival = withTrip.find((c) => c !== best && c.run.chain !== best.run.chain && (c.binding.cost ?? Infinity) - (best.binding.cost ?? 0) < cfg.bind.confidentGapMin);
    const movingDelaySec = (0, estimate_1.clampDelaySec)((0, estimate_1.delayAt)(plan, trip, lastMoving.s, lastMoving.t), cfg.estimate);
    // ближче до кінця рейсу, ніж крок руху, — автобус уже доїхав і відпочиває
    const tripEnd = (0, plan_1.planLines)(plan)[trip.chain].at[trip.to];
    const standDelaySec = standing && standing.s < tripEnd - cfg.moveMinM ? (0, estimate_1.clampDelaySec)((0, estimate_1.delayAt)(plan, trip, standing.s, standing.t), cfg.estimate) : null;
    const delaySec = standDelaySec === null ? movingDelaySec : Math.max(movingDelaySec, standDelaySec);
    const state = best.binding.status === 'confident' && !rival ? 'trip' : 'ambiguous';
    return { ...base, state, trip, delaySec, movingDelaySec };
}
/**
 * Стан автобуса, коли його остання точка — `j`: саме те, що живий шар бачить у ту мить. Кандидати — пробіги, що вже
 * тривають у точці `j` (обрізані до неї); мірило — остання точка руху серед них. Якщо після неї автобус стоїть довше
 * за `recentSec` (кінцева після рейсу, відстій, довгий затор) — це `standing`, а не рейс: на табло він уже не йде.
 * null — жоден пробіг через точку `j` не проходить.
 */
function evalThrough(plan, runs, j, cfg = exports.DEFAULT_TRACKER) {
    const through = [];
    let latest = -1;
    for (const run of runs) {
        // пробіг починається з кроку руху: у своїй першій точці його ще немає
        const pos = run.points.findIndex((p) => p.i === j);
        if (pos < 1)
            continue;
        through.push(run);
        for (let k = pos; k >= 1; k--) {
            if (!run.points[k].moving)
                continue;
            latest = Math.max(latest, run.points[k].i);
            break;
        }
    }
    if (latest < 0)
        return null;
    const ev = evalAt(plan, through, latest, cfg, j);
    if (ev?.standing && ev.lastMoving && ev.standing.t - ev.lastMoving.t > cfg.estimate.recentSec * 1000)
        return { ...EMPTY, state: 'standing' };
    return ev;
}
/**
 * Стан автобуса зараз — за його останньою точкою: пробіг, що на ній закінчується, і остання точка руху в ньому
 * (`evalThrough`). Точки — одного автобуса, за часом, лише свіжі (`windowMin`); повтори відкидаються тут.
 */
function trackerNow(plan, allPoints, cfg = exports.DEFAULT_TRACKER) {
    const points = withoutRepeats(allPoints, cfg);
    const last = points.length - 1;
    if (last < 0)
        return { ...EMPTY, state: 'off_line' };
    const onRoute = (p) => (0, transport_gps_times_1.normalizeRouteNo)(p.routeNo) === (0, transport_gps_times_1.normalizeRouteNo)(points[last].routeNo);
    const runs = planRuns(plan, points, onRoute, cfg);
    // пробіг, що триває: через останню точку автобуса; мірило — остання точка руху в ньому
    const ev = evalThrough(plan, runs, last, cfg);
    if (ev)
        return ev;
    const onLine = (0, plan_1.planLines)(plan).some((line) => (0, transport_gps_times_1.projectAllOnChain)(line, points[last].lat, points[last].lng, cfg.offLineM).length > 0);
    return { ...EMPTY, state: onLine ? 'standing' : 'off_line' };
}
/**
 * Зупинки рейсу, які автобус проїхав за цим пробігом (до останньої точки руху включно), з миттю проїзду — між двома
 * сусідніми точками пробігу за відстанню. Точки — раз на ~5 хв, тож мить приблизна (стоянку на зупинці між точками
 * не видно): сторінка пише її з «≈». Зупинок, раніших за початок пробігу, трекер не бачив — їх тут немає.
 */
function passedStopsOf(plan, ev) {
    if (ev.chain === null || !ev.trip || !ev.run || !ev.lastMoving)
        return [];
    const trip = ev.trip;
    const upTo = ev.lastMoving.i;
    const pts = ev.run.points.filter((p) => p.i <= upTo);
    const out = [];
    let k = 0;
    for (const st of (0, plan_1.chainStops)(plan, ev.chain)) {
        if (st.index < trip.from || st.index > trip.to)
            continue;
        // пара точок, між якими зупинка (стоячи автобус може «відступити» на кілька метрів — тож шукаємо, а не рахуємо)
        while (k + 1 < pts.length && pts[k + 1].s < st.s)
            k += 1;
        if (k + 1 >= pts.length)
            break;
        const a = pts[k];
        const b = pts[k + 1];
        if (st.s <= a.s || st.s > b.s || b.s <= a.s)
            continue;
        out.push({ stopId: st.stopId, at: Math.round(a.t + ((st.s - a.s) / (b.s - a.s)) * (b.t - a.t)) });
    }
    return out;
}
/**
 * Остання зупинка рейсу, яку автобус уже проїхав, і мить проїзду: між двома точками пробігу — за відстанню
 * (`passedStopsOf`), а якщо зупинка раніша за початок пробігу — розклад зупинки плюс зсув, виміряний у русі.
 */
function lastStopOf(plan, ev) {
    if (ev.chain === null || !ev.trip || !ev.lastMoving || ev.movingDelaySec === null)
        return null;
    const trip = ev.trip;
    const lm = ev.lastMoving;
    let found = null;
    for (const st of (0, plan_1.chainStops)(plan, ev.chain)) {
        if (st.index < trip.from || st.index > trip.to)
            continue;
        if (st.s <= lm.s)
            found = { stopId: st.stopId, s: st.s };
    }
    if (!found)
        return null;
    const scheduledAt = (0, plan_1.tripTimeAtStop)(plan, trip, found.stopId);
    if (scheduledAt === null)
        return null;
    const stopId = found.stopId;
    const seen = passedStopsOf(plan, ev).find((p) => p.stopId === stopId);
    return { stopId, at: seen ? seen.at : Math.round(scheduledAt + ev.movingDelaySec * 1000), scheduledAt };
}
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const hhmm = (ms) => (0, kyiv_time_1.minsToHhmm)((0, kyiv_time_1.kyivClock)(new Date(ms)).mins);
/**
 * Живий шар міста з трекерів: кожен автобус — стан за останньою точкою; рейс, який везуть два автобуси, лишається за
 * дешевшою привʼязкою, другий — `conflict`. На табло — лише `trip` зі свіжістю `live` / `recent`.
 */
function trackersLive(input) {
    const cfg = input.cfg ?? exports.DEFAULT_TRACKER;
    const since = input.now - cfg.windowMin * 60000;
    const byVehicle = new Map();
    for (const p of input.points) {
        if (p.at < since || p.at > input.now + 5 * 60000)
            continue;
        const list = byVehicle.get(p.vehicleId) ?? [];
        list.push(p);
        byVehicle.set(p.vehicleId, list);
    }
    const rows = [];
    for (const [vehicleId, all] of byVehicle) {
        all.sort((a, b) => a.at - b.at);
        const list = withoutRepeats(all, cfg);
        const last = list[list.length - 1];
        const routeId = input.routeIdOf(last.routeNo);
        const plan = routeId ? input.plans.get(routeId) ?? null : null;
        const ev = plan ? trackerNow(plan, list, cfg) : null;
        const trip = ev?.trip ?? null;
        const stop = plan && ev ? lastStopOf(plan, ev) : null;
        const lastSeen = ev?.lastMoving?.t ?? null;
        rows.push({
            plan,
            ev,
            view: {
                vehicleId,
                routeNo: last.routeNo,
                routeId,
                state: ev ? ev.state : 'unknown_route',
                lastPointAt: new Date(last.at).toISOString(),
                chainKey: ev?.chainKey ?? null,
                direction: ev?.direction ?? null,
                serviceDate: trip?.serviceDate ?? null,
                tripId: trip?.tripId ?? null,
                tripDeparture: trip ? hhmm(trip.departMs) : null,
                delaySec: ev?.delaySec ?? null,
                cost: ev?.binding?.cost ?? null,
                runnerUp: ev?.binding?.runnerUp ? { tripId: ev.binding.runnerUp.tripId, serviceDate: ev.binding.runnerUp.serviceDate } : null,
                lastStopId: stop?.stopId ?? null,
                lastStopAt: iso(stop?.at),
                lastSeenAt: iso(lastSeen),
                freshness: lastSeen === null ? null : (0, estimate_1.freshnessOf)((input.now - lastSeen) / 1000, cfg.estimate),
                movingPoints: ev?.movingPoints ?? 0,
                conflictWith: null,
            },
        });
    }
    // один рейс — один автобус: лишається дешевша привʼязка (рівні — свіжіша точка руху)
    const byTrip = new Map();
    for (const row of rows) {
        if (row.view.state !== 'trip' || row.view.freshness === 'stale')
            continue;
        const key = `${row.view.serviceDate}|${row.view.tripId}`;
        const other = byTrip.get(key);
        if (!other) {
            byTrip.set(key, row);
            continue;
        }
        const better = (row.view.cost ?? 0) < (other.view.cost ?? 0) || ((row.view.cost ?? 0) === (other.view.cost ?? 0) && (row.view.lastSeenAt ?? '') > (other.view.lastSeenAt ?? ''));
        const [keep, drop] = better ? [row, other] : [other, row];
        drop.view.state = 'conflict';
        drop.view.conflictWith = keep.view.vehicleId;
        byTrip.set(key, keep);
    }
    const trips = [];
    for (const row of byTrip.values()) {
        const v = row.view;
        if (!row.plan || !row.ev || v.freshness === null || v.freshness === 'stale')
            continue;
        const stop = lastStopOf(row.plan, row.ev);
        const trip = row.ev.trip;
        const measured = row.ev.lastMoving;
        if (!stop || !trip || !measured || v.delaySec === null || !v.lastSeenAt || !v.routeId || !v.tripId || !v.serviceDate)
            continue;
        trips.push({
            serviceDate: v.serviceDate,
            tripId: v.tripId,
            routeId: v.routeId,
            delaySec: v.delaySec,
            lastStopId: stop.stopId,
            lastStopScheduled: hhmm(stop.scheduledAt),
            lastStopAt: new Date(stop.at).toISOString(),
            lastSeenAt: v.lastSeenAt,
            freshness: v.freshness,
            fadeFrom: hhmm((0, plan_1.tripTimeAt)(row.plan, trip, measured.s)),
            fadeSec: cfg.fadeSec,
            passed: passedStopsOf(row.plan, row.ev).map((p) => ({ stopId: p.stopId, at: new Date(p.at).toISOString() })),
            source: 'vehicle',
        });
    }
    const order = { trip: 0, ambiguous: 1, conflict: 2, unscheduled: 3, standing: 4, off_line: 5, unknown_route: 6 };
    rows.sort((a, b) => order[a.view.state] - order[b.view.state] || (a.view.routeId ?? '').localeCompare(b.view.routeId ?? '', 'uk', { numeric: true }) || a.view.vehicleId.localeCompare(b.view.vehicleId));
    trips.sort((a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId));
    return { trips, vehicles: rows.map((r) => r.view) };
}
