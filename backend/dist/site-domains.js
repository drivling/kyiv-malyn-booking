"use strict";
/**
 * Домени сервісу на стороні бекенда — щоб сповіщення вели на «свій» сайт.
 *
 * Оголошення з коростенських груп (Korosten_Kyiv тощо) не мають відправляти людину
 * на malin.kiev.ua: у повідомленні показуємо домен того міста, якого стосується поїздка.
 *
 * Дзеркало фронтового `frontend/scripts/site-hosts.mjs` — при зміні мапи правити обидва місця.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRIMARY_SITE = exports.SITES = void 0;
exports.transportCityCodes = transportCityCodes;
exports.siteForCityCode = siteForCityCode;
exports.siteForRoute = siteForRoute;
exports.siteUrl = siteUrl;
exports.siteDomainForRoute = siteDomainForRoute;
exports.siteUrlForRoute = siteUrlForRoute;
exports.SITES = {
    malyn: {
        key: 'malyn',
        domain: 'malin.kiev.ua',
        cityCode: 'Malyn',
        cityNameUk: 'Малин',
        platformLabel: 'Поїздки Київ, Житомир, Коростень ↔️ Малин',
        isPrimary: true,
        active: true,
        transport: true,
    },
    korosten: {
        key: 'korosten',
        domain: 'korosten.kiev.ua',
        cityCode: 'Korosten',
        cityNameUk: 'Коростень',
        platformLabel: 'Поїздки Коростень ↔️ Київ, Житомир, Малин',
        isPrimary: false,
        active: true,
        transport: true,
    },
    zhytomyr: {
        key: 'zhytomyr',
        domain: 'zhytomyr.kiev.ua',
        cityCode: 'Zhytomyr',
        cityNameUk: 'Житомир',
        platformLabel: 'Поїздки Житомир ↔️ Київ, Коростень, Малин',
        isPrimary: false,
        // Домен ще не підключено — Житомир поки живе на головному сайті
        active: false,
        // Транспорт Житомира готуємо до підключення домену (Docs/zhytomyr-transport-2026-11.md)
        transport: true,
    },
    lviv: {
        key: 'lviv',
        // Домену ще нема — назва для майбутнього (Docs/lviv-transport-2026-12.md); поки active: false, ніде не обслуговується
        domain: 'lviv.kiev.ua',
        cityCode: 'Lviv',
        cityNameUk: 'Львів',
        platformLabel: 'Транспорт Львова',
        isPrimary: false,
        active: false,
        // Міський транспорт з GTFS «Львівавтодору», оновлюється сам (lviv-gtfs-sync.ts)
        transport: true,
    },
};
exports.PRIMARY_SITE = exports.SITES.malyn;
/** Коди міст із транспортом (`transport: true`): по них обходять міста сторож «Маячка» й дані людини (вивантаження, видалення) */
function transportCityCodes() {
    return Object.values(exports.SITES).filter((s) => s.transport).map((s) => s.cityCode);
}
/** Активні сайти, крім головного (перевіряються першими) */
function secondarySites() {
    return Object.values(exports.SITES).filter((s) => s.active && !s.isPrimary);
}
/** Місто (TripPoint.code) → сайт. Міста без власного домену живуть на головному. */
function siteForCityCode(cityCode) {
    const code = (cityCode || '').trim().toLowerCase();
    if (!code)
        return exports.PRIMARY_SITE;
    return secondarySites().find((s) => s.cityCode.toLowerCase() === code) ?? exports.PRIMARY_SITE;
}
/**
 * Маршрут-слаг («Korosten-Kyiv», «Kyiv-Malyn-Irpin») → сайт поїздки.
 * Беремо перше місто маршруту, яке має власний домен; інакше головний сайт.
 */
function siteForRoute(route) {
    const parts = (route || '')
        .split('-')
        .map((p) => p.trim())
        .filter(Boolean);
    for (const part of parts) {
        const site = siteForCityCode(part);
        if (!site.isPrimary)
            return site;
    }
    return exports.PRIMARY_SITE;
}
/** Абсолютне посилання на сайт поїздки: siteUrl(siteForRoute(route), '/mizhgorodski') */
function siteUrl(site, path = '') {
    const suffix = !path || path === '/' ? '' : path.startsWith('/') ? path : `/${path}`;
    return `https://${site.domain}${suffix}`;
}
/** Домен сайту поїздки без протоколу — для коротких SMS */
function siteDomainForRoute(route) {
    return siteForRoute(route).domain;
}
/** Повне посилання на сайт поїздки */
function siteUrlForRoute(route, path = '') {
    return siteUrl(siteForRoute(route), path);
}
