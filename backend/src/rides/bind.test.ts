/**
 * Привʼязка відрізка поїздки до рейсу розкладу: вікно, ціна, обрана картка, упевненість.
 */
import { describe, expect, it } from 'vitest';
import type { TransportDataset } from '../local-transport';
import { DEFAULT_BIND } from './config';
import { NO_TRIP_COST, bindCandidates, bindLeg, scheduleFit, type BindRef } from './bind';
import { buildRidePlan, chainLength, type RidePlan } from './plan';
import { chainIndex, kyiv, malynDataset, planOf, scheduledAt, stopS } from './testkit';

const MIN = 60_000;

/** посадка на зупинці ланцюжка за `lateMin` хвилин після часу рейсу на ній */
function refAt(plan: RidePlan, chainKey: string, stopId: string, tripId: string, lateMin: number): BindRef {
  return { chain: chainIndex(plan, chainKey), s: stopS(plan, chainKey, stopId), t: scheduledAt(plan, tripId, stopId) + lateMin * MIN };
}

describe('вікно рейсу', () => {
  const plan = planOf('9', '2026-12-08 08:00');

  it('вчасно — упевнено цей рейс', () => {
    const b = bindLeg(plan, refAt(plan, 'there', 'st_0068', '9-03', 0.5));
    expect(b).toMatchObject({ status: 'confident', trip: { tripId: '9-03', serviceDate: '2026-12-08' }, runnerUp: null });
    expect(b.lateMin).toBeCloseTo(0.5, 5);
    expect(b.cost).toBeCloseTo(0.5, 5);
  });

  it('запізнення: до 25 хв, але не більше 60 % інтервалу до наступного рейсу лінії', () => {
    const ref = refAt(plan, 'there', 'st_0068', '9-03', 0);
    const list = bindCandidates(plan, ref);
    expect(list.length).toBeGreaterThan(3);
    list.forEach((c, i) => {
      const next = list[i + 1];
      const headway = next ? (next.scheduledAt - c.scheduledAt) / MIN : Infinity;
      expect(c.lateMaxMin).toBeCloseTo(Math.min(25, 0.6 * headway), 6);
    });
    expect(list[list.length - 1].lateMaxMin).toBe(25);
    const me = list.find((c) => c.tripId === '9-03')!;
    expect(bindLeg(plan, { ...ref, t: ref.t + (me.lateMaxMin - 0.5) * MIN }).trip).toMatchObject({ tripId: '9-03' });
    const tooLate = bindLeg(plan, { ...ref, t: ref.t + (me.lateMaxMin + 0.5) * MIN });
    expect(tooLate.trip?.tripId).not.toBe('9-03');
  });

  it('випередження: 3 хв біля офіційного часу, до 8 хв далеко від нього', () => {
    const first = refAt(plan, 'there', 'st_0049', '9-03', 0);
    const atStart = bindCandidates(plan, first).find((c) => c.tripId === '9-03')!;
    expect(atStart.earlyMaxMin).toBe(3);
    expect(bindLeg(plan, { ...first, t: first.t - 2.5 * MIN }).trip).toMatchObject({ tripId: '9-03' });
    expect(bindLeg(plan, { ...first, t: first.t - 3.5 * MIN }).status).toBe('unscheduled');

    const far = refAt(plan, 'there', 'st_0009', '9-03', 0);
    const sinceDepartureMin = (far.t - scheduledAt(plan, '9-03', 'st_0049')) / MIN;
    expect(sinceDepartureMin).toBeGreaterThan(15);
    const atFar = bindCandidates(plan, far).find((c) => c.tripId === '9-03')!;
    expect(atFar.earlyMaxMin).toBeCloseTo(Math.min(8, 3 + sinceDepartureMin / 3), 6);
    expect(atFar.earlyMaxMin).toBe(8);
    expect(bindLeg(plan, { ...far, t: far.t - 7 * MIN }).trip).toMatchObject({ tripId: '9-03' });
    expect(bindLeg(plan, { ...far, t: far.t - 9 * MIN }).status).toBe('unscheduled');
  });

  it('опорний час рейсу повертає вузьке вікно випередження', () => {
    // 9-02 (варіант від вокзалу до лікарні) має опорні часи на Малинівці (st_0053) і далі
    const morning = planOf('9', '2026-12-08 07:00');
    const before = bindCandidates(morning, refAt(morning, '9-v2', 'st_0009', '9-02', 0)).find((c) => c.tripId === '9-02')!;
    const onAnchor = bindCandidates(morning, refAt(morning, '9-v2', 'st_0053', '9-02', 0)).find((c) => c.tripId === '9-02')!;
    expect(onAnchor.earlyMaxMin).toBe(3);
    expect(before.earlyMaxMin).toBeGreaterThan(3);
  });

  it('прибуття, що стискає рейс, — теж офіційний час: перед ним вікно знову вузьке', () => {
    const base = malynDataset();
    const dataset: TransportDataset = { ...base, trips: base.trips.map((t) => (t.id === '9-03' ? { ...t, arrivalTime: '08:25' } : t)) };
    const tight = buildRidePlan(dataset, { routeId: '9', at: kyiv('2026-12-08 08:00') })!;
    const trip = tight.trips.find((t) => t.tripId === '9-03')!;
    expect(trip.anchors).toEqual([trip.from, trip.to]);
    const near = refAt(tight, 'there', 'st_0009', '9-03', 0);
    const untilArrivalMin = (scheduledAt(tight, '9-03', 'st_0069') - near.t) / MIN;
    expect(untilArrivalMin).toBeGreaterThan(0);
    expect(untilArrivalMin).toBeLessThan(6);
    const c = bindCandidates(tight, near).find((x) => x.tripId === '9-03')!;
    expect(c.earlyMaxMin).toBeCloseTo(3 + untilArrivalMin / 3, 6);
    expect(c.earlyMaxMin).toBeLessThan(5);
    // посеред рейсу до обох офіційних часів далеко
    const mid = bindCandidates(tight, refAt(tight, 'there', 'st_0063', '9-03', 0)).find((x) => x.tripId === '9-03')!;
    expect(mid.earlyMaxMin).toBeGreaterThan(c.earlyMaxMin);
  });

  it('ціна: хвилина запізнення — 1, хвилина випередження — 3', () => {
    const far = refAt(plan, 'there', 'st_0009', '9-03', 0);
    expect(bindLeg(plan, { ...far, t: far.t + 2 * MIN }).cost).toBeCloseTo(2, 5);
    expect(bindLeg(plan, { ...far, t: far.t - 2 * MIN }).cost).toBeCloseTo(6, 5);
    expect(bindLeg(plan, { ...far, t: far.t - 2 * MIN }).lateMin).toBeCloseTo(-2, 5);
  });

  it('рейс обслуговує місце: не раніше своєї першої зупинки і не на останній', () => {
    const p11 = planOf('11', '2026-12-08 06:00');
    const early = refAt(p11, 'back', 'st_0047', '11-02', 0);
    expect(bindCandidates(p11, early).some((c) => c.tripId === '11-02')).toBe(true);
    const before = { chain: early.chain, s: stopS(p11, 'back', 'st_0032'), t: early.t };
    expect(bindCandidates(p11, before).some((c) => c.tripId === '11-02')).toBe(false);
    const there = chainIndex(plan, 'there');
    expect(bindCandidates(plan, { chain: there, s: chainLength(plan, there), t: kyiv('2026-12-08 08:35') })).toEqual([]);
    expect(bindCandidates(plan, { chain: 99, s: 0, t: 0 })).toEqual([]);
  });

  it('рейсу у вікні немає — «поза графіком»', () => {
    const ref = { chain: chainIndex(plan, 'there'), s: stopS(plan, 'there', 'st_0068'), t: kyiv('2026-12-08 03:30') };
    expect(bindLeg(plan, ref)).toEqual({ status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null, candidates: [] });
    expect(scheduleFit(plan, ref)).toBe(NO_TRIP_COST);
    expect(scheduleFit(plan, refAt(plan, 'there', 'st_0068', '9-03', 4))).toBeCloseTo(4, 5);
  });
});

