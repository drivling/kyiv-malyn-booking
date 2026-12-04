"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SIGNATURE_TTL_SEC = exports.MAX_BATCH = void 0;
exports.peopleSignature = peopleSignature;
exports.verifyPeopleSignature = verifyPeopleSignature;
exports.parseIngestEvent = parseIngestEvent;
exports.parsePeopleBatch = parsePeopleBatch;
/**
 * Приймання подій людей від інших сервісів (Docs/people.md): POST /people/events. Зараз пише LiveShop (QR-меню кафе,
 * замовлення гостей, магазини). Тіло підписане спільним секретом PEOPLE_INGEST_SECRET (однаковий в обох проєктах
 * Railway):
 *
 *   X-People-Timestamp: <unix-секунди>
 *   X-People-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<сире тіло>")>
 *
 * Підпис старший за 5 хвилин відхиляється. Тіло — `{ events: [...] }`, до 200 подій (формат — parsePeopleBatch; погані події пропускаються).
 */
const node_crypto_1 = __importDefault(require("node:crypto"));
const store_1 = require("./store");
exports.MAX_BATCH = 200;
exports.SIGNATURE_TTL_SEC = 300;
function peopleSignature(secret, timestamp, rawBody) {
    const h = node_crypto_1.default.createHmac('sha256', secret);
    h.update(`${timestamp}.`);
    h.update(rawBody);
    return `v1=${h.digest('hex')}`;
}
function verifyPeopleSignature(secret, headers, rawBody, nowSec = Math.floor(Date.now() / 1000)) {
    const ts = typeof headers.timestamp === 'string' ? headers.timestamp : '';
    const sig = typeof headers.signature === 'string' ? headers.signature : '';
    if (!secret || !rawBody || !/^\d{9,11}$/.test(ts) || !sig)
        return false;
    if (Math.abs(nowSec - Number(ts)) > exports.SIGNATURE_TTL_SEC)
        return false;
    const want = Buffer.from(peopleSignature(secret, ts, rawBody));
    const got = Buffer.from(sig);
    return want.length === got.length && node_crypto_1.default.timingSafeEqual(want, got);
}
const ID_RE = /^[A-Za-z0-9_.:-]{6,80}$/;
const KIND_RE = /^[a-z][a-z0-9_]{1,39}$/;
const PLACE_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const CITY_RE = /^[A-Za-z]{2,40}$/;
const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
/** Скільки знаків `User-Agent` беремо (так само обрізає подія сайту в meta-capi.ts) */
const MAX_USER_AGENT = 512;
/** Лише друковані ASCII-знаки: справжній `User-Agent` інших не має */
const UA_RE = /^[\x20-\x7e]+$/;
function detailOf(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return null;
    const json = JSON.stringify(v);
    return json.length <= 2000 ? JSON.parse(json) : null;
}
/** Одна подія LiveShop; невалідна — null, формально правильна, але давніша за рік — 'stale' (пропускається) */
function parseIngestEvent(raw, now = new Date()) {
    if (!raw || typeof raw !== 'object')
        return null;
    const r = raw;
    const id = typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : null;
    const guestId = typeof r.guestId === 'string' && ID_RE.test(r.guestId) ? r.guestId : null;
    const kind = typeof r.kind === 'string' && KIND_RE.test(r.kind) ? r.kind : null;
    const at = typeof r.at === 'string' ? new Date(r.at) : null;
    if (!id || !guestId || !kind || !at || Number.isNaN(at.getTime()))
        return null;
    // подія з майбутнього (годинник відправника) — на «зараз»; давніше року — пропускаємо, але це не помилка відправника
    if (at.getTime() < now.getTime() - 366 * 24 * 3600000)
        return 'stale';
    const occurredAt = at.getTime() > now.getTime() + 5 * 60000 ? now : at;
    const place = r.place && typeof r.place === 'object' ? r.place : null;
    const placeId = place && typeof place.id === 'string' && PLACE_RE.test(place.id) ? place.id : null;
    const cityCode = place && typeof place.city === 'string' && CITY_RE.test(place.city) ? place.city : null;
    const ua = typeof r.ua === 'string' ? r.ua.trim().slice(0, MAX_USER_AGENT) : '';
    const linkWeb = typeof r.webId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(r.webId) ? r.webId : null;
    const identity = { source: 'liveshop', externalId: guestId };
    return {
        event: {
            identity,
            source: 'liveshop',
            kind,
            externalEventId: id,
            occurredAt,
            cityCode,
            ...(placeId ? { placeType: 'store', placeId, placeName: str(place?.name, 120) } : {}),
            detail: detailOf(r.detail),
        },
        linkWeb,
        phone: (0, store_1.peoplePhone)(r.phone),
        name: str(r.name, 120),
        userAgent: ua && UA_RE.test(ua) ? ua : null,
    };
}
/**
 * Пачка: події, що не пройшли перевірку, пропускаються й повертаються індексами (одна погана подія не блокує решту
 * назавжди). null — тіло не того вигляду, порожня / завелика пачка, або жодна подія не має правильного формату
 * (помилка відправника, його треба показати 400-кою).
 */
function parsePeopleBatch(body, now = new Date()) {
    const list = body && typeof body === 'object' ? body.events : null;
    if (!Array.isArray(list) || !list.length || list.length > exports.MAX_BATCH)
        return null;
    const items = [];
    const rejected = [];
    let stale = 0;
    list.forEach((e, i) => {
        const r = parseIngestEvent(e, now);
        if (r === 'stale')
            stale++;
        else if (r)
            items.push(r);
        else
            rejected.push(i);
    });
    return items.length || stale ? { items, rejected, stale } : null;
}
