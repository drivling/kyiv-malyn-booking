"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseReportDays = parseReportDays;
exports.createTransportRidesRouter = createTransportRidesRouter;
/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): поїздка пасажира з GPS телефона — `src/rides/store.ts`.
 * Місто — `?city=` у GET і `city` в тілі POST, як у решти транспорту; без нього — Малин.
 *
 * Публічні (хто може їхати, вирішує сервер за анонімним id браузера; номер і секрет поїздки — лише в тілі, бо
 * шляхи пишуться в лог):
 * - GET  /transport/rides/config?clientId= — `{ enabled, allowed, reason, consentVersion, sendEverySec, minStops,
 *   reward, points }`. Він же аварійний вимикач: кнопка «Я їду цим» зʼявляється, лише коли `enabled`. `reason`, коли
 *   не `allowed`: `off` — вимкнено (або не в цьому місті), `phone` — браузер не лишав номера, `testers` — номер не у
 *   списку, `blocked` — людину відключено. `reward` — правила балів (рівні, денний ліміт, поріг виплати); `points` —
 *   баланс людини й зарахованих сьогодні поїздок (лише коли номер відомий).
 * - POST /transport/rides `{ clientId, clientRideId, routeId, tripId?, stopId?, consent: true, age14: true,
 *   consentVersion }` → 201 `{ ride, secret }`; повтор з тим самим `clientRideId` — 200 і та сама поїздка (ліміту
 *   стартів не витрачає). 400 — без згоди чи «Мені вже є 14 років», 409 `reason: 'consent'` — вкладка показала старий
 *   текст згоди (перевіряється першим: `consent: true` без поточної версії), 403 — немає доступу, 404 — маршрут, 429 — забагато нових стартів.
 * - POST /transport/rides/points `{ rideId, secret, sentAt, fixes: [{ t, lat, lng, acc? }], stillRidingAt? }` → `{ ride }`;
 *   `stillRidingAt` — людина відповіла «Ні, я ще їду» на «Схоже, ви вийшли» (`ride.alighting`), мить за годинником телефона.
 *   Завершена поїздка відповідає підсумком (`ride.status: 'ended'`) і нічого не пише. 404 — не та поїздка чи секрет.
 * - POST /transport/rides/end `{ rideId, secret, pressedAt?, sentAt?, fixes? }` → `{ ride }` — «Завершити поїздку».
 *   Завершена поїздка людини з номером несе `ride.reward` — бали за неї й баланс (rides/rewards.ts).
 *
 * Адмін:
 * - GET /admin/transport/rides?status=&limit= — останні поїздки міста; GET /admin/transport/rides/:id — одна, з
 *   планом і треком.
 * - GET / PUT /admin/transport/rides/settings — налаштування `transport.rides` (`{ value }`, `null` — типові);
 *   ключ, якого розбір не прийняв би, — 400 зі списком.
 *
 * Адмін, фаза 3 («у тіні»: людям нічого не показується):
 * - GET /admin/transport/live?city= — що табло показало б із поїздок, що зараз на лінії (`rides/live.ts`), поруч із
 *   тим, що воно показує (чи показало б) із позначок «Факт прибуття» (`transport-live.ts`), і які перемикачі ввімкнено.
 * - GET /admin/transport/rides/accuracy?city=&days= (1–90, типово 30) — звіт точності (`rides/accuracy.ts`).
 * - GET /admin/transport/rides/findings?city=&days= (7–180, типово 56) — знахідки графіка (`rides/findings.ts`).
 * - GET /transport/sticker-wall/rides?key=&city= — сьогоднішні поїздки для стіни наклейок (`rides/wall.ts`): ключ стіни
 *   (HMAC від ADMIN_PASSWORD, лише читання), без людей, браузерів і координат.
 *
 * Адмін, фаза 4 (бали):
 * - GET  /admin/transport/rides/rewards?city= — люди з балансом, виплати (спершу ті, що чекають), останні нарахування.
 * - POST /admin/transport/rides/payouts/:id `{ action: 'paid' | 'cancel', note? }` — поповнили / скасувати виплату.
 * - POST /admin/transport/rides/:id/reward `{ action: 'void' | 'restore', reason? }` — анулювати бали поїздки чи повернути.
 *   Відключити людину — номер у `blocked` налаштування `transport.rides`.
 */
