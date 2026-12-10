"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reportWindow = reportWindow;
exports.arrivalLiveStatus = arrivalLiveStatus;
exports.headwayMin = headwayMin;
exports.arrivalLiveStatusFor = arrivalLiveStatusFor;
exports.extraId = extraId;
exports.mergeLive = mergeLive;
exports.reportAt = reportAt;
exports.liveFromReports = liveFromReports;
exports.liveServiceDates = liveServiceDates;
exports.transportLive = transportLive;
const node_crypto_1 = require("node:crypto");
const config_1 = require("./rides/config");
const estimate_1 = require("./rides/estimate");
const service_calendar_1 = require("./service-calendar");
const kyiv_time_1 = require("./kyiv-time");
/** Найбільше відхилення, при якому позначка ще про цей рейс, хв: [раніше, пізніше] */
function reportWindow(headwayMin, cfg = config_1.DEFAULT_BIND) {
    const byHeadway = headwayMin !== null && headwayMin > 0 ? headwayMin * cfg.lateHeadwayShare : Infinity;
    return { earlyMin: cfg.earlyMaxMin, lateMin: Math.min(cfg.lateMaxMin, byHeadway) };
}
/** «Факт − розклад» позначки в хвилинах → чи вона про цей рейс */
function arrivalLiveStatus(delayMin, headwayMin, cfg = config_1.DEFAULT_BIND) {
    const w = reportWindow(headwayMin, cfg);
    return delayMin >= -w.earlyMin && delayMin <= w.lateMin ? 'trip' : 'other_bus';
}
/**
 * Інтервал до наступного рейсу (хв) того самого маршруту й напрямку, що йде в цей день, — за часом відправлення з першої
 * зупинки (інтервал однаковий уздовж лінії). Останній рейс дня — інтервал від попереднього. Один рейс — null.
 * `stopTime` — час рейсу на зупинці позначки (HH:MM): якщо він раніший за відправлення рейсу, рейс вирушив напередодні
 * (позначка після півночі), і день для календаря — попередній.
 */
function headwayMin(trips, tripId, serviceDate, stopTime) {
    const own = trips.find((t) => t.id === tripId);
    const ownMins = own?.departureTime ? (0, kyiv_time_1.hhmmToMins)(String(own.departureTime).slice(0, 5)) : NaN;
    const stopMins = stopTime ? (0, kyiv_time_1.hhmmToMins)(stopTime) : NaN;
    const runDate = Number.isFinite(ownMins) && Number.isFinite(stopMins) && stopMins < ownMins ? (0, kyiv_time_1.shiftDate)(serviceDate, -1) : serviceDate;
    const day = trips
        .filter((t) => t.departureTime && (0, service_calendar_1.tripRunsOnDate)(t.serviceId, runDate))
        .map((t) => ({ id: t.id, mins: (0, kyiv_time_1.hhmmToMins)(String(t.departureTime).slice(0, 5)) }))
        .filter((t) => Number.isFinite(t.mins))
        .sort((a, b) => a.mins - b.mins || a.id.localeCompare(b.id));
    const i = day.findIndex((t) => t.id === tripId);
    if (i < 0)
        return null;
    const next = day.slice(i + 1).find((t) => t.mins > day[i].mins);
    if (next)
        return next.mins - day[i].mins;
    const prev = [...day.slice(0, i)].reverse().find((t) => t.mins < day[i].mins);
    return prev ? day[i].mins - prev.mins : null;
}
/** Статус нової позначки: `missed` — завжди про цей рейс; `arrived` — за вікном від інтервалу рейсу; збій бази — null */
async function arrivalLiveStatusFor(prisma, row, cityCode, cfg = config_1.DEFAULT_BIND) {
    if (row.kind !== 'arrived' || row.delayMin === null)
        return 'trip';
    try {
        const directionId = row.direction === 'there' ? '1' : '0';
        const trips = await prisma.transportTrip.findMany({
            where: { cityCode, routeId: row.routeId, directionId },
            select: { id: true, serviceId: true, departureTime: true },
        });
        return arrivalLiveStatus(row.delayMin, headwayMin(trips, row.tripId, row.serviceDate, row.scheduledTime), cfg);
    }
    catch (e) {
        // позначка важливіша за табло: не вдалося — пишемо її без статусу, на табло вона не потрапить
        console.error('❌ transport-live: статус позначки не визначено:', e instanceof Error ? e.message : e);
        return null;
    }
}
/**
 * Секрет ключів карток поза графіком — свій у кожного процесу. Номери поїздок ідуть підряд, тож простий хеш
 * перебрати легко; після перезапуску ключ картки зміниться, а це лише ключ React-елемента.
 */
