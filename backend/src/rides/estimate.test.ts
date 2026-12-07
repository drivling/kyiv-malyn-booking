/**
 * Розрахунок для табло з розібраної поїздки: запізнення рейсу, свіжість, рейс поза графіком, вибірки точності.
 */
import { describe, expect, it } from 'vitest';
import { bindLeg } from './bind';
import { accuracySamples, clampDelaySec, delayAt, freshnessOf, lastStopOf, liveExtra, liveTrip } from './estimate';
import { findPlanTrip } from './plan';
import { matchRide } from './track';
import { RideSim, kyiv, planOf, scheduledAt, stopS } from './testkit';

const MIN = 60_000;

describe('свіжість і межі запізнення', () => {
  it('до 90 с — наживо, до 15 хв — «N хв тому», далі не показуємо', () => {
    expect(freshnessOf(0)).toBe('live');
    expect(freshnessOf(90)).toBe('live');
    expect(freshnessOf(91)).toBe('recent');
    expect(freshnessOf(900)).toBe('recent');
    expect(freshnessOf(901)).toBe('stale');
    expect(freshnessOf(Number.NaN)).toBe('stale');
  });

  it('запізнення обмежене −5…+30 хв', () => {
    expect(clampDelaySec(125.4)).toBe(125);
    expect(clampDelaySec(40 * 60)).toBe(30 * 60);
    expect(clampDelaySec(-9 * 60)).toBe(-5 * 60);
  });
});

describe('рейс за розкладом, що запізнюється на 4 хв (№9)', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
  const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') + 3 * MIN, seed: 21 });
  sim.at('there', 'st_0049').wait(60).ride('st_0063');
  const riding = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
  const arrivedAt = sim.t;
  sim.wait(15).walkAway(120, 90).wait(240);
  const left = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });

  it('поки їде: запізнення з останнього місця руху, наживо', () => {
    expect(riding.phase).toBe('riding');
    expect(bindLeg(plan, { chain: riding.legs[0].chain, s: riding.legs[0].ref.s, t: riding.legs[0].ref.t }).trip).toMatchObject({ tripId: '9-03' });
    const live = liveTrip(plan, trip, riding.legs[0], arrivedAt + 10_000)!;
    expect(live).toMatchObject({ tripId: '9-03', serviceDate: '2026-12-08', freshness: 'live', lastStopId: 'st_0063' });
    // відправився на 4 хв пізніше; синтетичний автобус їде швидше за розклад і частину надолужив
    const expected = (arrivedAt - scheduledAt(plan, '9-03', 'st_0063')) / 1000;
    expect(expected).toBeGreaterThan(60);
    expect(expected).toBeLessThan(240);
    expect(Math.abs(live.delaySec - expected)).toBeLessThan(15);
    expect(Math.abs(live.delaySec - delayAt(plan, trip, riding.legs[0].lastMoving!.s, riding.legs[0].lastMoving!.t))).toBeLessThan(1);
  });

  it('вийшов і стоїть: запізнення не росте, свіжість спадає', () => {
    expect(left.endReason).toBe('alighted');
    const leg = left.legs[0];
    expect(Math.abs(leg.lastMoving!.t - arrivedAt)).toBeLessThan(20_000);
    const soon = liveTrip(plan, trip, leg, arrivedAt + 60_000)!;
    const later = liveTrip(plan, trip, leg, arrivedAt + 6 * MIN)!;
    expect(soon.freshness).toBe('live');
    expect(later.freshness).toBe('recent');
    expect(later.delaySec).toBe(soon.delaySec);
    expect(later.lastSeenAt).toBe(leg.lastMoving!.t);
    expect(later.lastStopId).toBe('st_0063');
    expect(liveTrip(plan, trip, leg, arrivedAt + 16 * MIN)).toBeNull();
  });

  it('рейс іншої лінії або відрізок без руху — поправки немає', () => {
    const other = plan.trips.find((t) => t.chain !== trip.chain)!;
    expect(liveTrip(plan, other, left.legs[0], arrivedAt)).toBeNull();
    expect(liveTrip(plan, trip, { ...left.legs[0], lastMoving: null }, arrivedAt)).toBeNull();
  });

  it('вибірки точності: прогноз зі зсувом кращий за «лише розклад»', () => {
    const samples = accuracySamples(plan, trip, left.legs[0]);
    // посадка st_0049 і зупинки st_0081, st_0068, st_0071, st_0090, st_0063: кожна пара «раніша → пізніша»
    expect(samples.length).toBe(15);
    expect(samples[0]).toMatchObject({ fromStopId: 'st_0049', toStopId: 'st_0081', stopsAhead: 1 });
    expect(samples.every((x) => x.horizonSec > 0)).toBe(true);
    const mean = (pick: (x: (typeof samples)[number]) => number) => samples.reduce((sum, x) => sum + Math.abs(pick(x)), 0) / samples.length;
    expect(mean((x) => x.scheduleErrorSec)).toBeGreaterThan(100);
    expect(mean((x) => x.errorSec)).toBeLessThan(mean((x) => x.scheduleErrorSec) / 2);
    expect(accuracySamples(plan, plan.trips.find((t) => t.chain !== trip.chain)!, left.legs[0])).toEqual([]);
  });

  it('зупинки, пройдені в розриві звʼязку, у вибірки не потрапляють', () => {
    const start = scheduledAt(plan, '9-03', 'st_0049');
    const gap = new RideSim(plan, { start, seed: 22 });
    gap.at('there', 'st_0049').wait(30).ride('st_0063').wait(15).walkAway(120, 90);
    gap.drop(start + 60_000, start + 60_000 + 150_000);
    const m = matchRide(plan, gap.fixes(), { now: gap.t + 2_000 });
    const hidden = m.legs[0].passes.filter((p) => p.interpolated).map((p) => p.stopId);
    expect(hidden.length).toBeGreaterThan(0);
    const samples = accuracySamples(plan, trip, m.legs[0]);
    expect(samples.some((x) => hidden.includes(x.fromStopId) || hidden.includes(x.toStopId))).toBe(false);
  });
});

