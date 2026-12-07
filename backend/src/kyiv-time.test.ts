/**
 * Київський час в одному модулі (`kyiv-time.ts`) і календар руху на сервері (`service-calendar.ts`).
 */
import { describe, expect, it } from 'vitest';
import * as arrivalReports from './arrival-reports';
import { clockDiff, hhmmToMins, kyivClock, kyivLocalToUtc, kyivServiceTimeMs, minsToHhmm, shiftDate } from './kyiv-time';
import { serviceDayOfDate, tripRunsOn, tripRunsOnDate } from './service-calendar';
import * as transportGps from './transport-gps';

describe('kyiv-time', () => {
  it('старі місця віддають ті самі функції', () => {
    expect(arrivalReports.kyivClock).toBe(kyivClock);
    expect(arrivalReports.clockDiff).toBe(clockDiff);
    expect(arrivalReports.hhmmToMins).toBe(hhmmToMins);
    expect(arrivalReports.minsToHhmm).toBe(minsToHhmm);
    expect(transportGps.kyivLocalToUtc).toBe(kyivLocalToUtc);
  });

  it('kyivClock: дата й хвилини за Києвом, узимку й улітку', () => {
    expect(kyivClock(new Date('2026-12-08T06:10:00Z'))).toEqual({ date: '2026-12-08', mins: 8 * 60 + 10 });
    expect(kyivClock(new Date('2026-07-01T21:30:00Z'))).toEqual({ date: '2026-07-02', mins: 30 });
    expect(kyivClock(new Date('2026-12-08T22:00:00Z'))).toEqual({ date: '2026-12-09', mins: 0 });
  });

  it('години й різниця через північ', () => {
    expect(hhmmToMins('08:05')).toBe(485);
    expect(minsToHhmm(485)).toBe('08:05');
    expect(minsToHhmm(1445)).toBe('00:05');
    expect(minsToHhmm(-5)).toBe('23:55');
    expect(clockDiff(5, 1435)).toBe(10);
    expect(clockDiff(1435, 5)).toBe(-10);
    expect(clockDiff(600, 540)).toBe(60);
  });

  it('shiftDate: календарно, через межу місяця й року', () => {
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-12-08', 0)).toBe('2026-12-08');
  });

  it('kyivLocalToUtc: стінний час → UTC, обернена до kyivClock', () => {
    expect(kyivLocalToUtc('2026-12-08 08:10:00')!.toISOString()).toBe('2026-12-08T06:10:00.000Z');
    expect(kyivLocalToUtc('2026-07-02T00:30:00')!.toISOString()).toBe('2026-07-01T21:30:00.000Z');
    expect(kyivLocalToUtc('2026-12-08 08:10')).toBeNull();
    expect(kyivLocalToUtc('')).toBeNull();
  });

  it('kyivServiceTimeMs: доба розкладу + хвилини, і після півночі теж', () => {
    expect(new Date(kyivServiceTimeMs('2026-12-08', 8 * 60 + 10)!).toISOString()).toBe('2026-12-08T06:10:00.000Z');
    expect(new Date(kyivServiceTimeMs('2026-12-08', 24 * 60 + 20)!).toISOString()).toBe('2026-12-08T22:20:00.000Z');
    expect(kyivServiceTimeMs('2026-12-08', 485.5)! - kyivServiceTimeMs('2026-12-08', 485)!).toBe(30_000);
    expect(kyivServiceTimeMs('08.12.2026', 485)).toBeNull();
    expect(kyivServiceTimeMs('2026-12-08', Number.NaN)).toBeNull();
  });

  it('у добу переведення годин час рейсу — той, що в розкладі', () => {
    for (const day of ['2027-03-28', '2027-10-31', '2026-12-08']) {
      for (const mins of [0, 2 * 60 + 30, 5 * 60 + 5, 12 * 60, 23 * 60 + 59]) {
        const at = kyivServiceTimeMs(day, mins)!;
        // 03:00–04:00 у березні за стінним годинником не існує, а 02:30 є
        expect(kyivClock(new Date(at))).toEqual({ date: day, mins });
      }
    }
  });
});

describe('service-calendar', () => {
  it('тип дня: субота й неділя — вихідний', () => {
    expect(serviceDayOfDate('2026-12-07')).toBe('weekday');
    expect(serviceDayOfDate('2026-12-11')).toBe('weekday');
    expect(serviceDayOfDate('2026-12-12')).toBe('weekend');
    expect(serviceDayOfDate('2026-12-13')).toBe('weekend');
    expect(serviceDayOfDate('не дата')).toBe('weekday');
  });

  it('те саме правило, що `tripRunsOn` на сайті', () => {
    expect(tripRunsOn('weekdays', 'weekday')).toBe(true);
    expect(tripRunsOn('weekdays', 'weekend')).toBe(false);
    expect(tripRunsOn('weekends', 'weekend')).toBe(true);
    expect(tripRunsOn('weekends', 'weekday')).toBe(false);
    expect(tripRunsOn(' Weekdays ', 'weekend')).toBe(false);
    for (const id of ['everyday', '', null, undefined, 'holidays']) {
      expect(tripRunsOn(id, 'weekday')).toBe(true);
      expect(tripRunsOn(id, 'weekend')).toBe(true);
    }
  });

  it('за датою розкладу', () => {
    expect(tripRunsOnDate('weekdays', '2026-12-12')).toBe(false);
    expect(tripRunsOnDate('weekdays', '2026-12-14')).toBe(true);
    expect(tripRunsOnDate('weekends', '2026-12-13')).toBe(true);
    expect(tripRunsOnDate('everyday', '2026-12-13')).toBe(true);
  });
});
