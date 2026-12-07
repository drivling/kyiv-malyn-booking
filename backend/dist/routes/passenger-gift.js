"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPassengerGiftRouter = createPassengerGiftRouter;
/**
 * Подарунок пасажирові з наклейок із круглим номером (src/passenger-gift.ts). Публічні, без адмін-токена — хто
 * пасажир, вирішує сервер за анонімним id браузера; іншим браузерам відповідь `{ gift: null }`, нічого не видаючи.
 * Перші три приймають `where: 'site'` — людина відкрила не табло, а будь-яку іншу сторінку сайту: візит не рахується,
 *   пропозицію покажемо там лише раз (src/passenger-gift.ts `siteGiftDecision`).
 * - POST /transport/passenger-gift `{ clientId, city?, where? }` — візит на табло: `{ gift: { number, offer, claimed, uah, rides } | null }`.
 *   Показ тут не рахується: відповідь могла не дійти до браузера.
 * - POST /transport/passenger-gift/shown `{ clientId, city?, watched? }` — сторінка подарунка зʼявилась на екрані: показ
 *   зараховано (раз на візит). Перший показ — повідомлення власнику в адмін-чат; `watched` — чи досмотрено ролик.
 * - POST /transport/passenger-gift/later `{ clientId, city? }` — «Спершу розклад» (якщо `shown` не дійшов — показ рахується тут).
 * - POST /transport/passenger-gift/phone `{ clientId, city?, phone, meet?, consent: true }` — номер для поповнення;
 *   повідомлення власнику з номером. 400 — не той номер чи без згоди; 404 — не пасажир із подарунком; 429 — забагато спроб.
 *   Після відповіді — подія `GiftPhone` у Meta з хешем номера (people/meta-capi.ts `siteMetaEvent`, потрібен
 *   `META_CAPI_TOKEN`; тіло може нести мітки пікселя `fbp` / `fbc`): під полем номера сказано, що він і для наших акцій.
 *   Заблокований номер у Meta не йде.
 */
const express_1 = require("express");
const passenger_gift_1 = require("../passenger-gift");
const meta_capi_1 = require("../people/meta-capi");
const site_phone_1 = require("../people/site-phone");
const sticker_scans_1 = require("../sticker-scans");
const transport_city_1 = require("../transport-city");
function createPassengerGiftRouter(deps) {
    const r = (0, express_1.Router)();
    const { prisma } = deps;
    const now = deps.now ?? (() => new Date());
    const metaSend = deps.metaSend !== undefined ? deps.metaSend : (0, meta_capi_1.metaSenderFromEnv)();
    const perAddress = (0, site_phone_1.createAttemptLimiter)(20, 3600000, () => now().getTime());
    const perBrowser = (0, site_phone_1.createAttemptLimiter)(5, 24 * 3600000, () => now().getTime());
    /** Повідомлення не ламає відповідь: шлемо після неї, помилку лише логуємо */
    const notify = (build) => {
        void build()
            .then((html) => deps.notifyAdmin(html))
            .catch((e) => console.error('[passenger-gift] admin alert', e instanceof Error ? e.message : e));
    };
    r.post('/transport/passenger-gift', async (req, res) => {
        const clientId = (0, site_phone_1.siteClientId)(req.body?.clientId);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!clientId || !cityCode) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        try {
            const found = await (0, passenger_gift_1.checkGift)(prisma, { cityCode, clientId, where: (0, passenger_gift_1.parseGiftWhere)(req.body?.where) }, now());
            res.json({ gift: found?.state ?? null });
        }
        catch (e) {
            console.error('[POST /transport/passenger-gift]', e);
            res.status(500).json({ error: 'Failed' });
        }
    });
    r.post('/transport/passenger-gift/shown', async (req, res) => {
        const clientId = (0, site_phone_1.siteClientId)(req.body?.clientId);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!clientId || !cityCode) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        const watched = typeof req.body?.watched === 'boolean' ? req.body.watched : undefined;
        try {
            const shown = await (0, passenger_gift_1.showGift)(prisma, { cityCode, clientId, where: (0, passenger_gift_1.parseGiftWhere)(req.body?.where) }, now());
            res.json({ ok: !!shown });
            if (shown?.firstOffer)
                notify(() => (0, passenger_gift_1.giftOfferAlertHtml)(prisma, shown.row, watched));
        }
        catch (e) {
            console.error('[POST /transport/passenger-gift/shown]', e);
            res.status(500).json({ error: 'Failed' });
        }
    });
    r.post('/transport/passenger-gift/later', async (req, res) => {
        const clientId = (0, site_phone_1.siteClientId)(req.body?.clientId);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!clientId || !cityCode) {
            res.status(400).json({ error: 'Invalid request' });
            return;
        }
        try {
            const later = await (0, passenger_gift_1.postponeGift)(prisma, { cityCode, clientId, where: (0, passenger_gift_1.parseGiftWhere)(req.body?.where) }, now());
            res.json({ ok: !!later });
            // підтвердження показу не дійшло, а людина вже відклала — власник дізнається про показ звідси
            if (later?.firstOffer)
                notify(() => (0, passenger_gift_1.giftOfferAlertHtml)(prisma, later.row));
        }
        catch (e) {
            console.error('[POST /transport/passenger-gift/later]', e);
            res.status(500).json({ error: 'Failed' });
        }
    });
    r.post('/transport/passenger-gift/phone', async (req, res) => {
        const claim = (0, passenger_gift_1.parseGiftClaim)(req.body);
        const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
        if (!claim || !cityCode) {
            res.status(400).json({ error: 'Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67' });
            return;
        }
        if (!perAddress.take((0, sticker_scans_1.clientKey)(req.headers, req.ip)) || !perBrowser.take(claim.clientId)) {
            res.status(429).json({ error: 'Забагато спроб. Спробуйте пізніше.' });
            return;
        }
        try {
            const at = now();
            const done = await (0, passenger_gift_1.claimGift)(prisma, { ...claim, cityCode }, at);
            if (!done) {
                res.status(404).json({ error: 'Подарунок не знайдено' });
                return;
            }
            res.status(201).json({ ok: true });
            if (done.changed)
                notify(() => (0, passenger_gift_1.giftPhoneAlertHtml)(prisma, done.row, done.previousPhone));
            // людина сама назвала номер під текстом «для подарунка й наших акцій» — у Meta подія з хешем номера
            // (заблокований номер не йде нікуди; з браузера ця подія не йде, щоб у Meta не лишилась копія без номера)
            if (done.changed && done.linked) {
                (0, meta_capi_1.sendSiteEvent)(metaSend, () => (0, meta_capi_1.siteMetaEvent)({
                    name: 'GiftPhone',
                    eventId: (0, passenger_gift_1.giftPhoneMetaEventId)(done.row),
                    at,
                    phone: claim.phone,
                    clientId: claim.clientId,
                    browser: (0, meta_capi_1.siteBrowserOf)(req.headers, req.body),
                    custom: { content_name: 'passenger_gift', passenger: done.row.number, meet: claim.meet ? 1 : 0 },
                }));
            }
        }
        catch (e) {
            console.error('[POST /transport/passenger-gift/phone]', e);
            res.status(500).json({ error: 'Не вдалося зберегти номер. Спробуйте ще раз.' });
        }
    });
    return r;
}
