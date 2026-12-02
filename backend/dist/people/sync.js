"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PEOPLE_SYNC_TABLES = exports.SETTLE_MS = void 0;
exports.scanEvent = scanEvent;
exports.returnEvent = returnEvent;
exports.adEvent = adEvent;
exports.arrivalEvent = arrivalEvent;
exports.syncPeopleFromSite = syncPeopleFromSite;
const store_1 = require("./store");
const BATCH = 1000;
/** Рядок молодший за стільки мс ще може мати «сусіда» з меншим id, що не закомітився, — курсор за нього не йде */
exports.SETTLE_MS = 30000;
const web = (clientId) => ({ source: 'web', externalId: clientId });
const stop = (stopId) => (stopId ? { placeType: 'stop', placeId: stopId } : {});
function scanEvent(r) {
    if (!r.clientId)
        return null;
    return {
        identity: web(r.clientId),
        source: 'web',
        kind: 'sticker_scan',
        externalEventId: `sticker_scan:${r.id}`,
        occurredAt: r.createdAt,
        cityCode: r.cityCode,
        ...stop(r.stopId),
        detail: { side: r.side },
    };
}
function returnEvent(r) {
    if (!r.clientId)
        return null;
    return {
        identity: web(r.clientId),
        source: 'web',
        kind: 'sticker_return',
        externalEventId: `sticker_return:${r.id}`,
        occurredAt: r.createdAt,
        cityCode: r.cityCode,
        ...stop(r.stopId),
        detail: { side: r.side, via: r.via, page: r.page },
    };
}
/** Реклама: ad_shown / ad_started / ad_completed / ad_page / ad_punched; placement sticker — тизер перед табло */
function adEvent(r) {
    if (!r.clientId)
        return null;
    return {
        identity: web(r.clientId),
        source: 'web',
        kind: `ad_${r.event}`,
        externalEventId: `ad:${r.id}`,
        occurredAt: r.createdAt,
        cityCode: r.cityCode,
        ...stop(r.stopId),
        detail: { placement: r.placement, viewId: r.viewId, video: r.video, access: r.access, device: r.device },
    };
}
function arrivalEvent(r) {
    if (!r.clientId)
        return null;
    return {
        identity: web(r.clientId),
        source: 'web',
        kind: 'arrival_report',
        externalEventId: `arrival:${r.id}`,
        occurredAt: r.createdAt,
        cityCode: r.cityCode,
        ...stop(r.stopId),
        detail: { report: r.kind, routeId: r.routeId, direction: r.direction, scheduledTime: r.scheduledTime, delayMin: r.delayMin, from: r.source },
    };
}
const after = (afterId) => ({ where: { id: { gt: afterId }, clientId: { not: null } }, orderBy: { id: 'asc' }, take: BATCH });
exports.PEOPLE_SYNC_TABLES = [
    { name: 'sticker_scan', fetch: (p, a) => p.stickerScan.findMany(after(a)), toEvent: scanEvent },
    {
        name: 'sticker_return',
        fetch: (p, a) => p.stickerReturn.findMany({ where: { id: { gt: a } }, orderBy: { id: 'asc' }, take: BATCH }),
        toEvent: returnEvent,
    },
    { name: 'ad_event', fetch: (p, a) => p.adEvent.findMany(after(a)), toEvent: adEvent },
    { name: 'arrival_report', fetch: (p, a) => p.transportArrivalReport.findMany(after(a)), toEvent: arrivalEvent },
];
/**
 * Один тік: кожна таблиця — до `maxBatches` пачок від свого курсора. Повертає, скільки подій записано по таблицях.
 * Курсор рухається лише після запису пачки, тож збій посередині повторить пачку (повтори відсіює externalEventId).
 * Serial-id видаються до коміту: рядок із меншим id може зʼявитися пізніше за рядок із більшим. Тому пачка
 * обрізається на першому рядку молодшому за `settleMs` (за замовч. SETTLE_MS) — курсор не перестрибує нестиглі.
 */
async function syncPeopleFromSite(prisma, opts = {}) {
    const maxBatches = opts.maxBatches ?? 20;
    const settleMs = opts.settleMs ?? exports.SETTLE_MS;
    const result = {};
    for (const table of opts.tables ?? exports.PEOPLE_SYNC_TABLES) {
        const cursor = await prisma.peopleSyncCursor.findUnique({ where: { name: table.name } });
        let lastId = cursor?.lastId ?? 0;
        let written = 0;
        for (let i = 0; i < maxBatches; i++) {
            const fetched = await table.fetch(prisma, lastId);
            const cutoff = new Date(Date.now() - settleMs);
            const unsettled = fetched.findIndex((r) => r.createdAt > cutoff);
            const rows = unsettled < 0 ? fetched : fetched.slice(0, unsettled);
            if (!rows.length)
                break;
            const events = rows.map(table.toEvent).filter((e) => e !== null);
            written += (await (0, store_1.recordPeopleEvents)(prisma, events)).inserted;
            lastId = rows[rows.length - 1].id;
            await prisma.peopleSyncCursor.upsert({ where: { name: table.name }, create: { name: table.name, lastId }, update: { lastId } });
            if (rows.length < fetched.length || fetched.length < BATCH)
                break;
        }
        result[table.name] = written;
    }
    return result;
}
