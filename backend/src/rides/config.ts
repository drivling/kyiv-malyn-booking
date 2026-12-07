/**
 * «Маячок» (Docs/transport-rides-roadmap.md): типові пороги ядра й розбір майбутнього налаштування `transport.rides`
 * (`SiteSetting`, фаза 2а). Чистий модуль: нічого не читає й не пише. Усе, чого в налаштуванні немає або що поза
 * межами, лишається типовим — зіпсований запис не може зламати розрахунок.
 */

/** Розбір треку поїздки (`track.ts`) */
export interface RideMatchConfig {
  /** точка з гіршою точністю GPS не бере участі, м */
  maxAccuracyM: number;
  /** точка далі від лінії — не на маршруті, м */
  offLineM: number;
  /** точки частіше за це проріджуються перед розбором, с */
  minStepSec: number;
  /**
   * «лише вперед»: назад уздовж лінії не далі за це (шум GPS), м; ця ж відстань зливає місця однієї точки
   * (`projectAllOnChain`), тож справжнє місце ніколи не опиниться позаду далі, ніж дозволено
   */
  backSlackM: number;
  /** «лише вперед»: вперед не далі за vmax·Δt плюс це, м */
  forwardSlackM: number;
  /** найбільша швидкість уздовж лінії, км/год */
  vmaxKmh: number;
  /** з маршруту звернув: стільки точок поспіль не лягають на лінію… */
  offRouteFixes: number;
  /** …і між першою та останньою з них минуло стільки, с */
  offRouteSec: number;
  /** швидкість транспорту: пік на перегоні не нижчий за це, км/год */
  vehicleKmh: number;
  /** …а середня не вища за це, км/год */
  vehicleMaxAvgKmh: number;
  /** швидкість рахується на проміжку не коротшому за це, с */
  speedWindowSec: number;
  /** зупинку пройдено, коли місце на лінії ближче за це: прибуття — за стільки до неї, відправлення — за стільки після, м */
  passRadiusM: number;
  /** посадка — зупинка, ближча за це до місця, де почався рух, м */
  boardStopM: number;
  /**
   * людина назвала зупинку, а рух почався деінде: якщо потім шлях стояв біля названої зупинки не менше за це,
   * поїздка — рух від цієї стоянки (до зупинки підвезли вздовж лінії), с
   */
  boardWaitSec: number;
  /** прогалина між точками, довша за це, — проїзд зупинки в ній позначається `interpolated`, с */
  interpolateSec: number;
  /** прогалина, довша за це, зупинок не зараховує, с */
  maxGapSec: number;
  /** стоїть: за цей час не просунувся на stallM, с */
  stallSec: number;
  stallM: number;
  /** на кінцевій (ближче terminalM до краю лінії) стояти можна довше, с */
  terminalStallSec: number;
  terminalM: number;
  /** точок немає довше за це — поїздку закінчено (за часом точок), с */
  silentSec: number;
  /** вийшов: рух транспорту закінчився ближче за це до зупинки, м */
  alightNearM: number;
  /** …і людина повільно відійшла від того місця далі за це, м */
  alightWalkM: number;
  /** …не швидше ніж за стільки, с */
  alightConfirmSec: number;
  /** «чекаємо автобус» не довше за це, с */
  noBoardingSec: number;
  /** поїздка — це хоча б стільки метрів після посадки, м */
  minRideM: number;
  /** точки, що лишаються в базі, — не частіше за це, с */
  keepEverySec: number;
}

/** Привʼязка відрізка до рейсу (`bind.ts`) */
export interface RideBindConfig {
  /** найбільше запізнення, хв */
  lateMaxMin: number;
  /** …але не більше цієї частки інтервалу до наступного рейсу тієї самої лінії */
  lateHeadwayShare: number;
  /** випередження біля офіційного часу, хв */
  earlyBaseMin: number;
  /** найбільше випередження далеко від офіційного часу, хв */
  earlyMaxMin: number;
  /** на скільки хвилин росте дозволене випередження за хвилину розкладу від найближчого офіційного часу */
  earlyGrowPerMin: number;
  /** хвилина випередження коштує стільки хвилин запізнення */
  earlyCostFactor: number;
  /** фора обраній людиною картці, хв */
  pickedBonusMin: number;
  /** другий кандидат гірший щонайменше на стільки — привʼязка впевнена, хв */
  confidentGapMin: number;
  /** рейс обслуговує місце посадки, якщо воно не далі за це перед його першою зупинкою, м */
  serveSlackM: number;
}

/** Розрахунок запізнення й свіжість (`estimate.ts`) */
export interface RideEstimateConfig {
  delayMinSec: number;
  delayMaxSec: number;
  /** дані не старші за це — «наживо», с */
  liveSec: number;
  /** не старші за це — «за GPS N хв тому», с; старші не показуються */
  recentSec: number;
}

export interface RideRewardTier {
  minStops: number;
  points: number;
}

export interface RideRewardConfig {
  /** бали за поїздку: найвищий рівень, до якого дотягує кількість зупинок */
  tiers: RideRewardTier[];
  /** зарахованих поїздок на людину на київську добу */
  dailyLimit: number;
  /** балів на місяць на всіх; null — без межі */
  monthlyBudget: number | null;
}

/** Коли рейс поза графіком стає видимим людям */
export type UnscheduledConfidence = 'off' | 'two_stops' | 'immediate';

