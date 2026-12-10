/**
 * Живе табло з позначок «Факт прибуття»: вікно «той рейс чи інший автобус» (як у «Маячка»), інтервал рейсів дня,
 * збирання поправок і попереджень, час життя позначки, доби після півночі.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { arrivalLiveStatus, extraId, headwayMin, liveFromReports, liveServiceDates, mergeLive, reportWindow, type LiveReportRow, type LiveTripView, type LiveWarningView } from './transport-live';
import type { RiderExtraView, RiderLiveView, RiderTripView } from './rides/live';
import type { TrackerTripView } from './trackers/live';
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
  assert.deepEqual(liveConfigOf({}), { arrivals: { delay: false, missed: false, ttlMin: 90 }, trackers: { delay: false } });
  assert.deepEqual(liveConfigOf({ 'arrivals.delay': true, 'arrivals.missed': 'так', 'arrivals.ttlMin': 9999, 'trackers.delay': 1 }), {
    arrivals: { delay: true, missed: false, ttlMin: 90 },
    trackers: { delay: false },
  });
  assert.deepEqual(liveConfigOf({ 'trackers.delay': true }).trackers, { delay: true });
});

// ── «Маячок», фаза 5: поїздки як друге джерело табло ──

const reportTrip = (over: Partial<LiveTripView> = {}): LiveTripView => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  delaySec: 300,
  lastStopId: 'st_0063',
  lastStopScheduled: '08:20',
  lastStopAt: kyiv('08:25').toISOString(),
  lastSeenAt: kyiv('08:25').toISOString(),
  source: 'report',
  ...over,
});
const riderTrip = (over: Partial<RiderTripView> = {}): RiderTripView => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  delaySec: 420,
  lastStopId: 'st_0255',
  lastStopScheduled: '08:24',
  lastStopAt: kyiv('08:31').toISOString(),
  passed: [{ stopId: 'st_0049', at: kyiv('08:20').toISOString() }, { stopId: 'st_0255', at: kyiv('08:31').toISOString() }],
  lastSeenAt: kyiv('08:31').toISOString(),
  freshness: 'live',
  source: 'rider',
  rideIds: [11, 12],
  riders: 2,
  ...over,
});
const riderExtra = (over: Partial<RiderExtraView> = {}): RiderExtraView => ({
  rideIds: [21],
  routeId: '9',
  direction: 'there',
  variantId: null,
  lastStopId: 'st_0063',
  lastStopAt: kyiv('14:02').toISOString(),
  lastSeenAt: kyiv('14:03').toISOString(),
  freshness: 'live',
  stopsWithDwell: 2,
  riders: 1,
  seenBefore: false,
  toStopId: 'st_0300',
  ahead: [{ stopId: 'st_0255', at: kyiv('14:05').toISOString() }],
  shown: true,
  ...over,
});
const riders = (over: Partial<RiderLiveView> = {}): RiderLiveView => ({ trips: [riderTrip()], held: [], extra: [riderExtra()], ...over });
const missed = (over: Partial<LiveWarningView> = {}): LiveWarningView => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  stopId: 'st_0300',
  scheduledTime: '08:40',
  at: kyiv('08:20').toISOString(),
  waitedMin: 20,
  source: 'report',
  ...over,
});
const BOTH = { delays: true, extra: true };

test('mergeLive: свіжіша поправка рейсу — GPS; номерів поїздок у відповіді немає', () => {
  const out = mergeLive({ trips: [reportTrip()], warnings: [] }, riders(), BOTH);
  assert.equal(out.trips.length, 1);
  assert.deepEqual(
    [out.trips[0].source, out.trips[0].delaySec, out.trips[0].lastStopId, out.trips[0].freshness, out.trips[0].riders, out.trips[0].passed?.length],
    ['rider', 420, 'st_0255', 'live', 2, 2]
  );
  assert.doesNotMatch(JSON.stringify(out), /rideIds|"held"|"shown"|stopsWithDwell/);
});

test('mergeLive: позначка «Автобус тут» новіша за останні GPS-дані — лишається позначка', () => {
  const later = reportTrip({ lastSeenAt: kyiv('08:40').toISOString(), lastStopAt: kyiv('08:40').toISOString(), lastStopId: 'st_0300' });
  assert.equal(mergeLive({ trips: [later], warnings: [] }, riders(), BOTH).trips[0].source, 'report');
  // рівні миті — GPS
  const same = reportTrip({ lastSeenAt: kyiv('08:31').toISOString() });
  assert.equal(mergeLive({ trips: [same], warnings: [] }, riders(), BOTH).trips[0].source, 'rider');
});

test('mergeLive: «автобуса не було» знімає GPS-поправка того самого рейсу (автобус є, він запізнюється); чужий рейс — ні', () => {
  const warnings = [missed(), missed({ tripId: '9-04' })];
  assert.deepEqual(mergeLive({ trips: [], warnings }, riders(), BOTH).warnings.map((w) => w.tripId), ['9-04']);
  // показ GPS вимкнено — попередження лишаються
  assert.equal(mergeLive({ trips: [], warnings }, riders(), { delays: false, extra: true }).warnings.length, 2);
});

test('mergeLive: GPS без останньої зупинки чи часу на ній не показується; перемикачі окремо', () => {
  const blind = riders({ trips: [riderTrip({ lastStopId: null, lastStopScheduled: null, lastStopAt: null })] });
  assert.deepEqual(mergeLive({ trips: [], warnings: [] }, blind, BOTH).trips, []);
  assert.deepEqual(mergeLive({ trips: [reportTrip()], warnings: [] }, riders(), { delays: false, extra: false }), { trips: [reportTrip()], warnings: [], extra: [] });
  assert.deepEqual(mergeLive({ trips: [], warnings: [] }, null, BOTH), { trips: [], warnings: [], extra: [] });
});

// ── Трекери автобусів (Docs/korosten-live-roadmap.md, фаза 2): третє джерело ──

const vehicleTrip = (over: Partial<TrackerTripView> = {}): TrackerTripView => ({
  serviceDate: '2026-12-08',
  tripId: '9-03',
  routeId: '9',
  delaySec: 360,
  lastStopId: 'st_0255',
  lastStopScheduled: '08:24',
  lastStopAt: kyiv('08:30').toISOString(),
  lastSeenAt: kyiv('08:33').toISOString(),
  freshness: 'live',
  fadeFrom: '08:27',
  fadeSec: 1800,
  passed: [{ stopId: 'st_0049', at: kyiv('08:19').toISOString() }, { stopId: 'st_0255', at: kyiv('08:30').toISOString() }],
  source: 'vehicle',
  ...over,
});

test('mergeLive: трекер — третє джерело; свіжіший за позначку й пасажира — його поправка зі згасанням', () => {
  const out = mergeLive({ trips: [reportTrip()], warnings: [] }, riders(), BOTH, [vehicleTrip()]);
  assert.equal(out.trips.length, 1);
  const t = out.trips[0];
  assert.deepEqual(
    [t.source, t.delaySec, t.lastStopId, t.freshness, t.fadeFrom, t.fadeSec, t.passed?.length, t.riders],
    ['vehicle', 360, 'st_0255', 'live', '08:27', 1800, 2, undefined]
  );
  // без поїздок і позначок — так само
  assert.equal(mergeLive({ trips: [], warnings: [] }, null, { delays: false, extra: false }, [vehicleTrip()]).trips[0].source, 'vehicle');
});

test('mergeLive: свіжіша поправка перемагає трекер; рівні миті — пасажир (точка раз на 3 с), позначку перекриває трекер', () => {
  const older = vehicleTrip({ lastSeenAt: kyiv('08:28').toISOString() });
  assert.equal(mergeLive({ trips: [], warnings: [] }, riders(), BOTH, [older]).trips[0].source, 'rider');
  const tie = vehicleTrip({ lastSeenAt: kyiv('08:31').toISOString() });
  assert.equal(mergeLive({ trips: [], warnings: [] }, riders(), BOTH, [tie]).trips[0].source, 'rider');
  const report = reportTrip({ lastSeenAt: kyiv('08:33').toISOString() });
  assert.equal(mergeLive({ trips: [report], warnings: [] }, null, BOTH, [vehicleTrip()]).trips[0].source, 'vehicle');
  const laterReport = reportTrip({ lastSeenAt: kyiv('08:40').toISOString() });
  assert.equal(mergeLive({ trips: [laterReport], warnings: [] }, null, BOTH, [vehicleTrip()]).trips[0].source, 'report');
});

test('mergeLive: «автобуса не було» знімає й трекер того самого рейсу; держномерів і id автобуса у відповіді немає', () => {
  const warnings = [missed(), missed({ tripId: '9-04' })];
  const out = mergeLive({ trips: [], warnings }, null, { delays: false, extra: false }, [vehicleTrip()]);
  assert.deepEqual(out.warnings.map((w) => w.tripId), ['9-04']);
  assert.doesNotMatch(JSON.stringify(out), /plate|vehicleId|imei/);
});

test('mergeLive: рейс поза графіком — лише після порога й із зупинками попереду; ключ — хеш, не номер поїздки', () => {
  const view = riders({ trips: [], extra: [riderExtra(), riderExtra({ rideIds: [22], shown: false }), riderExtra({ rideIds: [23], ahead: [] })] });
  const out = mergeLive({ trips: [], warnings: [] }, view, BOTH).extra;
  assert.equal(out.length, 1);
  assert.deepEqual(
    [out[0].routeId, out[0].direction, out[0].lastStopId, out[0].toStopId, out[0].ahead.length, out[0].riders, out[0].source],
    ['9', 'there', 'st_0063', 'st_0300', 1, 1, 'rider']
  );
  assert.match(out[0].id, /^[0-9a-f]{12}$/);
  assert.equal(out[0].id, extraId([21]));
  assert.notEqual(extraId([21]), extraId([21, 22]));
  assert.equal(extraId([22, 21]), extraId([21, 22]));
  assert.deepEqual(mergeLive({ trips: [], warnings: [] }, view, { delays: true, extra: false }).extra, []);
});