const EXTRA_ID_KEY = (0, node_crypto_1.randomBytes)(32);
/** Ключ картки рейсу поза графіком: HMAC номерів поїздок, щоб номери не виходили назовні */
function extraId(rideIds) {
    return (0, node_crypto_1.createHmac)('sha256', EXTRA_ID_KEY).update(`extra:${[...rideIds].sort((a, b) => a - b).join(',')}`).digest('hex').slice(0, 12);
}
/**
 * Позначки + поїздки + трекери → публічне табло. На рейс одна поправка: свіжіша за `lastSeenAt` (рівні — GPS; GPS
 * пасажира й трекер рівні — пасажир, його точка раз на 3 с). Попередження «автобуса не було» знімає будь-яка
 * GPS-поправка того рейсу: автобус є, він запізнюється. Рейс поза графіком — лише той, що пройшов поріг (`shown`) і має
 * зупинки попереду. Номерів поїздок і автобусів у відповіді немає.
 */
function mergeLive(reports, riders, opts, vehicles = []) {
    const byKey = new Map(reports.trips.map((t) => [tripKey(t), t]));
    const gps = new Set();
    if (riders && opts.delays) {
        for (const t of riders.trips) {
            if (!t.lastStopId || !t.lastStopScheduled || !t.lastStopAt || t.freshness === 'stale')
                continue;
            const key = tripKey(t);
            gps.add(key);
            const report = byKey.get(key);
            if (report && report.lastSeenAt > t.lastSeenAt)
                continue;
            byKey.set(key, {
                serviceDate: t.serviceDate,
                tripId: t.tripId,
                routeId: t.routeId,
                delaySec: t.delaySec,
                lastStopId: t.lastStopId,
                lastStopScheduled: t.lastStopScheduled,
                lastStopAt: t.lastStopAt,
                lastSeenAt: t.lastSeenAt,
                source: 'rider',
                freshness: t.freshness,
                riders: t.riders,
                passed: t.passed,
            });
        }
    }
    for (const t of vehicles) {
        const key = tripKey(t);
        gps.add(key);
        const cur = byKey.get(key);
        if (cur && (cur.lastSeenAt > t.lastSeenAt || (cur.lastSeenAt === t.lastSeenAt && cur.source === 'rider')))
            continue;
        byKey.set(key, {
            serviceDate: t.serviceDate,
            tripId: t.tripId,
            routeId: t.routeId,
            delaySec: t.delaySec,
            lastStopId: t.lastStopId,
            lastStopScheduled: t.lastStopScheduled,
            lastStopAt: t.lastStopAt,
            lastSeenAt: t.lastSeenAt,
            source: 'vehicle',
            freshness: t.freshness,
            passed: t.passed,
            fadeFrom: t.fadeFrom,
            fadeSec: t.fadeSec,
        });
    }
    const extra = riders && opts.extra
        ? riders.extra
            .filter((x) => x.shown && x.ahead.length && x.freshness !== 'stale')
            .map((x) => ({
            id: extraId(x.rideIds),
            routeId: x.routeId,
            direction: x.direction,
            variantId: x.variantId,
            lastStopId: x.lastStopId,
            lastStopAt: x.lastStopAt,
            lastSeenAt: x.lastSeenAt,
            freshness: x.freshness,
            riders: x.riders,
            toStopId: x.toStopId,
            ahead: x.ahead,
            source: 'rider',
        }))
        : [];
    const byTrip = (a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
    return {
        trips: [...byKey.values()].sort(byTrip),
        warnings: reports.warnings.filter((w) => !gps.has(tripKey(w))),
        extra,
    };
}
/**
 * Мить позначки: «Автобус тут» — фактичний час на зупинці; «не було» — коли людина натиснула (не коли позначка дійшла).
 * Її ж беруть звіти «Маячка» (точність, знахідки графіка — `rides/accuracy.ts`, `rides/findings.ts`).
 */
function reportAt(r) {
    if (r.kind === 'arrived' && r.actualTime) {
        const sched = (0, kyiv_time_1.hhmmToMins)(r.scheduledTime);
        // фактичний час поруч із розкладом: якщо північ між ними, рахуємо від хвилин розкладу + запізнення
        const mins = r.delayMin !== null ? sched + r.delayMin : (0, kyiv_time_1.hhmmToMins)(r.actualTime);
        const t = (0, kyiv_time_1.kyivServiceTimeMs)(r.serviceDate, mins);
        if (t !== null)
            return t;
    }
    return (r.occurredAt ?? r.createdAt).getTime();
}
const tripKey = (r) => `${r.serviceDate}|${r.tripId}`;
/**
 * Позначки доби → живий стан. Рейс зсуває остання вздовж лінії (найпізніший час за розкладом) позначка «Автобус тут»
 * зі статусом `trip`; попередження — остання «не було», якщо після неї на ту саму чи пізнішу зупинку рейсу немає
 * «Автобус тут». Позначки, старші за `ttlMin`, не беруться.
 */
function liveFromReports(rows, now, opts) {
    const base = opts.estimate ?? config_1.DEFAULT_ESTIMATE;
    // позначка «раніше» пройшла вікно привʼязки (до earlyMaxMin) — межа оцінки не має її зрізати
    const est = { ...base, delayMinSec: Math.min(base.delayMinSec, -config_1.DEFAULT_BIND.earlyMaxMin * 60) };
    const fresh = rows.filter((r) => r.liveStatus === 'trip' && now.getTime() - reportAt(r) <= opts.ttlMin * 60000 && reportAt(r) <= now.getTime() + 5 * 60000);
    const arrivedBy = new Map();
    const missedBy = new Map();
    const later = (a, b) => {
        const d = (0, kyiv_time_1.hhmmToMins)(a.scheduledTime) - (0, kyiv_time_1.hhmmToMins)(b.scheduledTime);
        return d !== 0 ? d > 0 : reportAt(a) > reportAt(b) || (reportAt(a) === reportAt(b) && a.id > b.id);
    };
    for (const r of fresh) {
        const map = r.kind === 'arrived' ? arrivedBy : r.kind === 'missed' ? missedBy : null;
        if (!map)
            continue;
        if (r.kind === 'arrived' && r.delayMin === null)
            continue;
        const cur = map.get(tripKey(r));
        if (!cur || later(r, cur))
            map.set(tripKey(r), r);
    }
    const trips = opts.delay
        ? [...arrivedBy.values()].map((r) => ({
            serviceDate: r.serviceDate,
            tripId: r.tripId,
            routeId: r.routeId,
            delaySec: (0, estimate_1.clampDelaySec)((r.delayMin ?? 0) * 60, est),
            lastStopId: r.stopId,
            lastStopScheduled: r.scheduledTime,
            lastStopAt: new Date(reportAt(r)).toISOString(),
            lastSeenAt: new Date(reportAt(r)).toISOString(),
            source: 'report',
        }))
        : [];
    const warnings = opts.missed
        ? [...missedBy.values()]
            .filter((m) => {
            const a = arrivedBy.get(tripKey(m));
            return !a || (0, kyiv_time_1.hhmmToMins)(a.scheduledTime) < (0, kyiv_time_1.hhmmToMins)(m.scheduledTime);
        })
            .map((m) => ({
            serviceDate: m.serviceDate,
            tripId: m.tripId,
            routeId: m.routeId,
            stopId: m.stopId,
            scheduledTime: m.scheduledTime,
            at: new Date(reportAt(m)).toISOString(),
            waitedMin: m.waitedMin,
            source: 'report',
        }))
        : [];
    const byTrip = (a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
    return { trips: trips.sort(byTrip), warnings: warnings.sort(byTrip) };
}
/** Доби розкладу, рейси яких ще можуть їхати зараз: сьогодні, а до 04:00 — ще й учора */
function liveServiceDates(now) {
    const { date, mins } = (0, kyiv_time_1.kyivClock)(now);
    return mins < 4 * 60 ? [(0, kyiv_time_1.shiftDate)(date, -1), date] : [date];
}
/** Живий стан міста з позначок (вимкнено обидва — нічого не читаємо) */
async function transportLive(prisma, cityCode, now, opts) {
    const empty = { asOf: now.toISOString(), trips: [], warnings: [], extra: [], ridesOpen: false };
    if (!opts.delay && !opts.missed)
        return empty;
    const rows = await prisma.transportArrivalReport.findMany({
        where: { cityCode, serviceDate: { in: liveServiceDates(now) }, liveStatus: 'trip' },
        select: {
            id: true,
            kind: true,
            routeId: true,
            tripId: true,
            stopId: true,
            serviceDate: true,
            scheduledTime: true,
            actualTime: true,
            delayMin: true,
            waitedMin: true,
            liveStatus: true,
            occurredAt: true,
            createdAt: true,
        },
    });
    return { ...empty, ...liveFromReports(rows, now, opts) };
}
