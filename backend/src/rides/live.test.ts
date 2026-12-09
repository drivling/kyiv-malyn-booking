/**
 * «Маячок», фаза 3: живий шар із поїздок «у тіні» — поправка рейсу, два пасажири на одному рейсі, непевна
 * привʼязка, рейс поза графіком і поріг його показу. Поїздки — синтетичні треки вздовж лінії №9 (`testkit.ts`).
 */
import { describe, expect, it } from 'vitest';
import { CONFLICT_GAP_M, FALLBACK_DWELL_SEC, TYPICAL_SPEED_MPS, aheadOf, liveFromRides, tripSpeedMps, type RideLiveSource } from './live';
import { chainStops, findPlanTrip, tripTimeAtStop } from './plan';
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
/** Автобус, що проїхав ті самі місця на `sec` секунд раніше (запізнення менше на стільки ж) */
const shift = (ms: number | null, sec: number) => (ms === null ? null : ms - sec * 1000);
const earlier = (sec: number, cost: number) => (leg: RideSummaryLeg): RideSummaryLeg => ({
  ...leg,
  lastMoving: { s: leg.lastMoving!.s, t: leg.lastMoving!.t - sec * 1000 },
  passes: leg.passes.map((p) => ({ ...p, arrivedAt: shift(p.arrivedAt, sec), departedAt: shift(p.departedAt, sec) })),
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

  it('той самий автобус: перший пасажир вийшов 10 хв тому, запізнення відтоді виросло — не конфлікт', () => {
    // спільні зупинки проїхали в ту саму мить; зсув першого виміряно давно, тож він на кілька хвилин менший
    const left = withLeg(base, (leg) => ({
      ...leg,
      passes: leg.passes.slice(0, 2),
      lastMoving: { s: leg.lastMoving!.s, t: leg.lastMoving!.t - 10 * MIN },
      binding: { ...leg.binding, cost: (leg.binding.cost ?? 0) + 2 },
    }));
    const view = liveFromRides([source(1, base), source(2, left)], NOW);
    expect(view.held).toEqual([]);
    expect(view.trips[0]).toMatchObject({ riders: 2, rideIds: [1, 2] });
  });

  it('спільної зупинки немає, а зсуви виміряно далеко один від одного — сказати не можна, конфлікту немає', () => {
    const late = withLeg(base, (leg) => ({ ...earlier(10 * 60, (leg.binding.cost ?? 0) + 2)(leg), passes: [] }));
    expect(liveFromRides([source(1, base), source(2, late)], NOW).held).toEqual([]);
    // в ту саму мить другий автобус на 1,5 км позаду — це вже інший автобус
    const behind = withLeg(base, (leg) => ({ ...leg, passes: [], lastMoving: { s: leg.lastMoving!.s - 1500, t: leg.lastMoving!.t }, binding: { ...leg.binding, cost: (leg.binding.cost ?? 0) + 2 } }));
    expect(liveFromRides([source(1, base), source(2, behind)], NOW).held).toEqual([expect.objectContaining({ rideId: 2, reason: 'conflict' })]);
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

  it('фаза 5: мить на останній зупинці й усі пройдені зупинки відрізка в порядку руху — «проїхав о …» на кожній', () => {
    const trip = liveFromRides([source(1, base)], NOW).trips[0];
    const ids = trip.passed.map((x) => x.stopId);
    expect(ids[0]).toBe('st_0049');
    expect(ids[ids.length - 1]).toBe('st_0063');
    expect(trip.lastStopAt).toBe(trip.passed[trip.passed.length - 1].at);
    const times = trip.passed.map((x) => Date.parse(x.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('фаза 5: зупинка в прогалині GPS (`interpolated`) — не «проїхав о …»: мить там лише розрахована', () => {
    const gap = withLeg(base, (leg) => ({ ...leg, passes: leg.passes.map((p, k) => (k === 1 ? { ...p, interpolated: true } : p)) }));
    const hidden = gap.legs[0].passes[1].stopId;
    const trip = liveFromRides([source(1, gap)], NOW).trips[0];
    expect(trip.passed.map((x) => x.stopId)).not.toContain(hidden);
    expect(trip.passed).toHaveLength(liveFromRides([source(1, base)], NOW).trips[0].passed.length - 1);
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

describe('фаза 5: рейс поза графіком на публічному табло', () => {
  const unscheduled = withLeg(base, (leg) => ({ ...leg, binding: { status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null } }));
  const noDwell = withLeg(unscheduled, (leg) => ({ ...leg, passes: leg.passes.map((p) => ({ ...p, departedAt: p.arrivedAt })) }));
  const chain = base.legs[0].chain;

  it('кінець лінії й час на наступних зупинках: мить на останній пройденій + наш час у дорозі найближчого рейсу', () => {
    const x = liveFromRides([source(5, unscheduled)], NOW).extra[0];
    const stops = chainStops(plan, chain).map((st) => st.stopId);
    expect(x.toStopId).toBe(stops[stops.length - 1]);
    expect(x.ahead[0].stopId).toBe(stops[stops.indexOf('st_0063') + 1]);
    expect(x.ahead.every((a) => Date.parse(a.at) > Date.parse(x.lastStopAt))).toBe(true);
    // найближчий за часом на st_0063 — рейс 9-03: різниця часу між зупинками як у нього
    const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
    const next = x.ahead[0];
    expect(Date.parse(next.at) - Date.parse(x.lastStopAt)).toBe(tripTimeAtStop(plan, trip, next.stopId)! - tripTimeAtStop(plan, trip, 'st_0063')!);
  });

  it('рейсу плану на цьому ланцюжку немає — час за відстанню зі звичайною швидкістю й стоянкою', () => {
    const bare = { ...plan, trips: [] };
    const stops = chainStops(bare, chain);
    const i = stops.findIndex((st) => st.stopId === 'st_0063');
    const at0 = 1_000_000;
    const ahead = aheadOf(bare, chain, 'st_0063', at0);
    expect(ahead).toHaveLength(stops.length - i - 1);
    expect(Date.parse(ahead[0].at) - at0).toBe(Math.round(((stops[i + 1].s - stops[i].s) / TYPICAL_SPEED_MPS + FALLBACK_DWELL_SEC) * 1000));
    expect(aheadOf(bare, chain, 'st_nowhere', at0)).toEqual([]);
  });

  it('найближчий за часом рейс укорочений — береться рейс до кінця лінії, а без нього за кінцем укороченого — за відстанню', () => {
    const stops = chainStops(plan, chain);
    const i = stops.findIndex((st) => st.stopId === 'st_0063');
    const full = findPlanTrip(plan, '9-03', '2026-12-08')!;
    const at0 = full.departMs + full.sec[stops[i].index - full.from] * 1000;
    // укорочений рейс рівно в ту саму мить, що закінчується через дві зупинки
    const shortEnd = stops[i + 2].index;
    const short = { ...full, tripId: '9-short', to: shortEnd, sec: full.sec.slice(0, shortEnd - full.from + 1) };
    const far = { ...full, tripId: '9-far', departMs: full.departMs + 3 * 3_600_000 };
    const both = aheadOf({ ...plan, trips: [short, far] }, chain, 'st_0063', at0);
    expect(both).toHaveLength(stops.length - i - 1);
    const at = (k: number) => at0 + (far.sec[stops[k].index - far.from] - far.sec[stops[i].index - far.from]) * 1000;
    expect(both.map((a) => Date.parse(a.at))).toEqual(stops.slice(i + 1).map((_, n) => at(i + 1 + n)));

    const alone = aheadOf({ ...plan, trips: [short] }, chain, 'st_0063', at0);
    expect(alone.map((a) => a.stopId)).toEqual(stops.slice(i + 1).map((st) => st.stopId));
    const endAt = Date.parse(alone[1].at);
    const sEnd = stops[i + 2].s;
    expect(Date.parse(alone[2].at) - endAt).toBe(Math.round(((stops[i + 3].s - sEnd) / TYPICAL_SPEED_MPS + FALLBACK_DWELL_SEC) * 1000));
  });

  it('поріг `two_stops`: «уже бачили в цей тип дня» показує рейс без двох зупинок зі стоянкою; `off` — ні', () => {
    const asked: string[] = [];
    const seenBefore = (x: { routeId: string; chainKey: string; stopId: string }) => {
      asked.push(`${x.routeId}|${x.chainKey}|${x.stopId}`);
      return true;
    };
    expect(liveFromRides([source(5, noDwell)], NOW).extra[0]).toMatchObject({ shown: false, seenBefore: false });
    expect(liveFromRides([source(5, noDwell)], NOW, { seenBefore }).extra[0]).toMatchObject({ shown: true, seenBefore: true });
    expect(asked).toEqual(['9|there|st_0063']);
    expect(liveFromRides([source(5, noDwell)], NOW, { seenBefore, unscheduledConfidence: 'off' }).extra[0].shown).toBe(false);
    // упевнений і без знахідок (дві зупинки зі стоянкою) — знахідки не питаємо
    liveFromRides([source(5, unscheduled)], NOW, { seenBefore });
    expect(asked).toHaveLength(1);
  });
});
