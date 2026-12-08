import { cityRoutesFromEnv } from './dovede/city-route';
import { createCityCampaigns } from './dovede/city-campaign';
import { createCityQuality } from './dovede/city-quality';
import { createZubastykPhonesStore } from './zubastyk-phones';
import { createDovedeSettings } from './dovede/settings';
import { PrismaClient } from '@prisma/client';
import { CODE_VERSION, createApp, getRegisteredRoutes } from './create-app';
import {
  interruptLunchListenerForLeaseLoss,
  setLunchListenerFatalHandler,
  startLunchListener,
  stopLunchListenerAndWait,
} from './lunch-listener';
import {
  TelegramSessionLease,
  createPrismaTelegramSessionLeaseStore,
  setTelegramSessionLease,
} from './telegram-session-lease';
import { fetchAndImportTelegramGroupMessages, sendAdminAlertHtml } from './telegram';
import { startTelegramImportScheduler, type TelegramImportScheduler } from './telegram-dzhura-source';
import { startIntervalJob, type IntervalJob } from './interval-job';
import { syncPeopleFromSite } from './people/sync';
import { ensureInitialTransportRevision } from './transport-revisions';
import { deactivateExpiredListings } from './viber-listing-expiry';
import { archiveOldListings } from './viber-listing-archive';
import { defaultReminderDeps, runDueBookingReminders } from './booking-reminders';
import { startListingMatchWorker } from './listing-match-jobs';
import { WATCHED_SOURCES, fetchSourceText, runSourceWatch } from './transport-source-watch';
import { fetchGpsFeedText, recordGpsPositions } from './transport-gps';
import { createKyivGpsRecorder } from './dovede/kyiv-kpt-gps';
import { createEltrainSyncTick } from './eltrain-sync';
import { createLvivGtfsSync, defaultLvivGtfsSyncDeps } from './lviv-gtfs-sync';
import { createRidesSettings } from './rides/settings';
import { createRides } from './rides/store';
import { metaSenderFromEnv } from './people/meta-capi';

export { CODE_VERSION, createApp, getRegisteredRoutes, getSupportPhoneForRoute } from './create-app';