const express_1 = require("express");
const require_admin_1 = require("../middleware/require-admin");
const store_1 = require("../people/store");
const site_phone_1 = require("../people/site-phone");
const sticker_scans_1 = require("../sticker-scans");
const transport_city_1 = require("../transport-city");
const session_1 = require("../rides/session");
const settings_1 = require("../rides/settings");
const store_2 = require("../rides/store");
const rewards_1 = require("../rides/rewards");
const accuracy_1 = require("../rides/accuracy");
const findings_1 = require("../rides/findings");
const public_live_1 = require("../rides/public-live");
const local_transport_1 = require("../local-transport");
const kyiv_time_1 = require("../kyiv-time");
const sticker_wall_1 = require("../sticker-wall");
const wall_1 = require("../rides/wall");
const transport_live_1 = require("../transport-live");
const transport_live_settings_1 = require("../transport-live-settings");
/** `?days=`: ціле в межах; немає — типове; інше — null (400) */
function parseReportDays(raw, def, min, max) {
    if (raw === undefined || raw === null || raw === '')
        return def;
    const n = Number(raw);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
/** позначок «Факт прибуття» за період у звіті не більше за це */
const REPORTS_MAX = 20000;
/** Коментар власника до виплати чи анулювання: до 300 знаків, порожнє — null */
const adminNote = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null);
function createTransportRidesRouter(deps) {
    const r = (0, express_1.Router)();
    const { prisma } = deps;
    const now = deps.now ?? (() => new Date());
    const settings = deps.settings ?? (0, settings_1.createRidesSettings)(prisma);
    const rides = deps.rides ??
        (0, store_2.createRides)({ prisma, settings, ...(deps.notifyAdmin ? { notifyAdmin: deps.notifyAdmin } : {}), ...(deps.metaSend !== undefined ? { metaSend: deps.metaSend } : {}) });
    const liveSettings = deps.liveSettings ?? (0, transport_live_settings_1.createLiveSettings)(prisma);
    const loadDataset = deps.loadDataset ?? ((cityCode) => (0, local_transport_1.loadTransportDataset)(prisma, cityCode));
    const ridersLive = deps.ridersLive ?? (0, public_live_1.createRidersLive)({ prisma, settings, loadDataset });
    const startsPerAddress = (0, site_phone_1.createAttemptLimiter)(60, 3600000, () => now().getTime());
    const startsPerBrowser = (0, site_phone_1.createAttemptLimiter)(30, 24 * 3600000, () => now().getTime());
    /** Чи може цей браузер почати поїздку в цьому місті; `personId` — людина з номером (у власника з адмін-токеном може не бути) */
    async function accessOf(req, cityCode, clientId) {
        const cfg = await settings.get();
        if (!cfg.enabled || !cfg.cities.includes(cityCode))
            return { allowed: false, reason: 'off' };
        const person = clientId ? await (0, store_1.phonePersonOf)(prisma, clientId) : null;
        if ((0, require_admin_1.isAdminRequest)(req))
            return { allowed: true, personId: person?.personId ?? null };
        if (!person)
            return { allowed: false, reason: 'phone' };
        if (cfg.blocked.includes(person.phone))
            return { allowed: false, reason: 'blocked' };
        if (cfg.access === 'testers' && !cfg.testers.includes(person.phone))
            return { allowed: false, reason: 'testers' };
        return { allowed: true, personId: person.personId };
    }
    /** Поїздка для браузера; завершена — разом із тим, що вона дала в балах */
    async function viewWithReward(ride, cfg) {
        const reward = ride.status === 'active' ? null : await rides.rewards.viewOf(ride.cityCode, ride.id, cfg);
        return (0, session_1.rideView)(ride, cfg, reward);
    }
    /** Стіна наклейок (фаза 6): сьогоднішні поїздки міста — стіна святкує кожну зараховану */
    r.get('/transport/sticker-wall/rides', async (req, res) => {
        res.set({ 'Cache-Control': 'no-store' });
        if (!deps.adminPassword || !(0, sticker_wall_1.isStickerWallKey)(req.query.key, deps.adminPassword)) {
            res.status(403).json({ error: 'Invalid wall key' });
            return;
        }
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        try {
            const cfg = await settings.get();
            res.json(await (0, wall_1.rideWallSnapshot)(prisma, { cityCode, minStops: cfg.reward.tiers[0]?.minStops ?? 1, now: now() }));
        }
        catch (e) {
            console.error('[GET /transport/sticker-wall/rides]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to load rides for the wall' });
        }
    });
    r.get('/transport/rides/config', async (req, res) => {
        try {
            const city = await (0, transport_city_1.resolveTransportCity)(prisma, req, req.query.city);
            const cfg = await settings.get();
            const access = city ? await accessOf(req, city.cityCode, (0, site_phone_1.siteClientId)(req.query.clientId)) : { allowed: false, reason: 'off' };
            const points = city && access.allowed && access.personId != null ? await rides.rewards.pointsOf(city.cityCode, access.personId, now()) : null;
            res.set('Cache-Control', 'private, no-store');
            res.json({
                enabled: !!city && cfg.enabled && cfg.cities.includes(city.cityCode),
                allowed: access.allowed,
                reason: access.allowed ? null : access.reason,
                consentVersion: session_1.RIDE_CONSENT_VERSION,
                sendEverySec: cfg.session.sendEverySec,
                minStops: cfg.reward.tiers[0]?.minStops ?? 0,
                reward: { tiers: cfg.reward.tiers, dailyLimit: cfg.reward.dailyLimit, payoutPoints: cfg.reward.payoutPoints, payoutUah: cfg.reward.payoutUah },
                points,
            });
        }
        catch (e) {
            console.error('[GET /transport/rides/config]', e instanceof Error ? e.message : e);
            // вимикач: коли бекенд не може відповісти, кнопки немає
            res.status(500).json({ enabled: false, allowed: false, reason: 'off' });
        }
    });
    r.post('/transport/rides', async (req, res) => {
        // вкладка показала старий текст згоди (людина погодилась, але не з тим, що діє зараз) — хай оновить сторінку.
        // Раніше за розбір тіла: вкладка до фази 4б не шле ні `age14`, ні версії, і їй потрібна саме ця підказка, а не 400
        if (req.body?.consent === true && !(0, session_1.consentIsCurrent)(req.body)) {
            res.status(409).json({ error: 'Consent text changed', reason: 'consent', consentVersion: session_1.RIDE_CONSENT_VERSION });
            return;
        }
        const input = (0, session_1.parseRideStart)(req.body);
        if (!input) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        try {
            const city = await (0, transport_city_1.resolveTransportCity)(prisma, req, req.body?.city);
            if (!city) {
                res.status(404).json({ error: 'Unknown city' });
                return;
            }
            const access = await accessOf(req, city.cityCode, input.clientId);
            if (!access.allowed) {
                res.status(403).json({ error: 'Rides are not available', reason: access.reason });
                return;
            }
            const cfg = await settings.get();
            // сторінка після перезавантаження повертає свою поїздку тим самим запитом: це не новий старт і ліміту не витрачає
            const known = await rides.findStarted(city.cityCode, input.clientId, input.clientRideId);
            if (known) {
                res.json({ ride: await viewWithReward(known, cfg), secret: known.secret });
                return;
            }
            if (!startsPerAddress.take((0, sticker_scans_1.clientKey)(req.headers, req.ip)) || !startsPerBrowser.take(input.clientId)) {
                res.status(429).json({ error: 'Забагато спроб. Спробуйте пізніше.' });
                return;
            }
            const started = await rides.start({ ...input, cityCode: city.cityCode, personId: access.personId }, now());
            if ('error' in started) {
                res.status(404).json({ error: 'Unknown route' });
                return;
            }
            res.status(started.created ? 201 : 200).json({ ride: (0, session_1.rideView)(started.ride, cfg), secret: started.ride.secret });
        }
        catch (e) {
            console.error('[POST /transport/rides]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to start a ride' });
        }
    });
    r.post('/transport/rides/points', async (req, res) => {
        const key = (0, session_1.parseRideKey)(req.body);
        const batch = (0, session_1.parseRideBatch)(req.body);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!key || !batch || !cityCode) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        try {
            const ride = await rides.addPoints(cityCode, key, batch, now());
            if (!ride) {
                res.status(404).json({ error: 'Unknown ride' });
                return;
            }
            res.json({ ride: await viewWithReward(ride, await settings.get()) });
        }
        catch (e) {
            // без тексту помилки бази в логах не обійтись, але тіла запиту (координат) там немає
            console.error('[POST /transport/rides/points]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to save points' });
        }
    });
    r.post('/transport/rides/end', async (req, res) => {
        const key = (0, session_1.parseRideKey)(req.body);
        const batch = (0, session_1.parseRideBatch)(req.body);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!key || !batch || !cityCode) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        try {
            const at = now();
            const ride = await rides.end(cityCode, key, (0, session_1.pressedAtMs)(req.body, at.getTime()), batch.fixes.length ? batch : null, at);
            if (!ride) {
                res.status(404).json({ error: 'Unknown ride' });
                return;
            }
            res.json({ ride: await viewWithReward(ride, await settings.get()) });
        }
        catch (e) {
            console.error('[POST /transport/rides/end]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to end the ride' });
        }
    });
    r.get('/admin/transport/rides/settings', require_admin_1.requireAdmin, async (_req, res) => {
        res.set('Cache-Control', 'private, no-store');
        res.json(await settings.view(true));
    });
    r.put('/admin/transport/rides/settings', require_admin_1.requireAdmin, async (req, res) => {
        const body = (req.body ?? {});
        if (!('value' in body)) {
            res.status(400).json({ error: 'Потрібне поле value (обʼєкт або null)' });
            return;
        }
        try {
            res.json(await settings.set(body.value ?? null));
        }
        catch (e) {
            if (e instanceof settings_1.RidesSettingError) {
                res.status(400).json({ error: e.message, rejected: e.rejected });
                return;
            }
            console.error('[PUT /admin/transport/rides/settings]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to save settings' });
        }
    });
    r.get('/admin/transport/rides', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        const status = req.query.status;
        if (status !== undefined && status !== 'active' && status !== 'finalizing' && status !== 'ended') {
            res.status(400).json({ error: 'status: active | finalizing | ended' });
            return;
        }
        const limit = req.query.limit === undefined ? undefined : Number(req.query.limit);
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
            res.status(400).json({ error: 'limit: ціле від 1 до 200' });
            return;
        }
        try {
            res.set('Cache-Control', 'private, no-store');
            res.json({ cityCode, rides: await rides.list(cityCode, { ...(status ? { status } : {}), ...(limit ? { limit } : {}) }) });
        }
        catch (e) {
            console.error('[GET /admin/transport/rides]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to load rides' });
        }
    });
    /** Що табло показало б із поїздок, що зараз на лінії, поруч із позначками «Факт прибуття» */
    r.get('/admin/transport/live', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        try {
            const at = now();
            const [cfg, live] = await Promise.all([settings.get(), liveSettings.get(cityCode)]);
            // поїздки йдуть на табло лише ввімкнені й у місті з `cities` — як у `createRidersLive.forCity`
            const onBoard = cfg.enabled && cfg.cities.includes(cityCode);
            const [sources, reports] = await Promise.all([
                (0, store_2.listRidesOnLine)(prisma, cityCode, at, cfg.estimate.recentSec),
                // позначки — як табло показало б їх із обома галочками; що ввімкнено насправді — у `shown`
                (0, transport_live_1.transportLive)(prisma, cityCode, at, { delay: true, missed: true, ttlMin: live.arrivals.ttlMin }),
            ]);
            res.set('Cache-Control', 'private, no-store');
            res.json({
                cityCode,
                asOf: at.toISOString(),
                rides: await ridersLive.view(cityCode, at, sources, { estimate: cfg.estimate, unscheduledConfidence: cfg.unscheduledConfidence }),
                reports: { trips: reports.trips, warnings: reports.warnings },
                shown: {
                    reportsDelay: live.arrivals.delay,
                    reportsMissed: live.arrivals.missed,
                    ridesDelays: onBoard && cfg.publicDelays,
                    ridesUnscheduled: onBoard && cfg.publicUnscheduled,
                    unscheduledConfidence: cfg.unscheduledConfidence,
                },
            });
        }
        catch (e) {
            console.error('[GET /admin/transport/live]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to load the live layer' });
        }
    });
    r.get('/admin/transport/rides/accuracy', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        const days = parseReportDays(req.query.days, 30, 1, 90);
        if (!days) {
            res.status(400).json({ error: 'days: ціле від 1 до 90' });
            return;
        }
        try {
            const since = new Date(now().getTime() - days * 86400000);
            const [history, rows, live] = await Promise.all([
                (0, store_2.listRideHistory)(prisma, cityCode, since, { plan: true }),
                prisma.transportArrivalReport.findMany({
                    where: { cityCode, kind: 'arrived', liveStatus: 'trip', serviceDate: { gte: (0, kyiv_time_1.kyivClock)(since).date } },
                    orderBy: { id: 'desc' },
                    take: REPORTS_MAX,
                    select: { id: true, kind: true, serviceDate: true, tripId: true, stopId: true, scheduledTime: true, actualTime: true, delayMin: true, occurredAt: true, createdAt: true },
                }),
                liveSettings.get(cityCode),
            ]);
            const reports = rows
                .filter((row) => row.delayMin !== null)
                .map((row) => ({ id: row.id, serviceDate: row.serviceDate, tripId: row.tripId, stopId: row.stopId, delayMin: row.delayMin, at: (0, transport_live_1.reportAt)(row) }));
            const report = (0, accuracy_1.accuracyReport)(history.rides.map((ride) => ({ rideId: ride.rideId, plan: ride.plan, summary: ride.summary })), reports, 
            // табло тримає позначку `ttlMin` хвилин — далі воно знову показувало розклад
            { reportTtlMin: live.arrivals.ttlMin });
            res.set('Cache-Control', 'private, no-store');
            res.json({ cityCode, days, truncated: history.truncated, ...report });
        }
        catch (e) {
            console.error('[GET /admin/transport/rides/accuracy]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to build the accuracy report' });
        }
    });
    r.get('/admin/transport/rides/findings', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        const days = parseReportDays(req.query.days, 56, 7, 180);
        if (!days) {
            res.status(400).json({ error: 'days: ціле від 7 до 180' });
            return;
        }
        try {
            const since = new Date(now().getTime() - days * 86400000);
            const input = await (0, public_live_1.loadFindingsInput)(prisma, cityCode, since, loadDataset);
            const findings = (0, findings_1.scheduleFindings)(input.model, input.rides, input.reports);
            res.set('Cache-Control', 'private, no-store');
            res.json({ cityCode, days, rides: input.rides.length, reports: input.reports.length, truncated: input.truncated, ...findings });
        }
        catch (e) {
            console.error('[GET /admin/transport/rides/findings]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to build schedule findings' });
        }
    });
    r.get('/admin/transport/rides/rewards', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        if (!cityCode) {
            res.status(404).json({ error: 'Unknown city' });
            return;
        }
        try {
            res.set('Cache-Control', 'private, no-store');
            res.json(await (0, rewards_1.rewardsOverview)(prisma, cityCode, await settings.get(), now()));
        }
        catch (e) {
            console.error('[GET /admin/transport/rides/rewards]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to load rewards' });
        }
    });
    r.post('/admin/transport/rides/payouts/:id', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city ?? req.query.city);
        const id = Number(req.params.id);
        const action = req.body?.action;
        if (!cityCode || !Number.isInteger(id) || id < 1) {
            res.status(404).json({ error: 'Unknown payout' });
            return;
        }
        if (action !== 'paid' && action !== 'cancel') {
            res.status(400).json({ error: 'action: paid | cancel' });
            return;
        }
        try {
            const payout = await rides.rewards.setPayout(cityCode, id, action, adminNote(req.body?.note), now());
            if (!payout) {
                // немає такої або вже не чекає (позначили з іншої вкладки)
                res.status(409).json({ error: 'Виплата вже не чекає' });
                return;
            }
            res.json({ payout });
        }
        catch (e) {
            console.error('[POST /admin/transport/rides/payouts/:id]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to update the payout' });
        }
    });
    r.post('/admin/transport/rides/:id/reward', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city ?? req.query.city);
        const id = Number(req.params.id);
        const action = req.body?.action;
        if (!cityCode || !Number.isInteger(id) || id < 1) {
            res.status(404).json({ error: 'Unknown ride' });
            return;
        }
        if (action !== 'void' && action !== 'restore') {
            res.status(400).json({ error: 'action: void | restore' });
            return;
        }
        try {
            const reward = await rides.rewards.setVoid(cityCode, id, action, adminNote(req.body?.reason), now(), (await settings.get()).reward.dailyLimit);
            if (!reward) {
                res.status(409).json({ error: action === 'void' ? 'Бали цієї поїздки не нараховано' : 'Бали цієї поїздки не анульовано' });
                return;
            }
            res.json({ reward });
        }
        catch (e) {
            console.error('[POST /admin/transport/rides/:id/reward]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to update the reward' });
        }
    });
    r.get('/admin/transport/rides/:id', require_admin_1.requireAdmin, async (req, res) => {
        const cityCode = (0, transport_city_1.parseTransportCity)(req.query.city);
        const id = Number(req.params.id);
        if (!cityCode || !Number.isInteger(id) || id < 1) {
            res.status(404).json({ error: 'Unknown ride' });
            return;
        }
        try {
            const found = await rides.detail(cityCode, id, now());
            if (!found) {
                res.status(404).json({ error: 'Unknown ride' });
                return;
            }
            res.set('Cache-Control', 'private, no-store');
            res.json(found);
        }
        catch (e) {
            console.error('[GET /admin/transport/rides/:id]', e instanceof Error ? e.message : e);
            res.status(500).json({ error: 'Failed to load the ride' });
        }
    });
    return r;
}
