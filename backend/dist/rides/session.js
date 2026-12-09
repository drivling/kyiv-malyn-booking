"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isServerEndCause = exports.compactTrack = exports.RIDE_BATCH_MAX = exports.RIDE_SUMMARY_VERSION = exports.RIDE_CONSENT_VERSION = void 0;
exports.parseRideStart = parseRideStart;
exports.consentIsCurrent = consentIsCurrent;
exports.parseRideKey = parseRideKey;
exports.parseRideBatch = parseRideBatch;
exports.pressedAtMs = pressedAtMs;
exports.serverMomentMs = serverMomentMs;
exports.fixBatches = fixBatches;
exports.computeRide = computeRide;
exports.readRideSummary = readRideSummary;
exports.finalReason = finalReason;
exports.rideView = rideView;
const bind_1 = require("./bind");
const estimate_1 = require("./estimate");
const plan_1 = require("./plan");
const track_1 = require("./track");
/**
 * Версія тексту згоди на поїздку; новий текст — нова версія (копія у фронтенді — `ride/rideSession.ts`, тест у `ride/rideText.test.ts` звіряє).
 * `rides-2026-12` — тестовий режим без балів (фаза 2б); `rides-2026-12-points` — бали, правила й «Мені вже є 14 років»
 * (фаза 4б, рішення власника 2026-12-08: від 14 років самостійно).
 */
exports.RIDE_CONSENT_VERSION = 'rides-2026-12-points';
exports.RIDE_SUMMARY_VERSION = 1;
/** точок в одному пакеті не більше за це (зайві — 400: браузер ділить сам) */
exports.RIDE_BATCH_MAX = 240;
const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const RIDE_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const DATASET_ID_RE = /^[A-Za-z0-9_.:-]{1,60}$/;
const SECRET_RE = /^[a-f0-9]{32,64}$/;
/** годинник телефона, якому ще можна вірити як даті: 2020…2100 */
const CLOCK_MIN_MS = Date.UTC(2020, 0, 1);
const CLOCK_MAX_MS = Date.UTC(2100, 0, 1);
const clockMs = (v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v ? Date.parse(v) : NaN;
    return Number.isFinite(n) && n >= CLOCK_MIN_MS && n <= CLOCK_MAX_MS ? Math.round(n) : null;
};
const datasetId = (v) => (typeof v === 'string' && DATASET_ID_RE.test(v) ? v : null);
/**
 * Тіло `POST /transport/rides`: `{ clientId, clientRideId, routeId, tripId?, stopId?, consent: true, age14: true,
 * consentVersion, city? }`. Без згоди, без «Мені вже є 14 років», без id браузера чи маршруту — null (400).
 * Версію згоди перевіряє `consentIsCurrent` окремо й раніше: стара вкладка (`consent: true` без поточної версії, навіть
 * без `age14`) — 409, а не 400.
 */
function parseRideStart(body) {
    const b = (body ?? {});
    const clientId = typeof b.clientId === 'string' && CLIENT_ID_RE.test(b.clientId.trim()) ? b.clientId.trim() : null;
    const clientRideId = typeof b.clientRideId === 'string' && RIDE_ID_RE.test(b.clientRideId) ? b.clientRideId : null;
    const routeId = datasetId(b.routeId);
    if (!clientId || !clientRideId || !routeId || b.consent !== true || b.age14 !== true)
        return null;
    return { clientId, clientRideId, routeId, tripId: datasetId(b.tripId), stopId: datasetId(b.stopId) };
}
/** Людина погодилась саме з тим текстом, який зараз на екрані згоди (`consentVersion` у тілі старту) */
function consentIsCurrent(body) {
    return (body ?? {}).consentVersion === exports.RIDE_CONSENT_VERSION;
}
/** Номер і секрет поїздки з тіла запиту (не з адреси — шляхи пишуться в лог) */
function parseRideKey(body) {
    const b = (body ?? {});
    const rideId = Number(b.rideId);
    if (!Number.isInteger(rideId) || rideId < 1 || rideId > 2147483647)
        return null;
    if (typeof b.secret !== 'string' || !SECRET_RE.test(b.secret))
        return null;
    return { rideId, secret: b.secret };
}
/**
 * Пакет точок: `{ sentAt, fixes: [{ t, lat, lng, acc? }], stillRidingAt? }` (`t`, `sentAt` і `stillRidingAt` —
 * мілісекунди годинника телефона або ISO). Точка без часу чи з неможливими координатами пропускається; `fixes` не
 * масив або задовгий — null (400). Порожній пакет — теж пакет: сторінка жива, GPS мовчить. `stillRidingAt` — людина
 * відповіла «Ні, я ще їду» на «Схоже, ви вийшли» (час, якого не прочитати, — як без нього).
 */
