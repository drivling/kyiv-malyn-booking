/**
 * «Маячок» (Docs/transport-rides-roadmap.md): типові пороги ядра й розбір налаштування `transport.rides`
 * (`SiteSetting`, читає й пише `rides/settings.ts`). Чистий модуль: нічого не читає й не пише. Усе, чого в налаштуванні
 * немає або що поза межами, лишається типовим — зіпсований запис не може зламати розрахунок. `checkRidesSetting` —
 * перевірка перед записом з адмінки: каже, які ключі не пройшли б розбір.
 */
import { SITES } from '../site-domains';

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
  /** балів на місяць на всіх (у місті); null — без межі */
  monthlyBudget: number | null;
  /** поріг виплати: стільки балів — поповнення мобільного на `payoutUah` гривень (рішення власника, 2026-12-08: 10 = 100 ₴) */
  payoutPoints: number;
  payoutUah: number;
  /** зарахованих поїздок на один рейс (доба + рейс) на всіх; далі поїздки того рейсу балів не дають; null — без межі */
  perTripLimit: number | null;
}

/** Коли рейс поза графіком стає видимим людям */
export type UnscheduledConfidence = 'off' | 'two_stops' | 'immediate';

/** Хто може почати поїздку: лише номери зі списку `testers` чи кожен, хто лишив номер */
export type RideAccess = 'testers' | 'phone';

/** Сесія поїздки на сервері (`rides/store.ts`) */
export interface RideSessionConfig {
  /** як часто браузер надсилає пакет точок, с */
  sendEverySec: number;
  /** поїздка не триває довше за це — сервер завершує її сам (`expired`), с */
  maxRideSec: number;
  /** сирих точок на поїздку не більше за це; пакет, що заповнив ліміт, завершує поїздку (`expired`) */
  maxFixes: number;
  /**
   * сторож завершує поїздку без пакетів, коли від останнього минуло `silentSec` плюс це: точки, що чекали мережі в
   * телефоні, ще можуть прийти одним пакетом, с
   */
  lateBatchSec: number;
  /**
   * «Схоже, ви вийшли»: стільки після того, як розбір побачив вихід, поїздка ще жива — людина може відповісти «Ні, я
   * ще їду» (автобус повзе в заторі), а нові точки зі швидкістю транспорту й самі повертають «їде»; 0 — вихід
   * завершує поїздку одразу, як до цього правила, с. Типово 30 (власник, 2026-12-09: «2 хв — сильно довго»): пакет іде раз
   * на `sendEverySec`, тож питання видно ~15–30 с, а кінець — до одного пакета після строку
   */
  alightHoldSec: number;
}

export interface RidesConfig {
  /** аварійний вимикач: без нього кнопки «Я їду цим» немає */
  enabled: boolean;
  access: RideAccess;
  /** номери 380XXXXXXXXX, яким поїздки відкриті в режимі `testers` */
  testers: string[];
  /** відключені номери 380XXXXXXXXX: поїздку не почнуть, а поїздка, що вже триває, балів не дасть */
  blocked: string[];
  /** міста (TripPoint.code), де поїздки ввімкнено */
  cities: string[];
  session: RideSessionConfig;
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
  monthlyBudget: 300,
  payoutPoints: 10,
  payoutUah: 100,
  perTripLimit: 3,
};

export const DEFAULT_SESSION: RideSessionConfig = {
  sendEverySec: 15,
  maxRideSec: 3 * 3600,
  maxFixes: 3000,
  lateBatchSec: 600,
  alightHoldSec: 30,
};

export const RIDE_TESTERS_MAX = 50;
export const RIDE_BLOCKED_MAX = 500;
export const RIDE_CITIES_MAX = 20;

export const DEFAULT_RIDES_CONFIG: RidesConfig = {
  enabled: false,
  access: 'testers',
  testers: [],
  blocked: [],
  cities: ['Malyn'],
  session: DEFAULT_SESSION,
  publicDelays: false,
  publicUnscheduled: false,
  unscheduledConfidence: 'two_stops',
  match: DEFAULT_MATCH,
  bind: DEFAULT_BIND,
  estimate: DEFAULT_ESTIMATE,
  reward: DEFAULT_REWARD,
};

