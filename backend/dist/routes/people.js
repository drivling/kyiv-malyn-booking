"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rawBodyOf = void 0;
exports.createPeopleRouter = createPeopleRouter;
/**
 * Єдина база людей (Docs/people.md):
 * - POST /people/events — події від інших сервісів, підписані PEOPLE_INGEST_SECRET (people/ingest.ts).
 *   Без секрету на сервері — 503; підпис не той чи прострочений — 401; тіло не те (чи жодна подія не має правильного формату) — 400; окремі погані події пропускаються й повертаються в `rejected`. Повтор події (той самий id)
 *   не пишеться. Подія може нести `webId` (склейка з анонімним id сайту транспорту) і `phone`/`name` (номер людини).
 *   Події гостей з відомим номером або зі склеєним браузером сайту після запису йдуть у Meta (people/meta-capi.ts),
 *   якщо на сервері є `META_CAPI_TOKEN`.
 * - POST /people/phone — відвідувач сайту лишив номер у слоті акцій на табло зупинки (people/site-phone.ts):
 *   `{ clientId, phone, consent: true, stopId?, city?, from? }` (`from: 'ride'` — з екрана «Маячка»). Номер стає номером людини цього браузера, в історії — подія
 *   `phone_left` зі згодою. 400 — без згоди, id браузера чи з не тим номером; 429 — забагато спроб; заблокований
 *   номер відповідає як звичайний, але ніде не зберігається. Збережений номер іде в Meta подією `Lead` з хешем номера
 *   (people/meta-capi.ts, `siteMetaEvent`), якщо на сервері є `META_CAPI_TOKEN`; тіло може нести мітки пікселя `fbp` / `fbc`.
 * - вкладка «Люди» (лише адмін, people/admin.ts): GET /admin/people (список), /admin/people/overview (плитки й розподіли
 *   першого візиту), /admin/people/places (усі місця бази з назвами — список фільтра «Місце»), /admin/people/:id
 *   (картка з історією), /admin/people/audience.csv?format=google|meta (хешовані номери відфільтрованих людей).
 *   Фільтр — однаковий рядок запиту для списку, плиток і вивантаження. Зупинки всюди — назвами з датасету міста.
 */
