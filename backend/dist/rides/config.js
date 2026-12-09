"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REWARD_TIERS_MAX = exports.DEFAULT_RIDES_CONFIG = exports.RIDE_CITIES_MAX = exports.RIDE_BLOCKED_MAX = exports.RIDE_TESTERS_MAX = exports.DEFAULT_SESSION = exports.DEFAULT_REWARD = exports.DEFAULT_ESTIMATE = exports.DEFAULT_BIND = exports.DEFAULT_MATCH = void 0;
exports.testerPhone = testerPhone;
exports.parseRidesConfig = parseRidesConfig;
exports.checkRidesSetting = checkRidesSetting;
/**
 * «Маячок» (Docs/transport-rides-roadmap.md): типові пороги ядра й розбір налаштування `transport.rides`
 * (`SiteSetting`, читає й пише `rides/settings.ts`). Чистий модуль: нічого не читає й не пише. Усе, чого в налаштуванні
 * немає або що поза межами, лишається типовим — зіпсований запис не може зламати розрахунок. `checkRidesSetting` —
 * перевірка перед записом з адмінки: каже, які ключі не пройшли б розбір.
 */
const site_domains_1 = require("../site-domains");
exports.DEFAULT_MATCH = {
    maxAccuracyM: 60,
    offLineM: 60,
    minStepSec: 4,
    backSlackM: 40,
    forwardSlackM: 50,
    vmaxKmh: 80,
    offRouteFixes: 3,
    offRouteSec: 30,
    vehicleKmh: 15,
    vehicleMaxAvgKmh: 70,
    speedWindowSec: 10,
    passRadiusM: 30,
    boardStopM: 60,
    boardWaitSec: 90,
    interpolateSec: 20,
    maxGapSec: 180,
    stallSec: 600,
    stallM: 40,
    terminalStallSec: 1200,
    terminalM: 100,
    silentSec: 300,
    alightNearM: 40,
    alightWalkM: 50,
    alightConfirmSec: 40,
    noBoardingSec: 1800,
    minRideM: 150,
    keepEverySec: 15,
};
exports.DEFAULT_BIND = {
    lateMaxMin: 25,
    lateHeadwayShare: 0.6,
    earlyBaseMin: 3,
    earlyMaxMin: 8,
    earlyGrowPerMin: 1 / 3,
    earlyCostFactor: 3,
    pickedBonusMin: 4,
    confidentGapMin: 8,
    serveSlackM: 60,
};
exports.DEFAULT_ESTIMATE = {
    delayMinSec: -300,
    delayMaxSec: 1800,
    liveSec: 90,
    recentSec: 900,
};
exports.DEFAULT_REWARD = {
    tiers: [
        { minStops: 3, points: 1 },
        { minStops: 6, points: 2 },
    ],
    dailyLimit: 2,
    monthlyBudget: 300,
    payoutPoints: 10,
    payoutUah: 100,
    perTripLimit: 3,
};
exports.DEFAULT_SESSION = {
    sendEverySec: 15,
    maxRideSec: 3 * 3600,
    maxFixes: 3000,
    lateBatchSec: 600,
    alightHoldSec: 120,
};
exports.RIDE_TESTERS_MAX = 50;
exports.RIDE_BLOCKED_MAX = 500;
exports.RIDE_CITIES_MAX = 20;
exports.DEFAULT_RIDES_CONFIG = {
    enabled: false,
    access: 'testers',
    testers: [],
    blocked: [],
    cities: ['Malyn'],
    session: exports.DEFAULT_SESSION,
    publicDelays: false,
    publicUnscheduled: false,
    unscheduledConfidence: 'two_stops',
    match: exports.DEFAULT_MATCH,
    bind: exports.DEFAULT_BIND,
    estimate: exports.DEFAULT_ESTIMATE,
    reward: exports.DEFAULT_REWARD,
};
/** Число підходить ключу: скінченне, в межах, а де треба — ціле */
const fits = (value, limit) => typeof value === 'number' && Number.isFinite(value) && value >= limit[0] && value <= limit[1] && (limit[2] !== 'int' || Number.isInteger(value));
/** Межі чисел, які можна міняти з адмінки; ключа немає в таблиці — він не міняється */
const MATCH_LIMITS = {
    maxAccuracyM: [10, 500],
    offLineM: [20, 200],
    minStepSec: [1, 15],
    backSlackM: [5, 100],
    forwardSlackM: [10, 300],
    vmaxKmh: [40, 130],
    offRouteFixes: [2, 20, 'int'],
    offRouteSec: [10, 300],
    vehicleKmh: [8, 40],
    vehicleMaxAvgKmh: [40, 130],
    speedWindowSec: [5, 60],
    passRadiusM: [10, 100],
    boardStopM: [20, 200],
    boardWaitSec: [20, 900],
    interpolateSec: [5, 120],
    maxGapSec: [30, 900],
    stallSec: [120, 3600],
    stallM: [10, 200],
    terminalStallSec: [120, 7200],
    terminalM: [20, 500],
    silentSec: [60, 3600],
    alightNearM: [10, 150],
    alightWalkM: [20, 300],
    alightConfirmSec: [10, 300],
    noBoardingSec: [300, 7200],
    minRideM: [50, 2000],
    keepEverySec: [5, 120],
};
const BIND_LIMITS = {
    lateMaxMin: [5, 90],
    lateHeadwayShare: [0.1, 1],
    earlyBaseMin: [0, 15],
    earlyMaxMin: [0, 30],
    earlyGrowPerMin: [0, 2],
    earlyCostFactor: [1, 10],
    pickedBonusMin: [0, 15],
    confidentGapMin: [0, 60],
    serveSlackM: [0, 300],
};
const ESTIMATE_LIMITS = {
    delayMinSec: [-1800, 0],
    delayMaxSec: [0, 7200],
    liveSec: [15, 600],
    recentSec: [60, 3600],
};
const SESSION_LIMITS = {
    sendEverySec: [5, 120],
    maxRideSec: [600, 12 * 3600],
    maxFixes: [200, 20000, 'int'],
    lateBatchSec: [0, 3600],
    alightHoldSec: [0, 900],
};
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
function numbers(defaults, limits, raw) {
    const src = obj(raw);
    const out = { ...defaults };
    for (const key of Object.keys(limits)) {
        const range = limits[key];
        const value = src[key];
        if (!range || !fits(value, range))
            continue;
        out[key] = value;
    }
    return out;
}
exports.REWARD_TIERS_MAX = 6;
function rewardTiers(raw) {
    if (!Array.isArray(raw) || !raw.length || raw.length > exports.REWARD_TIERS_MAX)
        return null;
    const tiers = [];
    for (const item of raw) {
        const t = obj(item);
        const minStops = t.minStops;
        const points = t.points;
        if (typeof minStops !== 'number' || typeof points !== 'number')
            return null;
        if (!Number.isInteger(minStops) || !Number.isInteger(points) || minStops < 1 || minStops > 100 || points < 0 || points > 100)
            return null;
        tiers.push({ minStops, points });
    }
    tiers.sort((a, b) => a.minStops - b.minStops);
    // кожен вищий рівень — більше зупинок і не менше балів
    for (let i = 1; i < tiers.length; i++) {
        if (tiers[i].minStops === tiers[i - 1].minStops || tiers[i].points < tiers[i - 1].points)
            return null;
    }
    return tiers;
}
/** Цілі ключі нагороди: [від, до]; `nullable` — null означає «без межі» */
const REWARD_INTS = {
    dailyLimit: { min: 0, max: 50, nullable: false },
    monthlyBudget: { min: 0, max: 1000000, nullable: true },
    payoutPoints: { min: 1, max: 10000, nullable: false },
    payoutUah: { min: 1, max: 100000, nullable: false },
    perTripLimit: { min: 1, max: 100, nullable: true },
};
const rewardIntOk = (key, v) => {
    const r = REWARD_INTS[key];
    if (v === null)
        return r.nullable;
    return typeof v === 'number' && Number.isInteger(v) && v >= r.min && v <= r.max;
};
function reward(raw) {
    const src = obj(raw);
    const out = { ...exports.DEFAULT_REWARD, tiers: exports.DEFAULT_REWARD.tiers.map((t) => ({ ...t })) };
    const tiers = rewardTiers(src.tiers);
    if (tiers)
        out.tiers = tiers;
    for (const key of Object.keys(REWARD_INTS)) {
        if (key in src && rewardIntOk(key, src[key]))
            out[key] = src[key];
    }
    return out;
}
/** Номер тестера чи відключеної людини: «067 123 45 67», «+380 67 123-45-67», 380671234567 → 380671234567; інше — null */
function testerPhone(raw) {
    if (typeof raw !== 'string' && typeof raw !== 'number')
        return null;
    const d = String(raw).replace(/\D/g, '');
    if (/^0\d{9}$/.test(d))
        return `38${d}`;
    return /^380\d{9}$/.test(d) ? d : null;
}
function phones(raw, max) {
    if (!Array.isArray(raw) || raw.length > max)
        return null;
    const out = [];
    for (const item of raw) {
        const phone = testerPhone(item);
        if (!phone)
            return null;
        if (!out.includes(phone))
            out.push(phone);
    }
    return out;
}
/** Код міста з транспортом (site-domains.ts), як його пишуть транспортні таблиці: «malyn» → «Malyn»; інше — null */
function transportCityCode(raw) {
    if (typeof raw !== 'string')
        return null;
    const wanted = raw.trim().toLowerCase();
    return Object.values(site_domains_1.SITES).find((site) => site.transport && site.cityCode.toLowerCase() === wanted)?.cityCode ?? null;
}
/**
 * Міста поїздок. Місто, якого немає серед міст із транспортом, — увесь список не приймається: інакше «malyn» чи
 * «Kyiv» мовчки вимкнули б поїздки (порівняння далі — з точним кодом).
 */
