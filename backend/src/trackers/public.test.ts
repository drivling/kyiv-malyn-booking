/**
 * Живий час за трекерами, фаза 2 (Docs/korosten-live-roadmap.md): `GET /transport/live` бере рейси з трекерів лише з
 * перемикачем міста `trackers.delay` (типово вимкнено); збій трекерів табло позначок не ламає; держномерів у відповіді
 * немає. Адмінка бачить, чи ввімкнено показ і які маршрути звіт за 7 діб пускає на табло.
 */
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../create-app';
import { listenLocal } from '../http-test-server';
import { adminAuthToken } from '../middleware/require-admin';
import { createTransportTestStore } from '../transport-test-store';
import type { TrackerTripView } from './live';
import type { BoardVerdict, TrackersLive } from './store';

const ADMIN = 'trackers-public';
const NOW = new Date('2026-12-10T08:00:00Z');

const vehicleTrip: TrackerTripView = {
  serviceDate: '2026-12-10',
  tripId: '3-104',
  routeId: '3',
  delaySec: 240,
  lastStopId: 'st_1016',
  lastStopScheduled: '09:52',
  lastStopAt: '2026-12-10T07:56:00.000Z',
  lastSeenAt: '2026-12-10T07:58:00.000Z',
  freshness: 'live',
  fadeFrom: '09:54',
  fadeSec: 1800,
  passed: [{ stopId: 'st_1016', at: '2026-12-10T07:56:00.000Z' }],
  source: 'vehicle',
};

const verdict: BoardVerdict = {
  at: NOW.toISOString(),
  days: 7,
  shown: ['3'],
  routes: [
    { routeId: '3', better: true, pairs: 3687 },
    { routeId: '6', better: false, pairs: 3270 },
  ],
  failed: false,
};

function trackersStub(forBoard: TrackersLive['forBoard']): TrackersLive & { forBoard: ReturnType<typeof vi.fn> } {
  return {
    forBoard: vi.fn(forBoard),
    boardVerdict: vi.fn(async () => verdict),
    forCity: vi.fn(async () => ({ trips: [vehicleTrip], vehicles: [], revision: null })),
    accuracy: vi.fn(),
  } as unknown as TrackersLive & { forBoard: ReturnType<typeof vi.fn> };
}

async function setup(settings: Record<string, unknown> | null, trackers: TrackersLive) {
  const store = createTransportTestStore({
    tripPoint: [
      { id: 1, code: 'Malyn', hasLocalTransport: true },
      { id: 2, code: 'Korosten', hasLocalTransport: true },
    ],
    siteSetting: settings ? [{ key: 'transport.live.Korosten', value: settings, updatedAt: NOW }] : [],
  });
  const app = createApp({ prisma: store.prisma as unknown as PrismaClient, adminPassword: ADMIN, now: () => NOW, trackersLive: trackers });
  return request(await listenLocal(app));
}

describe('GET /transport/live: трекери автобусів', () => {
  it('перемикач вимкнено (типово) — трекери навіть не питаються', async () => {
    const trackers = trackersStub(async () => [vehicleTrip]);
    const res = await (await setup(null, trackers)).get('/transport/live?city=Korosten').expect(200);
    expect(res.body).toMatchObject({ trips: [], warnings: [], extra: [], ridesOpen: false });
    expect(trackers.forBoard).not.toHaveBeenCalled();
  });

  it('`trackers.delay`: рейс із поправкою, згасанням і проїздами зупинок; держномерів немає', async () => {
    const trackers = trackersStub(async () => [vehicleTrip]);
    const res = await (await setup({ 'trackers.delay': true }, trackers)).get('/transport/live?city=Korosten').expect(200);
    expect(trackers.forBoard).toHaveBeenCalledWith('Korosten', NOW);
    expect(res.headers['cache-control']).toMatch(/max-age=15/);
    expect(res.body.trips).toEqual([
      {
        serviceDate: '2026-12-10',
        tripId: '3-104',
        routeId: '3',
        delaySec: 240,
        lastStopId: 'st_1016',
        lastStopScheduled: '09:52',
        lastStopAt: '2026-12-10T07:56:00.000Z',
        lastSeenAt: '2026-12-10T07:58:00.000Z',
        source: 'vehicle',
        freshness: 'live',
        passed: [{ stopId: 'st_1016', at: '2026-12-10T07:56:00.000Z' }],
        fadeFrom: '09:54',
        fadeSec: 1800,
      },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/plate|vehicleId|imei|"lat"|"lng"/);
  });

  it('збій трекерів — табло відповідає без них', async () => {
    const trackers = trackersStub(async () => {
      throw new Error('feed down');
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await (await setup({ 'trackers.delay': true }, trackers)).get('/transport/live?city=Korosten').expect(200);
      expect(res.body.trips).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });
});

describe('GET /admin/transport/trackers/live: показ на табло', () => {
  it('`board`: чи ввімкнено показ і вердикт звіту за 7 діб', async () => {
    const api = await setup({ 'trackers.delay': true }, trackersStub(async () => []));
    const res = await api.get('/admin/transport/trackers/live?city=Korosten').set({ Authorization: adminAuthToken(ADMIN) }).expect(200);
    expect(res.body.board).toEqual({ enabled: true, ...verdict });
    const off = await (await setup(null, trackersStub(async () => []))).get('/admin/transport/trackers/live?city=Korosten').set({ Authorization: adminAuthToken(ADMIN) }).expect(200);
    expect(off.body.board.enabled).toBe(false);
  });
});