/** [від, до]; третє `'int'` — лише ціле (лічильник точок: дробове число база як `take` не прийме) */
type Limit = [number, number] | [number, number, 'int'];
type Limits<T> = { [K in keyof T]?: Limit };

/** Число підходить ключу: скінченне, в межах, а де треба — ціле */
const fits = (value: unknown, limit: Limit): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= limit[0] && value <= limit[1] && (limit[2] !== 'int' || Number.isInteger(value));

/** Межі чисел, які можна міняти з адмінки; ключа немає в таблиці — він не міняється */
const MATCH_LIMITS: Limits<RideMatchConfig> = {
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

const SESSION_LIMITS: Limits<RideSessionConfig> = {
  sendEverySec: [5, 120],
  maxRideSec: [600, 12 * 3600],
  maxFixes: [200, 20_000, 'int'],
  lateBatchSec: [0, 3600],
  alightHoldSec: [0, 900],
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function numbers<T extends object>(defaults: T, limits: Limits<T>, raw: unknown): T {
  const src = obj(raw);
  const out = { ...defaults };
  for (const key of Object.keys(limits) as Array<keyof T & string>) {
    const range = limits[key];
    const value = src[key];
    if (!range || !fits(value, range)) continue;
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

/** Цілі ключі нагороди: [від, до]; `nullable` — null означає «без межі» */
const REWARD_INTS: Record<'dailyLimit' | 'monthlyBudget' | 'payoutPoints' | 'payoutUah' | 'perTripLimit', { min: number; max: number; nullable: boolean }> = {
  dailyLimit: { min: 0, max: 50, nullable: false },
  monthlyBudget: { min: 0, max: 1_000_000, nullable: true },
  payoutPoints: { min: 1, max: 10_000, nullable: false },
  payoutUah: { min: 1, max: 100_000, nullable: false },
  perTripLimit: { min: 1, max: 100, nullable: true },
};

const rewardIntOk = (key: keyof typeof REWARD_INTS, v: unknown): boolean => {
  const r = REWARD_INTS[key];
  if (v === null) return r.nullable;
  return typeof v === 'number' && Number.isInteger(v) && v >= r.min && v <= r.max;
};

function reward(raw: unknown): RideRewardConfig {
  const src = obj(raw);
  const out: RideRewardConfig = { ...DEFAULT_REWARD, tiers: DEFAULT_REWARD.tiers.map((t) => ({ ...t })) };
  const tiers = rewardTiers(src.tiers);
  if (tiers) out.tiers = tiers;
  for (const key of Object.keys(REWARD_INTS) as Array<keyof typeof REWARD_INTS>) {
    if (key in src && rewardIntOk(key, src[key])) (out as unknown as Record<string, unknown>)[key] = src[key];
  }
  return out;
}

/** Номер тестера чи відключеної людини: «067 123 45 67», «+380 67 123-45-67», 380671234567 → 380671234567; інше — null */
export function testerPhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const d = String(raw).replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return `38${d}`;
  return /^380\d{9}$/.test(d) ? d : null;
}

function phones(raw: unknown, max: number): string[] | null {
  if (!Array.isArray(raw) || raw.length > max) return null;
  const out: string[] = [];
  for (const item of raw) {
    const phone = testerPhone(item);
    if (!phone) return null;
    if (!out.includes(phone)) out.push(phone);
  }
  return out;
}

/** Код міста з транспортом (site-domains.ts), як його пишуть транспортні таблиці: «malyn» → «Malyn»; інше — null */
function transportCityCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const wanted = raw.trim().toLowerCase();
  return Object.values(SITES).find((site) => site.transport && site.cityCode.toLowerCase() === wanted)?.cityCode ?? null;
}

/**
 * Міста поїздок. Місто, якого немає серед міст із транспортом, — увесь список не приймається: інакше «malyn» чи
 * «Kyiv» мовчки вимкнули б поїздки (порівняння далі — з точним кодом).
 */
function cities(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > RIDE_CITIES_MAX) return null;
  const out: string[] = [];
  for (const item of raw) {
    const code = transportCityCode(item);
    if (!code) return null;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

const isAccess = (v: unknown): v is RideAccess => v === 'testers' || v === 'phone';
const isConfidence = (v: unknown): v is UnscheduledConfidence => v === 'off' || v === 'two_stops' || v === 'immediate';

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
    access: isAccess(src.access) ? src.access : DEFAULT_RIDES_CONFIG.access,
    testers: phones(src.testers, RIDE_TESTERS_MAX) ?? [...DEFAULT_RIDES_CONFIG.testers],
    blocked: phones(src.blocked, RIDE_BLOCKED_MAX) ?? [...DEFAULT_RIDES_CONFIG.blocked],
    cities: cities(src.cities) ?? [...DEFAULT_RIDES_CONFIG.cities],
    session: numbers(DEFAULT_SESSION, SESSION_LIMITS, src.session),
    publicDelays: src.publicDelays === true,
    publicUnscheduled: src.publicUnscheduled === true,
    unscheduledConfidence: isConfidence(confidence) ? confidence : DEFAULT_RIDES_CONFIG.unscheduledConfidence,
    match,
    bind,
    estimate,
    reward: reward(src.reward),
  };
}

/** Ключі групи чисел, що не пройшли б розбір (невідомий, не число, поза межами, дробове там, де треба ціле) */
function badNumbers<T extends object>(group: string, limits: Limits<T>, raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [group];
  const bad: string[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const range = (limits as Record<string, Limit | undefined>)[key];
    if (!range || !fits(value, range)) bad.push(`${group}.${key}`);
  }
  return bad;
}

/**
 * Перевірка значення `transport.rides` перед записом з адмінки: шляхи ключів, які розбір мовчки відкинув би.
 * Порожній список — значення можна зберігати як є (чого в ньому немає, те типове).
 */
export function checkRidesSetting(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['(значення має бути обʼєктом)'];
  const src = raw as Record<string, unknown>;
  const bad: string[] = [];
  for (const key of Object.keys(src)) {
    const value = src[key];
    if (key === 'enabled' || key === 'publicDelays' || key === 'publicUnscheduled') {
      if (typeof value !== 'boolean') bad.push(key);
    } else if (key === 'access') {
      if (!isAccess(value)) bad.push(key);
    } else if (key === 'unscheduledConfidence') {
      if (!isConfidence(value)) bad.push(key);
    } else if (key === 'testers') {
      if (!phones(value, RIDE_TESTERS_MAX)) bad.push(key);
    } else if (key === 'blocked') {
      if (!phones(value, RIDE_BLOCKED_MAX)) bad.push(key);
    } else if (key === 'cities') {
      if (!cities(value)) bad.push(key);
    } else if (key === 'session') bad.push(...badNumbers(key, SESSION_LIMITS, value));
    else if (key === 'match') bad.push(...badNumbers(key, MATCH_LIMITS, value));
    else if (key === 'bind') bad.push(...badNumbers(key, BIND_LIMITS, value));
    else if (key === 'estimate') bad.push(...badNumbers(key, ESTIMATE_LIMITS, value));
    else if (key === 'reward') {
      const r = obj(value);
      if (!value || typeof value !== 'object' || Array.isArray(value)) bad.push(key);
      for (const sub of Object.keys(r)) {
        if (sub === 'tiers') {
          if (!rewardTiers(r.tiers)) bad.push('reward.tiers');
        } else if (sub in REWARD_INTS) {
          if (!rewardIntOk(sub as keyof typeof REWARD_INTS, r[sub])) bad.push(`reward.${sub}`);
        } else bad.push(`reward.${sub}`);
      }
    } else bad.push(key);
  }
  return bad;
}
