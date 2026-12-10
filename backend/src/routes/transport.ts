import express, { Router, type Request, type Response } from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { requireAdmin, resolveAdminPassword } from '../middleware/require-admin';
import {
  currentTransportRevision,
  fillOmittedRouteFields,
  loadTransportDataset,
  replaceTransportDataset,
  validateTransportDataset,
} from '../local-transport';
import { lookupStop, parseStopRedirects, STOP_REDIRECTS_META_KEY, stopRedirectsOf } from '../stop-redirects';
import { buildChangesRss, buildRouteCalendar } from '../transport-feeds';
import { listTransportRevisions, parseRevisionsLimit, recordTransportRevision, snapshotTransportDataset } from '../transport-revisions';
import { recalculateSegmentDurations } from '../transport-segments';
import {
  clientKey,
  createScanDeduper,
  parseStatsDays,
  parseStickerPrint,
  createStopHopGuard,
  parseStickerReturn,
  parseStickerScan,
  scanEventTime,
  stickerScanStats,
} from '../sticker-scans';
import { isStickerWallKey, stickerWallKey, stickerWallSnapshot } from '../sticker-wall';
import { markHundredth } from '../passenger-hundredth';
import { peopleWallSnapshot, personSummary, recordPersonReturn, recordPersonScan, stickerPeopleStats, type PassengerSummary } from '../sticker-people';
import { arrivalReportStats, buildArrivalRow, parseArrivalReport, parseReportDays } from '../arrival-reports';
import { GTFS_ZIP_FILENAME, createGtfsFeedProvider, isGtfsFeedFile } from '../gtfs-feed';
import { listGpsPointsSince, listGpsPositions, parseGpsRange, parseRunTimesDays, RUN_TIMES_DAYS_MAX } from '../transport-gps';
import { buildRunTimes } from '../transport-gps-times';
import { rideRunObservations } from '../rides/runs';
import { listRideHistory } from '../rides/store';
import { timeCandidates } from '../transport-time-check';
import { latestCheckResults } from '../dovede/city-campaign';
import { createLvivGtfsSync, defaultLvivGtfsSyncDeps, type LvivGtfsSync } from '../lviv-gtfs-sync';
import { LVIV_CITY } from '../lviv-gtfs';
import { DEFAULT_TRANSPORT_CITY, parseTransportCity, resolveTransportCity, type TransportCityAccess } from '../transport-city';
import {
  WATCHED_SOURCES,
  acknowledgeWatchedSource,
  fetchSourceText,
  listWatchedSources,
  runSourceWatch,
  type SourceWatchDeps,
} from '../transport-source-watch';
import { arrivalLiveStatusFor, mergeLive, transportLive } from '../transport-live';
import { createLiveSettings, liveSettingDef, validLiveValue, type LiveSettings } from '../transport-live-settings';
import { createRidersLive, type RidersLive } from '../rides/public-live';
import { createRidesSettings } from '../rides/settings';
import { createTrackersLive, type TrackersLive } from '../trackers/store';

