"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultLvivGtfsSyncDeps = void 0;
exports.fetchGtfsZip = fetchGtfsZip;
exports.createLvivGtfsSync = createLvivGtfsSync;
const local_transport_1 = require("./local-transport");
const lviv_gtfs_1 = require("./lviv-gtfs");
const transport_revisions_1 = require("./transport-revisions");
const zip_1 = require("./zip");
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function fetchGtfsZip(url, conditional) {
    const headers = { 'User-Agent': 'malin.kiev.ua transport sync' };
    if (conditional.etag)
        headers['If-None-Match'] = conditional.etag;
    if (conditional.lastModified)
        headers['If-Modified-Since'] = conditional.lastModified;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
    if (res.status === 304)
        return { status: 304 };
    if (!res.ok)
        throw new Error(`HTTP ${res.status}`);
    return { status: 200, body: Buffer.from(await res.arrayBuffer()), etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}
const defaultLvivGtfsSyncDeps = (notify) => ({
    fetchZip: fetchGtfsZip,
    notify,
    now: () => new Date(),
    url: process.env.LVIV_GTFS_URL || lviv_gtfs_1.LVIV_GTFS_URL,
});
exports.defaultLvivGtfsSyncDeps = defaultLvivGtfsSyncDeps;
async function storedGtfsMeta(prisma) {
    const row = await prisma.transportMeta.findUnique({ where: { cityCode: lviv_gtfs_1.LVIV_CITY } });
    const gtfs = row?.payload?.gtfs;
    return gtfs && typeof gtfs === 'object' ? gtfs : {};
}
/**
 * Один прохід. `force` — завантажити без умовного запиту й записати, навіть коли відбиток той самий;
 * `dryRun` — усе, крім запису в базу.
 */
function createLvivGtfsSync(prisma, deps) {
    // Те, що вже бачили в цьому процесі: умовний запит наступного разу, навіть коли розклад не змінився й base не писали
    let seen = null;
    let alertedInvalid = false;
    const alertInvalid = async (text) => {
        if (alertedInvalid)
            return;
        alertedInvalid = true;
        await deps.notify(`⚠️ <b>Львів · GTFS</b>: архів не взято — ${escapeHtml(text)}. У базі лишився попередній розклад.`).catch(() => false);
    };
    return async function run(opts = {}) {
        try {
            const stored = await storedGtfsMeta(prisma);
            const conditional = opts.force ? {} : seen ?? { etag: stored.etag ?? null, lastModified: stored.lastModified ?? null };
            const got = await deps.fetchZip(deps.url, conditional);
            if (got.status === 304)
                return { status: 'not-modified' };
            let result;
            try {
                result = (0, lviv_gtfs_1.buildLvivDataset)((0, lviv_gtfs_1.gtfsFilesFromZip)((0, zip_1.readZip)(got.body)), { sourceUrl: deps.url });
            }
            catch (e) {
                const error = e instanceof Error ? e.message : String(e);
                await alertInvalid(`не читається (${error})`);
                return { status: 'invalid', error };
            }
            const { errors } = (0, local_transport_1.validateTransportDataset)(JSON.parse(JSON.stringify(result.dataset)));
            if (errors.length || result.stats.routes < (deps.minRoutes ?? lviv_gtfs_1.LVIV_MIN_ROUTES)) {
                const error = errors.length ? `${errors.length} помилок валідації, перша: ${errors[0]}` : `лише ${result.stats.routes} маршрутів`;
                await alertInvalid(error);
                return { status: 'invalid', error, stats: result.stats, feedVersion: result.feed.version };
            }
            alertedInvalid = false;
            const base = { feedVersion: result.feed.version, fingerprint: result.fingerprint, stats: result.stats };
            seen = { etag: got.etag, lastModified: got.lastModified };
            if (!opts.force && stored.fingerprint === result.fingerprint)
                return { status: 'unchanged', ...base };
            if (opts.dryRun)
                return { status: 'dry-run', ...base };
            const gtfsMeta = (result.dataset.meta.gtfs ?? {});
            result.dataset.meta = {
                ...result.dataset.meta,
                gtfs: { ...gtfsMeta, etag: got.etag, lastModified: got.lastModified, appliedAt: deps.now().toISOString() },
            };
            const previous = await (0, transport_revisions_1.snapshotTransportDataset)(prisma, lviv_gtfs_1.LVIV_CITY);
            await (0, local_transport_1.replaceTransportDataset)(prisma, result.dataset, lviv_gtfs_1.LVIV_CITY);
            const revision = await (0, transport_revisions_1.recordTransportRevision)(prisma, { source: 'gtfs', previous, cityCode: lviv_gtfs_1.LVIV_CITY });
            const summary = revision?.summary ?? '';
            const s = result.stats;
            await deps
                .notify(`🚌 <b>Львів · розклад оновлено з GTFS</b> (версія ${escapeHtml(result.feed.version || '—')}): маршрутів ${s.routes}, ` +
                `зупинок ${s.stops}, рейсів ${s.trips}.${summary ? `\n${escapeHtml(summary)}` : ''}`)
                .catch(() => false);
            return { status: 'updated', ...base, summary };
        }
        catch (e) {
            return { status: 'error', error: e instanceof Error ? e.message : String(e) };
        }
    };
}
