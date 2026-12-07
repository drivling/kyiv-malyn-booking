"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rideVehicleId = exports.FINALIZING_STALE_MS = void 0;
exports.createRides = createRides;
exports.rideAdminRow = rideAdminRow;
/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): поїздки в базі — старт, пакети точок, перерахунок,
 * завершення й сторож. Таблиці `TransportRide`, `TransportRideFix`, точки пасажира в `TransportVehiclePosition`
 * (`source: 'rider'`). Кожен запит обмежений містом (`cityCode`).
 *
 * **Без стану в памʼяті.** Пакет точок дописується в сирі точки (повтор за `(rideId, deviceAt)` пропускається),
 * після чого стан поїздки рахується цілком з усіх її точок (`session.ts` → `track.ts`) і пишеться умовним записом
 * за `version`. Хто програв (інший контейнер під час деплою, повтор запиту) — читає наново й рахує ще раз, тож
 * запис ніколи не затирає новіший стан старішим, а порядок і повтори пакетів результату не міняють.
 *
 * **Завершення** — із захопленням і повторюване: `active` → `finalizing` тим самим умовним записом (разом із
 * замороженим підсумком і прорідженим треком) → точки пасажира в `TransportVehiclePosition` (повтор пропускається)
 * → `ended` → видалення сирих точок. Що б не впало посередині, сторож (`watch`) доробить із того самого рядка.
 * Після захоплення поїздка не міняється: пізній пакет отримує підсумок і нічого не пише. Подія в базі людей і
 * слот нагороди стануть між точками й `ended` у фазі 4.
 *
 * Сирі точки живуть лише під час поїздки. У базі лишається проріджений трек від посадки до місця, куди доїхали
 * транспортом, — дорога до зупинки й від неї не зберігається (так рахує `matchRide`).
 */