export function createTransportRouter(deps: {
  prisma: PrismaClient;
  adminPassword?: string;
  /** Стеження за джерелами розкладу: куди слати сповіщення і чим ходити в мережу (тести підміняють) */
  sourceWatch?: Partial<SourceWatchDeps>;
  /** Годинник «Факту прибуття»: вікна прийому, доба рейсу, відсів повторів (тести фіксують час) */
  now?: () => Date;
  /** Автооновлення транспорту Львова з GTFS (lviv-gtfs-sync.ts); не задано — свій екземпляр без сповіщень */
  lvivGtfsSync?: LvivGtfsSync;
  /** Що показувати на живому табло (transport-live-settings.ts); не задано — свій екземпляр */
  liveSettings?: LiveSettings;
  /** «Маячок», фаза 5: поїздки на публічному табло (rides/public-live.ts); немає — свій, з власним кешем налаштувань */
  ridersLive?: RidersLive;
  /** Живий час за трекерами автобусів (trackers/store.ts); немає — свій */
  trackersLive?: TrackersLive;
}): Router {
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());
  const sourceWatchDeps: SourceWatchDeps = {
    fetchText: fetchSourceText,
    notify: async () => false,
    now: () => new Date(),
    sources: WATCHED_SOURCES,
    ...deps.sourceWatch,
  };
  const adminPassword = resolveAdminPassword(deps.adminPassword);
  const r = express.Router();
  const isRepeatScan = createScanDeduper();
  // історія людини — за id браузера, а не за IP: двоє людей за одним IP оператора (CGNAT) біля тієї самої наклейки —
  // один скан у лічильнику, але дві людини з власними першими зупинками
  const isRepeatPersonScan = createScanDeduper();
  // інша зупинка з того самого браузера раніше ніж за 2 хв після попереднього скану — не скан (старі вкладки підряд)
  const isStopHop = createStopHopGuard();
  // Повернення — раз за сесію на клієнті; сервер ще відсіює повтори того самого id за 30 хв
  const isRepeatReturn = createScanDeduper(30 * 60 * 1000);
  // Той самий звіт про рейс із того самого клієнта за 10 хв — подвійне натискання, не новий факт
  const isRepeatArrival = createScanDeduper(10 * 60 * 1000);
  const gtfs = createGtfsFeedProvider(prisma);
  const lvivGtfsSync = deps.lvivGtfsSync ?? createLvivGtfsSync(prisma, defaultLvivGtfsSyncDeps(async () => false));
  const liveSettings = deps.liveSettings ?? createLiveSettings(prisma);
  const ridersLive =
    deps.ridersLive ?? createRidersLive({ prisma, settings: createRidesSettings(prisma), loadDataset: (cityCode) => loadTransportDataset(prisma, cityCode) });
  const trackersLive = deps.trackersLive ?? createTrackersLive({ prisma, loadDataset: (cityCode) => loadTransportDataset(prisma, cityCode) });

  /** Заголовки відкритих даних: 5 хв у кешах, ETag = revision (Express сам відповідає 304 на If-None-Match) */
  const openDataHeaders = (revision: string) => ({
    'Cache-Control': 'public, max-age=300',
    ETag: `"${revision}"`,
    'Last-Modified': new Date(revision).toUTCString(),
  });

  /**
   * Місто запиту (Docs/transport-tenancy-2026-11.md): ?city= або body.city, без нього — Малин. Невідоме місто
   * або ще не опубліковане (TripPoint.hasLocalTransport) для не-адміна — 404, відповідь надсилає сам хелпер.
   */
  const cityFor = async (req: Request, res: Response, raw: unknown): Promise<TransportCityAccess | null> => {
    const city = await resolveTransportCity(prisma, req, raw);
    if (!city) res.status(404).json({ error: 'Unknown city' });
    return city;
  };
  /** Відкриті дані (GTFS, RSS, журнал, календар) публікуються лише для Малина; для іншого міста — 404 */
  const openDataOnly = (req: Request, res: Response): boolean => {
    if (parseTransportCity(req.query.city) === DEFAULT_TRANSPORT_CITY) return true;
    res.status(404).json({ error: 'Open data is not published for this city' });
    return false;
  };
  /** Адмінські читання й службові записи: будь-яке відоме місто; невідоме — 404 */
  const adminCity = (res: Response, raw: unknown): string | null => {
    const cityCode = parseTransportCity(raw);
    if (!cityCode) res.status(404).json({ error: 'Unknown city' });
    return cityCode;
  };
  /**
   * Запис датасету (лише адмін): будь-яке відоме місто — ключі таблиць складені з містом (tenancy M2), тож
   * датасет одного міста не зачіпає інше. Публікацію міста вмикає окремо TripPoint.hasLocalTransport.
   */
  const writableCity = adminCity;
  /** Кеш відповіді: неопубліковане місто бачить лише адмін — такі відповіді не кешуються */
  const cacheFor = (city: TransportCityAccess, publicHeaders: Record<string, string>): Record<string, string> =>
    city.adminOnly ? { 'Cache-Control': 'private, no-store' } : publicHeaders;

  /** Публічний повний датасет міського транспорту (~150 КБ). */
  r.get('/transport/dataset', async (req, res) => {
    try {
      const city = await cityFor(req, res, req.query.city);
      if (!city) return;
      const dataset = await loadTransportDataset(prisma, city.cityCode);
      res.set(cacheFor(city, { 'Cache-Control': 'public, max-age=300' }));
      res.json(dataset);
    } catch (e) {
      console.error('[GET /transport/dataset]', e);
      res.status(500).json({ error: 'Failed to load transport dataset' });
    }
  });

  /**
   * Публічний GTFS Static фід (Docs/transport-open-data-2026-10.md): той самий генератор, що й `npm run export:gtfs`,
   * кеш у пам'яті за revision; feed_version = revision; порожня БД — 404.
   */
  r.get('/transport/gtfs.zip', async (req, res) => {
    if (!openDataOnly(req, res)) return;
    try {
      const cached = await gtfs.get();
      if (!cached) {
        res.status(404).json({ error: 'Transport dataset is empty' });
        return;
      }
      res.set({
        ...openDataHeaders(cached.revision),
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${GTFS_ZIP_FILENAME}"`,
      });
      res.send(cached.zip);
    } catch (e) {
      console.error('[GET /transport/gtfs.zip]', e);
      res.status(500).json({ error: 'Failed to build GTFS feed' });
    }
  });

  /** Один файл фіду без zip (feed_info.txt — перевірити версію, stops.txt — curl); невідоме ім'я — 404 */
  r.get('/transport/gtfs/:file', async (req, res) => {
    const name = req.params.file;
    if (!openDataOnly(req, res)) return;
    if (!isGtfsFeedFile(name)) {
      res.status(404).json({ error: 'Unknown GTFS file' });
      return;
    }
    try {
      const cached = await gtfs.get();
      if (!cached) {
        res.status(404).json({ error: 'Transport dataset is empty' });
        return;
      }
      res.set({ ...openDataHeaders(cached.revision), 'Content-Type': 'text/plain; charset=utf-8' });
      res.send(cached.feed.files[name]);
    } catch (e) {
      console.error('[GET /transport/gtfs/:file]', e);
      res.status(500).json({ error: 'Failed to build GTFS feed' });
    }
  });

  /**
   * Публічний: RSS «зміни розкладу» — запис на кожну з останніх 50 ревізій журналу (Docs/transport-revisions-2026-10.md)
   * з людським підсумком diff; порожній журнал — один запис про поточну revision з кешу GTFS. ETag = revision,
   * тіло кешується в пам'яті на revision.
   */
  let rssCache: { revision: string; body: string } | null = null;
  r.get('/transport/changes.rss', async (req, res) => {
    if (!openDataOnly(req, res)) return;
    try {
      const cached = await gtfs.get();
      if (!cached) {
        res.status(404).json({ error: 'Transport dataset is empty' });
        return;
      }
      if (rssCache?.revision !== cached.revision) {
        const revisions = await listTransportRevisions(prisma);
        rssCache = { revision: cached.revision, body: buildChangesRss(cached.feed, { revisions }) };
      }
      res.set({ ...openDataHeaders(cached.revision), 'Content-Type': 'application/rss+xml; charset=utf-8' });
      res.send(rssCache.body);
    } catch (e) {
      console.error('[GET /transport/changes.rss]', e);
      res.status(500).json({ error: 'Failed to build RSS' });
    }
  });

  /**
   * Публічний: журнал ревізій датасету як JSON — ті самі рядки, що в RSS (`?limit=` 1…200, типово 50, новіші першими).
   * Порожній журнал — `{ revisions: [] }`; ETag = найновіша revision у відповіді.
   */
  r.get('/transport/revisions', async (req, res) => {
    if (!openDataOnly(req, res)) return;
    try {
      const revisions = await listTransportRevisions(prisma, parseRevisionsLimit(req.query.limit));
      res.set(revisions.length ? openDataHeaders(revisions[0].revision) : { 'Cache-Control': 'public, max-age=300' });
      res.json({ revisions });
    } catch (e) {
      console.error('[GET /transport/revisions]', e);
      res.status(500).json({ error: 'Failed to load transport revisions' });
    }
  });

  /** Публічний: iCalendar маршруту — подія на кожен рейс із тижневим повтором; маршруту немає у фіді → 404 */
  r.get('/transport/route/:id/calendar.ics', async (req, res) => {
    if (!openDataOnly(req, res)) return;
    try {
      const cached = await gtfs.get();
      if (!cached) {
        res.status(404).json({ error: 'Transport dataset is empty' });
        return;
      }
      const ics = buildRouteCalendar(cached.feed, req.params.id);
      if (!ics) {
        res.status(404).json({ error: 'Unknown route or no timetable' });
        return;
      }
      res.set({
        ...openDataHeaders(cached.revision),
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="malyn-route-${encodeURIComponent(req.params.id)}.ics"`,
      });
      res.send(ics);
    } catch (e) {
      console.error('[GET /transport/route/:id/calendar.ics]', e);
      res.status(500).json({ error: 'Failed to build calendar' });
    }
  });

  /**
   * Публічний: мапа «старий id зупинки → чинний» (Docs/transport-open-protocols-2026-10.md, фаза 3) — злиті чи
   * видалені зупинки; споживачі GTFS/JSON читають її, бо в самому фіді старого stop_id більше немає.
   */
  r.get('/transport/stop-redirects', async (req, res) => {
    try {
      const city = await cityFor(req, res, req.query.city);
      if (!city) return;
      const dataset = await loadTransportDataset(prisma, city.cityCode);
      res.set(cacheFor(city, dataset.revision ? openDataHeaders(dataset.revision) : { 'Cache-Control': 'public, max-age=300' }));
      res.json(stopRedirectsOf(dataset));
    } catch (e) {
      console.error('[GET /transport/stop-redirects]', e);
      res.status(500).json({ error: 'Failed to load stop redirects' });
    }
  });

  /**
   * Публічний: зупинка за стабільним id — назва, координати, видимі маршрути; старий id → 301 на чинний;
   * невідомий → 404. Контракт id — Docs/transport-open-data.md «Що ми обіцяємо».
   */
  r.get('/transport/stops/:id', async (req, res) => {
    try {
      const city = await cityFor(req, res, req.query.city);
      if (!city) return;
      const dataset = await loadTransportDataset(prisma, city.cityCode);
      const found = lookupStop(dataset, req.params.id);
      if (found.kind === 'redirect') {
        res.set(cacheFor(city, { 'Cache-Control': 'public, max-age=86400' }));
        const query = city.isDefault ? '' : `?city=${encodeURIComponent(city.cityCode)}`;
        res.redirect(301, `/transport/stops/${encodeURIComponent(found.to)}${query}`);
        return;
      }
      if (found.kind === 'unknown') {
        res.status(404).json({ error: 'Unknown stop' });
        return;
      }
      res.set(cacheFor(city, dataset.revision ? openDataHeaders(dataset.revision) : { 'Cache-Control': 'public, max-age=300' }));
      res.json(found.stop);
    } catch (e) {
      console.error('[GET /transport/stops/:id]', e);
      res.status(500).json({ error: 'Failed to load stop' });
    }
  });

  /**
   * Адмін: замінити мапу редиректів зупинок цілком — body { redirects: { "st_0042": "st_0019" } }. Окремий ендпоінт,
   * бо PUT датасету перезаписує meta тим, що редактор отримав у GET (скриптовий PUT без ключа стер би мапу).
   * Сміття (жива зупинка як ключ, невідома ціль, цикл) — 400 із переліком; порожній датасет — 409. Бампає revision.
   */
  r.put('/admin/transport/stop-redirects', requireAdmin, async (req, res) => {
    try {
      const raw = (req.body as { redirects?: unknown } | null)?.redirects;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        res.status(400).json({ error: 'Body must be { redirects: { oldStopId: newStopId } }' });
        return;
      }
      const cityCode = writableCity(res, req.query.city);
      if (!cityCode) return;
      const [stops, meta] = await Promise.all([
        prisma.transportStop.findMany({ where: { cityCode }, select: { id: true } }),
        prisma.transportMeta.findUnique({ where: { cityCode } }),
      ]);
      if (!meta) {
        res.status(409).json({ error: 'Transport dataset is empty' });
        return;
      }
      const { redirects, problems } = parseStopRedirects(raw, stops.map((s) => s.id));
      if (problems.length) {
        res.status(400).json({ error: 'Invalid stop redirects', details: problems });
        return;
      }
      const payload = { ...((meta.payload as Record<string, unknown>) ?? {}), [STOP_REDIRECTS_META_KEY]: redirects };
      const previous = await snapshotTransportDataset(prisma, cityCode);
      await prisma.transportMeta.update({ where: { cityCode }, data: { payload: payload as Prisma.InputJsonValue } });
      await recordTransportRevision(prisma, { source: 'stop-redirects', previous, cityCode });
      res.json({ ok: true, redirects, revision: await currentTransportRevision(prisma, cityCode) });
    } catch (e) {
      console.error('[PUT /admin/transport/stop-redirects]', e);
      res.status(500).json({ error: 'Failed to save stop redirects' });
    }
  });

  /**
   * Адмін: транзакційна заміна всього датасету.
   * Маршрут без ключа variants зберігає свої варіанти (fillOmittedRouteFields — до валідації).
   * baseRevision (необов'язково) — revision з GET: якщо відтоді датасет змінився, 409, щоб застаріла вкладка
   * не відкотила чужі зміни. Старі клієнти поля не шлють — їх це не зачіпає.
   */
  r.put('/transport/dataset', requireAdmin, async (req, res) => {
    try {
      const cityCode = writableCity(res, req.query.city);
      if (!cityCode) return;
      const baseRevision = typeof req.body?.baseRevision === 'string' ? req.body.baseRevision : null;
      if (baseRevision) {
        const revision = await currentTransportRevision(prisma, cityCode);
        if (revision && revision !== baseRevision) {
          res.status(409).json({
            error: 'Transport dataset changed since it was loaded — reload and repeat the edit',
            revision,
          });
          return;
        }
      }
      await fillOmittedRouteFields(prisma, req.body, cityCode);
      const { errors, dataset } = validateTransportDataset(req.body);
      if (errors.length || !dataset) {
        res.status(400).json({ error: 'Invalid transport dataset', details: errors });
        return;
      }
      const previous = await snapshotTransportDataset(prisma, cityCode);
      await replaceTransportDataset(prisma, dataset, cityCode);
      await recordTransportRevision(prisma, { source: 'dataset', previous, cityCode });
      res.json({
        ok: true,
        counts: {
          stops: dataset.stops.length,
          routes: dataset.routes.length,
          routeStops: dataset.routeStops.length,
          trips: dataset.trips.length,
          segments: dataset.segments.length,
          variants: dataset.routes.reduce((n, route) => n + (route.variants?.length ?? 0), 0),
        },
        revision: await currentTransportRevision(prisma, cityCode),
      });
    } catch (e) {
      console.error('[PUT /transport/dataset]', e);
      res.status(500).json({ error: 'Failed to save transport dataset' });
    }
  });

  /**
   * Адмін: перерахунок сегментів через OSRM за даними вже збереженими в БД.
   * Body: { routeId?: string } — без routeId перераховує всі verified маршрути.
   * Може тривати хвилини (багато запитів до OSRM).
   */
  r.post('/admin/transport/recalculate-segments', requireAdmin, async (req, res) => {
    try {
      const routeId =
        typeof req.body?.routeId === 'string' && req.body.routeId.trim()
          ? req.body.routeId.trim()
          : null;
      const cityCode = writableCity(res, req.query.city ?? req.body?.city);
      if (!cityCode) return;
      const previous = await snapshotTransportDataset(prisma, cityCode);
      const result = await recalculateSegmentDurations(prisma, { routeId, cityCode });
      await recordTransportRevision(prisma, { source: 'recalculate', previous, cityCode });
      res.json({ ok: true, ...result });
    } catch (e) {
      console.error('[POST /admin/transport/recalculate-segments]', e);
      const message = e instanceof Error ? e.message : 'Failed to recalculate segments';
      res.status(400).json({ error: message });
    }
  });

  /**
   * Публічний: відкриття табло з QR-наклейки (src/sticker-scans.ts). Body: { stopId, side: a|b|s, clientId?,
   * occurredAt?, sentAt? }. Невідома зупинка — 404; повтор із того самого клієнта за 2 хв — 200 { counted: false };
   * так само не рахується інша зупинка з того самого браузера (clientId) раніше ніж за 2 хв після його попереднього
   * скану — 200 { counted: false, hop: true }, час скану з `occurredAt` і `sentAt` (scanEventTime,
   * createStopHopGuard): ні в лічильник наклейки, ні в історію людини. З clientId відповідь несе
   * `person` — номер пасажира й коротку історію (src/sticker-people.ts) для паспорта на телефоні; збій обліку людини
   * скан не ламає.
   */
  r.post('/transport/sticker-scans', async (req, res) => {
    const scan = parseStickerScan(req.body);
    if (!scan) {
      res.status(400).json({ error: 'Invalid sticker scan' });
      return;
    }
    try {
      const city = await cityFor(req, res, req.body?.city);
      if (!city) return;
      const { cityCode } = city;
      const stop = await prisma.transportStop.findUnique({ where: { cityCode_id: { cityCode, id: scan.stopId } }, select: { id: true } });
      if (!stop) {
        res.status(404).json({ error: 'Unknown stop' });
        return;
      }
      const at = now().getTime();
      const hop = scan.clientId ? isStopHop(`${cityCode}|${scan.clientId}`, scan.stopId, scanEventTime(req.body, at), at) : false;
      const person = async (): Promise<PassengerSummary | null> => {
        if (!scan.clientId) return null;
        try {
          return hop || isRepeatPersonScan(`${cityCode}|${scan.clientId}|${scan.stopId}|${scan.side}`)
            ? await personSummary(prisma, cityCode, scan.clientId)
            : await recordPersonScan(prisma, { cityCode, clientId: scan.clientId, stopId: scan.stopId, side: scan.side });
        } catch (e) {
          console.error('[POST /transport/sticker-scans] person', e);
          return null;
        }
      };
      const repeat = hop || isRepeatScan(`${cityCode}|${clientKey(req.headers, req.ip)}|${scan.stopId}|${scan.side}`);
      if (!repeat) await prisma.stickerScan.create({ data: { ...scan, cityCode } });
      const p = await person();
      // новенький № 100, 200 … — мітка в базі людей (не ламає скан)
      if (p?.isNew && scan.clientId) {
        await markHundredth(prisma, { cityCode, clientId: scan.clientId, number: p.number, stopId: scan.stopId, at: new Date(at) }).catch((e) =>
          console.error('[POST /transport/sticker-scans] hundredth', e),
        );
      }
      res.status(repeat ? 200 : 201).json({ ok: true, counted: !repeat, ...(hop ? { hop: true } : {}), ...(p ? { person: p } : {}) });
    } catch (e) {
      console.error('[POST /transport/sticker-scans]', e);
      res.status(500).json({ error: 'Failed to save sticker scan' });
    }
  });

  /**
   * Публічний: людина, що колись прийшла з QR-наклейки, знову відкрила сайт (src/sticker-scans.ts).
   * Body: { stopId, side, clientId, via: reload|tab|direct, page }. Повтор того самого id за 30 хв — 200 { counted: false }.
   */
  r.post('/transport/sticker-returns', async (req, res) => {
    const ret = parseStickerReturn(req.body);
    if (!ret) {
      res.status(400).json({ error: 'Invalid sticker return' });
      return;
    }
    try {
      const city = await cityFor(req, res, req.body?.city);
      if (!city) return;
      if (isRepeatReturn(`${city.cityCode}|${ret.clientId}`)) {
        res.json({ ok: true, counted: false });
        return;
      }
      await prisma.stickerReturn.create({ data: { ...ret, cityCode: city.cityCode } });
      try {
        const born = await recordPersonReturn(prisma, { cityCode: city.cityCode, clientId: ret.clientId, stopId: ret.stopId, side: ret.side });
        if (born) await markHundredth(prisma, { cityCode: city.cityCode, clientId: ret.clientId, number: born.number, stopId: ret.stopId, at: now() });
      } catch (e) {
        console.error('[POST /transport/sticker-returns] person', e);
      }
      res.status(201).json({ ok: true, counted: true });
    } catch (e) {
      console.error('[POST /transport/sticker-returns]', e);
      res.status(500).json({ error: 'Failed to save sticker return' });
    }
  });

  /**
   * Адмін: статистика наклейок — відкриття по зупинці й боку (усього, 7 і 30 днів), по київських
   * добах і годинах за ?days=7|30|90 (за замовчуванням 30) і облік друку.
   */
  r.get('/admin/transport/sticker-scans', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.json(await stickerScanStats(prisma, { days: parseStatsDays(req.query.days), cityCode }));
    } catch (e) {
      console.error('[GET /admin/transport/sticker-scans]', e);
      res.status(500).json({ error: 'Failed to load sticker scans' });
    }
  });

  /**
   * Адмін: GPS-точки міського транспорту за проміжок (?from=&to= ISO, за замовч. останні 24 год, до 7 діб; ?route= —
   * номер маршруту, як у фіді) і зведена по автобусах — для звірки шляхів і зупинок (src/transport-gps.ts)
   */
  r.get('/admin/transport/gps', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      const range = parseGpsRange(req.query.from, req.query.to, new Date());
      if (!range) return res.status(400).json({ error: 'from / to: ISO, from < to, не більше 7 діб' });
      const routeNo = typeof req.query.route === 'string' && req.query.route.trim() ? req.query.route.trim() : undefined;
      res.set('Cache-Control', 'private, no-store');
      res.json({ cityCode, from: range.from.toISOString(), to: range.to.toISOString(), ...(await listGpsPositions(prisma, { cityCode, ...range, routeNo })) });
    } catch (e) {
      console.error('[GET /admin/transport/gps]', e);
      res.status(500).json({ error: 'Failed to load GPS positions' });
    }
  });

  /**
   * Адмін: час у дорозі між зупинками за GPS-треками проти наших сегментів (src/transport-gps-times.ts) —
   * `?city=&days=` (1–30, типово 7). Лише читає: рішення про сегменти — за власником.
   */
  r.get('/admin/transport/gps/run-times', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      const days = parseRunTimesDays(req.query.days);
      if (!days) return res.status(400).json({ error: `days: ціле від 1 до ${RUN_TIMES_DAYS_MAX}` });
      const since = new Date(Date.now() - days * 86_400_000);
      const [dataset, points, history] = await Promise.all([
        loadTransportDataset(prisma, cityCode),
        listGpsPointsSince(prisma, { cityCode, since }),
        // «Маячок» (фаза 3): проїзди між зупинками з поїздок пасажирів — у Малині трекерів немає
        listRideHistory(prisma, cityCode, since),
      ]);
      const observations = history.rides.flatMap((ride) => rideRunObservations(ride.routeId, ride.summary));
      // без Math.min(...): точок буває сотні тисяч
      let first = Infinity;
      let last = -Infinity;
      for (const p of points) {
        const t = p.at.getTime();
        if (t < first) first = t;
        if (t > last) last = t;
      }
      const runTimes = buildRunTimes(dataset, points, observations);
      // друга думка — остання звірка розкладу з Google (Коростень); не прочиталась — картка без неї
      const check = await latestCheckResults(prisma, cityCode).catch((e) => {
        console.error('[GET /admin/transport/gps/run-times] звірка з Google:', e);
        return null;
      });
      res.set('Cache-Control', 'private, no-store');
      res.json({
        cityCode,
        days,
        points: points.length,
        rides: history.rides.length,
        from: points.length ? new Date(first).toISOString() : null,
        to: points.length ? new Date(last).toISOString() : null,
        revision: dataset.revision ?? null,
        ...runTimes,
        timeCheck: check ? { campaignId: check.campaignId, finishedAt: check.finishedAt, candidates: timeCandidates(runTimes, check.rows) } : null,
      });
    } catch (e) {
      console.error('[GET /admin/transport/gps/run-times]', e);
      res.status(500).json({ error: 'Failed to build GPS run times' });
    }
  });

  /**
   * Адмін: живий час за трекерами (src/trackers/, Docs/korosten-live-roadmap.md) — що з кожним автобусом фіду зараз
   * (рейс, зсув від розкладу, остання зупинка, держномер), які рейси табло показало б і `board`: чи ввімкнено показ
   * людям (`trackers.delay`) і які маршрути звіт за 7 діб пускає на табло. Лише читає.
   */
  r.get('/admin/transport/trackers/live', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      const at = now();
      const [view, cfg, verdict] = await Promise.all([trackersLive.forCity(cityCode, at), liveSettings.get(cityCode), trackersLive.boardVerdict(cityCode, at)]);
      res.set('Cache-Control', 'private, no-store');
      res.json({ cityCode, asOf: at.toISOString(), ...view, board: { enabled: cfg.trackers.delay, ...verdict } });
    } catch (e) {
      console.error('[GET /admin/transport/trackers/live]', e instanceof Error ? e.message : e);
      res.status(500).json({ error: 'Failed to load trackers' });
    }
  });

  /** Адмін: точність живого часу за трекерами на записаних точках — `?city=&days=` (1–30, типово 7) */
  r.get('/admin/transport/trackers/accuracy', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      const days = parseRunTimesDays(req.query.days);
      if (!days) return res.status(400).json({ error: `days: ціле від 1 до ${RUN_TIMES_DAYS_MAX}` });
      res.set('Cache-Control', 'private, no-store');
      res.json({ cityCode, ...(await trackersLive.accuracy(cityCode, days, now())) });
    } catch (e) {
      console.error('[GET /admin/transport/trackers/accuracy]', e instanceof Error ? e.message : e);
      res.status(500).json({ error: 'Failed to build tracker accuracy' });
    }
  });

  /** Адмін: зовнішні джерела розкладу (сторінка ради, data.gov.ua) і їхній останній побачений стан */
  r.get('/admin/transport/sources', requireAdmin, async (_req, res) => {
    try {
      res.json({ sources: await listWatchedSources(prisma, sourceWatchDeps.sources) });
    } catch (e) {
      console.error('[GET /admin/transport/sources]', e);
      res.status(500).json({ error: 'Failed to load watched sources' });
    }
  });

  /** Адмін: перевірити джерела зараз (те саме, що робить таймер; сповіщення про зміну — не більше одного) */
  r.post('/admin/transport/sources/check', requireAdmin, async (_req, res) => {
    try {
      const results = await runSourceWatch(prisma, sourceWatchDeps);
      res.json({ results, sources: await listWatchedSources(prisma, sourceWatchDeps.sources) });
    } catch (e) {
      console.error('[POST /admin/transport/sources/check]', e);
      res.status(500).json({ error: 'Failed to check watched sources' });
    }
  });

  /**
   * Адмін: оновити транспорт міста з його GTFS зараз, не чекаючи таймера (поки лише Львів — Docs/lviv-transport-2026-12.md).
   * Body: { city: 'Lviv', dryRun?: boolean — лише перевірити, force?: boolean — записати, навіть коли розклад той самий }
   */
  r.post('/admin/transport/gtfs-sync', requireAdmin, async (req, res) => {
    const body = (req.body ?? {}) as { city?: unknown; dryRun?: unknown; force?: unknown };
    if (parseTransportCity(body.city) !== LVIV_CITY) {
      res.status(400).json({ error: 'GTFS sync is available for city=Lviv only' });
      return;
    }
    const result = await lvivGtfsSync({ dryRun: body.dryRun === true, force: body.force === true });
    res.status(result.status === 'error' ? 502 : result.status === 'invalid' ? 422 : 200).json(result);
  });

  /** Адмін: «Переглянуто» — зміну джерела враховано */
  r.post('/admin/transport/sources/:key/ack', requireAdmin, async (req, res) => {
    try {
      const key = String(req.params.key);
      if (!sourceWatchDeps.sources.some((s) => s.key === key) || !(await acknowledgeWatchedSource(prisma, key, sourceWatchDeps.now()))) {
        res.status(404).json({ error: 'Unknown source' });
        return;
      }
      res.json({ ok: true, sources: await listWatchedSources(prisma, sourceWatchDeps.sources) });
    } catch (e) {
      console.error('[POST /admin/transport/sources/:key/ack]', e);
      res.status(500).json({ error: 'Failed to acknowledge source' });
    }
  });

  /** Адмін: ключ посилання на віджет «Відкриття з QR» для телефона на стіні (лише читання знімка) */
  r.get('/admin/transport/sticker-wall-key', requireAdmin, (_req, res) => {
    res.set({ 'Cache-Control': 'no-store' });
    res.json({ key: stickerWallKey(adminPassword) });
  });

  /**
   * Віджет на стіну: сьогоднішні відкриття з QR (київська доба) + нові скани з id > ?after.
   * Доступ — ключем із посилання, без адмін-сесії.
   */
  r.get('/transport/sticker-wall', async (req, res) => {
    res.set({ 'Cache-Control': 'no-store' });
    if (!isStickerWallKey(req.query.key, adminPassword)) {
      res.status(403).json({ error: 'Invalid wall key' });
      return;
    }
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.json(await stickerWallSnapshot(prisma, { after: Number(req.query.after) || 0, cityCode }));
    } catch (e) {
      console.error('[GET /transport/sticker-wall]', e);
      res.status(500).json({ error: 'Failed to load sticker wall' });
    }
  });

  /** Віджет на стіну, вкладка «Люди»: нові й ті, що повернулись, сьогодні, останні пасажири (src/sticker-people.ts) */
  r.get('/transport/sticker-wall/people', async (req, res) => {
    res.set({ 'Cache-Control': 'no-store' });
    if (!isStickerWallKey(req.query.key, adminPassword)) {
      res.status(403).json({ error: 'Invalid wall key' });
      return;
    }
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.json(await peopleWallSnapshot(prisma, { cityCode }));
    } catch (e) {
      console.error('[GET /transport/sticker-wall/people]', e);
      res.status(500).json({ error: 'Failed to load sticker people' });
    }
  });

  /** Адмін: «Наклейки зупинок» → «Люди» — люди з наклейок за ?days=1|7|30|90 (src/sticker-people.ts) */
  r.get('/admin/transport/sticker-people', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.json(await stickerPeopleStats(prisma, { cityCode, days: parseStatsDays(req.query.days) }));
    } catch (e) {
      console.error('[GET /admin/transport/sticker-people]', e);
      res.status(500).json({ error: 'Failed to load sticker people' });
    }
  });

  /** Адмін: друк або SVG наклейок зупинки. Body: { stopId, sides: (a|b|s)[], size: A5|A4 } */
  r.post('/admin/transport/sticker-prints', requireAdmin, async (req, res) => {
    const print = parseStickerPrint(req.body);
    if (!print) {
      res.status(400).json({ error: 'Invalid sticker print' });
      return;
    }
    try {
      const cityCode = adminCity(res, req.body?.city);
      if (!cityCode) return;
      await prisma.stickerPrint.createMany({
        data: print.sides.map((side) => ({ cityCode, stopId: print.stopId, side, size: print.size })),
      });
      res.status(201).json({ ok: true, count: print.sides.length });
    } catch (e) {
      console.error('[POST /admin/transport/sticker-prints]', e);
      res.status(500).json({ error: 'Failed to save sticker print' });
    }
  });

  /**
   * Що сказати людині про живе табло після позначки: `shown` — інші вже бачать її на табло, `other_bus` — схоже на
   * інший автобус (табло не міняємо), `off` — показ позначок на табло вимкнено.
   */
  const liveAnswer = async (cityCode: string, status: string | null, kind: string): Promise<'shown' | 'other_bus' | 'off'> => {
    const cfg = (await liveSettings.get(cityCode)).arrivals;
    const on = kind === 'missed' ? cfg.missed : cfg.delay;
    if (!on) return 'off';
    return status === 'trip' ? 'shown' : status === 'other_bus' ? 'other_bus' : 'off';
  };

  /**
   * Публічний: живе табло міста (src/transport-live.ts) — поправка часу рейсів і попередження «автобуса не було» з
   * позначок пасажирів за київську добу, з фази 5 «Маячка» — ще й із GPS пасажирів (`source: 'rider'`) і рейси поза
   * графіком (`extra`), а з трекерів автобусів (Docs/korosten-live-roadmap.md, фаза 2) — `source: 'vehicle'`. Що
   * показувати, вирішують галочки в адмінці («Факт прибуття» — позначки, «Поїздки» — GPS пасажирів, «Живий час за
   * трекерами» — трекери); вимкнено — порожні списки. Збій поїздок чи трекерів табло позначок не ламає.
   */
  r.get('/transport/live', async (req, res) => {
    try {
      const city = await cityFor(req, res, req.query.city);
      if (!city) return;
      const at = now();
      const cfg = await liveSettings.get(city.cityCode);
      const [base, riders, vehicles] = await Promise.all([
        transportLive(prisma, city.cityCode, at, cfg.arrivals),
        ridersLive.forCity(city.cityCode, at).catch((e) => {
          console.error('[GET /transport/live] поїздки:', e instanceof Error ? e.message : e);
          return null;
        }),
        cfg.trackers.delay
          ? trackersLive.forBoard(city.cityCode, at).catch((e) => {
              console.error('[GET /transport/live] трекери:', e instanceof Error ? e.message : e);
              return [];
            })
          : [],
      ]);
      const live = {
        ...base,
        ...mergeLive(base, riders?.view ?? null, { delays: riders?.delays ?? false, extra: riders?.extra ?? false }, vehicles),
        ridesOpen: riders?.open ?? false,
      };
      res.set(cacheFor(city, { 'Cache-Control': 'public, max-age=15' }));
      res.json(live);
    } catch (e) {
      console.error('[GET /transport/live]', e);
      res.status(500).json({ error: 'Failed to load live board' });
    }
  });

  /** Адмін: що показувати на живому табло міста — рядки для `SettingRow` (адмінка «Факт прибуття») */
  r.get('/admin/transport/live/settings', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.set('Cache-Control', 'private, no-store');
      res.json({ items: await liveSettings.all(cityCode) });
    } catch (e) {
      console.error('[GET /admin/transport/live/settings]', e);
      res.status(500).json({ error: 'Failed to load live settings' });
    }
  });

  /** Адмін: одне налаштування живого табло `{ key, value }`, `value: null` — типове */
  r.put('/admin/transport/live/settings', requireAdmin, async (req, res) => {
    const cityCode = adminCity(res, req.query.city ?? req.body?.city);
    if (!cityCode) return;
    const body = (req.body ?? {}) as { key?: unknown; value?: unknown };
    const def = liveSettingDef(body.key);
    if (!def) {
      res.status(400).json({ error: 'key: невідоме налаштування' });
      return;
    }
    if (!('value' in body) || (body.value !== null && !validLiveValue(def, body.value))) {
      res.status(400).json({ error: def.kind === 'bool' ? 'value: true, false або null' : `value: ціле від ${def.min} до ${def.max} або null` });
      return;
    }
    try {
      res.json(await liveSettings.set(cityCode, def.key, body.value as boolean | number | null));
    } catch (e) {
      console.error('[PUT /admin/transport/live/settings]', e);
      res.status(500).json({ error: 'Failed to save live settings' });
    }
  });

  /**
   * Публічний: пасажир повідомляє факт прибуття рейсу на зупинку (src/arrival-reports.ts).
   * Body: { kind: arrived|missed, routeId, tripId, direction, stopId, scheduledTime, source, minutesAgo?, waitedMin?, clientId?,
   *   occurredAt?, clientEventId? } — останні два шле outbox браузера (Docs/transport-offline-writes-2026-10.md).
   * Невідомий рейс/зупинка — 404; час події далеко від розкладу або старший за тиждень — 422; повтор із тим самим
   * clientId + clientEventId (запис уже є) або з того самого IP за 10 хв — 200 { counted: false }.
   */
  r.post('/transport/arrival-reports', async (req, res) => {
    const input = parseArrivalReport(req.body);
    if (!input) {
      res.status(400).json({ error: 'Invalid arrival report' });
      return;
    }
    try {
      const city = await cityFor(req, res, req.body?.city);
      if (!city) return;
      const { cityCode } = city;
      const [trip, stop] = await Promise.all([
        prisma.transportTrip.findUnique({ where: { cityCode_id: { cityCode, id: input.tripId } }, select: { routeId: true } }),
        prisma.transportStop.findUnique({ where: { cityCode_id: { cityCode, id: input.stopId } }, select: { id: true } }),
      ]);
      if (!trip || trip.routeId !== input.routeId || !stop) {
        res.status(404).json({ error: 'Unknown trip or stop' });
        return;
      }
      const at = now();
      const built = buildArrivalRow(input, at);
      if ('error' in built) {
        res.status(422).json({
          error: built.error === 'too_old' ? 'Report is too old' : 'Report time is too far from the schedule',
        });
        return;
      }
      const { row } = built;
      // Ідемпотентність для черги в браузері: той самий запис уже збережено — відповідаємо тим, що є
      if (row.clientId && row.clientEventId) {
        const stored = await prisma.transportArrivalReport.findFirst({
          where: { cityCode, clientId: row.clientId, clientEventId: row.clientEventId },
          select: { actualTime: true, delayMin: true, liveStatus: true },
        });
        if (stored) {
          res.json({ ok: true, counted: false, actualTime: stored.actualTime, delayMin: stored.delayMin, live: await liveAnswer(cityCode, stored.liveStatus, row.kind) });
          return;
        }
      }
      const dedupeKey = `${cityCode}|${clientKey(req.headers, req.ip)}|${row.tripId}|${row.stopId}|${row.serviceDate}|${row.kind}`;
      if (isRepeatArrival(dedupeKey, at.getTime())) {
        res.json({ ok: true, counted: false, actualTime: row.actualTime, delayMin: row.delayMin, live: 'off' });
        return;
      }
      // той самий рейс чи, найпевніше, інший автобус — для живого табло (transport-live.ts)
      const liveStatus = await arrivalLiveStatusFor(prisma, row, cityCode);
      try {
        await prisma.transportArrivalReport.create({ data: { ...row, cityCode, liveStatus } });
      } catch (e) {
        // Гонка двох вкладок з тим самим clientEventId — унікальний індекс (clientId, clientEventId)
        if ((e as { code?: string })?.code !== 'P2002') throw e;
        res.json({ ok: true, counted: false, actualTime: row.actualTime, delayMin: row.delayMin, live: await liveAnswer(cityCode, liveStatus, row.kind) });
        return;
      }
      res.status(201).json({ ok: true, counted: true, actualTime: row.actualTime, delayMin: row.delayMin, live: await liveAnswer(cityCode, liveStatus, row.kind) });
    } catch (e) {
      console.error('[POST /transport/arrival-reports]', e);
      res.status(500).json({ error: 'Failed to save arrival report' });
    }
  });

  /** Адмін: звіти пасажирів про факт прибуття — зведення по рейсах на зупинках і останні звіти за ?days=1|7|30|90 */
  r.get('/admin/transport/arrival-reports', requireAdmin, async (req, res) => {
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      res.json(await arrivalReportStats(prisma, { days: parseReportDays(req.query.days), cityCode, now: now() }));
    } catch (e) {
      console.error('[GET /admin/transport/arrival-reports]', e);
      res.status(500).json({ error: 'Failed to load arrival reports' });
    }
  });

  /** Адмін: видалити хибний / спам-звіт */
  r.delete('/admin/transport/arrival-reports/:id', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid id' });
      return;
    }
    try {
      const cityCode = adminCity(res, req.query.city);
      if (!cityCode) return;
      const { count } = await prisma.transportArrivalReport.deleteMany({ where: { id, cityCode } });
      if (!count) {
        res.status(404).json({ error: 'Report not found' });
        return;
      }
      res.json({ ok: true });
    } catch (e) {
      console.error('[DELETE /admin/transport/arrival-reports/:id]', e);
      res.status(500).json({ error: 'Failed to delete arrival report' });
    }
  });

  return r;
}
