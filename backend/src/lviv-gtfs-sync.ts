/**
 * Автооновлення міського транспорту Львова з GTFS власника (Docs/lviv-transport-2026-12.md).
 *
 * Раз на LVIV_GTFS_INTERVAL_MIN (типово 360 хв) — умовний GET архіву (If-None-Match / If-Modified-Since); 304 — нічого.
 * Новий архів → buildLvivDataset → валідатор PUT → порівняння відбитка з meta.gtfs.fingerprint у базі. Розклад той самий
 * (фід перезбирають щоночі зі зсунутими датами) — у базу не пишемо. Інакше: знімок → replaceTransportDataset →
 * журнал ревізій (source 'gtfs') → одне повідомлення в адмін-чат. GTFS — джерело правди: ручні правки датасету Львова в
 * адмінці перезапишуться наступним зміненим фідом.
 *
 * Зламаний архів (не читається, не проходить валідацію, менше LVIV_MIN_ROUTES маршрутів) у базу не потрапляє; адмін-чат
 * чує про це один раз, доки сервер не перезапуститься або архів не стане знову добрим.
 */
import type { PrismaClient } from '@prisma/client';
import { replaceTransportDataset, validateTransportDataset } from './local-transport';
import { LVIV_CITY, LVIV_GTFS_URL, LVIV_MIN_ROUTES, buildLvivDataset, gtfsFilesFromZip, type LvivGtfsStats } from './lviv-gtfs';
import { recordTransportRevision, snapshotTransportDataset } from './transport-revisions';
import { readZip } from './zip';

export type GtfsFetchResult = { status: 304 } | { status: 200; body: Buffer; etag: string | null; lastModified: string | null };

export interface LvivGtfsSyncDeps {
  fetchZip: (url: string, conditional: { etag?: string | null; lastModified?: string | null }) => Promise<GtfsFetchResult>;
  /** HTML у адмін-чат; false — не надіслано */
  notify: (html: string) => Promise<boolean>;
  now: () => Date;
  url: string;
  /** Менше маршрутів — архів вважаємо зламаним (типово LVIV_MIN_ROUTES; тести ставлять менше) */
  minRoutes?: number;
}

export type LvivGtfsSyncStatus = 'not-modified' | 'unchanged' | 'updated' | 'dry-run' | 'invalid' | 'error';

export interface LvivGtfsSyncResult {
  status: LvivGtfsSyncStatus;
  feedVersion?: string;
  fingerprint?: string;
  stats?: LvivGtfsStats;
  /** Що змінилось (журнал ревізій), лише для 'updated' */
  summary?: string;
  error?: string;
}

/** Стан фіду в meta датасету міста (пише buildLvivDataset; etag / lastModified / appliedAt додає синхронізація) */
interface StoredGtfsMeta {
  fingerprint?: string;
  etag?: string | null;
  lastModified?: string | null;
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function fetchGtfsZip(url: string, conditional: { etag?: string | null; lastModified?: string | null }): Promise<GtfsFetchResult> {
  const headers: Record<string, string> = { 'User-Agent': 'malin.kiev.ua transport sync' };
  if (conditional.etag) headers['If-None-Match'] = conditional.etag;
  if (conditional.lastModified) headers['If-Modified-Since'] = conditional.lastModified;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (res.status === 304) return { status: 304 };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { status: 200, body: Buffer.from(await res.arrayBuffer()), etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') };
}

export const defaultLvivGtfsSyncDeps = (notify: LvivGtfsSyncDeps['notify']): LvivGtfsSyncDeps => ({
  fetchZip: fetchGtfsZip,
  notify,
  now: () => new Date(),
  url: process.env.LVIV_GTFS_URL || LVIV_GTFS_URL,
});

async function storedGtfsMeta(prisma: PrismaClient): Promise<StoredGtfsMeta> {
  const row = await prisma.transportMeta.findUnique({ where: { cityCode: LVIV_CITY } });
  const gtfs = (row?.payload as { gtfs?: StoredGtfsMeta } | null)?.gtfs;
  return gtfs && typeof gtfs === 'object' ? gtfs : {};
}

/**
 * Один прохід. `force` — завантажити без умовного запиту й записати, навіть коли відбиток той самий;
 * `dryRun` — усе, крім запису в базу.
 */
export function createLvivGtfsSync(prisma: PrismaClient, deps: LvivGtfsSyncDeps) {
  // Те, що вже бачили в цьому процесі: умовний запит наступного разу, навіть коли розклад не змінився й base не писали
  let seen: { etag: string | null; lastModified: string | null } | null = null;
  let alertedInvalid = false;

  const alertInvalid = async (text: string): Promise<void> => {
    if (alertedInvalid) return;
    alertedInvalid = true;
    await deps.notify(`⚠️ <b>Львів · GTFS</b>: архів не взято — ${escapeHtml(text)}. У базі лишився попередній розклад.`).catch(() => false);
  };

  return async function run(opts: { force?: boolean; dryRun?: boolean } = {}): Promise<LvivGtfsSyncResult> {
    try {
      const stored = await storedGtfsMeta(prisma);
      const conditional = opts.force ? {} : seen ?? { etag: stored.etag ?? null, lastModified: stored.lastModified ?? null };
      const got = await deps.fetchZip(deps.url, conditional);
      if (got.status === 304) return { status: 'not-modified' };

      let result;
      try {
        result = buildLvivDataset(gtfsFilesFromZip(readZip(got.body)), { sourceUrl: deps.url });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        await alertInvalid(`не читається (${error})`);
        return { status: 'invalid', error };
      }
      const { errors } = validateTransportDataset(JSON.parse(JSON.stringify(result.dataset)));
      if (errors.length || result.stats.routes < (deps.minRoutes ?? LVIV_MIN_ROUTES)) {
        const error = errors.length ? `${errors.length} помилок валідації, перша: ${errors[0]}` : `лише ${result.stats.routes} маршрутів`;
        await alertInvalid(error);
        return { status: 'invalid', error, stats: result.stats, feedVersion: result.feed.version };
      }
      alertedInvalid = false;
      const base = { feedVersion: result.feed.version, fingerprint: result.fingerprint, stats: result.stats };
      seen = { etag: got.etag, lastModified: got.lastModified };
      if (!opts.force && stored.fingerprint === result.fingerprint) return { status: 'unchanged', ...base };
      if (opts.dryRun) return { status: 'dry-run', ...base };

      const gtfsMeta = (result.dataset.meta.gtfs ?? {}) as Record<string, unknown>;
      result.dataset.meta = {
        ...result.dataset.meta,
        gtfs: { ...gtfsMeta, etag: got.etag, lastModified: got.lastModified, appliedAt: deps.now().toISOString() },
      };
      const previous = await snapshotTransportDataset(prisma, LVIV_CITY);
      await replaceTransportDataset(prisma, result.dataset, LVIV_CITY);
      const revision = await recordTransportRevision(prisma, { source: 'gtfs', previous, cityCode: LVIV_CITY });
      const summary = revision?.summary ?? '';
      const s = result.stats;
      await deps
        .notify(
          `🚌 <b>Львів · розклад оновлено з GTFS</b> (версія ${escapeHtml(result.feed.version || '—')}): маршрутів ${s.routes}, ` +
            `зупинок ${s.stops}, рейсів ${s.trips}.${summary ? `\n${escapeHtml(summary)}` : ''}`,
        )
        .catch(() => false);
      return { status: 'updated', ...base, summary };
    } catch (e) {
      return { status: 'error', error: e instanceof Error ? e.message : String(e) };
    }
  };
}

export type LvivGtfsSync = ReturnType<typeof createLvivGtfsSync>;
