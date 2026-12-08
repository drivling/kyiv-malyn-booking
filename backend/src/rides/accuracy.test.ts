/**
 * «Маячок», фаза 3: звіт точності — прогноз із поїздки, прогноз табло з позначки «Автобус тут» і збіг позначок із
 * GPS. Поїздки — синтетичні треки вздовж лінії №9 (`testkit.ts`), автобус запізнюється на кілька хвилин.
 */
import { describe, expect, it } from 'vitest';
import { ACCURACY_MIN_SAMPLES, accuracyReport, errorStats, horizonBucket, type AccuracyRide } from './accuracy';
import { findPlanTrip, tripTimeAtStop } from './plan';
import { RideSim, planOf, scheduledAt, summaryOf } from './testkit';

const MIN = 60_000;
const plan = planOf('9', '2026-12-08 08:00');

/** Пасажир рейсу 9-03, що відправився на `lateMin` хв пізніше, від «м-н Промінь» до «Царське село» */
function rideOf(rideId: number, lateMin: number, seed: number): AccuracyRide {
  const startedAt = scheduledAt(plan, '9-03', 'st_0049') + lateMin * MIN - 60_000;
  const sim = new RideSim(plan, { start: startedAt, seed });
  sim.at('there', 'st_0049').wait(60).ride('st_0063', { dwell: 20 }).wait(15);
  return { rideId, plan, summary: summaryOf(plan, sim, { boardStopId: 'st_0049', startedAt }) };
}

describe('статистика похибок', () => {
  it('середня абсолютна, 90-й перцентиль і зсув зі знаком; порожньо — null', () => {
    expect(errorStats([])).toEqual({ n: 0, maeSec: null, p90Sec: null, biasSec: null });
    expect(errorStats([60, -60, 120, -120, 30, 30, 30, 30, 30, 600])).toEqual({ n: 10, maeSec: 111, p90Sec: 120, biasSec: 75 });
  });

  it('кошики горизонту: до 5, 5–10, 10–20, понад 20 хв розкладу', () => {
    expect(horizonBucket(0)).toBe('0-5');
    expect(horizonBucket(300)).toBe('0-5');
    expect(horizonBucket(301)).toBe('5-10');
    expect(horizonBucket(1200)).toBe('10-20');
    expect(horizonBucket(1201)).toBe('20+');
  });
});

describe('прогноз із поїздки проти «лише розкладу»', () => {
  const one = accuracyReport([rideOf(1, 6, 11)], []);
  const three = accuracyReport([rideOf(1, 6, 11), rideOf(2, 5, 12), rideOf(3, 7, 13)], []);

  it('автобус запізнюється на 5–7 хв: розклад помиляється на хвилини, прогноз із поправкою — на десятки секунд', () => {
    expect(one).toMatchObject({ rides: 1, legs: 1 });
    expect(one.ride.total.model.n).toBeGreaterThan(0);
    expect(one.ride.total.schedule.maeSec!).toBeGreaterThan(3 * 60);
    expect(one.ride.total.model.maeSec!).toBeLessThan(one.ride.total.schedule.maeSec! / 2);
    expect(one.ride.rows.map((r) => r.bucket)).toEqual(['0-5', '5-10', '10-20', '20+']);
    expect(one.ride.rows.reduce((n, r) => n + r.model.n, 0)).toBe(one.ride.total.model.n);
  });

  it('висновок «краще за розклад» — лише від 20 пар', () => {
    expect(one.ride.total.model.n).toBeLessThan(ACCURACY_MIN_SAMPLES);
    expect(one.ride.better).toBeNull();
    expect(three.ride.total.model.n).toBeGreaterThanOrEqual(ACCURACY_MIN_SAMPLES);
    expect(three.ride.better).toBe(true);
  });

  it('відрізки без упевненої привʼязки не рахуються', () => {
    const ride = rideOf(4, 6, 14);
    ride.summary.legs[0].binding = { ...ride.summary.legs[0].binding, status: 'ambiguous' };
    expect(accuracyReport([ride], [])).toMatchObject({ rides: 1, legs: 0, ride: { total: { model: { n: 0 } }, better: null } });
  });
});

describe('позначки «Автобус тут» проти GPS', () => {
  const ride = rideOf(1, 6, 21);
  const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
  const passes = ride.summary.legs[0].passes.filter((p) => p.counted && !p.interpolated && p.arrivedAt !== null);
  const at = passes[1];
  const sched = tripTimeAtStop(plan, trip, at.stopId)!;
  // людина натиснула через пів хвилини після приїзду автобуса; табло бачить запізнення в цілих хвилинах
  const report = { id: 1, serviceDate: '2026-12-08', tripId: '9-03', stopId: at.stopId, delayMin: Math.round((at.arrivedAt! + 30_000 - sched) / MIN), at: at.arrivedAt! + 30_000 };
  const result = accuracyReport([ride], [report]);

  it('та сама зупинка — пара «позначка − GPS»', () => {
    expect(result.agreement).toMatchObject({ n: 1, maeSec: 30, biasSec: 30 });
    expect(result.agreement.pairs).toEqual([{ serviceDate: '2026-12-08', tripId: '9-03', stopId: at.stopId, rideId: 1, diffSec: 30 }]);
  });

  it('прогноз табло з позначки — для зупинок далі, які автобус проїхав після неї, і він кращий за розклад', () => {
    const later = passes.filter((p) => p.arrivedAt! > report.at && tripTimeAtStop(plan, trip, p.stopId)! > sched);
    expect(result.reports.total.model.n).toBe(later.length);
    expect(result.reports.total.model.n).toBeGreaterThan(0);
    expect(result.reports.total.model.maeSec!).toBeLessThan(result.reports.total.schedule.maeSec!);
  });

  it('зупинки, які автобус проїхав, коли табло вже не тримало позначку (`ttlMin`), не рахуються', () => {
    const later = passes.filter((p) => p.arrivedAt! > report.at && tripTimeAtStop(plan, trip, p.stopId)! > sched);
    const ttlMin = Math.ceil((later[0].arrivedAt! - report.at) / MIN);
    const within = later.filter((p) => p.arrivedAt! - report.at <= ttlMin * MIN);
    expect(within.length).toBeLessThan(later.length);
    expect(accuracyReport([ride], [report], { reportTtlMin: ttlMin }).reports.total.model.n).toBe(within.length);
  });

  it('пари «позначка − GPS» — від найсвіжішої позначки', () => {
    const second = { ...report, id: 2, stopId: passes[3].stopId, at: passes[3].arrivedAt! + 10_000 };
    expect(accuracyReport([ride], [report, second]).agreement.pairs.map((p) => p.stopId)).toEqual([passes[3].stopId, at.stopId]);
  });

  it('позначка іншого рейсу чи дня з поїздкою не порівнюється', () => {
    expect(accuracyReport([ride], [{ ...report, tripId: '9-04' }, { ...report, serviceDate: '2026-12-07' }])).toMatchObject({ agreement: { n: 0, pairs: [] }, reports: { total: { model: { n: 0 } } } });
  });
});
