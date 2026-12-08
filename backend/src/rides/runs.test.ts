/**
 * «Маячок», фаза 3: час між зупинками з поїздок — у картку «Час у дорозі за GPS» (у Малині трекерів немає).
 */
import { describe, expect, it } from 'vitest';
import { buildRunTimes } from '../transport-gps-times';
import { rideRunObservations } from './runs';
import { RideSim, malynDataset, planOf, scheduledAt, summaryOf } from './testkit';

const plan = planOf('9', '2026-12-08 08:00');

function summary(seed: number, kmh: number) {
  const startedAt = scheduledAt(plan, '9-03', 'st_0049') + 60_000;
  const sim = new RideSim(plan, { start: startedAt, seed });
  sim.at('there', 'st_0049').wait(60).ride('st_0063', { dwell: 20, kmh }).wait(15);
  return summaryOf(plan, sim, { boardStopId: 'st_0049', startedAt });
}

describe('проїзди між зупинками з поїздки', () => {
  const s = summary(41, 30);
  const obs = rideRunObservations('9', s);

  it('пари сусідніх прямо побачених зупинок напряму, від посадки; час — від відправлення до відправлення', () => {
    const seen = s.legs[0].passes.filter((p) => !p.interpolated && (p.counted || p.boarding));
    expect(obs).toHaveLength(seen.length - 1);
    expect(obs[0]).toMatchObject({ routeId: '9', direction: 'there', fromStopId: 'st_0049' });
    obs.forEach((o, i) => {
      expect(o.fromStopId).toBe(seen[i].stopId);
      expect(o.toStopId).toBe(seen[i + 1].stopId);
      expect(o.sec).toBeGreaterThan(0);
    });
    // стоянка 20 с на кожній проміжній зупинці входить у час перегону
    expect(obs.slice(1, -1).every((o) => o.sec >= 20)).toBe(true);
  });

  it('варіант шляху й зупинки, час яких відновлено через прогалину, не дають проїзду', () => {
    expect(rideRunObservations('9', { ...s, legs: s.legs.map((l) => ({ ...l, variantId: '9-v1' })) })).toEqual([]);
    const gap = structuredClone(s);
    gap.legs[0].passes[2].interpolated = true;
    const withGap = rideRunObservations('9', gap);
    expect(withGap).toHaveLength(obs.length - 1);
    expect(withGap[1]).toMatchObject({ fromStopId: obs[1].fromStopId, toStopId: obs[2].toStopId, sec: obs[1].sec + obs[2].sec });
  });
});

describe('картка «Час у дорозі за GPS» з поїздок', () => {
  it('три поїздки на 25 км/год — відрізки отримують час за GPS (довіра «мало»), повільніший за наш при 30 км/год', () => {
    const observations = [summary(51, 25), summary(52, 25), summary(53, 25)].flatMap((x) => rideRunObservations('9', x));
    const report = buildRunTimes(malynDataset(), [], observations);
    const there = report.routes.find((r) => r.routeId === '9')!.directions.find((d) => d.direction === 'there')!;
    expect(there.riderPasses).toBe(observations.length);
    expect(there.passes).toBe(observations.length);
    const known = there.spans.filter((sp) => sp.gpsSec !== null);
    expect(known.length).toBeGreaterThan(3);
    expect(known.every((sp) => sp.confidence === 'few' && Math.round(sp.passes) === 3)).toBe(true);
    // 25 км/год = 6,9 м/с: час кожного відрізка — його довжина на цій швидкості плюс стоянка
    for (const sp of known) expect(sp.gpsSec!).toBeGreaterThanOrEqual(Math.round(sp.meters / 6.95) - 3);
    expect(there.gpsSec).not.toBeNull();
    // без поїздок — як і було
    expect(buildRunTimes(malynDataset(), []).routes.find((r) => r.routeId === '9')!.directions[0]).toMatchObject({ gpsSec: null, riderPasses: 0, passes: 0 });
  });

  it('проїзд не вперед лінією чи з неможливою швидкістю відкидається', () => {
    const report = buildRunTimes(malynDataset(), [], [
      { routeId: '9', direction: 'there', fromStopId: 'st_0257', toStopId: 'st_0255', sec: 60 },
      { routeId: '9', direction: 'there', fromStopId: 'st_0049', toStopId: 'st_0257', sec: 2 },
      { routeId: '9', direction: 'there', fromStopId: 'nope', toStopId: 'st_0257', sec: 60 },
    ]);
    expect(report.routes.find((r) => r.routeId === '9')!.directions.find((d) => d.direction === 'there')!.riderPasses).toBe(0);
  });
});
