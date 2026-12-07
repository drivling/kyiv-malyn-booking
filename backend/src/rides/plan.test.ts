/**
 * План поїздки: ланцюжки, звʼязки через кінцеві, рейси-кандидати доби. Маршрути №9 і №11 Малина (знімок 2026-12-06).
 */
import { describe, expect, it } from 'vitest';
import type { TransportDataset } from '../local-transport';
import { kyivClock } from '../kyiv-time';
import { RIDE_PLAN_VERSION, buildRidePlan, readRidePlan, chainLength, chainStops, findPlanTrip, linkedChains, planLines, tripSecAt, tripSpan, tripTimeAt, tripTimeAtStop } from './plan';
import { matchRide } from './track';
import { RideSim, chainIndex, kyiv, malynDataset, planOf, scheduledAt, stopS } from './testkit';

const MIN = 60_000;

function datasetWith(change: (d: TransportDataset) => void): TransportDataset {
  const copy = JSON.parse(JSON.stringify(malynDataset())) as TransportDataset;
  change(copy);
  return copy;
}

describe('ланцюжки і звʼязки', () => {
  it('№9: туди, назад і два варіанти шляху; кінцеві зʼєднано', () => {
    const plan = planOf('9', '2026-12-08 08:00');
    expect(plan).toMatchObject({ v: RIDE_PLAN_VERSION, routeId: '9', revision: '2026-12-06T16:36:47.649Z', at: kyiv('2026-12-08 08:00') });
    expect(plan.chains.map((c) => [c.key, c.direction, c.variantId])).toEqual([
      ['there', 'there', null],
      ['back', 'back', null],
      ['9-v1', 'there', '9-v1'],
      ['9-v2', 'back', '9-v2'],
    ]);
    expect(plan.chains.map((_, i) => chainStops(plan, i).length)).toEqual([10, 11, 6, 13]);
    expect(plan.links).toEqual([[0, 1], [1, 0], [1, 2], [2, 3]]);
    expect(linkedChains(plan, 1)).toEqual([0, 2]);
    expect(linkedChains(plan, 3)).toEqual([]);
  });

  it('№11: «назад» закінчується не там, де починається «туди»', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    expect(plan.chains.map((c) => c.key)).toEqual(['there', 'back']);
    expect(plan.links).toEqual([[0, 1]]);
    expect(chainStops(plan, 0).length).toBe(27);
    expect(chainStops(plan, 1).length).toBe(27);
  });

  it('лінія йде й технічними точками, а зупинки — лише справжні', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    const c = plan.chains[0];
    expect(c.technical.filter(Boolean).length).toBeGreaterThan(20);
    expect(c.ids.length).toBe(c.lat.length);
    expect(chainStops(plan, 0).every((s) => !c.technical[s.index])).toBe(true);
    expect(Math.round(chainLength(plan, 0))).toBeGreaterThan(9_500);
    expect(Math.round(chainLength(plan, 0))).toBeLessThan(11_000);
    const at = planLines(plan)[0].at;
    expect(at.every((x, i) => i === 0 || x >= at[i - 1])).toBe(true);
  });

  it('невідомий маршрут і маршрут без координат — плану немає', () => {
    expect(buildRidePlan(malynDataset(), { routeId: '404', at: kyiv('2026-12-08 08:00') })).toBeNull();
    expect(buildRidePlan(malynDataset(), { routeId: '9', at: Number.NaN })).toBeNull();
    expect(buildRidePlan(datasetWith((d) => (d.stops = [])), { routeId: '9', at: kyiv('2026-12-08 08:00') })).toBeNull();
  });
});

