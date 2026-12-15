"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.phoneLeftEventId = exports.PHONE_CONSENT_VERSION = void 0;
exports.siteClientId = siteClientId;
exports.parsePhoneLeft = parsePhoneLeft;
exports.createAttemptLimiter = createAttemptLimiter;
exports.leaveSitePhone = leaveSitePhone;
exports.linkBookingVisitor = linkBookingVisitor;
const store_1 = require("./store");
/** Версія тексту згоди під полем номера на табло; новий текст — нова версія */
exports.PHONE_CONSENT_VERSION = 'promo-2026-12';
const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const STOP_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** Анонімний id браузера сайту (visitorId.ts); інше — null */
function siteClientId(v) {
    return typeof v === 'string' && CLIENT_ID_RE.test(v.trim()) ? v.trim() : null;
}
/**
 * Тіло `POST /people/phone`: `{ clientId, phone, consent: true, stopId?, from? }`. Без згоди, без id браузера чи з номером
 * не українського формату — null (400).
 */
function parsePhoneLeft(body) {
    const b = (body ?? {});
    const clientId = siteClientId(b.clientId);
    const phone = (0, store_1.peoplePhone)(b.phone);
    if (!clientId || !phone || b.consent !== true)
        return null;
    const stopId = typeof b.stopId === 'string' && STOP_RE.test(b.stopId) ? b.stopId : null;
    return { clientId, phone, stopId, from: b.from === 'ride' ? 'ride' : 'board' };
}
/**
 * Обмежувач спроб у памʼяті процесу: не більше `limit` за `windowMs` на ключ. Захист форми номера від перебору —
 * не безпекова межа (контейнерів може бути кілька, памʼять у кожного своя).
 */
function createAttemptLimiter(limit, windowMs, now = Date.now) {
    const hits = new Map();
    return {
        /** true — спробу зараховано й вона в межах; false — межу вичерпано */
        take(key) {
            const t = now();
            const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
            if (recent.length >= limit) {
                hits.set(key, recent);
                return false;
            }
            recent.push(t);
            hits.set(key, recent);
            // памʼять не росте безмежно: старі ключі прибираємо, коли їх стає багато
            if (hits.size > 5000)
                for (const [k, v] of hits)
                    if (!v.some((at) => t - at < windowMs))
                        hits.delete(k);
            return true;
        },
    };
}
const web = (clientId) => ({ source: 'web', externalId: clientId });
const KYIV_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });
/**
 * Id події «лишив номер»: одна на браузер за київську добу. `browser` — id браузера сайту (база людей) або його хеш
 * (Meta, people/meta-capi.ts: сам id браузера туди не йде, і в id події теж).
 */
const phoneLeftEventId = (browser, now = new Date()) => `phone_left:${browser}:${KYIV_DAY.format(now)}`;
exports.phoneLeftEventId = phoneLeftEventId;
/**
 * Людина лишила номер у слоті акцій на табло чи на екрані «Маячка»: номер → Person і ідентифікатор `phone` цієї людини, в історії — подія
 * `phone_left` (одна на браузер за київську добу) зі згодою. Повертає id людини або null, коли номер заблоковано
 * (тоді не збережено нічого).
 */
async function leaveSitePhone(db, input, now = new Date()) {
    const visitorId = await (0, store_1.linkPhone)(db, web(input.clientId), input.phone);
    if (visitorId === null)
        return null;
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'phone_left',
            externalEventId: (0, exports.phoneLeftEventId)(input.clientId, now),
            occurredAt: now,
            cityCode: input.cityCode,
            ...(input.stopId ? { placeType: 'stop', placeId: input.stopId } : {}),
            detail: { from: input.from, consent: exports.PHONE_CONSENT_VERSION },
        },
    ]);
    return visitorId;
}
/**
 * Бронювання маршрутки з сайту: номер із форми привʼязується до браузера, з якого бронювали, в історії людини —
 * подія `booking` (рейс, дата, час, місць). Викликається після створення бронювання й ніколи його не ламає: помилку
 * ловить той, хто викликав. Повертає id людини або null (номер не той чи заблокований).
 */
async function linkBookingVisitor(db, input) {
    const visitorId = await (0, store_1.linkPhone)(db, web(input.clientId), input.phone, input.name);
    if (visitorId === null)
        return null;
    const b = input.booking;
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'booking',
            externalEventId: `booking:${b.id}`,
            occurredAt: b.createdAt,
            detail: { trip: b.route, date: b.date.toISOString().slice(0, 10), time: b.departureTime, seats: b.seats },
        },
    ]);
    return visitorId;
}
