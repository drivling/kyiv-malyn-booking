import { describe, expect, test } from 'vitest';
import {
  buildFromToPairs,
  buildLegacyRouteKey,
  boardingTimeAtStop,
  corridorSlugFromRouteSlug,
  defaultLabelUk,
  isScheduleActiveOnDate,
  normalizeRunDates,
  runDatesExpired,
  matchesTerminals,
  normalizeViaPointIds,
  parseLegacyRoute,
  resolveArrivalTime,
  scheduleMatchesOdAlongStops,
  validateTripPointSelection,
} from './schedule-trip';

describe('parseLegacyRoute / buildLegacyRouteKey', () => {
  test('Kyiv-Malyn-Irpin', () => {
    expect(parseLegacyRoute('Kyiv-Malyn-Irpin')).toEqual({
      startCode: 'Kyiv',
      endCode: 'Malyn',
      viaCodes: ['Irpin'],
    });
    expect(buildLegacyRouteKey('Kyiv', 'Malyn', ['Irpin'])).toBe('Kyiv-Malyn-Irpin');
  });

  test('Malyn-Zhytomyr without via', () => {
    expect(parseLegacyRoute('Malyn-Zhytomyr')).toEqual({
      startCode: 'Malyn',
      endCode: 'Zhytomyr',
      viaCodes: [],
    });
    expect(buildLegacyRouteKey('Malyn', 'Zhytomyr', [])).toBe('Malyn-Zhytomyr');
  });
});

describe('validateTripPointSelection', () => {
  const points = new Map([
    [1, { id: 1, code: 'Kyiv', nameUk: 'Київ', requiredOnTrip: false }],
    [2, { id: 2, code: 'Malyn', nameUk: 'Малин', requiredOnTrip: true }],
    [3, { id: 3, code: 'Irpin', nameUk: 'Ірпінь', requiredOnTrip: false }],
    [4, { id: 4, code: 'Zhytomyr', nameUk: 'Житомир', requiredOnTrip: false }],
  ]);

  test('allows trips without requiredOnTrip hub (e.g. Kyiv–Zhytomyr)', () => {
    const r = validateTripPointSelection({
      startPointId: 1,
      endPointId: 4,
      viaPointIds: [],
      pointsById: points,
    });
    expect(r).toEqual({ ok: true, viaPointIds: [] });
  });

  test('allows Kyiv-Malyn with Irpin via', () => {
    const r = validateTripPointSelection({
      startPointId: 1,
      endPointId: 2,
      viaPointIds: [3],
      pointsById: points,
    });
    expect(r).toEqual({ ok: true, viaPointIds: [3] });
  });

  test('rejects via duplicating terminal', () => {
    const r = validateTripPointSelection({
      startPointId: 1,
      endPointId: 2,
      viaPointIds: [1],
      pointsById: points,
    });
    expect(r.ok).toBe(false);
  });
});

describe('weekdays / arrival / terminals', () => {
  test('isScheduleActiveOnDate', () => {
    // 2026-08-12 is Wednesday = 3
    expect(isScheduleActiveOnDate([1, 2, 3, 4, 5], '2026-08-12')).toBe(true);
    expect(isScheduleActiveOnDate([6, 7], '2026-08-12')).toBe(false);
  });

  test('рейс на окремі дати їде лише в них, а не щотижня', () => {
    const dates = ['2026-12-31', '2027-01-01', '2027-01-06', '2027-01-07'];
    expect(isScheduleActiveOnDate([3, 4, 5], '2026-12-31', dates)).toBe(true);
    expect(isScheduleActiveOnDate([3, 4, 5], '2027-01-07T00:00:00.000Z', dates)).toBe(true);
    expect(isScheduleActiveOnDate([3, 4, 5], new Date(2027, 0, 6, 12), dates)).toBe(true);
    // середа, четвер і п'ятниця поза датами
    for (const d of ['2026-12-30', '2027-01-08', '2027-01-13']) expect(isScheduleActiveOnDate([3, 4, 5], d, dates)).toBe(false);
    // порожньо — як і раніше, за днями тижня
    expect(isScheduleActiveOnDate([3, 4, 5], '2027-01-13', [])).toBe(true);
    expect(isScheduleActiveOnDate([3, 4, 5], '2027-01-13', null)).toBe(true);
  });

  test('normalizeRunDates і runDatesExpired', () => {
    expect(normalizeRunDates(['2027-01-01', '2026-12-31', '2027-01-01', '2027-02-30', '1 січня', 5])).toEqual(['2026-12-31', '2027-01-01']);
    expect(normalizeRunDates(undefined)).toEqual([]);
    expect(runDatesExpired(['2026-12-31', '2027-01-07'], '2027-01-07')).toBe(false);
    expect(runDatesExpired(['2026-12-31', '2027-01-07'], '2027-01-08')).toBe(true);
    expect(runDatesExpired([], '2027-01-08')).toBe(false);
  });

  test('resolveArrivalTime from duration', () => {
    expect(resolveArrivalTime('08:30', null, 90)).toBe('10:00');
    expect(resolveArrivalTime('08:30', '11:15', 90)).toBe('11:15');
  });

  test('matchesTerminals and from/to pairs', () => {
    expect(matchesTerminals('Kyiv', 'Malyn', 'Kyiv', 'Malyn')).toBe(true);
    expect(matchesTerminals('Kyiv', 'Malyn', 'Malyn', 'Kyiv')).toBe(false);
    const pairs = buildFromToPairs([
      { id: 1, code: 'Kyiv', nameUk: 'Київ', requiredOnTrip: false, appearInFromTo: true },
      { id: 2, code: 'Malyn', nameUk: 'Малин', requiredOnTrip: true, appearInFromTo: true },
      { id: 3, code: 'Irpin', nameUk: 'Ірпінь', requiredOnTrip: false, appearInFromTo: false },
    ]);
    // Irpin hidden from from/to; Kyiv↔Malyn both ways
    expect(pairs).toHaveLength(2);
    expect(normalizeViaPointIds([3, 3, 'x', 2])).toEqual([3, 2]);
    expect(corridorSlugFromRouteSlug('Kyiv-Malyn-Irpin')).toBe('Kyiv-Malyn');
    expect(defaultLabelUk('Kyiv', 'Malyn', ['Irpin'])).toContain('Ірпінь');
  });

  test('boarding time and OD along stops', () => {
    const stops = [
      { pointId: 1, position: 0, departureOffsetMinutes: 0 },
      { pointId: 3, position: 1, departureOffsetMinutes: 40 },
      { pointId: 2, position: 2, departureOffsetMinutes: 95 },
    ];
    expect(scheduleMatchesOdAlongStops(stops, 3, 2)).toBe(true);
    expect(scheduleMatchesOdAlongStops(stops, 2, 3)).toBe(false);
    expect(boardingTimeAtStop('07:00', stops, 3)).toBe('07:40');
    expect(boardingTimeAtStop('07:00', stops, 1)).toBe('07:00');
  });
});
