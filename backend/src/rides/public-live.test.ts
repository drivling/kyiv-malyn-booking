/**
 * «Маячок», фаза 5: поїздки на публічному табло `GET /transport/live` — лише за перемикачами `publicDelays` /
 * `publicUnscheduled`, лише в містах поїздок; номерів поїздок і координат у відповіді немає; читання кешується.
 */
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../create-app';
import { listenLocal } from '../http-test-server';
import { createTransportTestStore, type StoreRow } from '../transport-test-store';
import { DEFAULT_RIDES_CONFIG } from './config';
import { createRidersLive, RIDERS_LIVE_TTL_MS, SEEN_BEFORE_FAIL_TTL_MS } from './public-live';
import type { RideSummary } from './session';
import type { RidesSettings } from './settings';
import { RideSim, malynDataset, planOf, scheduledAt, summaryOf } from './testkit';

const MIN = 60_000;
const plan = planOf('9', '2026-12-08 08:00');
const startedAt = scheduledAt(plan, '9-03', 'st_0049') + 5 * MIN;
const sim = new RideSim(plan, { start: startedAt, seed: 61 });
sim.at('there', 'st_0049').wait(60).ride('st_0063', { dwell: 20 }).wait(15);
const endedAt = sim.t;
const summary = summaryOf(plan, sim, { boardStopId: 'st_0049', startedAt });
const NOW = endedAt + 30_000;

const unscheduled: RideSummary = structuredClone(summary);
unscheduled.legs[unscheduled.legs.length - 1].binding = { status: 'unscheduled', trip: null, lateMin: null, cost: null, runnerUp: null };
/** поза графіком і без стоянок біля зупинок — нижче порога `two_stops`, тож питаємо знахідки */
const unsure: RideSummary = structuredClone(unscheduled);
for (const p of unsure.legs[unsure.legs.length - 1].passes) p.departedAt = p.arrivedAt;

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
    consentVersion: 'rides-2026-12-points',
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

async function setup(rides: Record<string, unknown>) {
  const store = createTransportTestStore({
    tripPoint: [
      { id: 1, code: 'Malyn', hasLocalTransport: true },
      { id: 2, code: 'Korosten', hasLocalTransport: true },
    ],
    siteSetting: [{ key: 'transport.rides', value: rides, updatedAt: new Date(NOW) }],
    transportRide: [
      rideRow(1, 'Malyn', 'ended'),
      rideRow(2, 'Malyn', 'active'),
      rideRow(3, 'Malyn', 'active', { pickedTripId: null, summary: unscheduled }),
      rideRow(4, 'Korosten', 'active'),
    ],
  });
  const app = createApp({ prisma: store.prisma as unknown as PrismaClient, adminPassword: 'rides-public-live', now: () => new Date(NOW) });
  return request(await listenLocal(app));
}

