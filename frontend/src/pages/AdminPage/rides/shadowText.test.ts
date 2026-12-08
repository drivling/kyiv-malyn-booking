import { describe, expect, it } from 'vitest';
import type { AdminLiveRiderTrip, RideAccuracyTable, TransportLive } from '@/types';
import { agoText, datesText, delayText, heldText, liveRows, nearestText, secText, shiftText, signedSecText, timesText, verdict } from './shadowText';

const rider = (patch: Partial<AdminLiveRiderTrip> = {}): AdminLiveRiderTrip => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  delaySec: 240,
  lastStopId: 'st_a',
  lastStopScheduled: '08:14',
  lastSeenAt: '2026-12-08T06:20:00.000Z',
  freshness: 'live',
  source: 'rider',
  rideIds: [1],
  riders: 1,
  ...patch,
});
const report = (patch: Partial<TransportLive['trips'][number]> = {}): TransportLive['trips'][number] => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  delaySec: 180,
  lastStopId: 'st_b',
  lastStopScheduled: '08:16',
  lastStopAt: '2026-12-08T06:19:00.000Z',
  lastSeenAt: '2026-12-08T06:19:00.000Z',
  source: 'report',
  ...patch,
});

describe('час і запізнення', () => {
  it('запізнення до хвилини — «за графіком», далі цілими хвилинами зі знаком', () => {
    expect(delayText(20)).toBe('за графіком');
    expect(delayText(-29)).toBe('за графіком');
    expect(delayText(240)).toBe('+4 хв');
    expect(delayText(-130)).toBe('−2 хв');
  });

  it('секунди: «45 с», «2 хв 10 с», «5 хв»; зі знаком — «+40 с», «−1 хв 10 с»', () => {
    expect(secText(45)).toBe('45 с');
    expect(secText(130)).toBe('2 хв 10 с');
    expect(secText(300)).toBe('5 хв');
    expect(secText(null)).toBe('—');
    expect(signedSecText(40)).toBe('+40 с');
    expect(signedSecText(-70)).toBe('−1 хв 10 с');
    expect(signedSecText(0)).toBe('0 с');
  });

  it('«щойно» й «N хв тому» від миті відповіді', () => {
    expect(agoText('2026-12-08T06:20:00.000Z', '2026-12-08T06:20:40.000Z')).toBe('щойно');
    expect(agoText('2026-12-08T06:20:00.000Z', '2026-12-08T06:26:10.000Z')).toBe('6 хв тому');
  });

  it('дати — від старих до нових, «дд.мм»; «раз / рази / разів»', () => {
    expect(datesText(['2026-12-19', '2026-12-05', '2026-12-12'])).toBe('05.12, 12.12, 19.12');
    expect([1, 2, 5, 11, 21, 22, 25].map(timesText)).toEqual(['1 раз', '2 рази', '5 разів', '11 разів', '21 раз', '22 рази', '25 разів']);
  });
});

describe('живий шар', () => {
  it('рейс із поїздки й позначки — один рядок; решта — окремо, за маршрутом і рейсом', () => {
    const rows = liveRows({ rides: { trips: [rider(), rider({ tripId: '11-02', routeId: '11' })], held: [], extra: [] }, reports: { trips: [report(), report({ tripId: '9-05' })], warnings: [] } });
    expect(rows.map((r) => [r.tripId, !!r.rider, !!r.report])).toEqual([
      ['9-03', true, true],
      ['9-05', false, true],
      ['11-02', true, false],
    ]);
  });

  it('чому поїздку не показали б', () => {
    const base = { rideId: 2, routeId: '9', serviceDate: '2026-12-08', tripId: '9-03', delaySec: 60, lastSeenAt: '', freshness: 'live' as const };
    expect(heldText({ ...base, reason: 'conflict', other: { rideId: 1 }, gapM: 820 })).toBe('розходиться з поїздкою № 1 на 820 м — одна з привʼязок хибна');
    expect(heldText({ ...base, reason: 'ambiguous', other: { tripId: '9-04', serviceDate: '2026-12-08' }, gapM: null })).toBe('непевна привʼязка (може, рейс 9-04)');
    expect(heldText({ ...base, reason: 'ambiguous', other: null, gapM: null })).toBe('непевна привʼязка');
  });
});

describe('точність і знахідки', () => {
  const table = (better: boolean | null, n = 12): RideAccuracyTable => {
    const stats = { n, maeSec: 40, p90Sec: 90, biasSec: 10 };
    return { rows: [], total: { bucket: 'all', model: stats, schedule: stats }, better };
  };

  it('вердикт: замало даних, краще за розклад, не краще — людям не показувати', () => {
    expect(verdict(table(null))).toEqual({ tone: 'off', label: 'замало даних: 12 з 20 пар' });
    expect(verdict(table(true, 40))).toEqual({ tone: 'ok', label: 'краще за розклад' });
    expect(verdict(table(false, 40)).tone).toBe('warn');
  });

  it('стійкий зсув і найближчий рейс розкладу', () => {
    expect(shiftText({ medianMin: 14, minMin: 12, maxMin: 14 })).toBe('їде пізніше на 12–14 хв (медіана 14)');
    expect(shiftText({ medianMin: -4.5, minMin: -5, maxMin: -4 })).toBe('їде раніше на 4–5 хв (медіана −4,5)');
    // у різні дати то раніше, то пізніше
    expect(shiftText({ medianMin: 6, minMin: -2, maxMin: 10 })).toBe('їде пізніше: від −2 до +10 хв (медіана 6)');
    expect(nearestText({ nearest: { tripId: '9-09', departure: '15:00', diffMin: -57 } })).toBe('найближчий у розкладі — 15:00 (9-09), знахідка на 57 хв раніше');
    expect(nearestText({ nearest: null })).toBe('у цей тип дня рейсів цієї лінії в розкладі немає');
  });
});
