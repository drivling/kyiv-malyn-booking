import express from 'express';
import cors from 'cors';
import compression from 'compression';
import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { createPoputkyRouter } from './routes/poputky';
import { createPublicRoutesRouter } from './routes/public-routes';
import { createAdminSessionRouter } from './routes/admin-session';
import { createAdminMaintenanceRouter } from './routes/admin-maintenance';
import { createSchedulesBookingsRouter } from './routes/schedules-bookings';
import { createTripPointsRouter } from './routes/trip-points';
import { createTripRoutesRouter } from './routes/trip-routes';
import { createUserProfileRouter } from './routes/user-profile';
import { sendAdminAlertHtml } from './telegram';
import { createViberListingsUserRouter } from './routes/viber-listings-user';
import { createTelegramRoutesRouter } from './routes/telegram-routes';
import { createRideshareRouter } from './routes/rideshare';
import { createViberListingsRouter } from './routes/viber-listings';
import { createAdminPersonsRouter } from './routes/admin-persons';
import { createAdminMessagingRouter } from './routes/admin-messaging';
import { createAdminViberAnalyticsRouter } from './routes/admin-viber-analytics';
import { createAdminReferralsRouter } from './routes/admin-referrals';
import { createAdminLunchRouter } from './routes/admin-lunch';
import { createAdminDzhuraRouter } from './routes/admin-dzhura';
import { createAdminDovedeRouter } from './routes/admin-dovede';
import type { KyivGpsRecorder } from './dovede/kyiv-kpt-gps';
import { createAdsRouter } from './routes/ads';
import { createPeopleRouter } from './routes/people';
import { createPassengerGiftRouter } from './routes/passenger-gift';
import type { MetaSender } from './people/meta-capi';
import type { UnderstandFn } from './dovede/understand';
import type { CityRoutes } from './dovede/city-route';
import { createDovedeSettings, type DovedeSettings } from './dovede/settings';
import type { CityCampaigns } from './dovede/city-campaign';
import type { ZubastykPhonesStore } from './zubastyk-phones';
import { createSiteSettingsRouter } from './routes/site-settings';
import { dovedeAccessFromSettings, type DovedeAccessConfig } from './dovede/access';
import { createAdminNotificationSettingsRouter } from './routes/admin-notification-settings';
import { createTransportRouter } from './routes/transport';
import { createTransportRidesRouter } from './routes/transport-rides';
import type { Rides } from './rides/store';
import { createRidesSettings, type RidesSettings } from './rides/settings';
import { createRidersLive } from './rides/public-live';
import { loadTransportDataset } from './local-transport';
import type { SourceWatchDeps } from './transport-source-watch';
import type { LvivGtfsSync } from './lviv-gtfs-sync';
import type { TrackersLive } from './trackers/store';
import { requestTiming } from './middleware/request-timing';
import { materializeTelegramUserSession } from './telegram-user-session';
import { isAdminRequest, resolveAdminPassword, setAdminPassword } from './middleware/require-admin';