describe('рейси-кандидати', () => {
  const plan9 = planOf('9', '2026-12-08 08:00');
  const plan11 = planOf('11', '2026-12-08 08:00');

  it('усі рейси доби, за часом відправлення', () => {
    expect(plan9.trips.length).toBe(20);
    expect(plan11.trips.length).toBe(32);
    for (const plan of [plan9, plan11]) {
      expect(plan.trips.every((t) => t.serviceDate === '2026-12-08')).toBe(true);
      expect(plan.trips.every((t, i) => i === 0 || t.departMs >= plan.trips[i - 1].departMs)).toBe(true);
      for (const t of plan.trips) {
        expect(t.sec[0]).toBe(0);
        expect(t.sec.length).toBe(t.to - t.from + 1);
        expect(t.sec.every((x, i) => i === 0 || x >= t.sec[i - 1])).toBe(true);
        expect(t.anchors[0]).toBe(t.from);
      }
    }
  });

  it('час — київський за розкладом: відправлення і прибуття', () => {
    const trip = findPlanTrip(plan9, '9-03', '2026-12-08')!;
    expect(plan9.chains[trip.chain].key).toBe('there');
    expect(trip.departMs).toBe(kyiv('2026-12-08 08:10'));
    // прибуття 08:40 сегментів не розтягує: вони вкладаються у 30 хв, тож рейс приїде раніше, а офіційний час — лише відправлення
    const total = trip.sec[trip.sec.length - 1];
    expect(total).toBeGreaterThan(20 * 60);
    expect(total).toBeLessThan(30 * 60);
    expect(trip.anchors).toEqual([trip.from]);
    expect(tripTimeAtStop(plan9, trip, 'st_0069')).toBe(trip.departMs + total * 1000);
  });

  it('рейс варіантом шляху їде своїм ланцюжком, опорний час — офіційний', () => {
    const first = findPlanTrip(plan9, '9-01', '2026-12-08')!;
    expect(plan9.chains[first.chain].key).toBe('9-v1');
    expect(tripTimeAtStop(plan9, first, 'st_0019')).toBe(kyiv('2026-12-08 07:05'));
    expect(first.anchors.map((i) => plan9.chains[first.chain].ids[i])).toEqual(['st_0049', 'st_0019']);

    const second = findPlanTrip(plan9, '9-02', '2026-12-08')!;
    expect(plan9.chains[second.chain].key).toBe('9-v2');
    const ids = plan9.chains[second.chain].ids;
    expect(second.anchors.map((i) => ids[i])).toEqual(['st_0019', 'st_0069', 'st_0053', 'st_0062', 'st_0049', 'st_0035']);
    expect(tripTimeAtStop(plan9, second, 'st_0053')).toBe(kyiv('2026-12-08 07:25'));
    expect(tripTimeAtStop(plan9, second, 'st_0035')).toBe(kyiv('2026-12-08 07:50'));
  });

  it('укорочений рейс — лише свій зріз ланцюжка', () => {
    const trip = findPlanTrip(plan11, '11-02', '2026-12-08')!;
    const back = chainIndex(plan11, 'back');
    expect(trip.chain).toBe(back);
    expect(plan11.chains[back].ids[trip.from]).toBe('st_0064');
    expect(trip.from).toBeGreaterThan(10);
    expect(trip.to).toBe(plan11.chains[back].ids.length - 1);
    expect(tripTimeAtStop(plan11, trip, 'st_0032')).toBeNull();
    expect(tripTimeAtStop(plan11, trip, 'st_0064')).toBe(kyiv('2026-12-08 06:20'));
    expect(trip.sec[trip.sec.length - 1]).toBe(5 * 60);
    expect(Math.round(tripSpan(plan11, trip).from)).toBe(Math.round(stopS(plan11, 'back', 'st_0064')));
    expect(tripSpan(plan11, trip).to).toBe(chainLength(plan11, back));
  });

  it('час між вершинами — за відстанню; поза зрізом рейсу — його край', () => {
    const trip = findPlanTrip(plan9, '9-03', '2026-12-08')!;
    const a = stopS(plan9, 'there', 'st_0068');
    const b = stopS(plan9, 'there', 'st_0071');
    const ta = scheduledAt(plan9, '9-03', 'st_0068');
    const tb = scheduledAt(plan9, '9-03', 'st_0071');
    expect(tb).toBeGreaterThan(ta);
    const mid = tripTimeAt(plan9, trip, (a + b) / 2);
    expect(mid).toBeGreaterThan(ta);
    expect(mid).toBeLessThan(tb);
    expect(tripSecAt(plan9, trip, -50)).toBe(0);
    expect(tripSecAt(plan9, trip, 1e9)).toBe(trip.sec[trip.sec.length - 1]);
  });

  it('обрана картка лишається в плані, невідома — ні', () => {
    expect(planOf('9', '2026-12-08 08:00', '9-03').picked).toEqual({ tripId: '9-03', serviceDate: '2026-12-08' });
    expect(planOf('9', '2026-12-08 08:00', 'nope').picked).toBeNull();
    expect(plan9.picked).toBeNull();
  });
});

