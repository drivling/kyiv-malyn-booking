/**
 * «Маячок» на стіні наклейок (фаза 6): `GET /transport/sticker-wall/rides` — сьогоднішні зараховані поїздки міста за
 * ключем стіни; без людей, браузерів, секретів і координат.
 */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../create-app';
import { listenLocal } from '../http-test-server';
import { stickerWallKey } from '../sticker-wall';
import { createTransportTestStore, type StoreRow } from '../transport-test-store';
import { rideWallSnapshot } from './wall';

const PASSWORD = 'rides-wall';
/** 12:00 за Києвом, 9 грудня */
const NOW = new Date('2026-12-09T10:00:00Z');

function ride(id: number, extra: StoreRow): StoreRow {
  return {
    cityCode: 'Malyn',
    id,
    clientId: `browser-${id}-aaaa`,
    clientRideId: `ride-${id}-aaaa`,
    personId: 77,
    secret: 's'.repeat(32),
    routeId: '9',
    routeNo: '9',
    pickedTripId: null,
    boardStopId: 'st_0049',
    datasetRevision: null,
    plan: {},
    consentVersion: 'rides-2026-12-points',
    status: 'ended',
    phase: 'ended',
    endReason: 'alighted',
    startedAt: new Date('2026-12-09T08:00:00Z'),
    endedAt: new Date('2026-12-09T08:20:00Z'),
    version: 1,
    fixCount: 100,
    stopsCounted: 7,
    summary: { boarding: { stopId: 'st_0049', t: 0, seated: true }, lastStopId: 'st_0063', legs: [] },
    ...extra,
  };
}

function store() {
  return createTransportTestStore({
    tripPoint: [
      { id: 1, code: 'Malyn', hasLocalTransport: true },
      { id: 2, code: 'Korosten', hasLocalTransport: true },
    ],
    transportRide: [
      ride(1, {}),
      // замало зупинок — не зараховано
      ride(2, { stopsCounted: 2, endedAt: new Date('2026-12-09T08:30:00Z') }),
      // завершилась учора ввечері за Києвом
      ride(3, { startedAt: new Date('2026-12-08T19:30:00Z'), endedAt: new Date('2026-12-08T20:00:00Z'), stopsCounted: 5 }),
      // почалась о 23:50 учора, вийшли о 00:30 сьогодні — свято сьогоднішнє, старт — учорашній
      ride(4, { startedAt: new Date('2026-12-08T21:50:00Z'), endedAt: new Date('2026-12-08T22:30:00Z'), stopsCounted: 4, routeId: '11', routeNo: '11', summary: { boarding: { stopId: 'st_0100' }, lastStopId: 'st_0120' } }),
      ride(5, { status: 'active', phase: 'riding', endReason: null, endedAt: null, stopsCounted: 3 }),
      ride(6, { status: 'active', phase: 'waiting', endReason: null, endedAt: null, stopsCounted: 0 }),
      // завершення ще доробляється — бали не пораховано, святкувати рано
      ride(7, { status: 'finalizing', endedAt: null, stopsCounted: 6 }),
      // денний ліміт: зараховано, але без балів
      ride(8, { endedAt: new Date('2026-12-09T09:40:00Z'), stopsCounted: 4 }),
      ride(9, { cityCode: 'Korosten', routeId: 'k1', routeNo: '1' }),
    ],
    transportRideReward: [
      { cityCode: 'Malyn', id: 1, rideId: 1, personId: 77, day: '2026-12-09', month: '2026-12', slot: 1, status: 'credited', points: 2, stops: 7, tripKey: null },
      { cityCode: 'Malyn', id: 2, rideId: 8, personId: 77, day: '2026-12-09', month: '2026-12', slot: null, status: 'daily', points: 1, stops: 4, tripKey: null },
    ],
  });
}

describe('rideWallSnapshot', () => {
  it('зараховані — завершені сьогодні за Києвом з потрібною кількістю зупинок, старші першими; лічильники доби', async () => {
    const snap = await rideWallSnapshot(store().prisma as unknown as PrismaClient, { cityCode: 'Malyn', minStops: 3, now: NOW });
    expect(snap.day).toBe('2026-12-09');
    expect(snap.minStops).toBe(3);
    expect(snap.counted.map((r) => r.id)).toEqual([4, 1, 8]);
    expect(snap.counted[0]).toEqual({ id: 4, routeId: '11', routeNo: '11', fromStopId: 'st_0100', toStopId: 'st_0120', stops: 4, points: null, endedAt: '2026-12-08T22:30:00.000Z' });
    expect(snap.counted[1]).toMatchObject({ id: 1, fromStopId: 'st_0049', toStopId: 'st_0063', stops: 7, points: 2 });
    // денний ліміт — поїздка зарахована, а балів немає
    expect(snap.counted[2]).toMatchObject({ id: 8, points: null });
    // почали сьогодні: 1, 2, 5, 6, 7, 8 (3 і 4 — учора); їдуть: 5
    expect(snap.today).toEqual({ started: 6, riding: 1, counted: 3 });
  });

  it('поріг — з першого рівня балів', async () => {
    const snap = await rideWallSnapshot(store().prisma as unknown as PrismaClient, { cityCode: 'Malyn', minStops: 6, now: NOW });
    expect(snap.counted.map((r) => r.id)).toEqual([1]);
  });
});

describe('GET /transport/sticker-wall/rides', () => {
  async function api() {
    const s = store();
    return request(await listenLocal(createApp({ prisma: s.prisma as unknown as PrismaClient, adminPassword: PASSWORD, now: () => NOW })));
  }

  it('лише з ключем стіни', async () => {
    const a = await api();
    await a.get('/transport/sticker-wall/rides').expect(403);
    await a.get(`/transport/sticker-wall/rides?key=${stickerWallKey('інший пароль')}`).expect(403);
  });

  it('знімок міста без людей, браузерів, секретів і координат', async () => {
    const a = await api();
    const key = stickerWallKey(PASSWORD);
    const res = await a.get(`/transport/sticker-wall/rides?key=${key}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.counted.map((r: { id: number }) => r.id)).toEqual([4, 1, 8]);
    expect(res.body.minStops).toBe(3);
    expect(JSON.stringify(res.body)).not.toMatch(/browser-|personId|clientId|secret|"lat"|"lng"|plan/);
    const korosten = await a.get(`/transport/sticker-wall/rides?key=${key}&city=Korosten`).expect(200);
    expect(korosten.body.counted.map((r: { id: number }) => r.id)).toEqual([9]);
    await a.get(`/transport/sticker-wall/rides?key=${key}&city=Atlantis`).expect(404);
  });
});
