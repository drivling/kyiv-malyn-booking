"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTransportRidesRouter = createTransportRidesRouter;
/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): поїздка пасажира з GPS телефона — `src/rides/store.ts`.
 * Місто — `?city=` у GET і `city` в тілі POST, як у решти транспорту; без нього — Малин.
 *
 * Публічні (хто може їхати, вирішує сервер за анонімним id браузера; номер і секрет поїздки — лише в тілі, бо
 * шляхи пишуться в лог):
 * - GET  /transport/rides/config?clientId= — `{ enabled, allowed, reason, consentVersion, sendEverySec, minStops }`.
 *   Він же аварійний вимикач: кнопка «Я їду цим» зʼявляється, лише коли `enabled`. `reason`, коли не `allowed`:
 *   `off` — вимкнено (або не в цьому місті), `phone` — браузер не лишав номера, `testers` — номер не у списку.
 * - POST /transport/rides `{ clientId, clientRideId, routeId, tripId?, stopId?, consent: true }` → 201
 *   `{ ride, secret }`; повтор з тим самим `clientRideId` — 200 і та сама поїздка (ліміту стартів не витрачає).
 *   403 — немає доступу, 404 — маршрут, 429 — забагато нових стартів.
 * - POST /transport/rides/points `{ rideId, secret, sentAt, fixes: [{ t, lat, lng, acc? }] }` → `{ ride }`.
 *   Завершена поїздка відповідає підсумком (`ride.status: 'ended'`) і нічого не пише. 404 — не та поїздка чи секрет.
 * - POST /transport/rides/end `{ rideId, secret, pressedAt?, sentAt?, fixes? }` → `{ ride }` — «Завершити поїздку».
 *
 * Адмін:
 * - GET /admin/transport/rides?status=&limit= — останні поїздки міста; GET /admin/transport/rides/:id — одна, з
 *   планом і треком.
 * - GET / PUT /admin/transport/rides/settings — налаштування `transport.rides` (`{ value }`, `null` — типові);
 *   ключ, якого розбір не прийняв би, — 400 зі списком.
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
function createTransportRidesRouter(deps) {
    const r = (0, express_1.Router)();
    const { prisma } = deps;
    const now = deps.now ?? (() => new Date());
    const settings = deps.settings ?? (0, settings_1.createRidesSettings)(prisma);
    const rides = deps.rides ?? (0, store_2.createRides)({ prisma, settings });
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
        if (cfg.access === 'testers' && !cfg.testers.includes(person.phone))
            return { allowed: false, reason: 'testers' };
        return { allowed: true, personId: person.personId };
    }
    r.get('/transport/rides/config', async (req, res) => {
        try {
            const city = await (0, transport_city_1.resolveTransportCity)(prisma, req, req.query.city);
            const cfg = await settings.get();
            const access = city ? await accessOf(req, city.cityCode, (0, site_phone_1.siteClientId)(req.query.clientId)) : { allowed: false, reason: 'off' };
            res.set('Cache-Control', 'private, no-store');
            res.json({
                enabled: !!city && cfg.enabled && cfg.cities.includes(city.cityCode),
                allowed: access.allowed,
                reason: access.allowed ? null : access.reason,
                consentVersion: session_1.RIDE_CONSENT_VERSION,
                sendEverySec: cfg.session.sendEverySec,
                minStops: cfg.reward.tiers[0]?.minStops ?? 0,
            });
        }
        catch (e) {
            console.error('[GET /transport/rides/config]', e instanceof Error ? e.message : e);
            // вимикач: коли бекенд не може відповісти, кнопки немає
            res.status(500).json({ enabled: false, allowed: false, reason: 'off' });
        }
    });
    r.post('/transport/rides', async (req, res) => {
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
                res.json({ ride: (0, session_1.rideView)(known, cfg), secret: known.secret });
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
            res.json({ ride: (0, session_1.rideView)(ride, await settings.get()) });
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
            res.json({ ride: (0, session_1.rideView)(ride, await settings.get()) });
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