const express_1 = require("express");
const ingest_1 = require("../people/ingest");
const store_1 = require("../people/store");
const admin_1 = require("../people/admin");
const require_admin_1 = require("../middleware/require-admin");
const site_phone_1 = require("../people/site-phone");
const meta_capi_1 = require("../people/meta-capi");
const sticker_scans_1 = require("../sticker-scans");
const transport_city_1 = require("../transport-city");
/** Форма номера: з однієї адреси й з одного браузера — не більше стількох спроб за вікно */
const PHONE_PER_ADDRESS = { limit: 10, windowMs: 3600000 };
const PHONE_PER_BROWSER = { limit: 3, windowMs: 24 * 3600000 };
const rawBodyOf = (req) => req.rawBody;
exports.rawBodyOf = rawBodyOf;
function createPeopleRouter(deps) {
    const r = (0, express_1.Router)();
    const secretOf = deps.ingestSecret ?? (() => process.env.PEOPLE_INGEST_SECRET?.trim());
    const metaSend = deps.metaSend !== undefined ? deps.metaSend : (0, meta_capi_1.metaSenderFromEnv)();
    r.post('/people/events', async (req, res, next) => {
        try {
            const secret = secretOf();
            if (!secret) {
                res.status(503).json({ error: 'People ingest is not configured' });
                return;
            }
            const ok = (0, ingest_1.verifyPeopleSignature)(secret, { timestamp: req.get('x-people-timestamp'), signature: req.get('x-people-signature') }, (0, exports.rawBodyOf)(req));
            if (!ok) {
                res.status(401).json({ error: 'Bad signature' });
                return;
            }
            const batch = (0, ingest_1.parsePeopleBatch)(req.body);
            if (!batch) {
                res.status(400).json({ error: 'Invalid events' });
                return;
            }
            const { items, rejected, stale } = batch;
            const { inserted } = await (0, store_1.recordPeopleEvents)(deps.prisma, items.map((i) => i.event));
            let linked = 0;
            let phones = 0;
            for (const item of items) {
                if (item.linkWeb) {
                    await (0, store_1.linkIdentities)(deps.prisma, item.event.identity, { source: 'web', externalId: item.linkWeb }, 'hop', item.event.occurredAt);
                    linked++;
                }
                if (item.phone && (await (0, store_1.linkPhone)(deps.prisma, item.event.identity, item.phone, item.name)) !== null)
                    phones++;
            }
            res.json({ ok: true, received: items.length, inserted, linked, phones, ...(rejected.length ? { rejected } : {}), ...(stale ? { stale } : {}) });
            // Дії гостей, яких Meta має за чим упізнати (номер або склеєний браузер), — у Meta (Conversions API). Після
            // відповіді й без очікування: збій Meta приймання подій не стосується
            if (metaSend) {
                void (0, meta_capi_1.forwardToMeta)(deps.prisma, items, metaSend)
                    .then((n) => {
                    if (n)
                        console.log(`[people] Meta: надіслано подій ${n}`);
                })
                    .catch((e) => console.error('[people] Meta Conversions API:', e instanceof Error ? e.message : e));
            }
        }
        catch (e) {
            next(e);
        }
    });
    const perAddress = (0, site_phone_1.createAttemptLimiter)(PHONE_PER_ADDRESS.limit, PHONE_PER_ADDRESS.windowMs, deps.now);
    const perBrowser = (0, site_phone_1.createAttemptLimiter)(PHONE_PER_BROWSER.limit, PHONE_PER_BROWSER.windowMs, deps.now);
    r.post('/people/phone', async (req, res, next) => {
        try {
            const left = (0, site_phone_1.parsePhoneLeft)(req.body);
            const cityCode = (0, transport_city_1.parseTransportCity)(req.body?.city);
            if (!left || !cityCode) {
                res.status(400).json({ error: 'Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67' });
                return;
            }
            if (!perAddress.take((0, sticker_scans_1.clientKey)(req.headers, req.ip)) || !perBrowser.take(left.clientId)) {
                res.status(429).json({ error: 'Забагато спроб. Спробуйте пізніше.' });
                return;
            }
            // заблокований номер: відповідь та сама, щоб форма не підказувала, чий номер заблоковано
            const at = new Date();
            const saved = await (0, site_phone_1.leaveSitePhone)(deps.prisma, { ...left, cityCode }, at);
            res.status(201).json({ ok: true });
            // людина сама лишила номер для акцій — у Meta подія `Lead` з хешем номера (заблокований номер не йде нікуди)
            if (saved !== null) {
                (0, meta_capi_1.sendSiteEvent)(metaSend, () => (0, meta_capi_1.siteMetaEvent)({
                    name: 'Lead',
                    // id події для Meta — з хешем id браузера (тим самим, що в `external_id`), не з самим id
                    eventId: (0, site_phone_1.phoneLeftEventId)((0, meta_capi_1.browserIdHash)(left.clientId), at),
                    at,
                    phone: left.phone,
                    clientId: left.clientId,
                    browser: (0, meta_capi_1.siteBrowserOf)(req.headers, req.body),
                    custom: { content_name: 'board_phone' },
                }));
            }
        }
        catch (e) {
            next(e);
        }
    });
    const filterOf = (req) => (0, admin_1.parsePeopleFilter)(req.query);
    r.get('/admin/people', require_admin_1.requireAdmin, async (req, res, next) => {
        try {
            const limit = Number(req.query.limit) || 50;
            const offset = Number(req.query.offset) || 0;
            res.json(await (0, admin_1.listPeople)(deps.prisma, filterOf(req), { sort: (0, admin_1.parsePeopleSort)(req.query.sort), limit, offset }));
        }
        catch (e) {
            next(e);
        }
    });
    r.get('/admin/people/overview', require_admin_1.requireAdmin, async (req, res, next) => {
        try {
            res.json(await (0, admin_1.peopleOverview)(deps.prisma, filterOf(req)));
        }
        catch (e) {
            next(e);
        }
    });
    r.get('/admin/people/places', require_admin_1.requireAdmin, async (_req, res, next) => {
        try {
            res.json({ places: await (0, admin_1.peoplePlaces)(deps.prisma) });
        }
        catch (e) {
            next(e);
        }
    });
    r.get('/admin/people/audience.csv', require_admin_1.requireAdmin, async (req, res, next) => {
        try {
            const format = req.query.format === 'meta' ? 'meta' : 'google';
            const csv = (0, admin_1.audienceCsv)(await (0, admin_1.audiencePhones)(deps.prisma, filterOf(req)), format);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="people-${format}.csv"`);
            res.setHeader('Cache-Control', 'no-store');
            res.send(csv);
        }
        catch (e) {
            next(e);
        }
    });
    r.get('/admin/people/:id', require_admin_1.requireAdmin, async (req, res, next) => {
        try {
            const id = Number(req.params.id);
            const card = Number.isInteger(id) && id > 0 ? await (0, admin_1.personHistory)(deps.prisma, id) : null;
            if (!card) {
                res.status(404).json({ error: 'Людину не знайдено' });
                return;
            }
            res.json(card);
        }
        catch (e) {
            next(e);
        }
    });
    return r;
}
