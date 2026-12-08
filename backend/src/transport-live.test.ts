/**
 * Живе табло з позначок «Факт прибуття»: вікно «той рейс чи інший автобус» (як у «Маячка»), інтервал рейсів дня,
 * збирання поправок і попереджень, час життя позначки, доби після півночі.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { arrivalLiveStatus, headwayMin, liveFromReports, liveServiceDates, reportWindow, type LiveReportRow } from './transport-live';
import { liveConfigOf } from './transport-live-settings';

const kyiv = (hhmm: string, date = '2026-12-08') => new Date(`${date}T${hhmm}:00+02:00`);

test('reportWindow / arrivalLiveStatus: запізнення ≤ 25 хв і ≤ 60 % інтервалу, раніше ≤ 8 хв', () => {
  assert.deepEqual(reportWindow(50), { earlyMin: 8, lateMin: 25 });
  assert.deepEqual(reportWindow(20), { earlyMin: 8, lateMin: 12 });
  assert.deepEqual(reportWindow(null), { earlyMin: 8, lateMin: 25 });
  assert.equal(arrivalLiveStatus(6, 50), 'trip');
  assert.equal(arrivalLiveStatus(25, 50), 'trip');
  assert.equal(arrivalLiveStatus(26, 50), 'other_bus');
  assert.equal(arrivalLiveStatus(13, 20), 'other_bus');
  assert.equal(arrivalLiveStatus(-8, 50), 'trip');
  assert.equal(arrivalLiveStatus(-9, 50), 'other_bus');
});

test('headwayMin: до наступного рейсу дня; останній — від попереднього; інший тип дня не рахується', () => {
  const trips = [
    { id: 'a', serviceId: 'everyday', departureTime: '07:00:00' },
    { id: 'b', serviceId: 'weekdays', departureTime: '07:30:00' },
    { id: 'c', serviceId: 'everyday', departureTime: '08:20:00' },
    { id: 'x', serviceId: 'everyday', departureTime: null },
  ];
  // 2026-12-08 — вівторок: «b» їде
  assert.equal(headwayMin(trips, 'a', '2026-12-08'), 30);
  assert.equal(headwayMin(trips, 'c', '2026-12-08'), 50);
  // 2026-12-06 — неділя: «b» не їде
  assert.equal(headwayMin(trips, 'a', '2026-12-06'), 80);
  assert.equal(headwayMin([trips[0]], 'a', '2026-12-08'), null);
  assert.equal(headwayMin(trips, 'zzz', '2026-12-08'), null);
});

test('headwayMin: позначка після півночі на рейсі, що вирушив напередодні, — календар попереднього дня', () => {
  const trips = [
    { id: 'w1', serviceId: 'weekends', departureTime: '23:20:00' },
    { id: 'w2', serviceId: 'weekends', departureTime: '23:50:00' },
  ];
  // 2026-12-07 — понеділок (доба зупинки 00:10), рейс вирушив у неділю 2026-12-06
  assert.equal(headwayMin(trips, 'w2', '2026-12-07', '00:10'), 30);
  assert.equal(headwayMin(trips, 'w2', '2026-12-07'), null);
  // зупинка до півночі — доба та сама
  assert.equal(headwayMin(trips, 'w2', '2026-12-06', '23:58'), 30);
});

const r = (id: number, over: Partial<LiveReportRow>): LiveReportRow => ({
  id,
  kind: 'arrived',
  routeId: '5',
  tripId: 't1',
  stopId: 'st_1',
  serviceDate: '2026-12-08',
  scheduledTime: '10:00',
  actualTime: '10:05',
  delayMin: 5,
  waitedMin: null,
  liveStatus: 'trip',
  createdAt: kyiv('10:05'),
  ...over,
});
const ON = { delay: true, missed: true, ttlMin: 90 };

test('liveFromReports: рейс зсуває найдальша вздовж лінії позначка; «інший автобус» і чужий статус не беруться', () => {
  const live = liveFromReports(
    [
      r(1, {}),
      r(2, { stopId: 'st_4', scheduledTime: '10:12', actualTime: '10:20', delayMin: 8, createdAt: kyiv('10:20') }),
      r(3, { tripId: 't2', delayMin: 40, actualTime: '10:40', liveStatus: 'other_bus' }),
      r(4, { tripId: 't3', liveStatus: null }),
    ],
    kyiv('10:25'),
    ON
  );
  assert.deepEqual(live.trips.map((t) => [t.tripId, t.delaySec, t.lastStopId, t.lastStopScheduled]), [['t1', 480, 'st_4', '10:12']]);
  assert.equal(live.trips[0].lastStopAt, kyiv('10:20').toISOString());
});

test('liveFromReports: «не було» знімає «Автобус тут» на тій самій чи пізнішій зупинці, але не на ранішій', () => {
  const missed = r(10, { kind: 'missed', stopId: 'st_3', scheduledTime: '10:08', actualTime: null, delayMin: null, waitedMin: 15, createdAt: kyiv('10:20') });
  const before = liveFromReports([missed, r(11, {})], kyiv('10:25'), ON);
  assert.deepEqual(before.warnings.map((w) => [w.tripId, w.stopId, w.waitedMin]), [['t1', 'st_3', 15]]);
  const after = liveFromReports([missed, r(12, { stopId: 'st_3', scheduledTime: '10:08', actualTime: '10:30', delayMin: 22, createdAt: kyiv('10:30') })], kyiv('10:31'), ON);
  assert.deepEqual(after.warnings, []);
  assert.deepEqual(after.trips.map((t) => t.delaySec), [1320]);
});

test('liveFromReports: галочки окремо, час життя, обмеження −8…+30 хв', () => {
  const rows = [r(1, {}), r(2, { kind: 'missed', tripId: 't9', actualTime: null, delayMin: null })];
  assert.deepEqual(liveFromReports(rows, kyiv('10:10'), { ...ON, delay: false }).trips, []);
  assert.equal(liveFromReports(rows, kyiv('10:10'), { ...ON, delay: false }).warnings.length, 1);
  assert.equal(liveFromReports(rows, kyiv('10:10'), { ...ON, missed: false }).warnings.length, 0);
  // позначка о 10:05, ttl 90 → о 11:36 її вже немає
  assert.equal(liveFromReports(rows, kyiv('11:35'), ON).trips.length, 1);
  assert.equal(liveFromReports(rows, kyiv('11:36'), ON).trips.length, 0);
  assert.equal(liveFromReports([r(3, { delayMin: 45, actualTime: '10:45', createdAt: kyiv('10:45') })], kyiv('10:46'), ON).trips[0].delaySec, 1800);
  // −8 хв пройшло вікно привʼязки — табло показує саме −8, а не −5
  assert.equal(liveFromReports([r(4, { delayMin: -8, actualTime: '09:52', createdAt: kyiv('09:52') })], kyiv('09:53'), ON).trips[0].delaySec, -480);
});

test('liveFromReports: «не було» з офлайн-черги — свіжість від натискання, а не від приходу на сервер', () => {
  const queued = r(5, {
    kind: 'missed',
    actualTime: null,
    delayMin: null,
    occurredAt: kyiv('08:30'),
    createdAt: kyiv('10:05'),
  });
  // натиснули о 08:30, дійшло о 10:05: о 10:10 минуло 100 хв > ttl 90
  assert.deepEqual(liveFromReports([queued], kyiv('10:10'), ON).warnings, []);
  const live = liveFromReports([queued], kyiv('09:30'), ON);
  assert.equal(live.warnings[0].at, kyiv('08:30').toISOString());
});

test('liveFromReports: рейс 23:55 із позначкою о 00:05 — момент на наступній добі', () => {
  const live = liveFromReports([r(1, { scheduledTime: '23:55', actualTime: '00:05', delayMin: 10, createdAt: kyiv('00:05', '2026-12-09') })], kyiv('00:10', '2026-12-09'), ON);
  assert.equal(live.trips[0].lastStopAt, kyiv('00:05', '2026-12-09').toISOString());
  assert.deepEqual(liveServiceDates(kyiv('00:10', '2026-12-09')), ['2026-12-08', '2026-12-09']);
  assert.deepEqual(liveServiceDates(kyiv('12:00')), ['2026-12-08']);
});

test('liveConfigOf: зіпсоване й поза межами — типове (усе вимкнено, 90 хв)', () => {
  assert.deepEqual(liveConfigOf({}), { arrivals: { delay: false, missed: false, ttlMin: 90 } });
  assert.deepEqual(liveConfigOf({ 'arrivals.delay': true, 'arrivals.missed': 'так', 'arrivals.ttlMin': 9999 }), { arrivals: { delay: true, missed: false, ttlMin: 90 } });
});