export type CreateAppDeps = {
  prisma: PrismaClient;
  /** Якщо не задано — `process.env.ADMIN_PASSWORD` або dev-fallback */
  adminPassword?: string;
  /**
   * Ключ перевірки підпису Telegram Login на `/user/*` і на решті особистих маршрутів
   * (`DELETE /bookings/:id/by-user`, `PATCH /viber-listings/:id/(deactivate/)by-user`, `POST /rideshare/request`;
   * telegram-login-auth.ts). Якщо не задано — `process.env.TELEGRAM_BOT_TOKEN`; без токена ці маршрути
   * відповідають 503, а не пропускають без перевірки.
   */
  telegramBotToken?: string | null;
  /**
   * «Доведе»: розбір питання через Claude (dovede/understand.ts). Не задано — клієнт з `ANTHROPIC_API_KEY`;
   * null — без ключа (ендпоінт відповідає 503 `fallback: 'local'`); у тестах — заглушка.
   */
  dovedeUnderstand?: UnderstandFn | null;
  /** «Доведе»: хто відкриває сторінку (dovede/access.ts). Не задано — `DOVEDE_PUBLIC` / `DOVEDE_PASSWORD` */
  dovedeAccess?: DovedeAccessConfig;
  /** «Доведе» · дорога містом: той самий обʼєкт, що й у фонового навчання (index.ts); немає — роутер створить свій */
  cityRoutes?: CityRoutes;
  /** «Доведе» · налаштування з адмінки: той самий обʼєкт, що в `cityRoutes` (index.ts); немає — роутер створить свій */
  dovedeSettings?: DovedeSettings;
  /** «Доведе» · кампанії навчання міста: той самий обʼєкт, що веде фонова задача (index.ts); немає — роутер створить свій */
  cityCampaigns?: CityCampaigns;
  /** «Доведе» · запис онлайн-руху Києва (крок 8г): стан останнього тіку для адмінки; немає — запис вимкнено */
  kyivGps?: Pick<KyivGpsRecorder, 'status'>;
  /** Телефони «Зубастика» (zubastyk-phones.ts): той самий обʼєкт, що оновлює памʼять у index.ts; немає — роутер створить свій */
  zubastykPhones?: ZubastykPhonesStore;
  /** Стеження за джерелами розкладу (transport-source-watch.ts): тести підміняють мережу й сповіщення */
  sourceWatch?: Partial<SourceWatchDeps>;
  /** Автооновлення транспорту Львова з GTFS (lviv-gtfs-sync.ts): той самий обʼєкт, що й у таймера index.ts; тести підміняють */
  lvivGtfsSync?: LvivGtfsSync;
  /** Живий час за трекерами автобусів (trackers/store.ts); не задано — роутер транспорту створить свій. Тести підміняють */
  trackersLive?: TrackersLive;
  /** Годинник «Факту прибуття» (arrival-reports.ts): вікна прийому, доба рейсу, відсів повторів. Не задано — `new Date()`; тести фіксують час */
  now?: () => Date;
  /** Секрет POST /people/events (routes/people.ts); не задано — PEOPLE_INGEST_SECRET. Тести підставляють свій */
  peopleIngestSecret?: () => string | undefined;
  /** Відправник подій у Meta (people/meta-capi.ts): дії гостей закладів, бронювання з сайту, «лишив номер»; не задано — з `META_CAPI_TOKEN`, null — вимкнено. Тести підставляють свій */
  metaSend?: MetaSender | null;
  /** Повідомлення власнику про подарунок пасажирові № 1000 (routes/passenger-gift.ts); не задано — адмін-чат бота. Тести підставляють свій */
  notifyPassengerGift?: (html: string) => Promise<boolean>;
  /** «Маячок» (rides/store.ts, rides/settings.ts): ті самі обʼєкти, що в сторожа поїздок (index.ts); немає — роутер створить свої */
  rides?: { rides: Rides; settings: RidesSettings };
};

// Маркер версії коду — змінити при оновленні, щоб у логах Railway було видно новий деплой
export const CODE_VERSION = 'viber-v2-2026';

// Лог при завантаженні модуля — якщо це є в Deploy Logs, деплой новий
console.log('[KYIV-MALYN-BACKEND] BOOT codeVersion=' + CODE_VERSION + ' build=' + (typeof __dirname !== 'undefined' ? 'node' : 'unknown'));

// Telethon-сесія акаунта власника: зі змінної TELEGRAM_USER_SESSION_BASE64 (Railway) у файл
// telegram-user/session_telegram_user.session. У git файлу немає — див. src/telegram-user-session.ts.
const userSession = materializeTelegramUserSession();
if (userSession.status === 'written') {
  console.log(`[KYIV-MALYN-BACKEND] Telegram user session written from TELEGRAM_USER_SESSION_BASE64 (${userSession.bytes} bytes)`);
} else if (userSession.status === 'invalid') {
  console.error(`[KYIV-MALYN-BACKEND] TELEGRAM_USER_SESSION_BASE64 ignored: ${userSession.error}`);
}
// Локально (без змінної): файл сесії, створений auth_session.py поруч зі скриптами
if (!process.env.TELEGRAM_USER_SESSION_PATH?.trim() && process.env.TELEGRAM_API_ID?.trim() && process.env.TELEGRAM_API_HASH?.trim()) {
  const defaultSessionPath = path.join(process.cwd(), 'telegram-user', 'session_telegram_user');
  const defaultSessionFile = defaultSessionPath + '.session';
  if (fs.existsSync(defaultSessionFile)) {
    process.env.TELEGRAM_USER_SESSION_PATH = defaultSessionPath;
    console.log('[KYIV-MALYN-BACKEND] Telegram user session loaded from local file telegram-user/session_telegram_user.session');
  }
}

