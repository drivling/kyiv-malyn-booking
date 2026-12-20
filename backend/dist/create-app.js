"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSupportPhoneForRoute = exports.CODE_VERSION = void 0;
exports.createApp = createApp;
exports.getRegisteredRoutes = getRegisteredRoutes;
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const compression_1 = __importDefault(require("compression"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const poputky_1 = require("./routes/poputky");
const public_routes_1 = require("./routes/public-routes");
const admin_session_1 = require("./routes/admin-session");
const admin_maintenance_1 = require("./routes/admin-maintenance");
const schedules_bookings_1 = require("./routes/schedules-bookings");
const trip_points_1 = require("./routes/trip-points");
const trip_routes_1 = require("./routes/trip-routes");
const user_profile_1 = require("./routes/user-profile");
const telegram_1 = require("./telegram");
const viber_listings_user_1 = require("./routes/viber-listings-user");
const telegram_routes_1 = require("./routes/telegram-routes");
const rideshare_1 = require("./routes/rideshare");
const viber_listings_1 = require("./routes/viber-listings");
const admin_persons_1 = require("./routes/admin-persons");
const admin_messaging_1 = require("./routes/admin-messaging");
const admin_viber_analytics_1 = require("./routes/admin-viber-analytics");
const admin_referrals_1 = require("./routes/admin-referrals");
const admin_lunch_1 = require("./routes/admin-lunch");
const admin_dzhura_1 = require("./routes/admin-dzhura");
const admin_dovede_1 = require("./routes/admin-dovede");
const ads_1 = require("./routes/ads");
const people_1 = require("./routes/people");
const passenger_gift_1 = require("./routes/passenger-gift");
const settings_1 = require("./dovede/settings");
const site_settings_1 = require("./routes/site-settings");
const access_1 = require("./dovede/access");
const admin_notification_settings_1 = require("./routes/admin-notification-settings");
const transport_1 = require("./routes/transport");
const transport_rides_1 = require("./routes/transport-rides");
const settings_2 = require("./rides/settings");
const public_live_1 = require("./rides/public-live");
const local_transport_1 = require("./local-transport");
const request_timing_1 = require("./middleware/request-timing");
const telegram_user_session_1 = require("./telegram-user-session");
const require_admin_1 = require("./middleware/require-admin");
// Маркер версії коду — змінити при оновленні, щоб у логах Railway було видно новий деплой
exports.CODE_VERSION = 'viber-v2-2026';
// Лог при завантаженні модуля — якщо це є в Deploy Logs, деплой новий
console.log('[KYIV-MALYN-BACKEND] BOOT codeVersion=' + exports.CODE_VERSION + ' build=' + (typeof __dirname !== 'undefined' ? 'node' : 'unknown'));
// Telethon-сесія акаунта власника: зі змінної TELEGRAM_USER_SESSION_BASE64 (Railway) у файл
// telegram-user/session_telegram_user.session. У git файлу немає — див. src/telegram-user-session.ts.
const userSession = (0, telegram_user_session_1.materializeTelegramUserSession)();
if (userSession.status === 'written') {
    console.log(`[KYIV-MALYN-BACKEND] Telegram user session written from TELEGRAM_USER_SESSION_BASE64 (${userSession.bytes} bytes)`);
}
else if (userSession.status === 'invalid') {
    console.error(`[KYIV-MALYN-BACKEND] TELEGRAM_USER_SESSION_BASE64 ignored: ${userSession.error}`);
}
// Локально (без змінної): файл сесії, створений auth_session.py поруч зі скриптами
if (!process.env.TELEGRAM_USER_SESSION_PATH?.trim() && process.env.TELEGRAM_API_ID?.trim() && process.env.TELEGRAM_API_HASH?.trim()) {
    const defaultSessionPath = path_1.default.join(process.cwd(), 'telegram-user', 'session_telegram_user');
    const defaultSessionFile = defaultSessionPath + '.session';
    if (fs_1.default.existsSync(defaultSessionFile)) {
        process.env.TELEGRAM_USER_SESSION_PATH = defaultSessionPath;
        console.log('[KYIV-MALYN-BACKEND] Telegram user session loaded from local file telegram-user/session_telegram_user.session');
    }
}
function createApp(deps) {
    const prisma = deps.prisma;
    const app = (0, express_1.default)();
    // CORS: дозволяємо фронт (malin.kiev.ua, korosten.kiev.ua + Railway preview)
    const allowedOrigins = [
        'https://malin.kiev.ua',
        'https://www.malin.kiev.ua',
        'https://korosten.kiev.ua',
        'https://www.korosten.kiev.ua',
        'http://localhost:5173',
        'http://localhost:3000',
    ];
    const corsOptions = {
        origin: (origin, cb) => {
            if (!origin || allowedOrigins.some((o) => origin === o || origin.endsWith('.railway.app'))) {
                cb(null, true);
            }
            else {
                cb(null, true); // для зручності залишаємо приймати всі; за потреби звужте
            }
        },
        credentials: true,
        // відповідь на OPTIONS браузер памʼятає 10 хв: пакет точок «Маячка» щоп'ятнадцять секунд не тягне зайвий запит
        maxAge: 600,
    };
    app.use((0, request_timing_1.requestTiming)());
    // gzip для JSON (каталоги/оголошення стискаються в 5–10×); маленькі відповіді не чіпаємо
    app.use((0, compression_1.default)({ threshold: 1024 }));
    app.use((0, cors_1.default)(corsOptions));
    // Повний датасет транспорту міста — один PUT від адміна; Житомир (трамвай, тролейбуси й автобуси, ~4,5 тис. рейсів)
    // важить ~1,7 МБ, тож цьому шляху — більший ліміт. Тіло, розібране тут, загальний парсер нижче вже не чіпає.
    const bigDatasetJson = express_1.default.json({ limit: '8mb' });
    // лише для адміна: решта йде звичайним лімітом і далі — у 401 від requireAdmin
    app.put('/transport/dataset', (req, res, next) => ((0, require_admin_1.isAdminRequest)(req) ? bigDatasetJson(req, res, next) : next()));
    // Події людей від інших сервісів (routes/people.ts): підпис рахується від сирого тіла, тож його зберігаємо тут
    app.post('/people/events', express_1.default.json({ limit: '1mb', verify: (req, _res, buf) => void (req.rawBody = Buffer.from(buf)) }));
    app.use(express_1.default.json({ limit: '2mb' }));
    app.use('/poputky', (0, poputky_1.createPoputkyRouter)({ prisma }));
    const ADMIN_PASSWORD = (0, require_admin_1.resolveAdminPassword)(deps.adminPassword);
    if (!deps.adminPassword && !process.env.ADMIN_PASSWORD && process.env.NODE_ENV === 'production') {
        console.warn('[KYIV-MALYN-BACKEND] ADMIN_PASSWORD не задано — адмінка відкрита dev-паролем');
    }
    (0, require_admin_1.setAdminPassword)(app, ADMIN_PASSWORD);
    app.use((0, public_routes_1.createPublicRoutesRouter)({ codeVersion: exports.CODE_VERSION }));
    app.use((0, admin_session_1.createAdminSessionRouter)({ adminPassword: ADMIN_PASSWORD }));
    app.use((0, admin_maintenance_1.createAdminMaintenanceRouter)({ prisma }));
    // Один ключ підпису Telegram Login для всіх особистих маршрутів
    const telegramBotToken = deps.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? null;
    app.use((0, schedules_bookings_1.createSchedulesBookingsRouter)({ prisma, telegramBotToken, ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
    app.use((0, trip_points_1.createTripPointsRouter)({ prisma }));
    app.use((0, trip_routes_1.createTripRoutesRouter)({ prisma }));
    app.use((0, user_profile_1.createUserProfileRouter)({
        prisma,
        telegramBotToken,
        notifyAdmin: telegram_1.sendAdminAlertHtml,
    }));
    app.use((0, viber_listings_user_1.createViberListingsUserRouter)({ prisma, telegramBotToken }));
    app.use((0, telegram_routes_1.createTelegramRoutesRouter)({ prisma }));
    app.use((0, rideshare_1.createRideshareRouter)({ prisma, telegramBotToken }));
    app.use((0, viber_listings_1.createViberListingsRouter)({ prisma }));
    app.use((0, admin_persons_1.createAdminPersonsRouter)({ prisma }));
    app.use((0, admin_messaging_1.createAdminMessagingRouter)({ prisma }));
    app.use((0, admin_viber_analytics_1.createAdminViberAnalyticsRouter)({ prisma }));
    app.use((0, admin_referrals_1.createAdminReferralsRouter)({ prisma }));
    app.use((0, admin_lunch_1.createAdminLunchRouter)({ prisma }));
    app.use((0, admin_dzhura_1.createAdminDzhuraRouter)({ prisma }));
    // одна «дорога містом» на весь сервер: лічильник Google, пауза після відмови й фонове навчання — спільні (index.ts)
    const dovedeSettings = deps.dovedeSettings ?? (0, settings_1.createDovedeSettings)({ prisma });
    const dovedeAccess = deps.dovedeAccess ?? (0, access_1.dovedeAccessFromSettings)(dovedeSettings);
    app.use((0, admin_dovede_1.createAdminDovedeRouter)({ prisma, understand: deps.dovedeUnderstand, access: dovedeAccess, ...(deps.cityRoutes ? { cityRoutes: deps.cityRoutes } : {}), settings: dovedeSettings, ...(deps.cityCampaigns ? { campaigns: deps.cityCampaigns } : {}), ...(deps.kyivGps ? { kyivGps: deps.kyivGps } : {}) }));
    app.use((0, site_settings_1.createSiteSettingsRouter)({ prisma, ...(deps.zubastykPhones ? { zubastykPhones: deps.zubastykPhones } : {}) }));
    app.use((0, ads_1.createAdsRouter)({ prisma, adminPassword: ADMIN_PASSWORD, access: dovedeAccess }));
    app.use((0, people_1.createPeopleRouter)({ prisma, ...(deps.peopleIngestSecret ? { ingestSecret: deps.peopleIngestSecret } : {}), ...(deps.now ? { now: () => deps.now().getTime() } : {}), ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
    app.use((0, admin_notification_settings_1.createAdminNotificationSettingsRouter)({ prisma }));
    // подарунок пасажирові № 1000 з наклейок (passenger-gift.ts)
    app.use((0, passenger_gift_1.createPassengerGiftRouter)({ prisma, notifyAdmin: deps.notifyPassengerGift ?? telegram_1.sendAdminAlertHtml, ...(deps.now ? { now: deps.now } : {}), ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
    // «Маячок», фаза 5: одні налаштування поїздок і один кеш поїздок на табло — для публічного табло й адмінки
    const ridesSettings = deps.rides?.settings ?? (0, settings_2.createRidesSettings)(prisma);
    const ridersLive = (0, public_live_1.createRidersLive)({ prisma, settings: ridesSettings, loadDataset: (cityCode) => (0, local_transport_1.loadTransportDataset)(prisma, cityCode) });
    app.use((0, transport_1.createTransportRouter)({
        prisma,
        adminPassword: ADMIN_PASSWORD,
        ridersLive,
        sourceWatch: { notify: telegram_1.sendAdminAlertHtml, ...deps.sourceWatch },
        ...(deps.lvivGtfsSync ? { lvivGtfsSync: deps.lvivGtfsSync } : {}),
        ...(deps.trackersLive ? { trackersLive: deps.trackersLive } : {}),
        ...(deps.now ? { now: deps.now } : {}),
    }));
    // «Маячок»: поїздки пасажирів із GPS телефона (rides/store.ts)
    app.use((0, transport_rides_1.createTransportRidesRouter)({
        prisma,
        adminPassword: ADMIN_PASSWORD,
        settings: ridesSettings,
        ridersLive,
        ...(deps.rides ? { rides: deps.rides.rides } : {}),
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}),
    }));
    // Глобальний обробник помилок — завжди повертаємо JSON
    app.use((err, _req, res, _next) => {
        console.error('❌ Unhandled error:', err);
        res.status(500).json({ error: 'Помилка сервера' });
    });
    return app;
}
/** Список зареєстрованих роутів для логів (Express 4) */
function getRegisteredRoutes(app) {
    const routes = [];
    try {
        const router = app._router;
        const stack = router?.stack ?? [];
        // Express 4 не зберігає шлях монтування роутера (`app.use('/poputky', r)`) — лише regexp виду
        // /^\/poputky\/?(?=\/|$)/i; відновлюємо префікс із нього, інакше `/poputky/search` виглядав би як `/search`
        function mountPath(layer) {
            if (layer.route?.path)
                return layer.route.path;
            if (typeof layer.path === 'string')
                return layer.path;
            const m = /^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/.exec(layer.regexp?.source ?? '');
            return m ? '/' + m[1].replace(/\\\//g, '/') : '';
        }
        function walk(layer, prefix = '') {
            if (!layer)
                return;
            const path = (prefix + mountPath(layer)).replace(/\/\//g, '/') || '/';
            if (layer.route) {
                const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]);
                methods.forEach((m) => routes.push(`${m.toUpperCase()} ${path}`));
            }
            if (layer.name === 'router' && layer.handle?.stack) {
                layer.handle.stack.forEach((l) => walk(l, path));
            }
        }
        stack.forEach((layer) => walk(layer));
    }
    catch (e) {
        console.warn('[KYIV-MALYN-BACKEND] Could not list routes:', e);
    }
    return [...new Set(routes)].sort();
}
var support_phone_route_1 = require("./support-phone-route");
Object.defineProperty(exports, "getSupportPhoneForRoute", { enumerable: true, get: function () { return support_phone_route_1.getSupportPhoneForRoute; } });
