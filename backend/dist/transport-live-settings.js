"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.liveSettingDef = exports.LIVE_SETTINGS = exports.LIVE_SETTING_TTL_MS = exports.LIVE_SETTING_PREFIX = void 0;
exports.validLiveValue = validLiveValue;
exports.liveConfigOf = liveConfigOf;
exports.createLiveSettings = createLiveSettings;
/**
 * Живе табло: що показувати людям (Docs/transport-rides-roadmap.md, «Живий шар»). Окремо на кожне місто —
 * `SiteSetting` з ключем `transport.live.<cityCode>`, значення `{ "<ключ>": значення }` лише для зміненого. Власник
 * міняє галочками в адмінці «Факт прибуття» (`GET` / `PUT /admin/transport/live/settings?city=`); кожен контейнер
 * читає через короткий кеш, тож зміна доходить до всіх за пів хвилини. Типово все вимкнено.
 * Перемикачі «Маячка» (поправка з GPS пасажирів, рейси поза графіком) живуть у `transport.rides`; тут — позначки
 * пасажирів і трекери автобусів (Docs/korosten-live-roadmap.md, фаза 2).
 */
exports.LIVE_SETTING_PREFIX = 'transport.live.';
exports.LIVE_SETTING_TTL_MS = 30000;
exports.LIVE_SETTINGS = [
    {
        key: 'arrivals.delay',
        kind: 'bool',
        label: 'Час із позначок «Автобус тут» — на табло',
        help: 'Позначка пасажира зсуває час саме цього рейсу на наступних зупинках до кінцевої, з підписом «за словами пасажира». ' +
            'Якщо різниця з графіком завелика (як у «Маячка»: запізнення понад 25 хв або понад 60 % інтервалу, раніше понад 8 хв), ' +
            'це, найпевніше, інший автобус — табло не міняється.',
        default: false,
    },
    {
        key: 'arrivals.missed',
        kind: 'bool',
        label: 'Попередження «Автобуса не було» — на табло',
        help: 'На наступних зупинках цього рейсу картка лишається, але з рядком «на зупинці … автобуса не дочекались». Знімається, щойно хтось позначить «Автобус тут» далі за маршрутом.',
        default: false,
    },
    {
        key: 'arrivals.ttlMin',
        kind: 'int',
        label: 'Скільки діє позначка',
        help: 'Після цього часу від події позначка табло вже не змінює.',
        unit: 'хв',
        min: 15,
        max: 240,
        default: 90,
    },
    {
        key: 'trackers.delay',
        kind: 'bool',
        label: 'Час із GPS-трекерів автобусів — на табло',
        help: 'Автобус із трекером у фіді міської ради зсуває час свого рейсу на наступних зупинках, з підписом «за GPS автобуса»; ' +
            'на дальших зупинках поправка менша (згасає за 30 хв). Лише маршрути, де звіт точності за 7 діб каже «краще», — ' +
            'список перевіряється щогодини. Діє в місті, де автобуси є у фіді (Коростень).',
        default: false,
    },
];
const liveSettingDef = (key) => exports.LIVE_SETTINGS.find((d) => d.key === key);
exports.liveSettingDef = liveSettingDef;
function validLiveValue(def, value) {
    if (def.kind === 'bool')
        return typeof value === 'boolean';
    return typeof value === 'number' && Number.isInteger(value) && value >= (def.min ?? -Infinity) && value <= (def.max ?? Infinity);
}
/** Збережене значення → що діє; зіпсоване чи поза межами — типове */
function liveConfigOf(stored) {
    const get = (key) => {
        const def = (0, exports.liveSettingDef)(key);
        return validLiveValue(def, stored[key]) ? stored[key] : def.default;
    };
    return {
        arrivals: {
            delay: get('arrivals.delay'),
            missed: get('arrivals.missed'),
            ttlMin: get('arrivals.ttlMin'),
        },
        trackers: { delay: get('trackers.delay') },
    };
}
function createLiveSettings(prisma, opts = {}) {
    const ttlMs = opts.ttlMs ?? exports.LIVE_SETTING_TTL_MS;
    const now = opts.now ?? Date.now;
    const cache = new Map();
    async function read(cityCode, fresh = false) {
        const t = now();
        const hit = cache.get(cityCode);
        if (!fresh && hit && t - hit.at < ttlMs)
            return hit;
        try {
            const row = await prisma.siteSetting.findUnique({ where: { key: exports.LIVE_SETTING_PREFIX + cityCode } });
            const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? row.value : {};
            const entry = { at: t, value, updatedAt: row?.updatedAt ?? null };
            cache.set(cityCode, entry);
            return entry;
        }
        catch (e) {
            console.error('❌ transport.live: не прочитано, лишаю попереднє:', e instanceof Error ? e.message : e);
            return hit ?? { at: t, value: {}, updatedAt: null };
        }
    }
    /** Що діє зараз у місті (кеш пів хвилини; база не відповіла — останнє прочитане, без нього — усе вимкнено) */
    const get = async (cityCode) => liveConfigOf((await read(cityCode)).value);
    function viewOf(def, value, updatedAt) {
        const stored = validLiveValue(def, value[def.key]) ? value[def.key] : null;
        return {
            key: def.key,
            kind: def.kind,
            label: def.label,
            help: def.help,
            ...(def.unit ? { unit: def.unit } : {}),
            ...(def.min !== undefined ? { min: def.min, max: def.max } : {}),
            value: stored ?? def.default,
            default: def.default,
            defaultSource: 'code',
            stored,
            updatedAt: stored !== null && updatedAt ? updatedAt.toISOString() : null,
            lockedBy: null,
        };
    }
    async function all(cityCode) {
        const { value, updatedAt } = await read(cityCode, true);
        return exports.LIVE_SETTINGS.map((d) => viewOf(d, value, updatedAt));
    }
    /** Одне значення (`null` — типове); межі перевіряє той, хто викликає (`validLiveValue`) */
    async function set(cityCode, key, value) {
        const def = (0, exports.liveSettingDef)(key);
        const { value: current } = await read(cityCode, true);
        const next = { ...current };
        if (value === null)
            delete next[key];
        else
            next[key] = value;
        const json = next;
        const row = await prisma.siteSetting.upsert({
            where: { key: exports.LIVE_SETTING_PREFIX + cityCode },
            create: { key: exports.LIVE_SETTING_PREFIX + cityCode, value: json },
            update: { value: json },
        });
        cache.set(cityCode, { at: now(), value: next, updatedAt: row.updatedAt });
        return viewOf(def, next, row.updatedAt);
    }
    return { get, all, set };
}
