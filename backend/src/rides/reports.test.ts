/**
 * «Маячок», фаза 3 через HTTP: «у тіні» — живий шар із поїздок поруч із позначками, звіт точності й знахідки
 * графіка. Лише адмін, лише місто запиту; людям нічого не показується.
 */
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from '../http-test-server';
import { adminAuthToken, setAdminPassword } from '../middleware/require-admin';
import { createTransportRidesRouter, parseReportDays } from '../routes/transport-rides';
import { createTransportTestStore, type StoreRow } from '../transport-test-store';
import { findPlanTrip, tripTimeAtStop } from './plan';
import { RideSim, kyiv, malynDataset, planOf, scheduledAt, summaryOf } from './testkit';

const ADMIN = 'rides-reports-password';
const auth = { Authorization: adminAuthToken(ADMIN) };
const MIN = 60_000;

const plan = planOf('9', '2026-12-08 08:00');
const startedAt = scheduledAt(plan, '9-03', 'st_0049') + 5 * MIN;
const sim = new RideSim(plan, { start: startedAt, seed: 61 });
sim.at('there', 'st_0049').wait(60).ride('st_0063', { dwell: 20 }).wait(15);
const endedAt = sim.t;
const summary = summaryOf(plan, sim, { boardStopId: 'st_0049', startedAt });
const NOW = endedAt + 30_000;

const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
const seen = summary.legs[0].passes.filter((p) => p.counted && !p.interpolated && p.arrivedAt !== null);
const at = seen[1];
const late = Math.round((at.arrivedAt! - tripTimeAtStop(plan, trip, at.stopId)!) / MIN);

function rideRow(id: number, cityCode: string, status: string, extra: StoreRow = {}): StoreRow {
  return {
    cityCode,
    id,
    clientId: `browser-${id}-aaaa`,
    clientRideId: `ride-${id}-aaaa`,
    personId: null,
    secret: 'a'.repeat(32),
    routeId: '9',
    routeNo: '9',
    pickedTripId: '9-03',
    boardStopId: 'st_0049',
    datasetRevision: null,
    plan,
    consentVersion: 'rides-2026-12',
    status,
    phase: status === 'active' ? 'riding' : 'ended',
    endReason: status === 'active' ? null : 'alighted',
    startedAt: new Date(startedAt),
    endedAt: status === 'active' ? null : new Date(endedAt),
    version: 1,
    fixCount: 200,
    stopsCounted: summary.stopsCounted,
    summary,
    ...extra,
  };
}

async function setup(extraRides: StoreRow[] = []) {
  const store = createTransportTestStore({
    tripPoint: [
      { id: 1, code: 'Malyn', hasLocalTransport: true },
      { id: 2, code: 'Korosten', hasLocalTransport: true },
    ],
    transportRide: [
      rideRow(1, 'Malyn', 'ended'),
      rideRow(2, 'Malyn', 'active'),
      // давно завершена — не на лінії, але в звітах
      rideRow(3, 'Malyn', 'ended', { endedAt: new Date(endedAt - 60 * MIN) }),
      rideRow(4, 'Korosten', 'ended'),
      ...extraRides,
    ],
    transportArrivalReport: [
      {
        cityCode: 'Malyn',
        id: 1,
        kind: 'arrived',
        routeId: '9',
        tripId: '9-03',
        direction: 'there',
        stopId: at.stopId,
        serviceDate: '2026-12-08',
        scheduledTime: '08:00',
        actualTime: '08:00',
        delayMin: late,
        waitedMin: null,
        source: 'board',
        clientId: 'browser-report-1',
        clientEventId: null,
        liveStatus: 'trip',
        occurredAt: new Date(at.arrivedAt!),
        createdAt: new Date(at.arrivedAt!),
      },
    ],
  });
  const app = express();
  app.use(express.json());
  setAdminPassword(app, ADMIN);
  app.use(createTransportRidesRouter({ prisma: store.prisma as unknown as PrismaClient, now: () => new Date(NOW), loadDataset: async () => malynDataset() }));
  return request(await listenLocal(app));
}