describe('календар і доба розкладу', () => {
  const weekdaysOnly = datasetWith((d) => {
    for (const t of d.trips) if (t.id === '9-03') t.serviceId = 'weekdays';
    for (const t of d.trips) if (t.id === '9-12') t.serviceId = 'weekends';
  });
  const ids = (at: string) => buildRidePlan(weekdaysOnly, { routeId: '9', at: kyiv(at) })!.trips.map((t) => t.tripId);

  it('рейс буднів не кандидат у суботу, рейс вихідних — у вівторок', () => {
    expect(ids('2026-12-08 08:00')).toContain('9-03');
    expect(ids('2026-12-08 08:00')).not.toContain('9-12');
    expect(ids('2026-12-12 08:00')).not.toContain('9-03');
    expect(ids('2026-12-12 08:00')).toContain('9-12');
    expect(ids('2026-12-13 08:00')).toContain('9-12');
  });

  const late = datasetWith((d) => {
    for (const t of d.trips) {
      if (t.id !== '9-03') continue;
      t.departureTime = '23:50:00';
      t.arrivalTime = '24:20:00';
    }
  });

  it('після півночі кандидатами є й учорашні рейси, що ще їдуть або щойно закінчилися', () => {
    const plan = buildRidePlan(late, { routeId: '9', at: kyiv('2026-12-09 00:05'), pickedTripId: '9-03' })!;
    const carried = plan.trips.filter((t) => t.serviceDate === '2026-12-08');
    expect(carried.map((t) => t.tripId)).toEqual(['9-03']);
    expect(carried[0].departMs).toBe(kyiv('2026-12-08 23:50'));
    expect(tripTimeAtStop(plan, carried[0], 'st_0069')!).toBeGreaterThan(kyiv('2026-12-09 00:10'));
    // та сама картка є і в сьогоднішній добі — обрано ближчу до старту
    expect(plan.trips.filter((t) => t.tripId === '9-03').length).toBe(2);
    expect(plan.picked).toEqual({ tripId: '9-03', serviceDate: '2026-12-08' });
  });

  it('…а за годину після їхнього кінця і після третьої ночі — вже ні', () => {
    const at130 = buildRidePlan(late, { routeId: '9', at: kyiv('2026-12-09 01:30') })!;
    expect(at130.trips.some((t) => t.serviceDate === '2026-12-08')).toBe(false);
    const at0310 = buildRidePlan(late, { routeId: '9', at: kyiv('2026-12-09 03:10') })!;
    expect(at0310.trips.every((t) => t.serviceDate === '2026-12-09')).toBe(true);
  });

  it('у добу переведення годин рейс лишається на своєму часі розкладу', () => {
    for (const day of ['2027-03-28', '2027-10-31']) {
      const plan = planOf('9', `${day} 12:00`);
      const trip = findPlanTrip(plan, '9-03', day)!;
      expect(kyivClock(new Date(trip.departMs))).toEqual({ date: day, mins: 8 * 60 + 10 });
    }
  });
});

describe('план — простий JSON', () => {
  it('збережений і прочитаний план дає той самий розбір', () => {
    const plan = planOf('9', '2026-12-08 08:00', '9-03');
    const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') - MIN });
    sim.at('there', 'st_0049').wait(70).ride('st_0090').wait(12).walkAway(120, 90);
    const stored = JSON.parse(JSON.stringify(plan));
    expect(stored).toEqual(plan);
    expect(matchRide(stored, sim.fixes(), { now: sim.t + 5_000 })).toEqual(matchRide(plan, sim.fixes(), { now: sim.t + 5_000 }));
    expect(JSON.stringify(plan).length).toBeLessThan(40_000);
  });
});

describe('readRidePlan: план із рядка поїздки', () => {
  it('план цієї версії читається, і після JSON теж', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    expect(readRidePlan(plan)).toBe(plan);
    expect(readRidePlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });

  it('інша версія, не обʼєкт, без ланцюжків чи з ланцюжком без координат — null', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    for (const bad of [null, undefined, 'plan', [], {}, { v: 0 }, { ...plan, v: RIDE_PLAN_VERSION + 1 }, { ...plan, chains: [] }, { ...plan, trips: null }, { ...plan, chains: [{ ...plan.chains[0], lat: [] }] }]) {
      expect(readRidePlan(bad)).toBeNull();
    }
  });
});
