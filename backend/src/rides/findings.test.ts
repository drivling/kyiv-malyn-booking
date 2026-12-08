/**
 * «Маячок», фаза 3: знахідки графіка — рейс поза графіком, стійкий зсув і рейс, якого не бачили, окремо для
 * буднів, суботи й неділі. Датасет — справжні маршрути №9 і №11 (у №9 «туди» між 13:00 і 15:00 рейсу немає).
 * Підсумки поїздок зібрано вручну: звіт бере з них лише відрізки, привʼязку й проїзди зупинок.
 */
import { describe, expect, it } from 'vitest';
import { dayTypeOf, findingsModel, scheduleFindings, seenBeforeOf, type FindingsReport, type FindingsRide } from './findings';
import type { BindStatus } from './bind';
import type { RideSummary, RideSummaryLeg } from './session';
import type { StopPass } from './track';
import { kyiv, malynDataset } from './testkit';

const model = findingsModel(malynDataset());

function pass(stopId: string, at: number, opts: Partial<StopPass> = {}): StopPass {
  return { stopId, chain: 0, index: 0, arrivedAt: at, departedAt: at + 20_000, counted: true, interpolated: false, boarding: false, ...opts };
}

function rideOf(rideId: number, leg: { key?: string; status: BindStatus; trip?: [string, string]; lateMin?: number; passes: StopPass[] }): FindingsRide {
  const key = leg.key ?? 'there';
  const l: RideSummaryLeg = {
    chain: 0,
    fromS: 0,
    toS: 1000,
    startAt: leg.passes[0].departedAt ?? 0,
    endAt: leg.passes[leg.passes.length - 1].arrivedAt ?? 0,
    ref: { s: 0, t: 0 },
    lastMoving: null,
    passes: leg.passes,
    key,
    direction: key === 'back' ? 'back' : 'there',
    variantId: key === 'there' || key === 'back' ? null : key,
    binding: { status: leg.status, trip: leg.trip ? { tripId: leg.trip[0], serviceDate: leg.trip[1] } : null, lateMin: leg.lateMin ?? null, cost: null, runnerUp: null },
  };
  const summary = { v: 1, phase: 'ended', endReason: 'alighted', endedAt: l.endAt, boarding: null, last: null, stopsCounted: 3, legs: [l], line: null, lastStopId: null, nextStopId: null, fixes: 100 } as RideSummary;
  return { rideId, routeId: '9', summary };
}

/** Посадка на першій зупинці №9 «туди» о `hhmm` і дві зупинки далі */
const unscheduledRide = (rideId: number, date: string, hhmm: string) => {
  const t = kyiv(`${date} ${hhmm}`);
  return rideOf(rideId, { status: 'unscheduled', passes: [pass('st_0049', t, { arrivedAt: null, departedAt: t, counted: false, boarding: true }), pass('st_0255', t + 85_000), pass('st_0257', t + 207_000)] });
};

let reportId = 0;
function report(r: Partial<FindingsReport> & Pick<FindingsReport, 'kind' | 'tripId' | 'serviceDate'>): FindingsReport {
  return { id: ++reportId, routeId: '9', direction: 'there', stopId: 'st_0049', delayMin: null, liveStatus: 'trip', clientId: `client-${reportId}`, at: 0, ...r };
}