describe('GET /transport/live: поїздки «Маячка»', () => {
  it('перемикачі показу вимкнено (типово) — поїздок на табло немає, хоч поїздки й увімкнено', async () => {
    const api = await setup({ enabled: true });
    const res = await api.get('/transport/live').expect(200);
    expect(res.body).toMatchObject({ trips: [], warnings: [], extra: [], ridesOpen: false });
  });

  it('`publicDelays`: поправка рейсу з GPS двох пасажирів, проїзди зупинок; номерів поїздок і координат немає', async () => {
    const api = await setup({ enabled: true, access: 'phone', publicDelays: true });
    const res = await api.get('/transport/live').expect(200);
    expect(res.headers['cache-control']).toMatch(/max-age=15/);
    expect(res.body.ridesOpen).toBe(true);
    expect(res.body.extra).toEqual([]);
    expect(res.body.trips).toEqual([expect.objectContaining({ tripId: '9-03', serviceDate: '2026-12-08', source: 'rider', riders: 2, freshness: 'live', lastStopId: 'st_0063' })]);
    expect(res.body.trips[0].passed.map((x: { stopId: string }) => x.stopId)).toContain('st_0049');
    expect(JSON.stringify(res.body)).not.toMatch(/rideIds|"lat"|"lng"|secret|browser-/);
  });

  it('`publicUnscheduled`: рейс поза графіком від останньої пройденої зупинки з часом попереду', async () => {
    const api = await setup({ enabled: true, publicUnscheduled: true });
    const res = await api.get('/transport/live').expect(200);
    expect(res.body.trips).toEqual([]);
    expect(res.body.extra).toEqual([
      expect.objectContaining({ routeId: '9', direction: 'there', variantId: null, lastStopId: 'st_0063', riders: 1, source: 'rider', freshness: 'live' }),
    ]);
    expect(res.body.extra[0].id).toMatch(/^[0-9a-f]{12}$/);
    expect(res.body.extra[0].ahead.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toMatch(/rideIds|stopsWithDwell|"shown"/);
  });

  it('місто не з `cities` або поїздки вимкнено — нічого (Коростень зі своєю поїздкою, вимикач)', async () => {
    const korosten = await (await setup({ enabled: true, publicDelays: true, publicUnscheduled: true })).get('/transport/live?city=Korosten').expect(200);
    expect(korosten.body).toMatchObject({ trips: [], extra: [], ridesOpen: false });
    const off = await (await setup({ enabled: false, publicDelays: true, publicUnscheduled: true })).get('/transport/live').expect(200);
    expect(off.body).toMatchObject({ trips: [], extra: [], ridesOpen: false });
  });
});

describe('createRidersLive: кеш читання', () => {
  const settingsOf = (patch: Partial<typeof DEFAULT_RIDES_CONFIG>): RidesSettings =>
    ({ get: async () => ({ ...DEFAULT_RIDES_CONFIG, enabled: true, ...patch }) }) as unknown as RidesSettings;

  it('поїздки міста читаються раз на 10 с; перемикачі вимкнено — не читаються зовсім', async () => {
    const store = createTransportTestStore({ transportRide: [rideRow(2, 'Malyn', 'active')] });
    const prisma = store.prisma as unknown as PrismaClient;
    const findMany = vi.spyOn(prisma.transportRide, 'findMany');
    const live = createRidersLive({ prisma, settings: settingsOf({ publicDelays: true }), loadDataset: async () => malynDataset() });
    const first = await live.forCity('Malyn', new Date(NOW));
    await live.forCity('Malyn', new Date(NOW + 5_000));
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(first.view?.trips).toHaveLength(1);
    await live.forCity('Malyn', new Date(NOW + RIDERS_LIVE_TTL_MS + 1_000));
    expect(findMany).toHaveBeenCalledTimes(2);

    findMany.mockClear();
    const quiet = createRidersLive({ prisma, settings: settingsOf({}), loadDataset: async () => malynDataset() });
    expect(await quiet.forCity('Malyn', new Date(NOW))).toEqual({ view: null, delays: false, extra: false, open: false });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('знахідки графіка не порахувались — рейс лишається нижче порога, а важке читання повторюється не раніше ніж за 5 хв', async () => {
    const store = createTransportTestStore({});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let loads = 0;
    const live = createRidersLive({
      prisma: store.prisma as unknown as PrismaClient,
      settings: settingsOf({}),
      loadDataset: async () => {
        loads += 1;
        throw new Error('timeout');
      },
    });
    const sources = [{ rideId: 3, routeId: '9', plan, summary: unsure }];
    const at = (ms: number) => live.view('Malyn', new Date(NOW + ms), sources, { unscheduledConfidence: 'two_stops' });
    expect((await at(0)).extra[0]).toMatchObject({ shown: false, seenBefore: false });
    await at(RIDERS_LIVE_TTL_MS);
    await at(SEEN_BEFORE_FAIL_TTL_MS - 1_000);
    expect(loads).toBe(1);
    await at(SEEN_BEFORE_FAIL_TTL_MS + 1_000);
    expect(loads).toBe(2);
    expect(errors).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
});