const crypto_1 = require("crypto");
const client_1 = require("@prisma/client");
const local_transport_1 = require("../local-transport");
const require_admin_1 = require("../middleware/require-admin");
const site_domains_1 = require("../site-domains");
const plan_1 = require("./plan");
const session_1 = require("./session");
/** скільки разів перерахунок читає поїздку наново, коли його запис випередили */
const RECOMPUTE_TRIES = 4;
/** завершення, захоплене давніше за це й не дороблене, доробляє сторож, мс */
exports.FINALIZING_STALE_MS = 2 * 60000;
/** чищення старих точок пасажирів — не частіше за це, мс */
const RETENTION_EVERY_MS = 60 * 60000;
const isUniqueViolation = (e) => e?.code === 'P2002';
const json = (v) => v;
const transportCities = () => Object.values(site_domains_1.SITES).filter((s) => s.transport).map((s) => s.cityCode);
/** Номер, під яким точки поїздки лежать серед точок автобусів */
const rideVehicleId = (rideId) => `ride:${rideId}`;
exports.rideVehicleId = rideVehicleId;
function createRides(deps) {
    const { prisma, settings } = deps;
    const loadDataset = deps.loadDataset ?? ((cityCode) => (0, local_transport_1.loadTransportDataset)(prisma, cityCode));
    const newSecret = deps.newSecret ?? (() => (0, crypto_1.randomBytes)(16).toString('hex'));
    const retentionMs = (deps.retentionDays ?? 30) * 86400000;
    const cities = deps.cities ?? transportCities;
    let retentionAt = 0;
    const findRide = (cityCode, id) => prisma.transportRide.findFirst({ where: { cityCode, id } });
    /** Поїздка за номером і секретом; інша — null (відповідь 404, не кажучи, чого саме бракує) */
    async function authorize(cityCode, key) {
        const row = await findRide(cityCode, key.rideId);
        return row && (0, require_admin_1.safeEqual)(key.secret, row.secret) ? row : null;
    }
    async function loadFixes(cityCode, rideId, cfg) {
        return prisma.transportRideFix.findMany({
            where: { cityCode, rideId },
            orderBy: { deviceAt: 'asc' },
            take: cfg.session.maxFixes + session_1.RIDE_BATCH_MAX,
            select: { deviceAt: true, lat: true, lng: true, accuracy: true, sentAt: true, receivedAt: true },
        });
    }
    /** Дописати пакет у сирі точки; повтор точки (той самий час телефона) пропускається. Повертає, скільки записано */
    async function insertFixes(ride, batch, receivedAt, cfg) {
        const room = cfg.session.maxFixes - ride.fixCount;
        if (!batch.fixes.length || room <= 0)
            return 0;
        const { count } = await prisma.transportRideFix.createMany({
            data: batch.fixes.slice(0, room).map((f) => ({
                cityCode: ride.cityCode,
                rideId: ride.id,
                deviceAt: new Date(f.deviceAt),
                lat: f.lat,
                lng: f.lng,
                accuracy: f.accuracy,
                sentAt: batch.sentAt === null ? null : new Date(batch.sentAt),
                receivedAt,
            })),
            skipDuplicates: true,
        });
        return count;
    }
    /** Попросити завершити: мить і (для рішень сервера) причина; пишеться один раз — перший, хто попросив */
    async function requestEnd(ride, at, cause) {
        await prisma.transportRide.updateMany({
            where: { cityCode: ride.cityCode, id: ride.id, status: 'active', endRequestedAt: null },
            data: { endRequestedAt: at, ...(cause ? { endReason: cause } : {}) },
        });
    }
    /** Сирі точки поїздки геть (поїздку завершено) */
    async function purgeRaw(cityCode, rideId, now) {
        const { count } = await prisma.transportRideFix.deleteMany({ where: { cityCode, rideId } });
        await prisma.transportRide.updateMany({ where: { cityCode, id: rideId, rawPurgedAt: null }, data: { rawPurgedAt: now } });
        return count;
    }
    /**
     * Захопити завершення: поїздка стає `finalizing` разом із замороженим підсумком і треком. false — запис
     * випередили (інший контейнер уже дописав стан або сам завершив) — той, хто викликав, читає наново.
     */
    async function claimFinalizing(row, match, summary, fixCount, now) {
        const endedAt = new Date(match.endedAt ?? row.endRequestedAt?.getTime() ?? now.getTime());
        const { count } = await prisma.transportRide.updateMany({
            where: { cityCode: row.cityCode, id: row.id, status: 'active', version: row.version },
            data: {
                status: 'finalizing',
                finalizingAt: now,
                phase: 'ended',
                endReason: (0, session_1.finalReason)(match.endReason, row.endReason),
                endedAt,
                stopsCounted: match.stopsCounted,
                summary: json(summary),
                track: json((0, session_1.compactTrack)(match.track)),
                fixCount,
                version: row.version + 1,
            },
        });
        return count > 0;
    }
    /**
     * Доробити захоплене завершення; кожен крок можна повторити. Викликає той, хто захопив, а якщо він упав —
     * сторож. Завершену поїздку лише звільняє від сирих точок, що могли дописатися в останню мить.
     */
    async function finishFinalizing(cityCode, id, now) {
        const row = await findRide(cityCode, id);
        if (!row || row.status === 'active')
            return row;
        if (row.status === 'finalizing') {
            const track = Array.isArray(row.track) ? row.track : [];
            if (track.length) {
                await prisma.transportVehiclePosition.createMany({
                    data: track.map(([t, lat, lng, speed, accuracy]) => ({
                        cityCode,
                        vehicleId: (0, exports.rideVehicleId)(id),
                        plate: '',
                        routeNo: row.routeNo,
                        at: new Date(t),
                        lat,
                        lng,
                        speed,
                        satellites: null,
                        source: 'rider',
                        rideId: id,
                        accuracy,
                    })),
                    skipDuplicates: true,
                });
            }
            // фаза 4: подія в базі людей і слот нагороди — тут, перед `ended` (обидва з ключем, що не дає повтору)
            await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'finalizing' }, data: { status: 'ended', track: client_1.Prisma.DbNull } });
        }
        await purgeRaw(cityCode, id, now);
        return findRide(cityCode, id);
    }
    /**
     * Перерахувати поїздку з усіх її точок і записати стан; якщо розбір каже «кінець» — завершити. `batchAt` — мить
     * пакета, що щойно прийшов; `flushing` — у ньому були точки (`ComputeRideOptions.flushing`). Повертає рядок після
     * запису (або чужого запису, якщо нас випередили).
     */
    async function recompute(cityCode, id, now, batch = {}) {
        for (let attempt = 0; attempt < RECOMPUTE_TRIES; attempt++) {
            const row = await findRide(cityCode, id);
            if (!row || row.status !== 'active')
                return row;
            const cfg = await settings.get();
            if (!row.endRequestedAt && now.getTime() - row.startedAt.getTime() >= cfg.session.maxRideSec * 1000) {
                await requestEnd(row, now, 'expired');
                continue;
            }
            const rows = await loadFixes(cityCode, id, cfg);
            const { match, summary } = (0, session_1.computeRide)(row.plan, rows, {
                boardStopId: row.boardStopId,
                now: now.getTime(),
                startedAt: row.startedAt.getTime(),
                endedAt: row.endRequestedAt ? row.endRequestedAt.getTime() : null,
                flushing: batch.flushing,
                cfg,
            });
            if (match.phase === 'ended') {
                if (await claimFinalizing(row, match, summary, rows.length, now))
                    return finishFinalizing(cityCode, id, now);
                continue;
            }
            const data = {
                phase: match.phase,
                stopsCounted: match.stopsCounted,
                summary: json(summary),
                fixCount: rows.length,
                version: row.version + 1,
                // пакети двох контейнерів можуть записатись не в тому порядку, в якому прийшли: час останнього не йде назад
                ...(batch.batchAt ? { lastBatchAt: row.lastBatchAt && row.lastBatchAt > batch.batchAt ? row.lastBatchAt : batch.batchAt } : {}),
            };
            const { count } = await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'active', version: row.version }, data });
            if (count)
                return { ...row, ...data, summary: summary };
        }
        return findRide(cityCode, id);
    }
    /** Одна активна поїздка на людину й на браузер: давніші за цю завершуються (`replaced`) */
    async function supersede(ride, now) {
        const where = { cityCode: ride.cityCode, status: 'active' };
        const select = { id: true };
        const same = await prisma.transportRide.findMany({ where: { ...where, clientId: ride.clientId }, select });
        const person = ride.personId == null ? [] : await prisma.transportRide.findMany({ where: { ...where, personId: ride.personId }, select });
        const older = [...new Set([...same, ...person].map((r) => r.id))].filter((id) => id < ride.id);
        for (const id of older) {
            await requestEnd({ cityCode: ride.cityCode, id }, now, 'replaced');
            await recompute(ride.cityCode, id, now);
        }
    }
    /**
     * Почати поїздку. Ідемпотентно за `(місто, браузер, clientRideId)`: повтор запиту повертає ту саму поїздку з тим
     * самим секретом. `route` — маршруту немає або в нього немає лінії з координатами.
     */
    async function start(args, now) {
        const where = { cityCode: args.cityCode, clientId: args.clientId, clientRideId: args.clientRideId };
        const known = await prisma.transportRide.findFirst({ where });
        if (known)
            return { ride: known, created: false };
        const dataset = await loadDataset(args.cityCode);
        const route = dataset.routes.find((r) => r.id === args.routeId);
        const plan = route ? (0, plan_1.buildRidePlan)(dataset, { routeId: route.id, at: now, pickedTripId: args.tripId }) : null;
        if (!route || !plan)
            return { error: 'route' };
        const boardStopId = args.stopId && plan.chains.some((c) => c.ids.some((id, i) => id === args.stopId && !c.technical[i])) ? args.stopId : null;
        let ride;
        try {
            ride = await prisma.transportRide.create({
                data: {
                    ...where,
                    personId: args.personId,
                    secret: newSecret(),
                    routeId: route.id,
                    routeNo: route.shortName?.trim() || route.id,
                    pickedTripId: plan.picked?.tripId ?? null,
                    boardStopId,
                    datasetRevision: plan.revision,
                    plan: json(plan),
                    consentVersion: session_1.RIDE_CONSENT_VERSION,
                    startedAt: now,
                },
            });
        }
        catch (e) {
            // той самий старт двічі одночасно: другий бере рядок першого
            if (!isUniqueViolation(e))
                throw e;
            const again = await prisma.transportRide.findFirst({ where });
            if (!again)
                throw e;
            return { ride: again, created: false };
        }
        await supersede(ride, now);
        return { ride, created: true };
    }
    /** Пакет точок. null — немає такої поїздки з таким секретом. Завершена поїздка: підсумок, нічого не пишеться */
    async function addPoints(cityCode, key, batch, now) {
        const ride = await authorize(cityCode, key);
        if (!ride || ride.status !== 'active')
            return ride;
        const cfg = await settings.get();
        const inserted = await insertFixes(ride, batch, now, cfg);
        // місце для точок скінчилось: далі поїздку не видно, тож вона завершується тут, із тим, що вже зараховано
        if (batch.fixes.length && ride.fixCount + inserted >= cfg.session.maxFixes)
            await requestEnd(ride, now, 'expired');
        const after = await recompute(cityCode, ride.id, now, { batchAt: now, flushing: batch.fixes.length > 0 });
        // поїздку завершили, поки пакет писався: його точки вже нікому не потрібні
        if (inserted && after?.status === 'ended')
            await purgeRaw(cityCode, ride.id, now);
        return after;
    }
    /**
     * «Завершити поїздку»: `pressedAt` — мить натискання за годинником сервера; разом можна надіслати останні точки.
     * Повтор і запит після завершення повертають той самий підсумок.
     */
    async function end(cityCode, key, pressedAt, batch, now) {
        const ride = await authorize(cityCode, key);
        if (!ride || ride.status !== 'active')
            return ride;
        const inserted = batch ? await insertFixes(ride, batch, now, await settings.get()) : 0;
        const at = Math.min(now.getTime(), Math.max(pressedAt, ride.startedAt.getTime()));
        await requestEnd(ride, new Date(at), null);
        const after = await recompute(cityCode, ride.id, now, inserted ? { batchAt: now } : {});
        if (inserted && after?.status === 'ended')
            await purgeRaw(cityCode, ride.id, now);
        return after;
    }
    /**
     * Сторож (щохвилини, `index.ts`): доробляє застряглі завершення; перераховує поїздки, від яких давно немає
     * пакетів (тиша, «так і не сів») або які задовгі; лишає людині й браузеру одну активну поїздку; прибирає сирі
     * точки поїздок, що вже не тривають, і точки пасажирів, старші за термін зберігання.
     */
    async function watch(now) {
        const cfg = await settings.get();
        const result = { recomputed: 0, ended: 0, finished: 0, purgedFixes: 0, expiredPositions: 0 };
        const quietMs = (cfg.match.silentSec + cfg.session.lateBatchSec) * 1000;
        const sweepRetention = now.getTime() - retentionAt >= RETENTION_EVERY_MS;
        for (const cityCode of cities()) {
            const open = await prisma.transportRide.findMany({
                where: { cityCode, status: { in: ['active', 'finalizing'] } },
                orderBy: { id: 'asc' },
                select: { id: true, status: true, clientId: true, personId: true, startedAt: true, lastBatchAt: true, finalizingAt: true },
            });
            for (const ride of open) {
                if (ride.status !== 'finalizing')
                    continue;
                if (now.getTime() - (ride.finalizingAt ?? ride.startedAt).getTime() < exports.FINALIZING_STALE_MS)
                    continue;
                await finishFinalizing(cityCode, ride.id, now);
                result.finished += 1;
            }
            const active = open.filter((r) => r.status === 'active');
            // новіша поїздка тієї самої людини чи браузера — давніша зайва
            const newest = new Map();
            for (const ride of active) {
                newest.set(`c:${ride.clientId}`, ride.id);
                if (ride.personId != null)
                    newest.set(`p:${ride.personId}`, ride.id);
            }
            for (const ride of active) {
                const replaced = newest.get(`c:${ride.clientId}`) !== ride.id || (ride.personId != null && newest.get(`p:${ride.personId}`) !== ride.id);
                const quiet = now.getTime() - (ride.lastBatchAt ?? ride.startedAt).getTime() >= quietMs;
                const tooLong = now.getTime() - ride.startedAt.getTime() >= cfg.session.maxRideSec * 1000;
                if (!replaced && !quiet && !tooLong)
                    continue;
                if (replaced)
                    await requestEnd({ cityCode, id: ride.id }, now, 'replaced');
                const after = await recompute(cityCode, ride.id, now);
                result.recomputed += 1;
                if (after && after.status !== 'active')
                    result.ended += 1;
            }
            // сирі точки є лише в поїздок, що тривають: решта — слід пакета, який дописався після завершення
            const withRaw = await prisma.transportRideFix.groupBy({ by: ['rideId'], where: { cityCode }, _count: { _all: true } });
            if (withRaw.length) {
                const live = new Set((await prisma.transportRide.findMany({ where: { cityCode, status: { in: ['active', 'finalizing'] } }, select: { id: true } })).map((r) => r.id));
                for (const group of withRaw)
                    if (!live.has(group.rideId))
                        result.purgedFixes += await purgeRaw(cityCode, group.rideId, now);
            }
            if (sweepRetention) {
                const gone = await prisma.transportVehiclePosition.deleteMany({ where: { cityCode, source: 'rider', at: { lt: new Date(now.getTime() - retentionMs) } } });
                result.expiredPositions += gone.count;
            }
        }
        if (sweepRetention)
            retentionAt = now.getTime();
        return result;
    }
    /** Адмінка: останні поїздки міста, без плану, треку й секрету */
    async function list(cityCode, opts = {}) {
        const rows = await prisma.transportRide.findMany({
            where: { cityCode, ...(opts.status ? { status: opts.status } : {}) },
            orderBy: { id: 'desc' },
            take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
            select: RIDE_ADMIN_SELECT,
        });
        return rows.map(rideAdminRow);
    }
    /**
     * Адмінка: одна поїздка з планом (лінії, якими рахував розбір) і треком. Трек завершеної — її точки серед точок
     * автобусів (поки не минув термін зберігання); активної — рахується із сирих точок і нікуди не пишеться.
     */
    async function detail(cityCode, id, now) {
        const row = await findRide(cityCode, id);
        if (!row)
            return null;
        let track;
        if (row.status === 'active') {
            const cfg = await settings.get();
            const { match } = (0, session_1.computeRide)(row.plan, await loadFixes(cityCode, id, cfg), {
                boardStopId: row.boardStopId,
                now: now.getTime(),
                startedAt: row.startedAt.getTime(),
                endedAt: row.endRequestedAt ? row.endRequestedAt.getTime() : null,
                cfg,
            });
            track = match.track.map((p) => ({ at: new Date(p.t).toISOString(), lat: p.lat, lng: p.lng, speed: p.speedKmh, accuracy: p.accuracy }));
        }
        else {
            const points = await prisma.transportVehiclePosition.findMany({
                where: { cityCode, rideId: id, source: 'rider' },
                orderBy: { at: 'asc' },
                select: { at: true, lat: true, lng: true, speed: true, accuracy: true },
            });
            track = points.map((p) => ({ at: p.at.toISOString(), lat: p.lat, lng: p.lng, speed: p.speed, accuracy: p.accuracy }));
        }
        return { ride: rideAdminRow(row), summary: row.summary, plan: row.plan, track };
    }
    return { start, addPoints, end, recompute, watch, list, detail, finishFinalizing };
}
const RIDE_ADMIN_SELECT = {
    cityCode: true,
    id: true,
    clientId: true,
    personId: true,
    routeId: true,
    routeNo: true,
    pickedTripId: true,
    boardStopId: true,
    datasetRevision: true,
    consentVersion: true,
    status: true,
    phase: true,
    endReason: true,
    startedAt: true,
    lastBatchAt: true,
    endRequestedAt: true,
    endedAt: true,
    rawPurgedAt: true,
    fixCount: true,
    stopsCounted: true,
    summary: true,
};
/** Рядок поїздки для адмінки: підсумок коротко — звідки й куди, до якого рейсу привʼязано */
function rideAdminRow(row) {
    const summary = (row.summary && typeof row.summary === 'object' && !Array.isArray(row.summary) ? row.summary : null);
    const iso = (d) => (d ? d.toISOString() : null);
    return {
        cityCode: row.cityCode,
        id: row.id,
        clientId: row.clientId,
        personId: row.personId,
        routeId: row.routeId,
        routeNo: row.routeNo,
        pickedTripId: row.pickedTripId,
        boardStopId: row.boardStopId,
        datasetRevision: row.datasetRevision,
        consentVersion: row.consentVersion,
        status: row.status,
        phase: row.phase,
        endReason: row.endReason,
        startedAt: row.startedAt.toISOString(),
        lastBatchAt: iso(row.lastBatchAt),
        endRequestedAt: iso(row.endRequestedAt),
        endedAt: iso(row.endedAt),
        rawPurgedAt: iso(row.rawPurgedAt),
        fixCount: row.fixCount,
        stopsCounted: row.stopsCounted,
        fromStopId: summary?.boarding?.stopId ?? null,
        toStopId: summary?.lastStopId ?? null,
        legs: (summary?.legs ?? []).map((leg) => ({
            key: leg.key,
            direction: leg.direction,
            variantId: leg.variantId,
            startAt: new Date(leg.startAt).toISOString(),
            endAt: new Date(leg.endAt).toISOString(),
            stops: leg.passes.filter((p) => p.counted).length,
            binding: leg.binding.status,
            tripId: leg.binding.trip?.tripId ?? null,
            serviceDate: leg.binding.trip?.serviceDate ?? null,
            lateMin: leg.binding.lateMin,
        })),
    };
}