describe('обрана картка', () => {
  it('дає фору 4 хв — лише у вікні', () => {
    const free = planOf('9', '2026-12-08 08:00');
    const picked = planOf('9', '2026-12-08 08:00', '9-03');
    const ref = refAt(free, 'there', 'st_0068', '9-03', 6);
    expect(bindLeg(free, ref).cost).toBeCloseTo(6, 5);
    expect(bindLeg(picked, ref).cost).toBeCloseTo(2, 5);
    expect(bindLeg(picked, ref).candidates[0]).toMatchObject({ tripId: '9-03', picked: true });

    const outside = { ...ref, t: ref.t + 40 * MIN };
    const c = bindCandidates(picked, outside).find((x) => x.tripId === '9-03')!;
    expect(c).toMatchObject({ picked: true, admissible: false });
    expect(c.cost).toBeCloseTo(46, 5);
    expect(bindLeg(picked, outside).trip?.tripId).not.toBe('9-03');
  });
});

describe('упевненість', () => {
  /** той самий маршрут із додатковим рейсом — копією 9-03 через `gapMin` хвилин */
  function withTwin(gapMin: number, pickedTripId?: string): RidePlan {
    const d = JSON.parse(JSON.stringify(malynDataset())) as TransportDataset;
    const base = d.trips.find((t) => t.id === '9-03')!;
    const hh = String(8 + Math.floor((10 + gapMin) / 60)).padStart(2, '0');
    const mm = String((10 + gapMin) % 60).padStart(2, '0');
    d.trips.push({ ...base, id: '9-twin', departureTime: `${hh}:${mm}:00`, arrivalTime: null });
    return buildRidePlan(d, { routeId: '9', at: kyiv('2026-12-08 08:00'), pickedTripId })!;
  }

  it('два рейси у вікні з близькою ціною — «неоднозначно», найкращий усе одно перший', () => {
    const plan = withTwin(10);
    const b = bindLeg(plan, refAt(plan, 'there', 'st_0009', '9-03', 5.9));
    expect(b.status).toBe('ambiguous');
    expect(b.trip).toMatchObject({ tripId: '9-03' });
    expect(b.runnerUp).toMatchObject({ tripId: '9-twin' });
    expect(b.runnerUp!.cost - b.cost!).toBeLessThan(DEFAULT_BIND.confidentGapMin);
    expect(b.candidates.map((c) => c.tripId)).toEqual(['9-03', '9-twin']);
  });

  it('різниця цін від 8 хв — «упевнено»', () => {
    const plan = withTwin(10);
    const b = bindLeg(plan, refAt(plan, 'there', 'st_0009', '9-03', 5));
    expect(b.status).toBe('confident');
    expect(b.runnerUp).toMatchObject({ tripId: '9-twin' });
    expect(b.runnerUp!.cost - b.cost!).toBeGreaterThanOrEqual(DEFAULT_BIND.confidentGapMin);
  });

  it('обрана картка перетягує вибір між двома рейсами у вікні', () => {
    const ref = (plan: RidePlan) => refAt(plan, 'there', 'st_0009', '9-03', 5.9);
    const free = withTwin(10);
    expect(bindLeg(free, ref(free)).trip).toMatchObject({ tripId: '9-03' });
    const picked = withTwin(10, '9-twin');
    const b = bindLeg(picked, ref(picked));
    // 9-03: запізнення 5.9 → 5.9; 9-twin: раніше на 4.1 хв → 12.3 − 4 = 8.3
    expect(b.trip).toMatchObject({ tripId: '9-03' });
    expect(b.status).toBe('ambiguous');
    const earlier = bindLeg(picked, refAt(picked, 'there', 'st_0009', '9-03', 5.9 + 1.5));
    expect(earlier.trip?.tripId).toBe('9-twin');
  });

  it('у справжньому розкладі Малина (інтервал від 20 хв) двох рейсів у вікні не буває', () => {
    for (const routeId of ['9', '11']) {
      const plan = planOf(routeId, '2026-12-08 08:00');
      plan.chains.forEach((_, chain) => {
        const s = chainLength(plan, chain) / 2;
        for (let t = kyiv('2026-12-08 05:30'); t < kyiv('2026-12-08 21:00'); t += 2 * MIN) {
          expect(bindLeg(plan, { chain, s, t }).candidates.length).toBeLessThanOrEqual(1);
        }
      });
    }
  });
});