describe('GET /admin/transport/live', () => {
  it('лише адмін; невідоме місто — 404', async () => {
    const api = await setup();
    await api.get('/admin/transport/live').expect(401);
    await api.get('/admin/transport/live?city=Nowhere').set(auth).expect(404);
  });

  it('поїздки на лінії (активна й щойно завершена) — один рейс 9-03 з двома пасажирами; поруч позначка; перемикачі вимкнено', async () => {
    const api = await setup();
    const res = await api.get('/admin/transport/live').set(auth).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({ cityCode: 'Malyn', asOf: new Date(NOW).toISOString() });
    expect(res.body.rides.trips).toEqual([expect.objectContaining({ tripId: '9-03', serviceDate: '2026-12-08', source: 'rider', riders: 2, rideIds: [1, 2] })]);
    expect(res.body.rides.held).toEqual([]);
    expect(res.body.reports.trips).toEqual([expect.objectContaining({ tripId: '9-03', source: 'report', lastStopId: at.stopId, delaySec: late * 60 })]);
    expect(res.body.shown).toEqual({ reportsDelay: false, reportsMissed: false, ridesDelays: false, ridesUnscheduled: false, unscheduledConfidence: 'two_stops' });
    // координат у відповіді немає
    expect(JSON.stringify(res.body)).not.toMatch(/"lat"|"lng"/);
  });

  it('інше місто бачить лише свої поїздки й позначки', async () => {
    const api = await setup();
    const res = await api.get('/admin/transport/live?city=Korosten').set(auth).expect(200);
    expect(res.body.rides.trips).toEqual([expect.objectContaining({ tripId: '9-03', riders: 1, rideIds: [4] })]);
    expect(res.body.reports).toEqual({ trips: [], warnings: [] });
  });
});

describe('GET /admin/transport/rides/accuracy', () => {
  it('days 1–90; завершені поїздки міста за період і позначки «Автобус тут» про рейс', async () => {
    expect(parseReportDays(undefined, 30, 1, 90)).toBe(30);
    expect(parseReportDays('0', 30, 1, 90)).toBeNull();
    expect(parseReportDays('91', 30, 1, 90)).toBeNull();
    const api = await setup();
    await api.get('/admin/transport/rides/accuracy').expect(401);
    await api.get('/admin/transport/rides/accuracy?days=0').set(auth).expect(400);
    const res = await api.get('/admin/transport/rides/accuracy?days=30').set(auth).expect(200);
    expect(res.body).toMatchObject({ cityCode: 'Malyn', days: 30, truncated: false, rides: 2, legs: 2 });
    expect(res.body.ride.total.model.n).toBeGreaterThan(0);
    expect(res.body.agreement.n).toBe(2);
    expect(res.body.reports.total.model.n).toBeGreaterThan(0);
    const korosten = await api.get('/admin/transport/rides/accuracy?city=Korosten').set(auth).expect(200);
    expect(korosten.body).toMatchObject({ rides: 1, agreement: { n: 0 } });
  });
});

describe('GET /admin/transport/rides/findings', () => {
  it('days 7–180; рейс поїздки привʼязано до розкладу — знахідок немає, але звіт каже, на чому рахував', async () => {
    const api = await setup();
    await api.get('/admin/transport/rides/findings').expect(401);
    await api.get('/admin/transport/rides/findings?days=6').set(auth).expect(400);
    const res = await api.get('/admin/transport/rides/findings').set(auth).expect(200);
    expect(res.body).toEqual({ cityCode: 'Malyn', days: 56, rides: 2, reports: 1, truncated: false, unscheduled: [], shifts: [], notSeen: [] });
  });

  it('поїздка поза графіком — знахідка свого типу дня (вівторок — будні)', async () => {
    const off = structuredClone(summary);
    off.legs[0].binding = { status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null };
    const api = await setup([rideRow(5, 'Malyn', 'ended', { summary: off, startedAt: new Date(kyiv('2026-12-08 07:00')) })]);
    const res = await api.get('/admin/transport/rides/findings').set(auth).expect(200);
    expect(res.body.rides).toBe(3);
    expect(res.body.unscheduled).toEqual([expect.objectContaining({ kind: 'unscheduled', dayType: 'weekday', routeId: '9', chainKey: 'there', dates: ['2026-12-08'], rides: 1, rideIds: [5] })]);
  });
});
