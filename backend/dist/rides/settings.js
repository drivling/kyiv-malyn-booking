"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RidesSettingError = exports.RIDES_SETTING_TTL_MS = exports.RIDES_SETTING_KEY = void 0;
exports.createRidesSettings = createRidesSettings;
const config_1 = require("./config");
exports.RIDES_SETTING_KEY = 'transport.rides';
exports.RIDES_SETTING_TTL_MS = 30000;
class RidesSettingError extends RangeError {
    constructor(rejected) {
        super(`transport.rides: не прийнято ${rejected.join(', ')}`);
        this.rejected = rejected;
    }
}
exports.RidesSettingError = RidesSettingError;
function createRidesSettings(prisma, opts = {}) {
    const ttlMs = opts.ttlMs ?? exports.RIDES_SETTING_TTL_MS;
    const now = opts.now ?? Date.now;
    let cached = null;
    async function read() {
        const row = await prisma.siteSetting.findUnique({ where: { key: exports.RIDES_SETTING_KEY } });
        const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? row.value : {};
        return { value, config: (0, config_1.parseRidesConfig)(value), defaults: config_1.DEFAULT_RIDES_CONFIG, updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null };
    }
    /** Налаштування з бази (кеш `ttlMs`); база не відповіла — останнє прочитане, а без нього типове (поїздки вимкнено) */
    async function view(fresh = false) {
        const t = now();
        if (!fresh && cached && t - cached.at < ttlMs)
            return cached.view;
        try {
            cached = { at: t, view: await read() };
        }
        catch (e) {
            console.error('❌ transport.rides: не прочитано, лишаю попереднє:', e instanceof Error ? e.message : e);
            if (!cached)
                return { value: {}, config: config_1.DEFAULT_RIDES_CONFIG, defaults: config_1.DEFAULT_RIDES_CONFIG, updatedAt: null };
        }
        return cached.view;
    }
    const get = async () => (await view()).config;
    /** Записати значення (null — усе типове). Ключ, який розбір відкинув би, — `RidesSettingError` */
    async function set(raw) {
        const value = raw === null ? {} : raw;
        const rejected = (0, config_1.checkRidesSetting)(value);
        if (rejected.length)
            throw new RidesSettingError(rejected);
        const json = value;
        await prisma.siteSetting.upsert({ where: { key: exports.RIDES_SETTING_KEY }, create: { key: exports.RIDES_SETTING_KEY, value: json }, update: { value: json } });
        return view(true);
    }
    return { get, view, set };
}
