"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSupportPhoneForRoute = exports.getRegisteredRoutes = exports.createApp = exports.CODE_VERSION = void 0;
const city_route_1 = require("./dovede/city-route");
const city_campaign_1 = require("./dovede/city-campaign");
const city_quality_1 = require("./dovede/city-quality");
const zubastyk_phones_1 = require("./zubastyk-phones");
const settings_1 = require("./dovede/settings");
const client_1 = require("@prisma/client");
const create_app_1 = require("./create-app");
const lunch_listener_1 = require("./lunch-listener");
const telegram_session_lease_1 = require("./telegram-session-lease");
const telegram_1 = require("./telegram");
const telegram_dzhura_source_1 = require("./telegram-dzhura-source");
const interval_job_1 = require("./interval-job");
const sync_1 = require("./people/sync");
const transport_revisions_1 = require("./transport-revisions");
const viber_listing_expiry_1 = require("./viber-listing-expiry");
const viber_listing_archive_1 = require("./viber-listing-archive");
const booking_reminders_1 = require("./booking-reminders");
const listing_match_jobs_1 = require("./listing-match-jobs");
const transport_source_watch_1 = require("./transport-source-watch");
const transport_gps_1 = require("./transport-gps");
const kyiv_kpt_gps_1 = require("./dovede/kyiv-kpt-gps");
const eltrain_sync_1 = require("./eltrain-sync");
const lviv_gtfs_sync_1 = require("./lviv-gtfs-sync");
const settings_2 = require("./rides/settings");
const store_1 = require("./rides/store");
const meta_capi_1 = require("./people/meta-capi");
var create_app_2 = require("./create-app");
Object.defineProperty(exports, "CODE_VERSION", { enumerable: true, get: function () { return create_app_2.CODE_VERSION; } });
Object.defineProperty(exports, "createApp", { enumerable: true, get: function () { return create_app_2.createApp; } });
Object.defineProperty(exports, "getRegisteredRoutes", { enumerable: true, get: function () { return create_app_2.getRegisteredRoutes; } });
Object.defineProperty(exports, "getSupportPhoneForRoute", { enumerable: true, get: function () { return create_app_2.getSupportPhoneForRoute; } });
function main() {
    const prisma = new client_1.PrismaClient();
    let worker = null;
    let importScheduler = null;
    let cleanupJob = null;
    let archiveJob = null;
    let reminderJob = null;
    let sourceWatchJob = null;
    let gpsJob = null;
    let peopleSyncJob = null;
    let kyivGpsJob = null;
    let cityLearnJob = null;
    let cityCampaignJob = null;
    let eltrainJob = null;
    let lvivGtfsJob = null;
    let ridesWatchJob = null;
    // «Доведе»: одна «дорога містом» на весь процес — для людей (роутер) і для фонового навчання нижче
    // …і одні налаштування з адмінки (розділ «Налаштування») — спільні для роутера й фонового навчання
    const dovedeSettings = (0, settings_1.createDovedeSettings)({ prisma });
    const cityRoutes = (0, city_route_1.cityRoutesFromEnv)(prisma, dovedeSettings);
    const cityQuality = (0, city_quality_1.createCityQuality)(prisma);
    // телефони «Зубастика» з адмінки — у памʼять для бота й SMS: при старті й раз на 5 хв (інший контейнер)
    const zubastykPhones = (0, zubastyk_phones_1.createZubastykPhonesStore)(prisma);
    const stopZubastykPhonesSync = zubastykPhones.startSync(5);
    const cityCampaigns = (0, city_campaign_1.createCityCampaigns)({
        prisma,
        cityRoutes,
        settings: dovedeSettings,
        // кампанія завершилась / Google відмовив у доступі — власнику в адмін-чат; там же — скільки підозрілих доріг
        notify: telegram_1.sendAdminAlertHtml,
        suspicious: async (city) => (await cityQuality.report(city)).items.length,
    });
    // «Доведе», крок 8г: онлайн-рух «Київпастрансу» (GTFS-RT) → візити машин біля контрольних точок. Адреса стрічки —
    // лише в змінній KYIV_GTFS_RT_URL (не в репозиторії); не задано — запис вимкнено
    const kyivGtfsRtUrl = process.env.KYIV_GTFS_RT_URL?.trim();
    const kyivGps = kyivGtfsRtUrl
        ? (0, kyiv_kpt_gps_1.createKyivGpsRecorder)({ prisma, url: kyivGtfsRtUrl, retentionDays: Number(process.env.KYIV_GPS_RETENTION_DAYS ?? 30) })
        : null;
    // Міський транспорт Львова з GTFS власника (Docs/lviv-transport-2026-12.md): одна синхронізація на процес — для таймера
    // нижче й для ручного запуску з адмінки (POST /admin/transport/gtfs-sync)
    const lvivGtfsSync = (0, lviv_gtfs_sync_1.createLvivGtfsSync)(prisma, (0, lviv_gtfs_sync_1.defaultLvivGtfsSyncDeps)(telegram_1.sendAdminAlertHtml));
    // «Маячок» (Docs/transport-rides-roadmap.md): одні налаштування й одне сховище поїздок — для роутера й сторожа нижче
    const ridesSettings = (0, settings_2.createRidesSettings)(prisma);
    // бали (фаза 4): людина дійшла до порогу виплати — повідомлення в адмін-чат; поїздка з балами — `RideCompleted` у Meta
    const rides = (0, store_1.createRides)({
        prisma,
        settings: ridesSettings,
        retentionDays: Number(process.env.TRANSPORT_GPS_RETENTION_DAYS ?? 30),
        notifyAdmin: telegram_1.sendAdminAlertHtml,
        metaSend: (0, meta_capi_1.metaSenderFromEnv)(),
    });
    const app = (0, create_app_1.createApp)({ prisma, cityRoutes, dovedeSettings, cityCampaigns, zubastykPhones, lvivGtfsSync, rides: { rides, settings: ridesSettings }, ...(kyivGps ? { kyivGps } : {}) });
    // Журнал ревізій транспорту: порожній журнал при наявному датасеті → перший рядок із поточного стану (без diff)
    void (0, transport_revisions_1.ensureInitialTransportRevision)(prisma).then((row) => {
        if (row)
            console.log(`[transport-revisions] initial row ${row.revision}`);
    });
    // Одна Telethon-сесія — один процес: новий контейнер чекає, поки старий звільнить оренду
    let lease = null;
    if (process.env.TELEGRAM_USER_SESSION_PATH?.trim() && process.env.TELEGRAM_API_ID?.trim() && process.env.DATABASE_URL) {
        lease = new telegram_session_lease_1.TelegramSessionLease((0, telegram_session_lease_1.createPrismaTelegramSessionLeaseStore)(prisma), {
            onLost: lunch_listener_1.interruptLunchListenerForLeaseLoss,
        });
        (0, telegram_session_lease_1.setTelegramSessionLease)(lease);
        lease.start();
    }
    (0, lunch_listener_1.setLunchListenerFatalHandler)((error) => {
        void (0, telegram_1.sendAdminAlertHtml)(`⛔️ <b>Сесію Telegram вашого акаунта відкликано</b> (${error}).\n` +
            'Не працюють: імпорт PoDoroguem, слухач обідів і «Джура», повідомлення від вашого акаунта.\n' +
            'Створіть нову: <code>python3 auth_session.py --fresh --qr --export</code> у backend/telegram-user, ' +
            'вставте результат у Railway → TELEGRAM_USER_SESSION_BASE64.');
    });
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        const routes = (0, create_app_1.getRegisteredRoutes)(app);
        const hasViber = routes.some((r) => r.includes('viber-listings'));
        console.log('========================================');
        console.log(`[KYIV-MALYN-BACKEND] CODE_VERSION=${create_app_1.CODE_VERSION}`);
        console.log(`[KYIV-MALYN-BACKEND] cwd=${process.cwd()}`);
        console.log(`[KYIV-MALYN-BACKEND] RAILWAY_DEPLOYMENT_ID=${process.env.RAILWAY_DEPLOYMENT_ID ?? 'not set'}`);
        console.log(`[KYIV-MALYN-BACKEND] /viber-listings registered: ${hasViber ? 'YES' : 'NO'}`);
        console.log('[KYIV-MALYN-BACKEND] Routes:', routes.filter((r) => r.startsWith('GET ') || r.startsWith('POST ')).slice(0, 25).join(', '));
        if (!hasViber)
            console.warn('[KYIV-MALYN-BACKEND] WARNING: Viber routes missing — likely old build/cache');
        console.log('========================================');
        console.log(`API on http://localhost:${PORT} [${create_app_1.CODE_VERSION}]`);
        (0, lunch_listener_1.startLunchListener)();
        // Фонові сповіщення про перетини (NotificationJob) — один воркер на процес
        if (process.env.NOTIFICATION_WORKER_DISABLED !== '1') {
            worker = (0, listing_match_jobs_1.startListingMatchWorker)(prisma);
        }
        // Імпорт груп попуток з Джури замість зовнішнього cron-job.org (TELEGRAM_IMPORT_INTERVAL_MIN, 0 = вимкнено)
        if (process.env.DATABASE_URL) {
            importScheduler = (0, telegram_dzhura_source_1.startTelegramImportScheduler)(telegram_1.fetchAndImportTelegramGroupMessages);
            // Деактивація протермінованих оголошень замість cron-job.org (VIBER_CLEANUP_INTERVAL_MIN, 0 = вимкнено).
            // Сайт і так фільтрує за endsAt при читанні — таймер потрібен матчингу, сповіщенням і адмінці.
            cleanupJob = (0, interval_job_1.startIntervalJob)('viber-cleanup', async () => {
                const r = await (0, viber_listing_expiry_1.deactivateExpiredListings)(prisma);
                if (r.deactivated || r.expiredRequests) {
                    console.log(`🧹 Деактивовано ${r.deactivated} оголошень, протерміновано запитів: ${r.expiredRequests}`);
                }
            }, { intervalMin: Number(process.env.VIBER_CLEANUP_INTERVAL_MIN ?? 5), firstDelayMs: 30000 });
            // Архів старих оголошень (аналітика + видалення неактивних > 90 дн.) замість щомісячного cron-job.org;
            // ідемпотентний, тому щодоби (VIBER_ARCHIVE_INTERVAL_MIN, 0 = вимкнено)
            archiveJob = (0, interval_job_1.startIntervalJob)('viber-archive', async () => {
                const r = await (0, viber_listing_archive_1.archiveOldListings)(prisma);
                if (r.importedNow || r.deleted) {
                    console.log(`🗄️ Архів: в аналітику ${r.importedNow}, видалено неактивних > ${r.days} дн.: ${r.deleted}`);
                }
            }, { intervalMin: Number(process.env.VIBER_ARCHIVE_INTERVAL_MIN ?? 1440), firstDelayMs: 10 * 60000 });
            // Нагадування про поїздки (вечір 20:00, ранок 08:00, одне «перед поїздкою») замість cron-job.org;
            // BOOKING_REMINDERS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
            reminderJob = (0, interval_job_1.startIntervalJob)('booking-reminders', async () => {
                const c = await (0, booking_reminders_1.runDueBookingReminders)(prisma, booking_reminders_1.defaultReminderDeps);
                if (c.total) {
                    console.log(`🔔 Нагадування: бот ${c.sent}, SMS ${c.smsSent}, помилок ${c.failed}, без каналу ${c.skipped}, дублів ${c.duplicate}`);
                }
            }, { intervalMin: Number(process.env.BOOKING_REMINDERS_INTERVAL_MIN ?? 1), firstDelayMs: 45000 });
            // Стеження за джерелами розкладу (сторінка ради Коростеня, data.gov.ua): зміна → повідомлення в адмін-чат;
            // TRANSPORT_SOURCE_WATCH_INTERVAL_MIN (за замовч. 360, 0 = вимкнено)
            sourceWatchJob = (0, interval_job_1.startIntervalJob)('transport-source-watch', async () => {
                const results = await (0, transport_source_watch_1.runSourceWatch)(prisma, {
                    fetchText: transport_source_watch_1.fetchSourceText,
                    notify: telegram_1.sendAdminAlertHtml,
                    now: () => new Date(),
                    sources: transport_source_watch_1.WATCHED_SOURCES,
                });
                const notable = results.filter((r) => r.status !== 'unchanged');
                if (notable.length) {
                    console.log(`🛰️ Джерела розкладу: ${notable.map((r) => `${r.key}=${r.status}`).join(', ')}`);
                }
            }, { intervalMin: Number(process.env.TRANSPORT_SOURCE_WATCH_INTERVAL_MIN ?? 360), firstDelayMs: 5 * 60000 });
            // Єдина база людей (Docs/people.md): скани, повернення, реклама й «Факт прибуття» → PeopleEvent; перший запуск
            // переносить історію пачками. PEOPLE_SYNC_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
            peopleSyncJob = (0, interval_job_1.startIntervalJob)('people-sync', async () => {
                const r = await (0, sync_1.syncPeopleFromSite)(prisma);
                const total = Object.values(r).reduce((a, b) => a + b, 0);
                if (total)
                    console.log(`👥 Люди: перенесено подій ${total} (${Object.entries(r).map(([k, v]) => `${k}=${v}`).join(', ')})`);
            }, { intervalMin: Number(process.env.PEOPLE_SYNC_INTERVAL_MIN ?? 1), firstDelayMs: 2 * 60000 });
            // GPS-треки міського транспорту з публічного фіду (Коростень) — для звірки шляхів і зупинок;
            // TRANSPORT_GPS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено), точки старші за TRANSPORT_GPS_RETENTION_DAYS (30) — геть
            gpsJob = (0, interval_job_1.startIntervalJob)('transport-gps', async () => {
                const results = await (0, transport_gps_1.recordGpsPositions)(prisma, {
                    fetchText: transport_gps_1.fetchGpsFeedText,
                    now: () => new Date(),
                    retentionDays: Number(process.env.TRANSPORT_GPS_RETENTION_DAYS ?? 30),
                });
                for (const r of results)
                    if (r.error)
                        console.log(`🛰️ GPS ${r.cityCode}: ${r.error}`);
            }, { intervalMin: Number(process.env.TRANSPORT_GPS_INTERVAL_MIN ?? 1), firstDelayMs: 90000 });
            // «Маячок»: сторож поїздок — доробляє застряглі завершення, закінчує поїздки, що мовчать, чистить сирі точки;
            // TRANSPORT_RIDES_WATCH_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
            ridesWatchJob = (0, interval_job_1.startIntervalJob)('transport-rides', async () => {
                const w = await rides.watch(new Date());
                if (w.ended || w.finished || w.purgedFixes || w.expiredPositions || w.failed) {
                    console.log(`🚌 Маячок: завершено ${w.ended}, дороблено ${w.finished}, сирих точок прибрано ${w.purgedFixes}, старих точок ${w.expiredPositions}, кроків з помилкою ${w.failed}`);
                }
            }, { intervalMin: Number(process.env.TRANSPORT_RIDES_WATCH_INTERVAL_MIN ?? 1), firstDelayMs: 45000 });
            // «Доведе»: хвилини за GPS (крок 8д, далі раз на 6 год) і графи вивченого (крок 9, далі раз на 30 хв) — одразу
            setTimeout(() => void cityRoutes.warm(), 60000).unref();
            // «Доведе», крок 8г: онлайн-рух Києва — KYIV_GPS_INTERVAL_MIN (за замовч. 1, 0 = вимкнено), лише з KYIV_GTFS_RT_URL
            if (kyivGps) {
                kyivGpsJob = (0, interval_job_1.startIntervalJob)('kyiv-kpt-gps', async () => {
                    const t = await kyivGps.tick();
                    if (t.error)
                        console.log(`🛰️ Київ GPS: ${t.error}`);
                }, { intervalMin: Number(process.env.KYIV_GPS_INTERVAL_MIN ?? 1), firstDelayMs: 120000 });
            }
            // Електрички з розкладу ПЗЗ (swrailway.gov.ua): нові / змінені / скасовані рейси Київ – Малин – Коростень,
            // зміни й нові проблеми → адмін-чат; ELTRAIN_SYNC_INTERVAL_MIN (за замовч. 360, 0 = вимкнено)
            const eltrainTick = (0, eltrain_sync_1.createEltrainSyncTick)(prisma, { notify: telegram_1.sendAdminAlertHtml });
            eltrainJob = (0, interval_job_1.startIntervalJob)('eltrain-sync', async () => {
                await eltrainTick();
            }, { intervalMin: Number(process.env.ELTRAIN_SYNC_INTERVAL_MIN ?? 360), firstDelayMs: 10 * 60000 });
            // Львів: розклад з GTFS «Львівавтодору» (track.ua-gis.com) — умовний GET, у базу лише змінений розклад, зміна →
            // адмін-чат; LVIV_GTFS_INTERVAL_MIN (за замовч. 360, 0 = вимкнено), адреса — LVIV_GTFS_URL
            lvivGtfsJob = (0, interval_job_1.startIntervalJob)('lviv-gtfs', async () => {
                const r = await lvivGtfsSync();
                if (r.status !== 'not-modified' && r.status !== 'unchanged') {
                    console.log(`🚌 Львів GTFS: ${r.status}${r.feedVersion ? ` (версія ${r.feedVersion})` : ''}${r.error ? ` — ${r.error}` : ''}`);
                }
            }, { intervalMin: Number(process.env.LVIV_GTFS_INTERVAL_MIN ?? 360), firstDelayMs: 3 * 60000 });
            // «Доведе»: поступове навчання дороги містом (Київ, Житомир) — найзапитуваніші пари без свіжої відповіді,
            // у межах половини денного ліміту Google; DOVEDE_CITY_LEARN_INTERVAL_MIN (за замовч. 60, 0 = вимкнено)
            cityLearnJob = (0, interval_job_1.startIntervalJob)('dovede-city-learn', async () => {
                const r = await cityRoutes.learnTick();
                if (r.asked)
                    console.log(`🧭 Доведе · місто: спитано ${r.asked}, вивчено ${r.learned}`);
            }, { intervalMin: Number(process.env.DOVEDE_CITY_LEARN_INTERVAL_MIN ?? 60), firstDelayMs: 15 * 60000 });
            // «Доведе»: кампанії навчання міста з адмінки («Навчити Житомир») — щохвилини до 20 питань у межах погодженого
            // бюджету й запасу для людей; DOVEDE_CITY_CAMPAIGN_INTERVAL_MIN (за замовч. 1, 0 = вимкнено)
            cityCampaignJob = (0, interval_job_1.startIntervalJob)('dovede-city-campaign', async () => {
                const r = await cityCampaigns.tick();
                if (r.asked)
                    console.log(`🎓 Доведе · кампанія #${r.campaignId}: питань ${r.asked}`);
            }, { intervalMin: Number(process.env.DOVEDE_CITY_CAMPAIGN_INTERVAL_MIN ?? 1), firstDelayMs: 2 * 60000 });
        }
    });
    const shutdown = async (signal) => {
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
        await (0, lunch_listener_1.stopLunchListenerAndWait)(3000);
        await lease?.stop();
        process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
}
if (require.main === module) {
    main();
}
