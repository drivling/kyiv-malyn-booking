/**
 * «Маячок», фаза 3: живий шар із поїздок «у тіні» — поправка рейсу, два пасажири на одному рейсі, непевна
 * привʼязка, рейс поза графіком і поріг його показу. Поїздки — синтетичні треки вздовж лінії №9 (`testkit.ts`).
 */
import { describe, expect, it } from 'vitest';
import { CONFLICT_GAP_M, liveFromRides, tripSpeedMps, type RideLiveSource } from './live';
import { findPlanTrip } from './plan';
import type { RideSummary, RideSummaryLeg } from './session';
import { RideSim, planOf, scheduledAt, summaryOf } from './testkit';

const MIN = 60_000;
const plan = planOf('9', '2026-12-08 08:00');
const startedAt = scheduledAt(plan, '9-03', 'st_0049') + 2 * MIN;
const sim = new RideSim(plan, { start: startedAt, seed: 31 });
sim.at('there', 'st_0049').wait(60).ride('st_0063', { dwell: 20 }).wait(15);
const NOW = sim.t + 5_000;
const base = summaryOf(plan, sim, { boardStopId: 'st_0049', startedAt });

/** Копія підсумку з іншим останнім відрізком */
function withLeg(summary: RideSummary, patch: (leg: RideSummaryLeg) => RideSummaryLeg): RideSummary {
  const copy = structuredClone(summary);
  copy.legs[copy.legs.length - 1] = patch(copy.legs[copy.legs.length - 1]);
  return copy;
}
const source = (rideId: number, summary: RideSummary): RideLiveSource => ({ rideId, routeId: '9', plan, summary });
/** Той самий автобус, побачений на `sec` секунд раніше (запізнення менше на стільки ж) */
const earlier = (sec: number, cost: number) => (leg: RideSummaryLeg): RideSummaryLeg => ({
  ...leg,
  lastMoving: { s: leg.lastMoving!.s, t: leg.lastMoving!.t - sec * 1000 },
  binding: { ...leg.binding, cost },
});

describe('рейс із розкладу', () => {
  it('поїздка привʼязана до 9-03 упевнено: на табло — його запізнення наживо від останньої зупинки', () => {
    expect(base.legs[0].binding).toMatchObject({ status: 'confident', trip: { tripId: '9-03' } });
    const view = liveFromRides([source(1, base)], NOW);
    expect(view.held).toEqual([]);
    expect(view.extra).toEqual([]);
    expect(view.trips).toHaveLength(1);
    const trip = view.trips[0];
    expect(trip).toMatchObject({ tripId: '9-03', serviceDate: '2026-12-08', routeId: '9', source: 'rider', freshness: 'live', lastStopId: 'st_0063', riders: 1, rideIds: [1] });
    expect(trip.lastStopScheduled).toMatch(/^\d\d:\d\d$/);
    expect(trip.delaySec).toBeGreaterThan(60);
    expect(trip.delaySec).toBeLessThan(5 * 60);
  });

  it('два пасажири одного автобуса — одна картка, найсвіжіша поправка, обидва в `rideIds`', () => {
    const view = liveFromRides([source(1, base), source(2, withLeg(base, earlier(30, 1)))], NOW);
    expect(view.held).toEqual([]);
    expect(view.trips).toHaveLength(1);
    expect(view.trips[0]).toMatchObject({ riders: 2, rideIds: [1, 2] });
    expect(view.trips[0].delaySec).toBe(liveFromRides([source(1, base)], NOW).trips[0].delaySec);
  });

  it('автобуси «одного рейсу» далі ніж 500 м один від одного — гірша привʼязка не показується (`conflict`)', () => {
    const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
    const sec = Math.ceil((CONFLICT_GAP_M + 200) / tripSpeedMps(plan, trip));
    const far = withLeg(base, earlier(sec, (base.legs[0].binding.cost ?? 0) + 2));
    const view = liveFromRides([source(1, base), source(2, far)], NOW);
    expect(view.trips).toHaveLength(1);
    expect(view.trips[0]).toMatchObject({ riders: 1, rideIds: [1] });
    expect(view.held).toHaveLength(1);
    expect(view.held[0]).toMatchObject({ rideId: 2, reason: 'conflict', other: { rideId: 1 } });
    expect(view.held[0].gapM).toBeGreaterThan(CONFLICT_GAP_M);
  });

  it('непевна привʼязка (`ambiguous`) табло не міняє — лише список «не показали б» із другим кандидатом', () => {
    const unsure = withLeg(base, (leg) => ({ ...leg, binding: { ...leg.binding, status: 'ambiguous', runnerUp: { tripId: '9-04', serviceDate: '2026-12-08', cost: 3 } } }));
    const view = liveFromRides([source(3, unsure)], NOW);
    expect(view.trips).toEqual([]);
    expect(view.held).toEqual([expect.objectContaining({ rideId: 3, tripId: '9-03', reason: 'ambiguous', other: { tripId: '9-04', serviceDate: '2026-12-08' } })]);
  });

  it('за 15 хв без руху дані застаріли — поїздки на табло вже немає', () => {
    expect(liveFromRides([source(1, base)], NOW + 6 * MIN).trips[0].freshness).toBe('recent');
    expect(liveFromRides([source(1, base)], NOW + 16 * MIN)).toEqual({ trips: [], held: [], extra: [] });
  });

  it('поїздка без відрізків (ще чекає автобус) нічого не дає', () => {
    expect(liveFromRides([source(4, { ...base, legs: [] })], NOW)).toEqual({ trips: [], held: [], extra: [] });
  });
});