function cities(raw) {
    if (!Array.isArray(raw) || raw.length > exports.RIDE_CITIES_MAX)
        return null;
    const out = [];
    for (const item of raw) {
        const code = transportCityCode(item);
        if (!code)
            return null;
        if (!out.includes(code))
            out.push(code);
    }
    return out;
}
const isAccess = (v) => v === 'testers' || v === 'phone';
const isConfidence = (v) => v === 'off' || v === 'two_stops' || v === 'immediate';
/** Значення налаштування `transport.rides` (будь-що, і зіпсоване теж) → повна конфігурація */
function parseRidesConfig(raw) {
    const src = obj(raw);
    const confidence = src.unscheduledConfidence;
    const match = numbers(exports.DEFAULT_MATCH, MATCH_LIMITS, src.match);
    // на кінцевій стояти можна не менше, ніж посеред маршруту
    if (match.terminalStallSec < match.stallSec)
        match.terminalStallSec = match.stallSec;
    const bind = numbers(exports.DEFAULT_BIND, BIND_LIMITS, src.bind);
    if (bind.earlyMaxMin < bind.earlyBaseMin)
        bind.earlyMaxMin = bind.earlyBaseMin;
    const estimate = numbers(exports.DEFAULT_ESTIMATE, ESTIMATE_LIMITS, src.estimate);
    if (estimate.recentSec < estimate.liveSec)
        estimate.recentSec = estimate.liveSec;
    return {
        enabled: src.enabled === true,
        access: isAccess(src.access) ? src.access : exports.DEFAULT_RIDES_CONFIG.access,
        testers: phones(src.testers, exports.RIDE_TESTERS_MAX) ?? [...exports.DEFAULT_RIDES_CONFIG.testers],
        blocked: phones(src.blocked, exports.RIDE_BLOCKED_MAX) ?? [...exports.DEFAULT_RIDES_CONFIG.blocked],
        cities: cities(src.cities) ?? [...exports.DEFAULT_RIDES_CONFIG.cities],
        session: numbers(exports.DEFAULT_SESSION, SESSION_LIMITS, src.session),
        publicDelays: src.publicDelays === true,
        publicUnscheduled: src.publicUnscheduled === true,
        unscheduledConfidence: isConfidence(confidence) ? confidence : exports.DEFAULT_RIDES_CONFIG.unscheduledConfidence,
        match,
        bind,
        estimate,
        reward: reward(src.reward),
    };
}
/** Ключі групи чисел, що не пройшли б розбір (невідомий, не число, поза межами, дробове там, де треба ціле) */
function badNumbers(group, limits, raw) {
    if (raw === undefined)
        return [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return [group];
    const bad = [];
    for (const [key, value] of Object.entries(raw)) {
        const range = limits[key];
        if (!range || !fits(value, range))
            bad.push(`${group}.${key}`);
    }
    return bad;
}
/**
 * Перевірка значення `transport.rides` перед записом з адмінки: шляхи ключів, які розбір мовчки відкинув би.
 * Порожній список — значення можна зберігати як є (чого в ньому немає, те типове).
 */
function checkRidesSetting(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return ['(значення має бути обʼєктом)'];
    const src = raw;
    const bad = [];
    for (const key of Object.keys(src)) {
        const value = src[key];
        if (key === 'enabled' || key === 'publicDelays' || key === 'publicUnscheduled') {
            if (typeof value !== 'boolean')
                bad.push(key);
        }
        else if (key === 'access') {
            if (!isAccess(value))
                bad.push(key);
        }
        else if (key === 'unscheduledConfidence') {
            if (!isConfidence(value))
                bad.push(key);
        }
        else if (key === 'testers') {
            if (!phones(value, exports.RIDE_TESTERS_MAX))
                bad.push(key);
        }
        else if (key === 'blocked') {
            if (!phones(value, exports.RIDE_BLOCKED_MAX))
                bad.push(key);
        }
        else if (key === 'cities') {
            if (!cities(value))
                bad.push(key);
        }
        else if (key === 'session')
            bad.push(...badNumbers(key, SESSION_LIMITS, value));
        else if (key === 'match')
            bad.push(...badNumbers(key, MATCH_LIMITS, value));
        else if (key === 'bind')
            bad.push(...badNumbers(key, BIND_LIMITS, value));
        else if (key === 'estimate')
            bad.push(...badNumbers(key, ESTIMATE_LIMITS, value));
        else if (key === 'reward') {
            const r = obj(value);
            if (!value || typeof value !== 'object' || Array.isArray(value))
                bad.push(key);
            for (const sub of Object.keys(r)) {
                if (sub === 'tiers') {
                    if (!rewardTiers(r.tiers))
                        bad.push('reward.tiers');
                }
                else if (sub in REWARD_INTS) {
                    if (!rewardIntOk(sub, r[sub]))
                        bad.push(`reward.${sub}`);
                }
                else
                    bad.push(`reward.${sub}`);
            }
        }
        else
            bad.push(key);
    }
    return bad;
}
