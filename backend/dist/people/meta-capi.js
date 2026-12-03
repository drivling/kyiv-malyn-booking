"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.browserIdHash = exports.META_PIXEL_ID = void 0;
exports.metaCapiConfig = metaCapiConfig;
exports.metaEventFor = metaEventFor;
exports.keysOfGuests = keysOfGuests;
exports.metaEventsOf = metaEventsOf;
exports.createMetaSender = createMetaSender;
exports.metaSenderFromEnv = metaSenderFromEnv;
exports.forwardToMeta = forwardToMeta;
/**
 * Дії гостей закладів → Meta (Conversions API). Події закладів приходять до нас сервер-сервер (`POST /people/events`
 * від LiveShop), браузера гостя на нашому сайті в цю мить нема, тож піксель у браузері їх не побачить. Сюди йде
 * серверний канал того самого пікселя: подія з ключем, за яким Meta впізнає людину.
 *
 * - Працює лише тоді, коли на сервері є `META_CAPI_TOKEN` (токен Conversions API з Events Manager; у репозиторій не
 *   кладемо). Без токена нічого нікуди не йде.
 * - Ключів два, і подія йде, коли є хоч один:
 *   - номер людини — SHA-256 номера (`user_data.ph`);
 *   - браузер, що пройшов склейку (`hop.html`), — SHA-256 id браузера сайту (`user_data.external_id`). Той самий хеш
 *     сторінка склейки віддала Meta з браузера (`ud[external_id]` маячка `MenuHop`); якщо Meta тоді впізнала людину,
 *     вона впізнає її й тут. Так у Meta потрапляють дії гостей, які номера не лишали.
 *   Гість без номера, який склейку не проходив, Meta нічого не дасть — його подій не шлемо.
 * - У Meta йде: назва події, час, код і назва закладу, сума замовлення (якщо є) і хеші. Не йде: сам номер, сам id
 *   браузера, імʼя, стіл, текст відгуку, наш id людини.
 * - Заблокований номер і технічні номери-заглушки не надсилаються ніколи; людина із заблокованим номером — узагалі.
 * - Збій Meta не ламає приймання подій: помилка лише в журналі.
 */
const node_crypto_1 = __importDefault(require("node:crypto"));
const telegram_contact_1 = require("../telegram-contact");
/** Піксель власника (той самий, що у фронтенда: frontend/src/analytics/metaPixel.ts) */
exports.META_PIXEL_ID = '1526194683906022';
const DEFAULT_GRAPH_VERSION = 'v23.0';
/** Meta відкидає всю пачку, якщо в ній подія давніша за 7 діб, — такі не шлемо */
const MAX_EVENT_AGE_MS = 6.5 * 24 * 3600000;
const SEND_TIMEOUT_MS = 5000;
/** Скільки браузерів однієї людини називаємо Meta в одній події (найновіші за склейкою) */
const MAX_BROWSERS = 5;
/** Налаштування з оточення; без `META_CAPI_TOKEN` — null (канал вимкнено) */
function metaCapiConfig(env = process.env) {
    const token = env.META_CAPI_TOKEN?.trim();
    if (!token)
        return null;
    const pixel = env.META_PIXEL_ID?.trim();
    const version = env.META_GRAPH_VERSION?.trim();
    const testCode = env.META_CAPI_TEST_CODE?.trim();
    return {
        token,
        pixelId: pixel && /^\d{5,20}$/.test(pixel) ? pixel : exports.META_PIXEL_ID,
        version: version && /^v\d{1,3}\.\d$/.test(version) ? version : DEFAULT_GRAPH_VERSION,
        ...(testCode ? { testCode } : {}),
    };
}
const sha256 = (s) => node_crypto_1.default.createHash('sha256').update(s).digest('hex');
/** `menu_open` → `MenuOpen`: власна подія Meta з назви події закладу */
const pascal = (kind) => kind
    .split('_')
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('');
const ORDER_KINDS = new Set(['guest_order', 'online_order', 'pos_sale']);
/** Онлайн-магазин — не в закладі */
const ONLINE_KINDS = new Set(['online_order', 'store_open']);
/** Хеш id браузера для Meta — той самий рядок рахує `hop.html` (`sha256Hex`); тести обох боків тримають один приклад */
const browserIdHash = (webId) => sha256(webId);
exports.browserIdHash = browserIdHash;
/**
 * Подія закладу для Meta. Замовлення з сумою — стандартна `Purchase` (сума в гривнях), перегляд страви —
 * `ViewContent`, решта — власні події з назви (`MenuOpen`, `Review`…). `keys` — номер і/або браузери гостя.
 */