function parseRideBatch(body) {
    const b = (body ?? {});
    const raw = b.fixes === undefined ? [] : b.fixes;
    if (!Array.isArray(raw) || raw.length > exports.RIDE_BATCH_MAX)
        return null;
    const seen = new Set();
    const fixes = [];
    for (const item of raw) {
        const f = (item ?? {});
        const deviceAt = clockMs(f.t);
        const lat = Number(f.lat);
        const lng = Number(f.lng);
        if (deviceAt === null || typeof f.lat !== 'number' || typeof f.lng !== 'number')
            continue;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0))
            continue;
        if (seen.has(deviceAt))
            continue;
        seen.add(deviceAt);
        const acc = typeof f.acc === 'number' && Number.isFinite(f.acc) && f.acc >= 0 && f.acc <= 100000 ? Math.round(f.acc * 10) / 10 : null;
        fixes.push({ deviceAt, lat, lng, accuracy: acc });
    }
    const stillRidingAt = clockMs(b.stillRidingAt);
    return { sentAt: clockMs(b.sentAt), fixes, ...(stillRidingAt === null ? {} : { stillRidingAt }) };
}
/**
 * Мить, коли людина натиснула «Завершити», за годинником сервера: як у точок, `sentAt − pressedAt` — скільки запит
 * чекав відправки (мережі не було), і ця різниця не залежить від годинника телефона. Без цих полів — мить отримання.
 */
function pressedAtMs(body, receivedAt) {
    const b = (body ?? {});
    return serverMomentMs(clockMs(b.pressedAt), clockMs(b.sentAt), receivedAt);
}
/**
 * Мить на телефоні (натиснули кнопку) за годинником сервера: `sentAt − at` — скільки вона чекала відправки. Без часу
 * чи з неймовірною різницею — мить отримання.
 */
function serverMomentMs(at, sentAt, receivedAt) {
    if (at == null || sentAt == null)
        return receivedAt;
    const waited = sentAt - at;
    return waited >= 0 && waited <= track_1.FIX_MAX_WAIT_MS ? receivedAt - waited : receivedAt;
}
/** Сирі точки → пакети, якими вони прийшли (той самий `sentAt` і `receivedAt`) */
function fixBatches(rows) {
    const batches = new Map();
    for (const row of rows) {
        const sentAt = row.sentAt ? row.sentAt.getTime() : null;
        const receivedAt = row.receivedAt.getTime();
        const key = `${sentAt ?? ''}|${receivedAt}`;
        let batch = batches.get(key);
        if (!batch) {
            batch = { sentAt, receivedAt, fixes: [] };
            batches.set(key, batch);
        }
        batch.fixes.push({ deviceAt: row.deviceAt.getTime(), lat: row.lat, lng: row.lng, accuracy: row.accuracy });
    }
    return [...batches.values()];
}
/** Стан поїздки з усіх її сирих точок: поправка годинника → розбір треку → привʼязка відрізків до рейсів */
function computeRide(plan, rows, opts) {
    const batches = fixBatches(rows);
    const offset = (0, track_1.clockOffsetMs)(batches);
    const timed = batches.flatMap((batch) => (0, track_1.correctFixTimes)(batch, offset).map((fix) => ({ fix, receivedAt: batch.receivedAt })));
    const fixes = timed.map((x) => x.fix);
    const lastFixAt = fixes.reduce((max, f) => (f.t > max ? f.t : max), opts.startedAt);
    const heardAt = timed.reduce((max, x) => (x.receivedAt > max ? x.receivedAt : max), 0);
    const online = !!opts.flushing && fixes.length > 0 && opts.now - heardAt < opts.cfg.match.silentSec * 1000;
    const match = (0, track_1.matchRide)(plan, fixes, {
        boardStopId: opts.boardStopId,
        now: online ? Math.min(opts.now, lastFixAt) : opts.now,
        startedAt: opts.startedAt,
        endedAt: opts.endedAt,
        stillRidingAt: opts.stillRidingAt ?? null,
        cfg: opts.cfg.match,
        bindCfg: opts.cfg.bind,
    });
    const legs = match.legs.map((leg) => {
        const chain = plan.chains[leg.chain];
        const bound = (0, bind_1.bindLeg)(plan, { chain: leg.chain, s: leg.ref.s, t: leg.ref.t }, opts.cfg.bind);
        return {
            ...leg,
            key: chain.key,
            direction: chain.direction,
            variantId: chain.variantId,
            binding: { status: bound.status, trip: bound.trip, lateMin: bound.lateMin === null ? null : Math.round(bound.lateMin * 10) / 10, cost: bound.cost === null ? null : Math.round(bound.cost * 10) / 10, runnerUp: bound.runnerUp },
        };
    });
    const lastChain = match.last ? plan.chains[match.last.chain] : null;
    const lastLeg = match.legs[match.legs.length - 1];
    const lastStop = lastLeg ? (0, estimate_1.lastStopOf)(lastLeg) : null;
    const ahead = match.last ? (0, plan_1.chainStops)(plan, match.last.chain).find((stop) => stop.s > match.last.s) : undefined;
    // після «Завершити» (і рішення сервера завершити) дірку вже не чекають: поїздка скінчилась у названу мить
    const cutAt = match.phase === 'ended' && opts.endedAt === null ? (0, track_1.silentCutAt)(fixes, opts.cfg.match.silentSec) : null;
    const beyond = cutAt === null ? [] : timed.filter((x) => x.fix.t > cutAt);
    const hole = cutAt !== null && beyond.length ? { at: cutAt, heardAt: beyond.reduce((min, x) => (x.receivedAt < min ? x.receivedAt : min), Infinity) } : null;
    return {
        match,
        hole,
        summary: {
            v: exports.RIDE_SUMMARY_VERSION,
            phase: match.phase,
            endReason: match.endReason,
            endedAt: match.endedAt,
            boarding: match.boarding,
            last: match.last,
            stopsCounted: match.stopsCounted,
            legs,
            line: lastChain ? { key: lastChain.key, direction: lastChain.direction, variantId: lastChain.variantId } : null,
            lastStopId: lastStop?.stopId ?? match.boarding?.stopId ?? null,
            nextStopId: match.boarding ? (ahead?.stopId ?? null) : null,
            fixes: rows.length,
            alight: match.alight ?? null,
        },
    };
}
/** Підсумок із рядка поїздки; іншої версії чи зіпсований — null (звіти його пропускають) */
function readRideSummary(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    const summary = raw;
    if (summary.v !== exports.RIDE_SUMMARY_VERSION || !Array.isArray(summary.legs))
        return null;
    const legsOk = summary.legs.every((leg) => leg && Array.isArray(leg.passes) && leg.binding && typeof leg.key === 'string');
    return legsOk ? summary : null;
}
const compactTrack = (track) => track.map((p) => [p.t, p.lat, p.lng, p.speedKmh, p.accuracy]);
exports.compactTrack = compactTrack;
const isServerEndCause = (v) => v === 'expired' || v === 'replaced';
exports.isServerEndCause = isServerEndCause;
/**
 * Остаточна причина кінця: що сказав розбір треку; якщо він каже лише «завершено в цю мить» (`user`), а завершити
 * вирішив сервер, — причина сервера. Людина, що вийшла раніше, ніж сервер обірвав поїздку, лишається `alighted`.
 */