describe('рейс поза графіком', () => {
  const unscheduled = withLeg(base, (leg) => ({ ...leg, binding: { status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null } }));
  const dwellStops = liveFromRides([source(5, unscheduled)], NOW, { unscheduledConfidence: 'immediate' }).extra[0].stopsWithDwell;

  it('картка від останньої пройденої зупинки; поріг `immediate` — показали б одразу, `off` — ніколи', () => {
    const view = liveFromRides([source(5, unscheduled)], NOW, { unscheduledConfidence: 'immediate' });
    expect(view.trips).toEqual([]);
    expect(view.extra).toEqual([expect.objectContaining({ rideIds: [5], routeId: '9', direction: 'there', variantId: null, lastStopId: 'st_0063', freshness: 'live', riders: 1, shown: true })]);
    expect(liveFromRides([source(5, unscheduled)], NOW, { unscheduledConfidence: 'off' }).extra[0].shown).toBe(false);
  });

  it('поріг `two_stops`: дві пройдені зупинки із зупинкою біля них (стоянка 20 с ≥ 15 с)', () => {
    expect(dwellStops).toBeGreaterThanOrEqual(2);
    expect(liveFromRides([source(5, unscheduled)], NOW).extra[0].shown).toBe(true);
    const noDwell = withLeg(unscheduled, (leg) => ({ ...leg, passes: leg.passes.map((p) => ({ ...p, departedAt: p.arrivedAt })) }));
    expect(liveFromRides([source(5, noDwell)], NOW).extra[0]).toMatchObject({ stopsWithDwell: 0, shown: false });
  });

  it('два пасажири в одному автобусі поза графіком — одна картка, і її показали б одразу', () => {
    const noDwell = withLeg(unscheduled, (leg) => ({ ...leg, passes: leg.passes.map((p) => ({ ...p, departedAt: p.arrivedAt })) }));
    const view = liveFromRides([source(5, noDwell), source(6, withLeg(noDwell, earlier(20, 0)))], NOW);
    expect(view.extra).toHaveLength(1);
    expect(view.extra[0]).toMatchObject({ rideIds: [5, 6], riders: 2, shown: true });
  });
});