export function createApp(deps: CreateAppDeps): express.Application {
const prisma = deps.prisma;
const app = express();

// CORS: дозволяємо фронт (malin.kiev.ua, korosten.kiev.ua + Railway preview)
const allowedOrigins = [
  'https://malin.kiev.ua',
  'https://www.malin.kiev.ua',
  'https://korosten.kiev.ua',
  'https://www.korosten.kiev.ua',
  'http://localhost:5173',
  'http://localhost:3000',
];
const corsOptions: cors.CorsOptions = {
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.some((o) => origin === o || origin.endsWith('.railway.app'))) {
      cb(null, true);
    } else {
      cb(null, true); // для зручності залишаємо приймати всі; за потреби звужте
    }
  },
  credentials: true,
  // відповідь на OPTIONS браузер памʼятає 10 хв: пакет точок «Маячка» щоп'ятнадцять секунд не тягне зайвий запит
  maxAge: 600,
};
app.use(requestTiming());
// gzip для JSON (каталоги/оголошення стискаються в 5–10×); маленькі відповіді не чіпаємо
app.use(compression({ threshold: 1024 }));
app.use(cors(corsOptions));
// Повний датасет транспорту міста — один PUT від адміна; Житомир (трамвай, тролейбуси й автобуси, ~4,5 тис. рейсів)
// важить ~1,7 МБ, тож цьому шляху — більший ліміт. Тіло, розібране тут, загальний парсер нижче вже не чіпає.
const bigDatasetJson = express.json({ limit: '8mb' });
// лише для адміна: решта йде звичайним лімітом і далі — у 401 від requireAdmin
app.put('/transport/dataset', (req, res, next) => (isAdminRequest(req) ? bigDatasetJson(req, res, next) : next()));
// Події людей від інших сервісів (routes/people.ts): підпис рахується від сирого тіла, тож його зберігаємо тут
app.post(
  '/people/events',
  express.json({ limit: '1mb', verify: (req, _res, buf) => void ((req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf)) }),
);
app.use(express.json({ limit: '2mb' }));
app.use('/poputky', createPoputkyRouter({ prisma }));

const ADMIN_PASSWORD = resolveAdminPassword(deps.adminPassword);
if (!deps.adminPassword && !process.env.ADMIN_PASSWORD && process.env.NODE_ENV === 'production') {
  console.warn('[KYIV-MALYN-BACKEND] ADMIN_PASSWORD не задано — адмінка відкрита dev-паролем');
}
setAdminPassword(app, ADMIN_PASSWORD);

app.use(createPublicRoutesRouter({ codeVersion: CODE_VERSION }));
app.use(createAdminSessionRouter({ adminPassword: ADMIN_PASSWORD }));
app.use(createAdminMaintenanceRouter({ prisma }));
// Один ключ підпису Telegram Login для всіх особистих маршрутів
const telegramBotToken = deps.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? null;

