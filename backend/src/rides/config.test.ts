/**
 * Налаштування «Маячка» (майбутній ключ `transport.rides`) і бали за поїздку.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_BIND, DEFAULT_ESTIMATE, DEFAULT_MATCH, DEFAULT_REWARD, DEFAULT_RIDES_CONFIG, DEFAULT_SESSION, checkRidesSetting, parseRidesConfig, testerPhone } from './config';
import { ridePoints } from './reward';

describe('parseRidesConfig', () => {
  it('порожнє чи зіпсоване значення — типові налаштування, усе вимкнено', () => {
    for (const raw of [undefined, null, {}, [], 'on', 7, { match: 'x', bind: [], estimate: null, reward: 3 }]) {
      expect(parseRidesConfig(raw)).toEqual(DEFAULT_RIDES_CONFIG);
    }
    expect(DEFAULT_RIDES_CONFIG).toMatchObject({ enabled: false, publicDelays: false, publicUnscheduled: false, unscheduledConfidence: 'two_stops' });
    expect(DEFAULT_RIDES_CONFIG.match).toEqual(DEFAULT_MATCH);
    expect(DEFAULT_RIDES_CONFIG.bind).toEqual(DEFAULT_BIND);
    expect(DEFAULT_RIDES_CONFIG.estimate).toEqual(DEFAULT_ESTIMATE);
    expect(DEFAULT_RIDES_CONFIG.reward).toEqual(DEFAULT_REWARD);
  });

  it('типові пороги — ті, що в плані', () => {
    expect(DEFAULT_MATCH).toMatchObject({ offLineM: 60, backSlackM: 40, forwardSlackM: 50, vmaxKmh: 80, vehicleKmh: 15, vehicleMaxAvgKmh: 70 });
    expect(DEFAULT_MATCH).toMatchObject({ maxGapSec: 180, stallSec: 600, terminalStallSec: 1200, silentSec: 300, noBoardingSec: 1800, keepEverySec: 15 });
    expect(DEFAULT_BIND).toMatchObject({ lateMaxMin: 25, lateHeadwayShare: 0.6, earlyBaseMin: 3, earlyMaxMin: 8, earlyCostFactor: 3, pickedBonusMin: 4, confidentGapMin: 8 });
    expect(DEFAULT_ESTIMATE).toEqual({ delayMinSec: -300, delayMaxSec: 1800, liveSec: 90, recentSec: 900 });
    // рішення власника (2026-12-07, 2026-12-08): 3–5 зупинок — 1 бал, 6+ — 2; до 2 поїздок на добу; 10 балів = 100 ₴, бюджет 3000 ₴
    expect(DEFAULT_REWARD).toEqual({
      tiers: [{ minStops: 3, points: 1 }, { minStops: 6, points: 2 }],
      dailyLimit: 2,
      monthlyBudget: 300,
      payoutPoints: 10,
      payoutUah: 100,
      perTripLimit: 3,
    });
  });

  it('перемикачі вмикає лише true', () => {
    const cfg = parseRidesConfig({ enabled: true, publicDelays: 1, publicUnscheduled: 'true', unscheduledConfidence: 'immediate' });
    expect(cfg).toMatchObject({ enabled: true, publicDelays: false, publicUnscheduled: false, unscheduledConfidence: 'immediate' });
    expect(parseRidesConfig({ unscheduledConfidence: 'maybe' }).unscheduledConfidence).toBe('two_stops');
    expect(parseRidesConfig({ unscheduledConfidence: 'off' }).unscheduledConfidence).toBe('off');
  });

  it('число в межах береться, поза межами чи не число — типове', () => {
    const cfg = parseRidesConfig({
      match: { stallSec: 480, offLineM: 5, vmaxKmh: '90', silentSec: Number.NaN, unknown: 1 },
      bind: { lateMaxMin: 20, lateHeadwayShare: 3 },
      estimate: { liveSec: 120, delayMaxSec: -5 },
    });
    expect(cfg.match).toEqual({ ...DEFAULT_MATCH, stallSec: 480 });
    expect(cfg.bind).toEqual({ ...DEFAULT_BIND, lateMaxMin: 20 });
    expect(cfg.estimate).toEqual({ ...DEFAULT_ESTIMATE, liveSec: 120 });
    expect('unknown' in cfg.match).toBe(false);
  });

  it('пари порогів лишаються узгодженими', () => {
    expect(parseRidesConfig({ match: { stallSec: 1800 } }).match).toMatchObject({ stallSec: 1800, terminalStallSec: 1800 });
    expect(parseRidesConfig({ bind: { earlyBaseMin: 10 } }).bind).toMatchObject({ earlyBaseMin: 10, earlyMaxMin: 10 });
    expect(parseRidesConfig({ estimate: { liveSec: 600, recentSec: 120 } }).estimate).toMatchObject({ liveSec: 600, recentSec: 600 });
  });

  it('рівні балів: упорядковуються; зіпсовані — типові', () => {
    const tiers = [{ minStops: 8, points: 3 }, { minStops: 2, points: 1 }];
    expect(parseRidesConfig({ reward: { tiers, dailyLimit: 3, monthlyBudget: 500, payoutPoints: 20, payoutUah: 150, perTripLimit: null } }).reward).toEqual({
      tiers: [{ minStops: 2, points: 1 }, { minStops: 8, points: 3 }],
      dailyLimit: 3,
      monthlyBudget: 500,
      payoutPoints: 20,
      payoutUah: 150,
      perTripLimit: null,
    });
    const bad = [
      [],
      [{ minStops: 0, points: 1 }],
      [{ minStops: 3, points: 1.5 }],
      [{ minStops: 3, points: 2 }, { minStops: 6, points: 1 }],
      [{ minStops: 3, points: 1 }, { minStops: 3, points: 2 }],
      Array.from({ length: 7 }, (_, i) => ({ minStops: i + 1, points: i })),
      'x',
    ];
    for (const value of bad) expect(parseRidesConfig({ reward: { tiers: value } }).reward.tiers).toEqual(DEFAULT_REWARD.tiers);
    expect(parseRidesConfig({ reward: { dailyLimit: -1, monthlyBudget: 1.5, payoutPoints: 0, payoutUah: null, perTripLimit: 0 } }).reward).toEqual(DEFAULT_REWARD);
    expect(parseRidesConfig({ reward: { monthlyBudget: 0 } }).reward.monthlyBudget).toBe(0);
    expect(parseRidesConfig({ reward: { monthlyBudget: null } }).reward.monthlyBudget).toBeNull();
  });

  it('результат — копія: правка не зачіпає типові', () => {
    const cfg = parseRidesConfig({});
    cfg.reward.tiers[0].points = 99;
    cfg.match.stallSec = 1;
    expect(DEFAULT_REWARD.tiers[0].points).toBe(1);
    expect(DEFAULT_MATCH.stallSec).toBe(600);
    expect(parseRidesConfig({}).reward.tiers[0].points).toBe(1);
  });
});

describe('доступ і сесія (фаза 2а)', () => {
  it('типово: лише тестери, список порожній, місто — Малин', () => {
    expect(DEFAULT_RIDES_CONFIG).toMatchObject({ access: 'testers', testers: [], cities: ['Malyn'] });
    expect(DEFAULT_RIDES_CONFIG.session).toEqual(DEFAULT_SESSION);
    expect(DEFAULT_SESSION).toEqual({ sendEverySec: 15, maxRideSec: 10_800, maxFixes: 3000, lateBatchSec: 600, alightHoldSec: 120 });
  });

  it('номери тестерів — у будь-якому записі, без повторів; хоч один кривий — список не приймається', () => {
    expect(testerPhone('067 111-22-33')).toBe('380671112233');
    expect(testerPhone('+380 (67) 111 22 33')).toBe('380671112233');
    expect(testerPhone(380671112233)).toBe('380671112233');
    for (const bad of ['671112233', '48123456789', '', null, {}, '3806711122334']) expect(testerPhone(bad)).toBeNull();
    expect(parseRidesConfig({ testers: ['0671112233', '+380671112233', '380509998877'] }).testers).toEqual(['380671112233', '380509998877']);
    expect(parseRidesConfig({ testers: ['0671112233', 'мій номер'] }).testers).toEqual([]);
    expect(parseRidesConfig({ testers: '0671112233' }).testers).toEqual([]);
    expect(parseRidesConfig({ testers: Array.from({ length: 51 }, (_, i) => `38067${String(i).padStart(7, '0')}`) }).testers).toEqual([]);
  });

  it('відключені номери (фаза 4): той самий запис, що в тестерів; типово порожньо', () => {
    expect(DEFAULT_RIDES_CONFIG.blocked).toEqual([]);
    expect(parseRidesConfig({ blocked: ['067 111 22 33', '380671112233'] }).blocked).toEqual(['380671112233']);
    expect(parseRidesConfig({ blocked: ['067', '380671112233'] }).blocked).toEqual([]);
    expect(checkRidesSetting({ blocked: ['0671112233'] })).toEqual([]);
    expect(checkRidesSetting({ blocked: 'x' })).toEqual(['blocked']);
  });

  it('режим доступу, міста й числа сесії — у межах; інакше типові', () => {
    const cfg = parseRidesConfig({ access: 'phone', cities: ['Malyn', 'Korosten', 'Malyn'], session: { sendEverySec: 30, maxRideSec: 7200, maxFixes: 500, lateBatchSec: 0 } });
    expect(cfg).toMatchObject({ access: 'phone', cities: ['Malyn', 'Korosten'], session: { sendEverySec: 30, maxRideSec: 7200, maxFixes: 500, lateBatchSec: 0 } });
    const bad = parseRidesConfig({ access: 'all', cities: ['Malyn', 'м. Київ'], session: { sendEverySec: 1, maxRideSec: 60, maxFixes: 1e9, lateBatchSec: '600' } });
    expect(bad).toMatchObject({ access: 'testers', cities: ['Malyn'] });
    expect(bad.session).toEqual(DEFAULT_SESSION);
    expect(parseRidesConfig({ cities: [] }).cities).toEqual([]);
  });

  it('місто — лише з транспортом, у записі транспортних таблиць; невідоме — список не приймається', () => {
    expect(parseRidesConfig({ cities: ['malyn', 'KOROSTEN', ' Malyn '] }).cities).toEqual(['Malyn', 'Korosten']);
    expect(parseRidesConfig({ cities: ['Malyn', 'Kyiv'] }).cities).toEqual(['Malyn']);
    expect(parseRidesConfig({ cities: ['Atlantis'] }).cities).toEqual(['Malyn']);
    expect(checkRidesSetting({ cities: ['malyn', 'Korosten'] })).toEqual([]);
    expect(checkRidesSetting({ cities: ['Kyiv'] })).toEqual(['cities']);
    expect(checkRidesSetting({ cities: ['Malyn', 'Atlantis'] })).toEqual(['cities']);
  });

  it('лічильники точок — лише цілі: дробове лишає типове й не проходить перевірку', () => {
    expect(parseRidesConfig({ session: { maxFixes: 2500.5 } }).session.maxFixes).toBe(DEFAULT_SESSION.maxFixes);
    expect(parseRidesConfig({ match: { offRouteFixes: 3.5 } }).match.offRouteFixes).toBe(DEFAULT_MATCH.offRouteFixes);
    expect(parseRidesConfig({ session: { maxFixes: 2500 }, match: { offRouteFixes: 4 } })).toMatchObject({ session: { maxFixes: 2500 }, match: { offRouteFixes: 4 } });
    expect(checkRidesSetting({ session: { maxFixes: 2500.5 }, match: { offRouteFixes: 3.5 } })).toEqual(['session.maxFixes', 'match.offRouteFixes']);
    // секунди й метри дробовими бути можуть
    expect(checkRidesSetting({ session: { sendEverySec: 7.5 }, match: { passRadiusM: 22.5 } })).toEqual([]);
  });
});

describe('checkRidesSetting', () => {
  it('значення, яке розбір прийме цілком, — без зауважень', () => {
    expect(checkRidesSetting({})).toEqual([]);
    expect(
      checkRidesSetting({
        enabled: true,
        access: 'phone',
        testers: ['0671112233'],
        cities: ['Malyn'],
        publicDelays: false,
        publicUnscheduled: false,
        unscheduledConfidence: 'off',
        session: { sendEverySec: 10 },
        match: { silentSec: 240 },
        bind: { lateMaxMin: 30 },
        estimate: { liveSec: 120 },
        reward: { tiers: [{ minStops: 3, points: 1 }], dailyLimit: 2, monthlyBudget: null, payoutPoints: 10, payoutUah: 100, perTripLimit: null },
      }),
    ).toEqual([]);
  });

  it('називає кожен ключ, який розбір мовчки відкинув би', () => {
    expect(checkRidesSetting(null)).toHaveLength(1);
    expect(checkRidesSetting([])).toHaveLength(1);
    expect(checkRidesSetting('on')).toHaveLength(1);
    expect(
      checkRidesSetting({
        enabled: 1,
        access: 'all',
        testers: ['номер'],
        cities: 'Malyn',
        unscheduledConfidence: 'maybe',
        session: { maxFixes: 5, extra: 1 },
        match: { silentSec: '300' },
        bind: [],
        reward: { tiers: [], dailyLimit: 2.5, monthlyBudget: -1, payoutPoints: null, perTripLimit: 0, bonus: 1 },
        future: true,
      }),
    ).toEqual([
      'enabled',
      'access',
      'testers',
      'cities',
      'unscheduledConfidence',
      'session.maxFixes',
      'session.extra',
      'match.silentSec',
      'bind',
      'reward.tiers',
      'reward.dailyLimit',
      'reward.monthlyBudget',
      'reward.payoutPoints',
      'reward.perTripLimit',
      'reward.bonus',
      'future',
    ]);
  });
});

describe('ridePoints', () => {
  it('3–5 зупинок — 1 бал, 6 і більше — 2', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map((n) => ridePoints(n).points)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  });

  it('скільки бракує до наступного рівня', () => {
    expect(ridePoints(0)).toEqual({ points: 0, toNext: 3, nextPoints: 1 });
    expect(ridePoints(2)).toEqual({ points: 0, toNext: 1, nextPoints: 1 });
    expect(ridePoints(4)).toEqual({ points: 1, toNext: 2, nextPoints: 2 });
    expect(ridePoints(6)).toEqual({ points: 2, toNext: null, nextPoints: null });
  });

  it('не число й відʼємне — нуль зупинок; дробове — униз', () => {
    expect(ridePoints(Number.NaN).points).toBe(0);
    expect(ridePoints(-4)).toEqual({ points: 0, toNext: 3, nextPoints: 1 });
    expect(ridePoints(5.9).points).toBe(1);
  });

  it('свої рівні з налаштування', () => {
    const cfg = { ...DEFAULT_REWARD, tiers: [{ minStops: 10, points: 5 }, { minStops: 2, points: 1 }] };
    expect(ridePoints(1, cfg)).toEqual({ points: 0, toNext: 1, nextPoints: 1 });
    expect(ridePoints(9, cfg)).toEqual({ points: 1, toNext: 1, nextPoints: 5 });
    expect(ridePoints(10, cfg).points).toBe(5);
  });
});