function main(): void {
  const prisma = new PrismaClient();
  let worker: ReturnType<typeof startListingMatchWorker> | null = null;
  let importScheduler: TelegramImportScheduler | null = null;
  let cleanupJob: IntervalJob | null = null;
  let archiveJob: IntervalJob | null = null;
  let reminderJob: IntervalJob | null = null;
  let sourceWatchJob: IntervalJob | null = null;
  let gpsJob: IntervalJob | null = null;
  let peopleSyncJob: IntervalJob | null = null;
  let kyivGpsJob: IntervalJob | null = null;
  let cityLearnJob: IntervalJob | null = null;
  let cityCampaignJob: IntervalJob | null = null;
  let eltrainJob: IntervalJob | null = null;
  let lvivGtfsJob: IntervalJob | null = null;
  let ridesWatchJob: IntervalJob | null = null;
  // «Доведе»: одна «дорога містом» на весь процес — для людей (роутер) і для фонового навчання нижче
  // …і одні налаштування з адмінки (розділ «Налаштування») — спільні для роутера й фонового навчання
  const dovedeSettings = createDovedeSettings({ prisma });
  const cityRoutes = cityRoutesFromEnv(prisma, dovedeSettings);
  const cityQuality = createCityQuality(prisma);
  // телефони «Зубастика» з адмінки — у памʼять для бота й SMS: при старті й раз на 5 хв (інший контейнер)
  const zubastykPhones = createZubastykPhonesStore(prisma);
  const stopZubastykPhonesSync = zubastykPhones.startSync(5);
  const cityCampaigns = createCityCampaigns({
    prisma,
    cityRoutes,
    settings: dovedeSettings,
    // кампанія завершилась / Google відмовив у доступі — власнику в адмін-чат; там же — скільки підозрілих доріг
    notify: sendAdminAlertHtml,
    suspicious: async (city) => (await cityQuality.report(city)).items.length,
  });
  // «Доведе», крок 8г: онлайн-рух «Київпастрансу» (GTFS-RT) → візити машин біля контрольних точок. Адреса стрічки —
  // лише в змінній KYIV_GTFS_RT_URL (не в репозиторії); не задано — запис вимкнено
  const kyivGtfsRtUrl = process.env.KYIV_GTFS_RT_URL?.trim();
  const kyivGps = kyivGtfsRtUrl
    ? createKyivGpsRecorder({ prisma, url: kyivGtfsRtUrl, retentionDays: Number(process.env.KYIV_GPS_RETENTION_DAYS ?? 30) })
    : null;
  // Міський транспорт Львова з GTFS власника (Docs/lviv-transport-2026-12.md): одна синхронізація на процес — для таймера
  // нижче й для ручного запуску з адмінки (POST /admin/transport/gtfs-sync)
  const lvivGtfsSync = createLvivGtfsSync(prisma, defaultLvivGtfsSyncDeps(sendAdminAlertHtml));
  // «Маячок» (Docs/transport-rides-roadmap.md): одні налаштування й одне сховище поїздок — для роутера й сторожа нижче
  const ridesSettings = createRidesSettings(prisma);
  // бали (фаза 4): людина дійшла до порогу виплати — повідомлення в адмін-чат; поїздка з балами — `RideCompleted` у Meta
  const rides = createRides({
    prisma,
    settings: ridesSettings,
    retentionDays: Number(process.env.TRANSPORT_GPS_RETENTION_DAYS ?? 30),
    notifyAdmin: sendAdminAlertHtml,
    metaSend: metaSenderFromEnv(),
  });
  const app = createApp({ prisma, cityRoutes, dovedeSettings, cityCampaigns, zubastykPhones, lvivGtfsSync, rides: { rides, settings: ridesSettings }, ...(kyivGps ? { kyivGps } : {}) });
  // Журнал ревізій транспорту: порожній журнал при наявному датасеті → перший рядок із поточного стану (без diff)
  void ensureInitialTransportRevision(prisma).then((row) => {
    if (row) console.log(`[transport-revisions] initial row ${row.revision}`);
  });

  // Одна Telethon-сесія — один процес: новий контейнер чекає, поки старий звільнить оренду
  let lease: TelegramSessionLease | null = null;
  if (process.env.TELEGRAM_USER_SESSION_PATH?.trim() && process.env.TELEGRAM_API_ID?.trim() && process.env.DATABASE_URL) {
    lease = new TelegramSessionLease(createPrismaTelegramSessionLeaseStore(prisma), {
      onLost: interruptLunchListenerForLeaseLoss,
    });
    setTelegramSessionLease(lease);
    lease.start();
  }
  setLunchListenerFatalHandler((error) => {
    void sendAdminAlertHtml(
      `⛔️ <b>Сесію Telegram вашого акаунта відкликано</b> (${error}).\n` +
        'Не працюють: імпорт PoDoroguem, слухач обідів і «Джура», повідомлення від вашого акаунта.\n' +
        'Створіть нову: <code>python3 auth_session.py --fresh --qr --export</code> у backend/telegram-user, ' +
        'вставте результат у Railway → TELEGRAM_USER_SESSION_BASE64.'
    );
  });
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    const routes = getRegisteredRoutes(app);
    const hasViber = routes.some((r) => r.includes('viber-listings'));
    console.log('========================================');
    console.log(`[KYIV-MALYN-BACKEND] CODE_VERSION=${CODE_VERSION}`);
    console.log(`[KYIV-MALYN-BACKEND] cwd=${process.cwd()}`);
    console.log(`[KYIV-MALYN-BACKEND] RAILWAY_DEPLOYMENT_ID=${process.env.RAILWAY_DEPLOYMENT_ID ?? 'not set'}`);
    console.log(`[KYIV-MALYN-BACKEND] /viber-listings registered: ${hasViber ? 'YES' : 'NO'}`);
    console.log('[KYIV-MALYN-BACKEND] Routes:', routes.filter((r) => r.startsWith('GET ') || r.startsWith('POST ')).slice(0, 25).join(', '));
    if (!hasViber) console.warn('[KYIV-MALYN-BACKEND] WARNING: Viber routes missing — likely old build/cache');
    console.log('========================================');
    console.log(`API on http://localhost:${PORT} [${CODE_VERSION}]`);
    startLunchListener();
    // Фонові сповіщення про перетини (NotificationJob) — один воркер на процес
    if (process.env.NOTIFICATION_WORKER_DISABLED !== '1') {
      worker = startListingMatchWorker(prisma);
    }
    // Імпорт груп попуток з Джури замість зовнішнього cron-job.org (TELEGRAM_IMPORT_INTERVAL_MIN, 0 = вимкнено)
    if (process.env.DATABASE_URL) {
      importScheduler = startTelegramImportScheduler(fetchAndImportTelegramGroupMessages);
      // Деактивація протермінованих оголошень замість cron-job.org (VIBER_CLEANUP_INTERVAL_MIN, 0 = вимкнено).
      // Сайт і так фільтрує за endsAt при читанні — таймер потрібен матчингу, сповіщенням і адмінці.
      cleanupJob = startIntervalJob(
        'viber-cleanup',
        async () => {
          const r = await deactivateExpiredListings(prisma);
          if (r.deactivated || r.expiredRequests) {
            console.log(`🧹 Деактивовано ${r.deactivated} оголошень, протерміновано запитів: ${r.expiredRequests}`);
          }
        },
        { intervalMin: Number(process.env.VIBER_CLEANUP_INTERVAL_MIN ?? 5), firstDelayMs: 30_000 },
      );
      // Архів старих оголошень (аналітика + видалення неактивних > 90 дн.) замість щомісячного cron-job.org;
      // ідемпотентний, тому щодоби (VIBER_ARCHIVE_INTERVAL_MIN, 0 = вимкнено)
      archiveJob = startIntervalJob(
        'viber-archive',
        async () => {
          const r = await archiveOldListings(prisma);
          if (r.importedNow || r.deleted) {
            console.log(`🗄️ Архів: в аналітику ${r.importedNow}, видалено неактивних > ${r.days} дн.: ${r.deleted}`);
          }
        },
        { intervalMin: Number(process.env.VIBER_ARCHIVE_INTERVAL_MIN ?? 1440), firstDelayMs: 10 * 60_000 },
      );
      // Нагадування про поїздки (вечір 20:00, ранок 08:00, одне «перед поїздкою») замість cron-job.org;
      // BOOKING_REMINDERS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
      reminderJob = startIntervalJob(
        'booking-reminders',
        async () => {
          const c = await runDueBookingReminders(prisma, defaultReminderDeps);
          if (c.total) {
            console.log(`🔔 Нагадування: бот ${c.sent}, SMS ${c.smsSent}, помилок ${c.failed}, без каналу ${c.skipped}, дублів ${c.duplicate}`);
          }
        },
        { intervalMin: Number(process.env.BOOKING_REMINDERS_INTERVAL_MIN ?? 1), firstDelayMs: 45_000 },
      );
      // Стеження за джерелами розкладу (сторінка ради Коростеня, data.gov.ua): зміна → повідомлення в адмін-чат;
      // TRANSPORT_SOURCE_WATCH_INTERVAL_MIN (за замовч. 360, 0 = вимкнено)
      sourceWatchJob = startIntervalJob(
        'transport-source-watch',
        async () => {
          const results = await runSourceWatch(prisma, {
            fetchText: fetchSourceText,
            notify: sendAdminAlertHtml,
            now: () => new Date(),
            sources: WATCHED_SOURCES,
          });
          const notable = results.filter((r) => r.status !== 'unchanged');
          if (notable.length) {
            console.log(`🛰️ Джерела розкладу: ${notable.map((r) => `${r.key}=${r.status}`).join(', ')}`);
          }
        },
        { intervalMin: Number(process.env.TRANSPORT_SOURCE_WATCH_INTERVAL_MIN ?? 360), firstDelayMs: 5 * 60_000 },
      );
      // Єдина база людей (Docs/people.md): скани, повернення, реклама й «Факт прибуття» → PeopleEvent; перший запуск
      // переносить історію пачками. PEOPLE_SYNC_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
      peopleSyncJob = startIntervalJob(
        'people-sync',
        async () => {
          const r = await syncPeopleFromSite(prisma);
          const total = Object.values(r).reduce((a, b) => a + b, 0);
          if (total) console.log(`👥 Люди: перенесено подій ${total} (${Object.entries(r).map(([k, v]) => `${k}=${v}`).join(', ')})`);
        },
        { intervalMin: Number(process.env.PEOPLE_SYNC_INTERVAL_MIN ?? 1), firstDelayMs: 2 * 60_000 },
      );
      // GPS-треки міського транспорту з публічного фіду (Коростень) — для звірки шляхів і зупинок;
      // TRANSPORT_GPS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено), точки старші за TRANSPORT_GPS_RETENTION_DAYS (30) — геть
      gpsJob = startIntervalJob(
        'transport-gps',
        async () => {
          const results = await recordGpsPositions(prisma, {
            fetchText: fetchGpsFeedText,
            now: () => new Date(),
            retentionDays: Number(process.env.TRANSPORT_GPS_RETENTION_DAYS ?? 30),
          });
          for (const r of results) if (r.error) console.log(`🛰️ GPS ${r.cityCode}: ${r.error}`);
        },
        { intervalMin: Number(process.env.TRANSPORT_GPS_INTERVAL_MIN ?? 1), firstDelayMs: 90_000 },
      );
      // «Маячок»: сторож поїздок — доробляє застряглі завершення, закінчує поїздки, що мовчать, чистить сирі точки;
      // TRANSPORT_RIDES_WATCH_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
      ridesWatchJob = startIntervalJob(
        'transport-rides',
        async () => {
          const w = await rides.watch(new Date());
          if (w.ended || w.finished || w.purgedFixes || w.expiredPositions || w.failed) {
            console.log(`🚌 Маячок: завершено ${w.ended}, дороблено ${w.finished}, сирих точок прибрано ${w.purgedFixes}, старих точок ${w.expiredPositions}, кроків з помилкою ${w.failed}`);
          }
        },
        { intervalMin: Number(process.env.TRANSPORT_RIDES_WATCH_INTERVAL_MIN ?? 1), firstDelayMs: 45_000 },
      );
      // «Доведе»: хвилини за GPS (крок 8д, далі раз на 6 год) і графи вивченого (крок 9, далі раз на 30 хв) — одразу
      setTimeout(() => void cityRoutes.warm(), 60_000).unref();
      // «Доведе», крок 8г: онлайн-рух Києва — KYIV_GPS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено), лише з KYIV_GTFS_RT_URL
      if (kyivGps) {
        kyivGpsJob = startIntervalJob(
          'kyiv-kpt-gps',
          async () => {
            const t = await kyivGps.tick();
            if (t.error) console.log(`🛰️ Київ GPS: ${t.error}`);
          },
          { intervalMin: Number(process.env.KYIV_GPS_INTERVAL_MIN ?? 1), firstDelayMs: 120_000 },
        );
      }
      // Електрички з розкладу ПЗЗ (swrailway.gov.ua): нові / змінені / скасовані рейси Київ – Малин – Коростень,
      // зміни й нові проблеми → адмін-чат; ELTRAIN_SYNC_INTERVAL_MIN (за замовч. 360, 0 = вимкнено)
      const eltrainTick = createEltrainSyncTick(prisma, { notify: sendAdminAlertHtml });
      eltrainJob = startIntervalJob(
        'eltrain-sync',
        async () => {
          await eltrainTick();
        },
        { intervalMin: Number(process.env.ELTRAIN_SYNC_INTERVAL_MIN ?? 360), firstDelayMs: 10 * 60_000 },
      );
      // Львів: розклад з GTFS «Львівавтодору» (track.ua-gis.com) — умовний GET, у базу лише змінений розклад, зміна →
      // адмін-чат; LVIV_GTFS_INTERVAL_MIN (за замовч. 360, 0 = вимкнено), адреса — LVIV_GTFS_URL
      lvivGtfsJob = startIntervalJob(
        'lviv-gtfs',
        async () => {
          const r = await lvivGtfsSync();
          if (r.status !== 'not-modified' && r.status !== 'unchanged') {
            console.log(`🚌 Львів GTFS: ${r.status}${r.feedVersion ? ` (версія ${r.feedVersion})` : ''}${r.error ? ` — ${r.error}` : ''}`);
          }
        },
        { intervalMin: Number(process.env.LVIV_GTFS_INTERVAL_MIN ?? 360), firstDelayMs: 3 * 60_000 },
      );
      // «Доведе»: поступове навчання дороги містом (Київ, Житомир) — найзапитуваніші пари без свіжої відповіді,
      // у межах половини денного ліміту Google; DOVEDE_CITY_LEARN_INTERVAL_MIN (за замовч. 60, 0 = вимкнено)
      cityLearnJob = startIntervalJob(
        'dovede-city-learn',
        async () => {
          const r = await cityRoutes.learnTick();
          if (r.asked) console.log(`🧭 Доведе · місто: спитано ${r.asked}, вивчено ${r.learned}`);
        },
        { intervalMin: Number(process.env.DOVEDE_CITY_LEARN_INTERVAL_MIN ?? 60), firstDelayMs: 15 * 60_000 },
      );
      // «Доведе»: кампанії навчання міста з адмінки («Навчити Житомир») — щохвилини до 20 питань у межах погодженого
      // бюджету й запасу для людей; DOVEDE_CITY_CAMPAIGN_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
      cityCampaignJob = startIntervalJob(
        'dovede-city-campaign',
        async () => {
          const r = await cityCampaigns.tick();
          if (r.asked) console.log(`🎓 Доведе · кампанія #${r.campaignId}: питань ${r.asked}`);
        },
        { intervalMin: Number(process.env.DOVEDE_CITY_CAMPAIGN_INTERVAL_MIN ?? 1), firstDelayMs: 2 * 60_000 },
      );
    }
  });

  const shutdown = async (signal: string) => {
    console.log(`[KYIV-MALYN-BACKEND] ${signal} — stopping lunch listener and notification worker`);
    worker?.stop();
    importScheduler?.stop();
    cleanupJob?.stop();
    archiveJob?.stop();
    reminderJob?.stop();
    sourceWatchJob?.stop();
    gpsJob?.stop();
    ridesWatchJob?.stop();
    peopleSyncJob?.stop();
    kyivGpsJob?.stop();
    await kyivGps?.flush();
    cityLearnJob?.stop();
    cityCampaignJob?.stop();
    stopZubastykPhonesSync();
    eltrainJob?.stop();
    lvivGtfsJob?.stop();
    // Спершу Telethon має зникнути, лише потім звільняємо оренду для нового контейнера
    await stopLunchListenerAndWait(3000);
    await lease?.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (require.main === module) {
  main();
}