app.use(createSchedulesBookingsRouter({ prisma, telegramBotToken, ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
app.use(createTripPointsRouter({ prisma }));
app.use(createTripRoutesRouter({ prisma }));

app.use(
  createUserProfileRouter({
    prisma,
    telegramBotToken,
    notifyAdmin: sendAdminAlertHtml,
  }),
);
app.use(createViberListingsUserRouter({ prisma, telegramBotToken }));
app.use(createTelegramRoutesRouter({ prisma }));
app.use(createRideshareRouter({ prisma, telegramBotToken }));
app.use(createViberListingsRouter({ prisma }));
app.use(createAdminPersonsRouter({ prisma }));
app.use(createAdminMessagingRouter({ prisma }));
app.use(createAdminViberAnalyticsRouter({ prisma }));
app.use(createAdminReferralsRouter({ prisma }));
app.use(createAdminLunchRouter({ prisma }));
app.use(createAdminDzhuraRouter({ prisma }));
// одна «дорога містом» на весь сервер: лічильник Google, пауза після відмови й фонове навчання — спільні (index.ts)
const dovedeSettings = deps.dovedeSettings ?? createDovedeSettings({ prisma });
const dovedeAccess = deps.dovedeAccess ?? dovedeAccessFromSettings(dovedeSettings);
app.use(createAdminDovedeRouter({ prisma, understand: deps.dovedeUnderstand, access: dovedeAccess, ...(deps.cityRoutes ? { cityRoutes: deps.cityRoutes } : {}), settings: dovedeSettings, ...(deps.cityCampaigns ? { campaigns: deps.cityCampaigns } : {}), ...(deps.kyivGps ? { kyivGps: deps.kyivGps } : {}) }));
app.use(createSiteSettingsRouter({ prisma, ...(deps.zubastykPhones ? { zubastykPhones: deps.zubastykPhones } : {}) }));
app.use(createAdsRouter({ prisma, adminPassword: ADMIN_PASSWORD, access: dovedeAccess }));
app.use(createPeopleRouter({ prisma, ...(deps.peopleIngestSecret ? { ingestSecret: deps.peopleIngestSecret } : {}), ...(deps.now ? { now: () => deps.now!().getTime() } : {}), ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
app.use(createAdminNotificationSettingsRouter({ prisma }));
// подарунок пасажирові № 1000 з наклейок (passenger-gift.ts)
app.use(createPassengerGiftRouter({ prisma, notifyAdmin: deps.notifyPassengerGift ?? sendAdminAlertHtml, ...(deps.now ? { now: deps.now } : {}), ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) }));
// «Маячок», фаза 5: одні налаштування поїздок і один кеш поїздок на табло — для публічного табло й адмінки
const ridesSettings = deps.rides?.settings ?? createRidesSettings(prisma);
const ridersLive = createRidersLive({ prisma, settings: ridesSettings, loadDataset: (cityCode) => loadTransportDataset(prisma, cityCode) });
app.use(
  createTransportRouter({
    prisma,
    adminPassword: ADMIN_PASSWORD,
    ridersLive,
    sourceWatch: { notify: sendAdminAlertHtml, ...deps.sourceWatch },
    ...(deps.lvivGtfsSync ? { lvivGtfsSync: deps.lvivGtfsSync } : {}),
    ...(deps.trackersLive ? { trackersLive: deps.trackersLive } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  }),
);

// «Маячок»: поїздки пасажирів із GPS телефона (rides/store.ts)
app.use(
  createTransportRidesRouter({
    prisma,
    adminPassword: ADMIN_PASSWORD,
    settings: ridesSettings,
    ridersLive,
    ...(deps.rides ? { rides: deps.rides.rides } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}),
  }),
);

// Глобальний обробник помилок — завжди повертаємо JSON
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('❌ Unhandled error:', err);
  res.status(500).json({ error: 'Помилка сервера' });
});

  return app;
}

/** Список зареєстрованих роутів для логів (Express 4) */
export function getRegisteredRoutes(app: express.Application): string[] {
  const routes: string[] = [];
  try {
    const router = (app as any)._router;
    const stack = router?.stack ?? [];
    // Express 4 не зберігає шлях монтування роутера (`app.use('/poputky', r)`) — лише regexp виду
    // /^\/poputky\/?(?=\/|$)/i; відновлюємо префікс із нього, інакше `/poputky/search` виглядав би як `/search`
    function mountPath(layer: any): string {
      if (layer.route?.path) return layer.route.path;
      if (typeof layer.path === 'string') return layer.path;
      const m = /^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/.exec(layer.regexp?.source ?? '');
      return m ? '/' + m[1].replace(/\\\//g, '/') : '';
    }
    function walk(layer: any, prefix = '') {
      if (!layer) return;
      const path = (prefix + mountPath(layer)).replace(/\/\//g, '/') || '/';
      if (layer.route) {
        const methods = Object.keys(layer.route.methods).filter((m: string) => layer.route.methods[m]);
        methods.forEach((m: string) => routes.push(`${m.toUpperCase()} ${path}`));
      }
      if (layer.name === 'router' && layer.handle?.stack) {
        layer.handle.stack.forEach((l: any) => walk(l, path));
      }
    }
    stack.forEach((layer: any) => walk(layer));
  } catch (e) {
    console.warn('[KYIV-MALYN-BACKEND] Could not list routes:', e);
  }
  return [...new Set(routes)].sort();
}

export { getSupportPhoneForRoute } from './support-phone-route';
