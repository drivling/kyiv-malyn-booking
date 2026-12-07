"use strict";
/**
 * «Маячок» (Docs/transport-rides-roadmap.md): типові пороги ядра й розбір майбутнього налаштування `transport.rides`
 * (`SiteSetting`, фаза 2а). Чистий модуль: нічого не читає й не пише. Усе, чого в налаштуванні немає або що поза
 * межами, лишається типовим — зіпсований запис не може зламати розрахунок.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.REWARD_TIERS_MAX = exports.DEFAULT_RIDES_CONFIG = exports.DEFAULT_REWARD = exports.DEFAULT_ESTIMATE = exports.DEFAULT_BIND = exports.DEFAULT_MATCH = void 0;
exports.parseRidesConfig = parseRidesConfig;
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
    monthlyBudget: null,
};
exports.DEFAULT_RIDES_CONFIG = {
    enabled: false,
    publicDelays: false,
    publicUnscheduled: false,
    unscheduledConfidence: 'two_stops',
    match: exports.DEFAULT_MATCH,
    bind: exports.DEFAULT_BIND,
    estimate: exports.DEFAULT_ESTIMATE,
    reward: exports.DEFAULT_REWARD,
};
/** Межі чисел, які можна міняти з адмінки; ключа немає в таблиці — він не міняється */
const MATCH_LIMITS = {
    maxAccuracyM: [10, 500],
    offLineM: [20, 200],
    minStepSec: [1, 15],
    backSlackM: [5, 100],
    forwardSlackM: [10, 300],
    vmaxKmh: [40, 130],
    offRouteFixes: [2, 20],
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
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
function numbers(defaults, limits, raw) {
    const src = obj(raw);
    const out = { ...defaults };
    for (const key of Object.keys(limits)) {
        const range = limits[key];
        const value = src[key];
        if (!range || typeof value !== 'number' || !Number.isFinite(value))
            continue;
        if (value < range[0] || value > range[1])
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
function reward(raw) {
    const src = obj(raw);
    const out = { ...exports.DEFAULT_REWARD, tiers: exports.DEFAULT_REWARD.tiers.map((t) => ({ ...t })) };
    const tiers = rewardTiers(src.tiers);
    if (tiers)
        out.tiers = tiers;
    if (typeof src.dailyLimit === 'number' && Number.isInteger(src.dailyLimit) && src.dailyLimit >= 0 && src.dailyLimit <= 50)
        out.dailyLimit = src.dailyLimit;
    if (src.monthlyBudget === null)
        out.monthlyBudget = null;
    else if (typeof src.monthlyBudget === 'number' && Number.isInteger(src.monthlyBudget) && src.monthlyBudget >= 0 && src.monthlyBudget <= 1000000) {
        out.monthlyBudget = src.monthlyBudget;
    }
    return out;
}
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
        publicDelays: src.publicDelays === true,
        publicUnscheduled: src.publicUnscheduled === true,
        unscheduledConfidence: confidence === 'off' || confidence === 'two_stops' || confidence === 'immediate' ? confidence : exports.DEFAULT_RIDES_CONFIG.unscheduledConfidence,
        match,
        bind,
        estimate,
        reward: reward(src.reward),
    };
}