export interface RidesConfig {
  /** аварійний вимикач: без нього кнопки «Я їду цим» немає */
  enabled: boolean;
  /** публічний показ поправки часу рейсів із розкладу */
  publicDelays: boolean;
  /** публічний показ рейсів поза графіком */
  publicUnscheduled: boolean;
  unscheduledConfidence: UnscheduledConfidence;
  match: RideMatchConfig;
  bind: RideBindConfig;
  estimate: RideEstimateConfig;
  reward: RideRewardConfig;
}

export const DEFAULT_MATCH: RideMatchConfig = {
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

export const DEFAULT_BIND: RideBindConfig = {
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

export const DEFAULT_ESTIMATE: RideEstimateConfig = {
  delayMinSec: -300,
  delayMaxSec: 1800,
  liveSec: 90,
  recentSec: 900,
};

export const DEFAULT_REWARD: RideRewardConfig = {
  tiers: [
    { minStops: 3, points: 1 },
    { minStops: 6, points: 2 },
  ],
  dailyLimit: 2,
  monthlyBudget: null,
};

export const DEFAULT_RIDES_CONFIG: RidesConfig = {
  enabled: false,
  publicDelays: false,
  publicUnscheduled: false,
  unscheduledConfidence: 'two_stops',
  match: DEFAULT_MATCH,
  bind: DEFAULT_BIND,
  estimate: DEFAULT_ESTIMATE,
  reward: DEFAULT_REWARD,
};

type Limits<T> = { [K in keyof T]?: [number, number] };

/** Межі чисел, які можна міняти з адмінки; ключа немає в таблиці — він не міняється */
const MATCH_LIMITS: Limits<RideMatchConfig> = {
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

const BIND_LIMITS: Limits<RideBindConfig> = {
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

const ESTIMATE_LIMITS: Limits<RideEstimateConfig> = {
  delayMinSec: [-1800, 0],
  delayMaxSec: [0, 7200],
  liveSec: [15, 600],
  recentSec: [60, 3600],
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function numbers<T extends object>(defaults: T, limits: Limits<T>, raw: unknown): T {
  const src = obj(raw);
  const out = { ...defaults };
  for (const key of Object.keys(limits) as Array<keyof T & string>) {
    const range = limits[key];
    const value = src[key];
    if (!range || typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (value < range[0] || value > range[1]) continue;
    (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

export const REWARD_TIERS_MAX = 6;

function rewardTiers(raw: unknown): RideRewardTier[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > REWARD_TIERS_MAX) return null;
  const tiers: RideRewardTier[] = [];
  for (const item of raw) {
    const t = obj(item);
    const minStops = t.minStops;
    const points = t.points;
    if (typeof minStops !== 'number' || typeof points !== 'number') return null;
    if (!Number.isInteger(minStops) || !Number.isInteger(points) || minStops < 1 || minStops > 100 || points < 0 || points > 100) return null;
    tiers.push({ minStops, points });
  }
  tiers.sort((a, b) => a.minStops - b.minStops);
  // кожен вищий рівень — більше зупинок і не менше балів
  for (let i = 1; i < tiers.length; i++) {
    if (tiers[i].minStops === tiers[i - 1].minStops || tiers[i].points < tiers[i - 1].points) return null;
  }
  return tiers;
}

function reward(raw: unknown): RideRewardConfig {
  const src = obj(raw);
  const out: RideRewardConfig = { ...DEFAULT_REWARD, tiers: DEFAULT_REWARD.tiers.map((t) => ({ ...t })) };
  const tiers = rewardTiers(src.tiers);
  if (tiers) out.tiers = tiers;
  if (typeof src.dailyLimit === 'number' && Number.isInteger(src.dailyLimit) && src.dailyLimit >= 0 && src.dailyLimit <= 50) out.dailyLimit = src.dailyLimit;
  if (src.monthlyBudget === null) out.monthlyBudget = null;
  else if (typeof src.monthlyBudget === 'number' && Number.isInteger(src.monthlyBudget) && src.monthlyBudget >= 0 && src.monthlyBudget <= 1_000_000) {
    out.monthlyBudget = src.monthlyBudget;
  }
  return out;
}

/** Значення налаштування `transport.rides` (будь-що, і зіпсоване теж) → повна конфігурація */
export function parseRidesConfig(raw: unknown): RidesConfig {
  const src = obj(raw);
  const confidence = src.unscheduledConfidence;
  const match = numbers(DEFAULT_MATCH, MATCH_LIMITS, src.match);
  // на кінцевій стояти можна не менше, ніж посеред маршруту
  if (match.terminalStallSec < match.stallSec) match.terminalStallSec = match.stallSec;
  const bind = numbers(DEFAULT_BIND, BIND_LIMITS, src.bind);
  if (bind.earlyMaxMin < bind.earlyBaseMin) bind.earlyMaxMin = bind.earlyBaseMin;
  const estimate = numbers(DEFAULT_ESTIMATE, ESTIMATE_LIMITS, src.estimate);
  if (estimate.recentSec < estimate.liveSec) estimate.recentSec = estimate.liveSec;
  return {
    enabled: src.enabled === true,
    publicDelays: src.publicDelays === true,
    publicUnscheduled: src.publicUnscheduled === true,
    unscheduledConfidence: confidence === 'off' || confidence === 'two_stops' || confidence === 'immediate' ? confidence : DEFAULT_RIDES_CONFIG.unscheduledConfidence,
    match,
    bind,
    estimate,
    reward: reward(src.reward),
  };
}