function metaEventFor(item, keys) {
    const e = item.event;
    const cents = typeof e.detail?.total_cents === 'number' && Number.isFinite(e.detail.total_cents) ? e.detail.total_cents : null;
    const isOrder = ORDER_KINDS.has(e.kind);
    const event_name = isOrder ? (cents !== null && cents > 0 ? 'Purchase' : 'Order') : e.kind === 'dish_open' ? 'ViewContent' : pascal(e.kind);
    const custom_data = { kind: e.kind };
    if (e.placeId)
        custom_data.store = e.placeId;
    if (e.placeName)
        custom_data.store_name = e.placeName;
    if (event_name === 'Purchase' && cents !== null) {
        custom_data.value = Math.round(cents) / 100;
        custom_data.currency = 'UAH';
    }
    return {
        event_name,
        event_time: Math.floor(e.occurredAt.getTime() / 1000),
        event_id: e.externalEventId,
        action_source: ONLINE_KINDS.has(e.kind) ? 'other' : 'physical_store',
        user_data: {
            ...(keys.phone ? { ph: [sha256(keys.phone)] } : {}),
            ...(keys.webIds.length ? { external_id: keys.webIds.map(exports.browserIdHash) } : {}),
        },
        custom_data,
    };
}
const usablePhone = (p) => !!p && /^380\d{9}$/.test(p) && !(0, telegram_contact_1.isTechnicalPlaceholderPhone)(p);
/**
 * Ключі гостей пачки: гість → номер його людини в базі й id браузерів сайту, склеєних із ним (після запису подій,
 * склейок і номерів цієї ж пачки). Заблоковані (архів Person) і технічні номери не повертаються; людина із
 * заблокованим номером не повертається зовсім, гість без жодного ключа — теж.
 */
async function keysOfGuests(db, guestIds) {
    const ids = [...new Set(guestIds)];
    const out = new Map();
    if (!ids.length)
        return out;
    const rows = await db.peopleIdentity.findMany({
        where: { source: 'liveshop', externalId: { in: ids } },
        select: {
            externalId: true,
            visitor: {
                select: {
                    person: { select: { phoneNormalized: true, phoneBlockedAt: true } },
                    identities: { where: { source: 'web' }, select: { externalId: true }, orderBy: { id: 'desc' }, take: MAX_BROWSERS },
                },
            },
        },
    });
    for (const r of rows) {
        const person = r.visitor?.person;
        if (person?.phoneBlockedAt)
            continue;
        const phone = person && usablePhone(person.phoneNormalized) ? person.phoneNormalized : null;
        const webIds = (r.visitor?.identities ?? []).map((i) => i.externalId);
        if (phone || webIds.length)
            out.set(r.externalId, { phone, webIds });
    }
    return out;
}
/** Події пачки для Meta: лише гостей, яких Meta має за чим упізнати, і не давніші за 7 діб */
function metaEventsOf(items, keys, now = new Date()) {
    const out = [];
    for (const item of items) {
        const guest = keys.get(item.event.identity.externalId);
        if (!guest || now.getTime() - item.event.occurredAt.getTime() > MAX_EVENT_AGE_MS)
            continue;
        out.push(metaEventFor(item, guest));
    }
    return out;
}
/**
 * Відправник подій у Meta. Токен іде в тілі запиту (не в адресі, щоб не лишався в журналах проксі); у журнал
 * помилки потрапляє лише статус і початок відповіді Meta.
 */
function createMetaSender(config, fetchImpl = fetch) {
    const url = `https://graph.facebook.com/${config.version}/${config.pixelId}/events`;
    return async (events) => {
        if (!events.length)
            return { sent: 0 };
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
        try {
            const res = await fetchImpl(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: events, access_token: config.token, ...(config.testCode ? { test_event_code: config.testCode } : {}) }),
                signal: ctrl.signal,
            });
            if (!res.ok)
                throw new Error(`Meta Conversions API ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
            return { sent: events.length };
        }
        finally {
            clearTimeout(timer);
        }
    };
}
/** Відправник з оточення сервера; без токена — null */
function metaSenderFromEnv(env = process.env) {
    const config = metaCapiConfig(env);
    return config ? createMetaSender(config) : null;
}
/**
 * Після запису пачки подій закладів: події гостей з номером або зі склеєним браузером — у Meta. Викликається без
 * очікування з маршруту приймання; будь-яка помилка тут — лише рядок у журналі.
 */
async function forwardToMeta(db, items, send, now = new Date()) {
    const keys = await keysOfGuests(db, items.map((i) => i.event.identity.externalId));
    const events = metaEventsOf(items, keys, now);
    if (!events.length)
        return 0;
    return (await send(events)).sent;
}