describe('тип дня', () => {
  it('будні, субота, неділя (за датою розкладу)', () => {
    expect(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', 'bad'].map(dayTypeOf)).toEqual(['weekday', 'saturday', 'sunday', 'weekday', 'weekday']);
  });
});

describe('модель датасету', () => {
  it('наш час від першої зупинки лінії й рейси з відправленням, перенесеним на першу зупинку', () => {
    expect(model.offsets.get('9|there')?.get('st_0049')).toBe(0);
    expect(model.offsets.get('9|there')?.get('st_0257')).toBe(207);
    expect(model.trips.get('9-09')).toMatchObject({ routeId: '9', chainKey: 'there', direction: 'there', departure: '15:00', lineStartMins: 900 });
    expect(model.trips.get('9-01')).toMatchObject({ chainKey: '9-v1', departure: '06:45' });
  });
});

describe('рейс поза графіком', () => {
  const rides = [
    unscheduledRide(1, '2026-12-05', '14:02'),
    unscheduledRide(2, '2026-12-12', '14:05'),
    unscheduledRide(3, '2026-12-19', '13:58'),
    unscheduledRide(4, '2026-12-19', '18:30'),
    unscheduledRide(5, '2026-12-06', '14:02'),
  ];
  // «Автобус тут» о 14:07:27 на зупинці за 207 с від початку лінії — той самий суботній рейс ≈ 14:04
  const other = report({ kind: 'arrived', tripId: '9-08', serviceDate: '2026-12-19', stopId: 'st_0257', delayMin: 67, liveStatus: 'other_bus', at: kyiv('2026-12-19 14:07:27') });
  const found = scheduleFindings(model, rides, [other]).unscheduled;

  it('суботні поїздки ≈ 14:00 трьох дат і позначка «інший автобус?» — один рейс поза графіком', () => {
    const sat = found.find((f) => f.dayType === 'saturday' && f.departure.startsWith('14'))!;
    expect(sat).toMatchObject({ kind: 'unscheduled', routeId: '9', chainKey: 'there', direction: 'there', variantId: null, earliest: '13:58', latest: '14:05', sightings: 4, rides: 3, reports: 1 });
    expect(sat.dates).toEqual(['2026-12-19', '2026-12-12', '2026-12-05']);
    expect(sat.rideIds).toEqual([3, 2, 1]);
    expect(sat.departure).toMatch(/^14:0[2-4]$/);
    // найближчі рейси розкладу — 13:00 і 15:00; ближчий — 15:00, на годину раніше
    expect(sat.nearest?.tripId).toBe('9-09');
    expect(sat.nearest!.diffMin).toBeGreaterThanOrEqual(-58);
    expect(sat.nearest!.diffMin).toBeLessThanOrEqual(-56);
    expect(found[0]).toBe(sat);
  });

  it('інший час — окремий рейс; неділя — окремо від суботи', () => {
    expect(found.find((f) => f.dayType === 'saturday' && f.departure === '18:30')).toMatchObject({ dates: ['2026-12-19'], sightings: 1 });
    expect(found.find((f) => f.dayType === 'sunday')).toMatchObject({ departure: '14:02', dates: ['2026-12-06'] });
    expect(found).toHaveLength(3);
  });

  it('рейс із розкладу або поїздка без жодної зарахованої зупинки — не знахідка', () => {
    const bound = rideOf(9, { status: 'confident', trip: ['9-08', '2026-12-05'], lateMin: 2, passes: unscheduledRide(9, '2026-12-05', '13:02').summary.legs[0].passes });
    const walked = rideOf(10, { status: 'unscheduled', passes: [pass('st_0049', kyiv('2026-12-05 16:00'), { counted: false, boarding: true })] });
    expect(scheduleFindings(model, [bound, walked], []).unscheduled).toEqual([]);
  });
});

describe('рейс зі стійким зсувом', () => {
  const late = (rideId: number, tripId: string, date: string, lateMin: number) => rideOf(rideId, { status: 'confident', trip: [tripId, date], lateMin, passes: unscheduledRide(rideId, date, '10:00').summary.legs[0].passes });
  const rides = [
    late(1, '9-05', '2026-12-01', 12),
    late(2, '9-05', '2026-12-02', 14),
    late(3, '9-05', '2026-12-03', 13),
    late(4, '9-06', '2026-12-01', 20),
    late(5, '9-06', '2026-12-02', 20),
    late(6, '9-07', '2026-12-01', 2),
    late(7, '9-07', '2026-12-02', 3),
    late(8, '9-07', '2026-12-03', 1),
  ];
  const reports = [report({ kind: 'arrived', tripId: '9-05', serviceDate: '2026-12-03', delayMin: 15 }), report({ kind: 'arrived', tripId: '9-05', serviceDate: '2026-12-03', delayMin: 40, liveStatus: 'other_bus' })];
  const shifts = scheduleFindings(model, rides, reports).shifts;

  it('9-05 три будні поспіль на 12–15 хв пізніше: медіана за датами, пропозиція нового часу', () => {
    expect(shifts).toEqual([
      { kind: 'shift', dayType: 'weekday', routeId: '9', tripId: '9-05', direction: 'there', departure: '10:00', medianMin: 14, minMin: 12, maxMin: 14, dates: ['2026-12-03', '2026-12-02', '2026-12-01'], rides: 3, reports: 1, suggested: '10:14' },
    ]);
  });

  it('двох дат замало (9-06), а зсув у межах кількох хвилин (9-07) — не знахідка', () => {
    expect(shifts.map((s) => s.tripId)).toEqual(['9-05']);
  });

  it('рейс, що стабільно їде раніше на 3+ хв, — теж знахідка', () => {
    const early = [late(1, '9-04', '2026-12-05', -4), late(2, '9-04', '2026-12-12', -3), late(3, '9-04', '2026-12-19', -5)];
    expect(scheduleFindings(model, early, []).shifts).toEqual([expect.objectContaining({ tripId: '9-04', dayType: 'saturday', medianMin: -4, suggested: '08:56' })]);
  });
});

describe('рейс, якого не бачили', () => {
  it('дві людини в неділю: «автобуса не було», жодної поїздки чи «Автобус тут» того рейсу в цю дату', () => {
    const reports = [
      report({ kind: 'missed', tripId: '9-10', serviceDate: '2026-12-06', clientId: 'a' }),
      report({ kind: 'missed', tripId: '9-10', serviceDate: '2026-12-06', clientId: 'b' }),
      // одна людина двічі того самого дня й ще в іншу неділю — однаково одна людина
      report({ kind: 'missed', tripId: '9-11', serviceDate: '2026-12-06', clientId: 'a' }),
      report({ kind: 'missed', tripId: '9-11', serviceDate: '2026-12-06', clientId: 'a' }),
      report({ kind: 'missed', tripId: '9-11', serviceDate: '2026-12-13', clientId: 'a' }),
      // 9-04 того дня бачила поїздка, 9-05 — позначка «Автобус тут»
      report({ kind: 'missed', tripId: '9-04', serviceDate: '2026-12-07', clientId: 'a' }),
      report({ kind: 'missed', tripId: '9-04', serviceDate: '2026-12-07', clientId: 'b' }),
      report({ kind: 'missed', tripId: '9-05', serviceDate: '2026-12-07', clientId: 'a' }),
      report({ kind: 'missed', tripId: '9-05', serviceDate: '2026-12-07', clientId: 'b' }),
      report({ kind: 'arrived', tripId: '9-05', serviceDate: '2026-12-07', delayMin: 3 }),
    ];
    const seen = rideOf(1, { status: 'ambiguous', trip: ['9-04', '2026-12-07'], lateMin: 1, passes: unscheduledRide(1, '2026-12-07', '09:00').summary.legs[0].passes });
    expect(scheduleFindings(model, [seen], reports).notSeen).toEqual([
      { kind: 'not_seen', dayType: 'sunday', routeId: '9', tripId: '9-10', direction: 'there', departure: '16:00', dates: ['2026-12-06'], reports: 2 },
    ]);
  });
});

describe('фаза 5: «такий самий рейс уже бачили в цей тип дня»', () => {
  // суботній рейс поза графіком ≈ 14:02 бачили 5 і 12 грудня
  const found = scheduleFindings(model, [unscheduledRide(1, '2026-12-05', '14:02'), unscheduledRide(2, '2026-12-12', '14:05')], []).unscheduled;
  const seen = seenBeforeOf(model, found);
  /** автобус на зупинці st_0257 (за 207 с від початку лінії) о `hhmm:ss` */
  const at257 = (date: string, clock: string) => ({ routeId: '9', chainKey: 'there', stopId: 'st_0257', at: kyiv(`${date} ${clock}`) });

  it('та сама лінія й тип дня, відправлення в межах 10 хв від бачених — так', () => {
    // 14:10:27 на st_0257 → відправлення від першої зупинки 14:07
    expect(seen(at257('2026-12-19', '14:10:27'))).toBe(true);
    expect(seen(at257('2026-12-19', '14:00:27'))).toBe(true);
  });

  it('далі ніж 10 хв, інший тип дня, інша лінія чи зупинка поза нею — ні', () => {
    expect(seen(at257('2026-12-19', '14:30:27'))).toBe(false);
    expect(seen(at257('2026-12-21', '14:10:27'))).toBe(false);
    expect(seen({ ...at257('2026-12-19', '14:10:27'), chainKey: 'back' })).toBe(false);
    expect(seen({ ...at257('2026-12-19', '14:10:27'), stopId: 'st_9999' })).toBe(false);
  });

  it('бачили лише сьогодні (поїздка, що їде зараз, уже в історії) — ще ні', () => {
    const today = seenBeforeOf(model, scheduleFindings(model, [unscheduledRide(3, '2026-12-19', '14:02')], []).unscheduled);
    expect(today(at257('2026-12-19', '14:10:27'))).toBe(false);
    expect(today(at257('2026-12-26', '14:10:27'))).toBe(true);
  });
});