function finalReason(matchReason, cause) {
    if ((0, exports.isServerEndCause)(cause) && (matchReason === 'user' || matchReason === null))
        return cause;
    return matchReason ?? 'user';
}
/** Що бачить браузер: без координат і без секрету; `reward` — нагорода завершеної поїздки (rides/rewards.ts) */
function rideView(row, cfg, reward = null) {
    const summary = (row.summary && typeof row.summary === 'object' ? row.summary : null);
    const active = row.status === 'active';
    const lastLeg = summary?.legs[summary.legs.length - 1];
    const trip = lastLeg?.binding.trip ? { ...lastLeg.binding.trip, status: lastLeg.binding.status } : null;
    const alight = active && summary?.endReason === 'alighted' ? (summary.alight ?? null) : null;
    return {
        rideId: row.id,
        status: active ? 'active' : 'ended',
        phase: active ? (row.phase === 'riding' ? 'riding' : 'waiting') : 'ended',
        endReason: active ? null : (row.endReason ?? 'user'),
        routeId: row.routeId,
        startedAt: row.startedAt.toISOString(),
        endedAt: active || !row.endedAt ? null : row.endedAt.toISOString(),
        stopsCounted: row.stopsCounted,
        minStops: cfg.reward.tiers[0]?.minStops ?? 0,
        board: summary?.boarding ? { stopId: summary.boarding.stopId, at: new Date(summary.boarding.t).toISOString(), seated: summary.boarding.seated } : null,
        line: summary?.line ?? null,
        lastStopId: summary?.lastStopId ?? null,
        nextStopId: active ? (summary?.nextStopId ?? null) : null,
        trip,
        alighting: alight
            ? {
                stopId: alight.stopId,
                at: new Date(alight.at).toISOString(),
                since: new Date(alight.seenAt ?? alight.at).toISOString(),
                until: new Date((alight.seenAt ?? alight.at) + cfg.session.alightHoldSec * 1000).toISOString(),
            }
            : null,
        sendEverySec: cfg.session.sendEverySec,
        reward: active ? null : reward,
    };
}