describe('рейс поза графіком (№11, о 06:05 рейсу «назад» немає)', () => {
  const plan = planOf('11', '2026-12-08 06:00');
  const sim = new RideSim(plan, { start: kyiv('2026-12-08 06:05'), seed: 23 });
  sim.at('back', 'st_0032').wait(60).ride('st_0074', { dwell: 20 });
  const rodeUntil = sim.t;
  const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
  const leg = m.legs[0];

  it('привʼязки немає, але є заготовка живого рейсу від останньої зупинки', () => {
    expect(bindLeg(plan, { chain: leg.chain, s: leg.ref.s, t: leg.ref.t }).status).toBe('unscheduled');
    const extra = liveExtra(plan, leg, rodeUntil + 20_000)!;
    expect(extra).toMatchObject({ routeId: '11', direction: 'back', variantId: null, freshness: 'live', lastStopId: 'st_0074' });
    expect(Math.abs(extra.lastStopAt - rodeUntil)).toBeLessThan(15_000);
    expect(extra.lastSeenAt).toBeGreaterThanOrEqual(extra.lastStopAt);
    // на st_0026 і st_0077 автобус стояв по 20 с; до st_0074 щойно доїхав
    expect(extra.stopsWithDwell).toBe(2);
    expect(lastStopOf(leg)).toMatchObject({ stopId: 'st_0074' });
  });

  it('проїзд без зупинки — не «зупинка біля неї»', () => {
    const fast = new RideSim(plan, { start: kyiv('2026-12-08 06:05'), seed: 24 });
    fast.at('back', 'st_0032').wait(60).ride('st_0074', { dwell: 0 });
    const r = matchRide(plan, fast.fixes(), { now: fast.t + 2_000 });
    expect(r.stopsCounted).toBeGreaterThanOrEqual(2);
    expect(liveExtra(plan, r.legs[0], fast.t + 5_000)!.stopsWithDwell).toBe(0);
  });

  it('застарілі дані й відрізок без пройдених зупинок — нічого', () => {
    expect(liveExtra(plan, leg, rodeUntil + 5 * MIN)!.freshness).toBe('recent');
    expect(liveExtra(plan, leg, rodeUntil + 16 * MIN)).toBeNull();
    expect(liveExtra(plan, { ...leg, passes: [] }, rodeUntil)).toBeNull();
    expect(liveExtra(plan, { ...leg, lastMoving: null }, rodeUntil)).toBeNull();
    const short = new RideSim(plan, { start: kyiv('2026-12-08 06:05'), seed: 25 });
    const from = stopS(plan, 'back', 'st_0032') + 150;
    short.at('back', from).ride(from + 400);
    const r = matchRide(plan, short.fixes(), { now: short.t + 2_000 });
    expect(r.phase).toBe('riding');
    expect(r.legs[0].passes).toEqual([]);
    expect(liveExtra(plan, r.legs[0], short.t + 2_000)).toBeNull();
  });
});
