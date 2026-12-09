/**
 * «Маячок», фаза 2а: сервер поїздок через HTTP — старт, пакети точок, перерахунок, завершення, сторож. Треки —
 * синтетичні, вздовж справжньої лінії №11 Малина (`testkit.ts`); база — `transport-test-store.ts`.
 * «Два контейнери» — два застосунки над однією базою, кожен зі своїми `createRides` / `createRidesSettings`.
 */
import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../create-app';
import { listenLocal, type LocalServer } from '../http-test-server';
import { adminAuthToken } from '../middleware/require-admin';
import { createTransportTestStore, type StoreRow, type TransportTestStore } from '../transport-test-store';
import { DEFAULT_SESSION } from './config';
import { RIDE_CONSENT_VERSION, type RideSummary, type RideView } from './session';
import { createRidesSettings, type RidesSettings } from './settings';
import { HOLE_GRACE_MS, createRides, rideVehicleId, type Rides, type RidesDeps } from './store';
import type { MetaEvent } from '../people/meta-capi';
import { ERASED_RIDE_CLIENT } from '../person-erase';
import { RideSim, kyiv, malynDataset, planOf, scheduledAt } from './testkit';
import type { RideFix } from './track';

const ADMIN = 'rides-test-password';
const auth = { Authorization: adminAuthToken(ADMIN) };
const MIN = 60_000;
const TESTER = { clientId: 'tester-browser-0001', phone: '380671112233', personId: 7 };
const OTHER = { clientId: 'other-browser-00002', phone: '380509998877', personId: 8 };
const NOBODY = 'nobody-browser-0003';
/** Згода з екрана, як її шле сторінка: текст тієї самої версії й «Мені вже є 14 років» */
const CONSENT = { consent: true, age14: true, consentVersion: RIDE_CONSENT_VERSION } as const;

type Hooks = {
  /** перед умовним записом стану поїздки (той, що з `version`), один раз */
  beforeRideWrite?: () => Promise<void>;
  /** запис точок пасажира серед точок автобусів падає стільки разів */
  failPositions?: number;
  /** перехід `finalizing` → `ended` падає стільки разів */
  failEnded?: number;
};

/** База контейнера з гачками: чужий запис посеред перерахунку, збій посеред завершення */
function hooked(prisma: PrismaClient, hooks: Hooks): PrismaClient {
  const wrap = (model: string, method: string, fn: (orig: (args: StoreRow) => Promise<unknown>, args: StoreRow) => Promise<unknown>) => ({ model, method, fn });
  const rules = [
    wrap('transportRide', 'updateMany', async (orig, args) => {
      const where = (args.where ?? {}) as StoreRow;
      const data = (args.data ?? {}) as StoreRow;
      if (hooks.beforeRideWrite && where.version !== undefined) {
        const h = hooks.beforeRideWrite;
        hooks.beforeRideWrite = undefined;
        await h();
      }
      if (hooks.failEnded && data.status === 'ended') {
        hooks.failEnded -= 1;
        throw new Error('db down (ended)');
      }
      return orig(args);
    }),
    wrap('transportVehiclePosition', 'createMany', async (orig, args) => {
      if (hooks.failPositions) {
        hooks.failPositions -= 1;
        throw new Error('db down (positions)');
      }
      return orig(args);
    }),
  ];
  return new Proxy(prisma, {
    get(target, prop) {
      const model = (target as unknown as Record<string, Record<string, (args: StoreRow) => Promise<unknown>>>)[prop as string];
      const own = rules.filter((r) => r.model === prop);
      if (!own.length) return model;
      return new Proxy(model, {
        get(m, method) {
          const rule = own.find((r) => r.method === method);
          return rule ? (args: StoreRow) => rule.fn(m[method as string].bind(m), args) : m[method as string];
        },
      });
    },
  }) as PrismaClient;
}

interface Container {
  app: LocalServer;
  rides: Rides;
  settings: RidesSettings;
  hooks: Hooks;
}

interface World {
  store: TransportTestStore;
  clock: number;
  container(extra?: Pick<RidesDeps, 'notifyAdmin' | 'metaSend'>): Promise<Container>;
  rows(): StoreRow[];
  fixes(): StoreRow[];
  positions(): StoreRow[];
}

function world(setting: Record<string, unknown> = {}): World {
  const store = createTransportTestStore({
    tripPoint: [{ id: 1, code: 'Malyn', hasLocalTransport: true }],
    // «схоже, ви вийшли» тут вимкнено (вихід завершує поїздку одразу) — крім тестів, що задають `alightHoldSec` самі
    siteSetting: [
      {
        key: 'transport.rides',
        value: { enabled: true, testers: [TESTER.phone], ...setting, session: { alightHoldSec: 0, ...(setting.session as object | undefined) } },
        updatedAt: new Date('2026-12-08T05:00:00Z'),
      },
    ],
    person: [
      { id: TESTER.personId, phoneNormalized: TESTER.phone, phoneBlockedAt: null },
      { id: OTHER.personId, phoneNormalized: OTHER.phone, phoneBlockedAt: null },
    ],
    peopleVisitor: [
      { id: 1, personId: TESTER.personId },
      { id: 2, personId: OTHER.personId },
      { id: 3, personId: null },
    ],
    peopleIdentity: [
      { id: 1, visitorId: 1, source: 'web', externalId: TESTER.clientId },
      { id: 2, visitorId: 2, source: 'web', externalId: OTHER.clientId },
      { id: 3, visitorId: 3, source: 'web', externalId: NOBODY },
    ],
  });
  const w: World = {
    store,
    clock: kyiv('2026-12-08 08:00'),
    async container(extra = {}) {
      const hooks: Hooks = {};
      const prisma = hooked(store.prisma, hooks);
      const settings = createRidesSettings(prisma, { ttlMs: 0 });
      const rides = createRides({ prisma, settings, loadDataset: async () => malynDataset(), cities: () => ['Malyn'], ...extra });
      const app = await listenLocal(createApp({ prisma, adminPassword: ADMIN, now: () => new Date(w.clock), rides: { rides, settings } }));
      return { app, rides, settings, hooks };
    },
    rows: () => store.tables.transportRide,
    fixes: () => store.tables.transportRideFix,
    positions: () => store.tables.transportVehiclePosition,
  };
  store.setNow(() => new Date(w.clock));
  return w;
}

interface Started {
  rideId: number;
  secret: string;
  ride: RideView;
}

async function start(c: Container, body: Record<string, unknown> = {}): Promise<Started> {
  const res = await request(c.app)
    .post('/transport/rides')
    .send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', tripId: '11-07', stopId: 'st_0043', ...CONSENT, ...body })
    .expect((r) => expect([200, 201]).toContain(r.status));
  return { rideId: res.body.ride.rideId, secret: res.body.secret, ride: res.body.ride };
}

/** Точки → пакети, якими їх надсилав би браузер: раз на 15 с */
function batchesOf(fixes: RideFix[], everyMs = 15_000): RideFix[][] {
  const out: RideFix[][] = [];
  const t0 = fixes[0]?.t ?? 0;
  for (const f of fixes) {
    const k = Math.floor((f.t - t0) / everyMs);
    (out[k] ??= []).push(f);
  }
  return out.filter(Boolean);
}

/** Один пакет: годинник сервера — секунда після останньої точки; `skewMs` — на стільки поспішає годинник телефона */
async function send(w: World, c: Container, ride: Started, fixes: RideFix[], opts: { skewMs?: number; at?: number; extra?: Record<string, unknown> } = {}): Promise<RideView> {
  w.clock = opts.at ?? fixes[fixes.length - 1].t + 1000;
  const skew = opts.skewMs ?? 0;
  const res = await request(c.app)
    .post('/transport/rides/points')
    .send({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock + skew, fixes: fixes.map((f) => ({ t: f.t + skew, lat: f.lat, lng: f.lng, acc: f.accuracy })), ...opts.extra })
    .expect(200);
  return res.body.ride as RideView;
}

async function drive(w: World, c: Container | Container[], ride: Started, fixes: RideFix[], opts: { skewMs?: number } = {}): Promise<RideView[]> {
  const cs = Array.isArray(c) ? c : [c];
  const views: RideView[] = [];
  let i = 0;
  for (const batch of batchesOf(fixes)) views.push(await send(w, cs[i++ % cs.length], ride, batch, opts));
  return views;
}

/** Канонічна поїздка: №11 «туди», рейс 11-07, від «st_0043» шість зупинок до «st_0024», вийшов і пішов */
function trip(seed = 1, everySec = 3) {
  const plan = planOf('11', '2026-12-08 08:00');
  const startAt = scheduledAt(plan, '11-07', 'st_0043') - 2 * MIN;
  const sim = new RideSim(plan, { start: startAt, seed, everySec });
  sim.at('there', 'st_0043').wait(180).ride('st_0024').wait(20).walkAway(150, 90);
  return { plan, startAt, sim, fixes: sim.fixes() };
}

const STOPS = ['st_0091', 'st_0093', 'st_0007', 'st_0094', 'st_0092', 'st_0024'];
const summaryOf = (row: StoreRow) => row.summary as RideSummary;
const countedStops = (row: StoreRow) => summaryOf(row).legs.flatMap((l) => l.passes.filter((p) => p.counted).map((p) => p.stopId));

describe('доступ: GET /transport/rides/config і старт', () => {
  it('типово вимкнено: кнопки немає, старт — 403', async () => {
    const w = world({ enabled: false });
    const c = await w.container();
    const cfg = (await request(c.app).get(`/transport/rides/config?clientId=${TESTER.clientId}`).expect(200)).body;
    expect(cfg).toMatchObject({ enabled: false, allowed: false, reason: 'off', consentVersion: RIDE_CONSENT_VERSION, sendEverySec: 15, minStops: 3 });
    const res = await request(c.app).post('/transport/rides').send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', ...CONSENT }).expect(403);
    expect(res.body.reason).toBe('off');
    // і власникові з адмін-токеном теж: вимикач один на всіх
    await request(c.app).post('/transport/rides').set(auth).send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', ...CONSENT }).expect(403);
    expect(w.rows()).toHaveLength(0);
  });

  it('режим тестерів: номер зі списку — так; інший номер, браузер без номера — ні; власник з адмін-токеном — так', async () => {
    const w = world();
    const c = await w.container();
    const cfg = async (clientId: string, headers: Record<string, string> = {}) => (await request(c.app).get(`/transport/rides/config?clientId=${clientId}`).set(headers).expect(200)).body;
    expect(await cfg(TESTER.clientId)).toMatchObject({ enabled: true, allowed: true, reason: null });
    expect(await cfg(OTHER.clientId)).toMatchObject({ enabled: true, allowed: false, reason: 'testers' });
    expect(await cfg(NOBODY)).toMatchObject({ enabled: true, allowed: false, reason: 'phone' });
    expect(await cfg('unknown-browser-9')).toMatchObject({ allowed: false, reason: 'phone' });
    expect(await cfg(NOBODY, auth)).toMatchObject({ allowed: true });
    expect((await request(c.app).get('/transport/rides/config').expect(200)).body).toMatchObject({ enabled: true, allowed: false, reason: 'phone' });
    expect((await request(c.app).get('/transport/rides/config').expect(200)).headers['cache-control']).toBe('private, no-store');
    const denied = await request(c.app).post('/transport/rides').send({ clientId: OTHER.clientId, clientRideId: 'ride-0002-bbbb', routeId: '11', ...CONSENT }).expect(403);
    expect(denied.body.reason).toBe('testers');
    // власник без номера: поїздка без людини
    const own = await request(c.app).post('/transport/rides').set(auth).send({ clientId: NOBODY, clientRideId: 'ride-0003-cccc', routeId: '11', ...CONSENT }).expect(201);
    expect(w.rows().find((r) => r.id === own.body.ride.rideId)).toMatchObject({ personId: null, clientId: NOBODY });
  });

  it('режим «усі з номером»; заблокований і технічний номер — не номер; місто поза списком — вимкнено', async () => {
    const w = world({ access: 'phone', testers: [] });
    const c = await w.container();
    const cfg = async (clientId: string, city = '') => (await request(c.app).get(`/transport/rides/config?clientId=${clientId}${city}`).expect(200)).body;
    expect(await cfg(OTHER.clientId)).toMatchObject({ allowed: true });
    w.store.tables.person[1].phoneBlockedAt = new Date();
    expect(await cfg(OTHER.clientId)).toMatchObject({ allowed: false, reason: 'phone' });
    w.store.tables.person[0].phoneNormalized = '380010000042';
    expect(await cfg(TESTER.clientId)).toMatchObject({ allowed: false, reason: 'phone' });
    // Коростень не опубліковано й не у списку міст поїздок
    expect(await cfg(TESTER.clientId, '&city=Korosten')).toMatchObject({ enabled: false, allowed: false, reason: 'off' });
    expect(await cfg(TESTER.clientId, '&city=Atlantis')).toMatchObject({ enabled: false, reason: 'off' });
  });

  it('старт: без згоди, без «мені 14» чи з кривими полями — 400; старий текст згоди — 409; невідомий маршрут — 404; рядок поїздки з планом і людиною', async () => {
    const w = world();
    const c = await w.container();
    const base = { clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', ...CONSENT };
    await request(c.app).post('/transport/rides').send({ ...base, consent: 'yes' }).expect(400);
    await request(c.app).post('/transport/rides').send({ ...base, age14: false }).expect(400);
    await request(c.app).post('/transport/rides').send({ ...base, age14: undefined }).expect(400);
    const stale = await request(c.app).post('/transport/rides').send({ ...base, consentVersion: 'rides-2026-12' }).expect(409);
    expect(stale.body).toMatchObject({ reason: 'consent', consentVersion: RIDE_CONSENT_VERSION });
    await request(c.app).post('/transport/rides').send({ ...base, consentVersion: undefined }).expect(409);
    // вкладка до фази 4б: ні «мені 14», ні версії — підказка оновити сторінку, а не 400
    const old = await request(c.app).post('/transport/rides').send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', consent: true }).expect(409);
    expect(old.body.reason).toBe('consent');
    await request(c.app).post('/transport/rides').send({ ...base, clientRideId: 'x' }).expect(400);
    await request(c.app).post('/transport/rides').send({ ...base, clientId: 'short' }).expect(400);
    await request(c.app).post('/transport/rides').send({ ...base, routeId: 'no such route' }).expect(400);
    await request(c.app).post('/transport/rides').send({ ...base, routeId: '77' }).expect(404);
    await request(c.app).post('/transport/rides').send({ ...base, city: 'Atlantis' }).expect(404);
    expect(w.rows()).toHaveLength(0);

    const res = await request(c.app).post('/transport/rides').send({ ...base, tripId: '11-07', stopId: 'st_0043' }).expect(201);
    expect(res.body.secret).toMatch(/^[a-f0-9]{32}$/);
    expect(res.body.ride).toMatchObject({ status: 'active', phase: 'waiting', routeId: '11', stopsCounted: 0, minStops: 3, board: null, trip: null, sendEverySec: 15, endReason: null });
    expect(JSON.stringify(res.body.ride)).not.toContain(res.body.secret);
    const row = w.rows()[0];
    expect(row).toMatchObject({
      cityCode: 'Malyn',
      clientId: TESTER.clientId,
      personId: TESTER.personId,
      routeId: '11',
      routeNo: '11/1',
      pickedTripId: '11-07',
      boardStopId: 'st_0043',
      datasetRevision: '2026-12-06T16:36:47.649Z',
      consentVersion: RIDE_CONSENT_VERSION,
      status: 'active',
      version: 0,
    });
    expect((row.plan as { chains: unknown[] }).chains.length).toBeGreaterThanOrEqual(2);
    expect((row.startedAt as Date).getTime()).toBe(w.clock);
  });

  it('старт ідемпотентний: той самий clientRideId — та сама поїздка й секрет; зупинка не з маршруту і рейс не з розкладу відкидаються', async () => {
    const w = world();
    const [a, b] = [await w.container(), await w.container()];
    const first = await request(a.app).post('/transport/rides').send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', tripId: 'nope', stopId: 'st_9999', ...CONSENT }).expect(201);
    w.clock += 20_000;
    // повтор — з іншого контейнера
    const again = await request(b.app).post('/transport/rides').send({ clientId: TESTER.clientId, clientRideId: 'ride-0001-aaaa', routeId: '11', ...CONSENT }).expect(200);
    expect(again.body.secret).toBe(first.body.secret);
    expect(again.body.ride.rideId).toBe(first.body.ride.rideId);
    expect(w.rows()).toHaveLength(1);
    expect(w.rows()[0]).toMatchObject({ pickedTripId: null, boardStopId: null });
  });

  it('одна активна поїздка на людину: нова завершує попередню (`replaced`)', async () => {
    const w = world();
    const c = await w.container();
    const one = await start(c);
    w.clock += 5 * MIN;
    const two = await start(c, { clientRideId: 'ride-0002-bbbb' });
    expect(two.rideId).not.toBe(one.rideId);
    const [first, second] = w.rows();
    expect(first).toMatchObject({ status: 'ended', endReason: 'replaced', phase: 'ended' });
    expect((first.endedAt as Date).getTime()).toBe(w.clock);
    expect(second).toMatchObject({ status: 'active' });
    // стара поїздка відповідає підсумком і нічого не приймає
    const late = await send(w, c, one, trip().fixes.slice(0, 5), { at: w.clock + 1000 });
    expect(late).toMatchObject({ status: 'ended', endReason: 'replaced' });
    expect(w.fixes()).toHaveLength(0);
  });
});

describe('поїздка від посадки до виходу', () => {
  it('чекає → їде → вийшов: зупинки, привʼязка до рейсу, трек серед точок автобусів, сирі точки видалено', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views[0]).toMatchObject({ status: 'active', phase: 'waiting', stopsCounted: 0 });
    const riding = views.find((v) => v.phase === 'riding');
    expect(riding).toMatchObject({ status: 'active', board: { stopId: 'st_0043', seated: false }, line: { key: 'there', direction: 'there' }, trip: { tripId: '11-07', status: 'confident' } });
    expect(riding?.nextStopId).toBe('st_0091');
    // зупинки ростуть по одній і не зменшуються
    const counts = views.map((v) => v.stopsCounted);
    expect(counts).toEqual([...counts].sort((x, y) => x - y));
    const last = views[views.length - 1];
    expect(last).toMatchObject({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 6, lastStopId: 'st_0024', nextStopId: null });
    // у відповідях браузеру немає координат
    expect(JSON.stringify(views)).not.toMatch(/"lat"|"lng"/);

    const row = w.rows()[0];
    expect(row).toMatchObject({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(Array.isArray(row.track)).toBe(false);
    expect(row.rawPurgedAt).toBeInstanceOf(Date);
    expect(countedStops(row)).toEqual(STOPS);
    expect(summaryOf(row).legs[0]).toMatchObject({ key: 'there', binding: { status: 'confident', trip: { tripId: '11-07', serviceDate: '2026-12-08' } } });
    expect(w.fixes()).toHaveLength(0);

    const positions = w.positions();
    expect(positions.length).toBeGreaterThan(10);
    expect(positions.every((p) => p.source === 'rider' && p.rideId === ride.rideId && p.vehicleId === rideVehicleId(ride.rideId) && p.routeNo === '11/1' && p.plate === '' && p.cityCode === 'Malyn')).toBe(true);
    // трек — від посадки до місця виходу: ні очікування на зупинці, ні дороги пішки
    const times = positions.map((p) => (p.at as Date).getTime());
    const boardedAt = new Date(views[views.length - 1].board!.at).getTime();
    expect(Math.min(...times)).toBe(boardedAt);
    expect(boardedAt - t.startAt).toBeGreaterThan(150_000);
    expect(Math.max(...times)).toBe((row.endedAt as Date).getTime());
    expect(t.sim.t - Math.max(...times)).toBeGreaterThan(90_000);
    expect(Math.max(...positions.map((p) => p.speed as number))).toBeGreaterThan(20);
    expect(positions.every((p) => p.accuracy === 8)).toBe(true);
  });

  it('повтори пакетів і сусідні пакети навиворіт дають той самий підсумок', async () => {
    const plain = world();
    const t = trip(4);
    const c1 = await plain.container();
    plain.clock = t.startAt;
    await drive(plain, c1, await start(c1), t.fixes);

    const messy = world();
    const c2 = await messy.container();
    messy.clock = t.startAt;
    const ride = await start(c2);
    const batches = batchesOf(t.fixes);
    for (let i = 0; i < batches.length; i += 2) {
      const [a, b] = [batches[i], batches[i + 1]];
      // пізніший пакет приходить першим, потім попередній, потім обидва ще раз
      const at = (b ?? a)[(b ?? a).length - 1].t + 1000;
      if (b) await send(messy, c2, ride, b, { at });
      await send(messy, c2, ride, a, { at: at + 200 });
      if (b) await send(messy, c2, ride, b, { at: at + 400 });
      await send(messy, c2, ride, a, { at: at + 600 });
    }
    const [x, y] = [plain.rows()[0], messy.rows()[0]];
    expect(y).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(countedStops(y)).toEqual(countedStops(x));
    expect(summaryOf(y).boarding).toEqual(summaryOf(x).boarding);
    expect(summaryOf(y).legs[0].binding).toEqual(summaryOf(x).legs[0].binding);
    expect(messy.fixes()).toHaveLength(0);
    expect(messy.positions().length).toBe(plain.positions().length);
  });

  it('годинник телефона поспішає на 2 хв або відстає на 3 — час зупинок той самий (±2 с)', async () => {
    const t = trip(2);
    const run = async (skewMs: number) => {
      const w = world();
      const c = await w.container();
      w.clock = t.startAt;
      await drive(w, c, await start(c), t.fixes, { skewMs });
      return w.rows()[0];
    };
    const exact = await run(0);
    for (const skew of [2 * MIN, -3 * MIN]) {
      const row = await run(skew);
      expect(row).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
      const arrivals = (r: StoreRow) => summaryOf(r).legs[0].passes.filter((p) => p.counted).map((p) => p.arrivedAt as number);
      arrivals(row).forEach((at, i) => expect(Math.abs(at - arrivals(exact)[i])).toBeLessThanOrEqual(2000));
      expect(summaryOf(row).legs[0].binding.trip).toEqual({ tripId: '11-07', serviceDate: '2026-12-08' });
    }
  });

  it('пізній пакет після завершення: підсумок у відповідь, у базі нічого не міняється', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await drive(w, c, ride, t.fixes);
    const before = JSON.stringify(w.rows()[0]);
    const positions = w.positions().length;
    // запізнілі точки з середини поїздки і зовсім нові
    const late = await send(w, c, ride, t.fixes.slice(40, 60), { at: w.clock + 3 * MIN });
    expect(late).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    const fresh = await send(w, c, ride, [{ t: w.clock, lat: 50.77, lng: 29.24, accuracy: 5 }]);
    expect(fresh).toMatchObject({ status: 'ended', stopsCounted: 6 });
    expect(JSON.stringify(w.rows()[0])).toBe(before);
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions()).toHaveLength(positions);
    // і «Завершити» після завершення — той самий підсумок
    const ended = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret }).expect(200);
    expect(ended.body.ride).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(JSON.stringify(w.rows()[0])).toBe(before);
  });

  it('не та поїздка, не той секрет, не те місто — 404; криві тіла — 400; порожній пакет — 200', async () => {
    const w = world();
    const c = await w.container();
    const ride = await start(c);
    const fix = { t: w.clock, lat: 50.77, lng: 29.24, acc: 5 };
    const post = (body: Record<string, unknown>) => request(c.app).post('/transport/rides/points').send(body);
    await post({ rideId: ride.rideId, secret: 'f'.repeat(32), fixes: [fix] }).expect(404);
    await post({ rideId: ride.rideId + 5, secret: ride.secret, fixes: [fix] }).expect(404);
    await post({ rideId: ride.rideId, secret: ride.secret, city: 'Korosten', fixes: [fix] }).expect(404);
    await post({ rideId: ride.rideId, secret: ride.secret, city: 'Atlantis', fixes: [fix] }).expect(400);
    await post({ rideId: 'abc', secret: ride.secret, fixes: [fix] }).expect(400);
    await post({ rideId: ride.rideId, secret: 'short', fixes: [fix] }).expect(400);
    await post({ rideId: ride.rideId, secret: ride.secret, fixes: 'none' }).expect(400);
    await post({ rideId: ride.rideId, secret: ride.secret, fixes: Array.from({ length: 241 }, (_, i) => ({ ...fix, t: fix.t + i })) }).expect(400);
    await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: 'f'.repeat(32) }).expect(404);
    expect(w.fixes()).toHaveLength(0);
    // сторінка жива, GPS мовчить
    const alive = await post({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: [] }).expect(200);
    expect(alive.body.ride).toMatchObject({ status: 'active', phase: 'waiting' });
    // сміття в точках пропускається, добрі пишуться
    await post({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: [fix, { ...fix }, { t: 'коли?', lat: 1, lng: 1 }, { t: w.clock + 1, lat: 0, lng: 0 }, { t: w.clock + 2, lat: 95, lng: 29 }, { t: w.clock + 3, lat: '50.77', lng: 29.24 }] }).expect(200);
    expect(w.fixes()).toHaveLength(1);
    expect(w.fixes()[0]).toMatchObject({ cityCode: 'Malyn', rideId: ride.rideId, lat: 50.77, lng: 29.24, accuracy: 5 });
  });

  it('сирих точок на поїздку — не більше `session.maxFixes`: пакет, що заповнив ліміт, завершує поїздку (`expired`)', async () => {
    const w = world({ session: { maxFixes: 200 } });
    const c = await w.container();
    // точка раз на 2 с: двісті набирається посеред дороги
    const t = trip(1, 2);
    expect(t.fixes.length).toBeGreaterThan(250);
    w.clock = t.startAt;
    const ride = await start(c);
    let most = 0;
    let view: RideView | null = null;
    for (const batch of batchesOf(t.fixes)) {
      view = await send(w, c, ride, batch);
      most = Math.max(most, w.fixes().length);
      if (view.status === 'ended') break;
    }
    expect(most).toBeGreaterThan(150);
    expect(most).toBeLessThan(200);
    expect(view).toMatchObject({ status: 'ended', endReason: 'expired' });
    expect(view!.stopsCounted).toBeGreaterThan(0);
    expect(w.rows()[0].fixCount).toBe(200);
    expect(w.fixes()).toHaveLength(0);
  });
});

describe('«Схоже, ви вийшли» (alightHoldSec)', () => {
  // довгий строк (2 хв), щоб між пакетами було видно саму механіку; типовий строк — окремий тест нижче
  const HOLD = { session: { alightHoldSec: 120 } };
  /**
   * №11 від «st_0043»: на «st_0094» автобус повзе в заторі зі швидкістю пішохода (`crawlM` метрів, 4 км/год; 260 м — майже
   * 4 хв), далі їде до «st_0024», де людина виходить
   */
  function crawlTrip(crawlM = 260) {
    const plan = planOf('11', '2026-12-08 08:00');
    const startAt = scheduledAt(plan, '11-07', 'st_0043') - 2 * MIN;
    const sim = new RideSim(plan, { start: startAt, seed: 3, everySec: 3 });
    sim.at('there', 'st_0043').wait(180).ride('st_0094').wait(15).walkAlong(crawlM, 4).ride('st_0024').wait(20).walkAway(150, 90);
    return { startAt, fixes: sim.fixes() };
  }

  it('типовий строк — 30 с: питання зʼявляється, і за пів хвилини наступний пакет поїздку завершує', async () => {
    const w = world({ session: { alightHoldSec: DEFAULT_SESSION.alightHoldSec } });
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    const asked = views.find((v) => v.alighting);
    expect(asked?.alighting?.stopId).toBe('st_0024');
    // строк — від миті, коли сервер уперше побачив вихід (пакет із тією точкою), а не від самої точки GPS
    const since = Date.parse(asked!.alighting!.since);
    expect(Date.parse(asked!.alighting!.until) - since).toBe(30_000);
    expect(since).toBeGreaterThan(Date.parse(asked!.alighting!.at));
    expect(since - Date.parse(asked!.alighting!.at)).toBeLessThanOrEqual(16_000);
    // наступний пакет (за 15 с) питання ще застає, а той, що після строку, поїздку завершує
    expect(views[views.indexOf(asked!) + 1]).toMatchObject({ status: 'active', alighting: { stopId: 'st_0024' } });
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6, lastStopId: 'st_0024' });
  });

  it('пакет із точками виходу прийшов через 2 хв (без мережі): питання все одно є, строк — від цього пакета', async () => {
    const w = world({ session: { alightHoldSec: DEFAULT_SESSION.alightHoldSec } });
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    // до виходу — як завжди; усе після зупинки «st_0024» лежало в телефоні й прийшло одним пакетом за 2 хв
    const cut = t.fixes.length - 30;
    await drive(w, c, ride, t.fixes.slice(0, cut));
    const lateAt = t.fixes[t.fixes.length - 1].t + 120_000;
    const late = await send(w, c, ride, t.fixes.slice(cut), { at: lateAt });
    expect(late).toMatchObject({ status: 'active', phase: 'riding', alighting: { stopId: 'st_0024', since: new Date(lateAt).toISOString(), until: new Date(lateAt + 30_000).toISOString() } });
    expect(lateAt - Date.parse(late.alighting!.at)).toBeGreaterThan(60_000);
    // «Ні, я ще їду» ще встигає; без відповіді — кінець після строку
    expect(await send(w, c, ride, [], { at: lateAt + 20_000 })).toMatchObject({ status: 'active', alighting: { stopId: 'st_0024' } });
    expect(await send(w, c, ride, [], { at: lateAt + 31_000 })).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
  });

  it('без утримання затор посеред маршруту обриває поїздку на «st_0094» — тому утримання й є', async () => {
    const w = world();
    const c = await w.container();
    const t = crawlTrip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', endReason: 'alighted', lastStopId: 'st_0094', stopsCounted: 4 });
  });

  it('вийшов: поїздка ще жива — «схоже, ви вийшли» на «st_0024» до строку; після строку пакет її завершує', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    const last = views[views.length - 1];
    expect(last).toMatchObject({ status: 'active', phase: 'riding', stopsCounted: 6, alighting: { stopId: 'st_0024' } });
    const at = Date.parse(last.alighting!.since);
    expect(Date.parse(last.alighting!.until) - at).toBe(120_000);
    expect(views.every((v) => v.status === 'active')).toBe(true);
    expect(w.rows()[0]).toMatchObject({ status: 'active', phase: 'riding', stopsCounted: 6 });
    // поки строк не минув — та сама відповідь; минув — кінець із тим самим підсумком
    expect(await send(w, c, ride, [], { at: at + 100_000 })).toMatchObject({ status: 'active', alighting: { stopId: 'st_0024' } });
    const done = await send(w, c, ride, [], { at: at + 121_000 });
    expect(done).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6, lastStopId: 'st_0024', alighting: null });
    expect(countedStops(w.rows()[0])).toEqual(STOPS);
  });

  it('короткий затор: «схоже, ви вийшли» на «st_0094», автобус поїхав до строку — поїздка їде далі сама, вихід на «st_0024»', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = crawlTrip(110);
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views.find((v) => v.alighting)?.alighting?.stopId).toBe('st_0094');
    const last = views[views.length - 1];
    expect(last).toMatchObject({ status: 'active', stopsCounted: 6, alighting: { stopId: 'st_0024' } });
    expect(await send(w, c, ride, [], { at: Date.parse(last.alighting!.since) + 121_000 })).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
  });

  it('затор довший за строк і без відповіді: питання було, поїздка завершується на «st_0094»', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = crawlTrip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views.find((v) => v.alighting)?.alighting?.stopId).toBe('st_0094');
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', endReason: 'alighted', lastStopId: 'st_0094' });
  });

  it('«Ні, я ще їду»: той вихід не береться, поїздка їде далі; новий вихід — знову питання, і кінець після строку', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = crawlTrip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views: RideView[] = [];
    let answered = false;
    for (const batch of batchesOf(t.fixes)) {
      const view = await send(w, c, ride, batch);
      views.push(view);
      if (view.alighting && !answered) {
        answered = true;
        expect(view.alighting.stopId).toBe('st_0094');
        // відповідь — у наступному пакеті (тут порожньому), мить натискання за годинником телефона
        const before = w.rows()[0].version as number;
        const after = await send(w, c, ride, [], { at: w.clock + 2000, extra: { stillRidingAt: w.clock + 1000 } });
        expect(after).toMatchObject({ status: 'active', phase: 'riding', alighting: null });
        expect(w.rows()[0].stillRidingAt).toEqual(new Date(w.clock - 1000));
        // відповідь сама міняє версію рядка (і ще раз — перерахунок): перерахунок, що почався до неї, свого не запише
        expect(w.rows()[0].version).toBe(before + 2);
      }
    }
    expect(answered).toBe(true);
    const last = views[views.length - 1];
    expect(last).toMatchObject({ status: 'active', alighting: { stopId: 'st_0024' } });
    const done = await send(w, c, ride, [], { at: Date.parse(last.alighting!.since) + 121_000 });
    expect(done).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6, lastStopId: 'st_0024' });
  });

  it('відповідь пишеться лише пізніша: повтор чи давній пакет її не відкочує; неможливий час — мить отримання', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await drive(w, c, ride, t.fixes.slice(0, 40));
    const at = w.clock + 5000;
    await send(w, c, ride, [], { at, extra: { stillRidingAt: at } });
    expect(w.rows()[0].stillRidingAt).toEqual(new Date(at));
    await send(w, c, ride, [], { at: at + 3000, extra: { stillRidingAt: at - 60_000 } });
    expect(w.rows()[0].stillRidingAt).toEqual(new Date(at));
    // телефон каже, що натиснули через годину після відправки: віримо лише миті отримання
    await send(w, c, ride, [], { at: at + 6000, extra: { stillRidingAt: at + 3_600_000 } });
    expect(w.rows()[0].stillRidingAt).toEqual(new Date(at + 6000));
  });

  it('«Так, я вийшов» («Завершити») не чекає строку: кінець одразу, вихід на «st_0024»', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views[views.length - 1].alighting).not.toBeNull();
    w.clock += 5000;
    const res = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret }).expect(200);
    expect(res.body.ride).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6, lastStopId: 'st_0024' });
  });

  it('сторінку закрили, поки висіло питання: сторож завершує поїздку, щойно минув строк, а не через 15 хв тиші', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    const at = Date.parse(views[views.length - 1].alighting!.since);
    expect(await c.rides.watch(new Date(at + 60_000))).toMatchObject({ recomputed: 0, ended: 0 });
    expect(w.rows()[0].status).toBe('active');
    w.clock = at + 125_000;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ recomputed: 1, ended: 1 });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
  });

  it('адмінка бачить питання й відповідь', async () => {
    const w = world(HOLD);
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await drive(w, c, ride, t.fixes);
    const one = (await request(c.app).get(`/admin/transport/rides/${ride.rideId}`).set(auth).expect(200)).body;
    expect(one.ride).toMatchObject({ status: 'active', alighting: { stopId: 'st_0024' }, stillRidingAt: null });
  });
});

describe('«Завершити поїздку»', () => {
  it('посеред поїздки: зараховано те, що проїхав; повтор — той самий підсумок', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let view: RideView | null = null;
    let k = 0;
    while ((view?.stopsCounted ?? 0) < 3) view = await send(w, c, ride, batches[k++]);
    const pressedAt = w.clock;
    // запит чекав мережі 40 с, а годинник телефона ще й поспішає на хвилину
    w.clock += 40_000;
    const res = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret, pressedAt: pressedAt + MIN, sentAt: w.clock + MIN }).expect(200);
    expect(res.body.ride).toMatchObject({ status: 'ended', endReason: 'user', stopsCounted: 3 });
    const row = w.rows()[0];
    expect(row).toMatchObject({ status: 'ended', endReason: 'user', stopsCounted: 3 });
    expect((row.endedAt as Date).getTime()).toBe(pressedAt);
    expect((row.endRequestedAt as Date).getTime()).toBe(pressedAt);
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions().length).toBeGreaterThan(5);
    const snapshot = JSON.stringify(row);
    w.clock += MIN;
    const again = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret, pressedAt: w.clock, sentAt: w.clock }).expect(200);
    expect(again.body.ride).toEqual(res.body.ride);
    expect(JSON.stringify(w.rows()[0])).toBe(snapshot);
  });

  it('останні точки можна надіслати разом із «Завершити»', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let view: RideView | null = null;
    let k = 0;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    const tail = batches[k];
    w.clock = tail[tail.length - 1].t + 500;
    const res = await request(c.app)
      .post('/transport/rides/end')
      .send({ rideId: ride.rideId, secret: ride.secret, pressedAt: w.clock, sentAt: w.clock, fixes: tail.map((f) => ({ t: f.t, lat: f.lat, lng: f.lng, acc: f.accuracy })) })
      .expect(200);
    expect(res.body.ride).toMatchObject({ status: 'ended', endReason: 'user' });
    const lastPosition = Math.max(...w.positions().map((p) => (p.at as Date).getTime()));
    expect(lastPosition).toBeGreaterThan(batches[k - 1][batches[k - 1].length - 1].t);
    expect(w.fixes()).toHaveLength(0);
  });

  it('так і не сів: поїздку завершено, у базі жодної точки — дорога до зупинки не зберігається', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    // дві хвилини стоїть на зупинці
    await drive(w, c, ride, t.fixes.filter((f) => f.t < t.startAt + 2 * MIN));
    expect(w.fixes().length).toBeGreaterThan(20);
    const res = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret }).expect(200);
    expect(res.body.ride).toMatchObject({ status: 'ended', endReason: 'user', stopsCounted: 0, board: null });
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions()).toHaveLength(0);
    expect(w.rows()[0]).toMatchObject({ status: 'ended', stopsCounted: 0 });
  });
});

describe('два контейнери над однією базою', () => {
  it('пакети по черзі в різні контейнери — той самий підсумок, що в одному', async () => {
    const t = trip(3);
    const solo = world();
    const s = await solo.container();
    solo.clock = t.startAt;
    await drive(solo, s, await start(s), t.fixes);

    const w = world();
    const [a, b] = [await w.container(), await w.container()];
    w.clock = t.startAt;
    await drive(w, [a, b], await start(a), t.fixes);
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(w.rows()[0].summary).toEqual(solo.rows()[0].summary);
    expect(w.positions().map((p) => (p.at as Date).getTime())).toEqual(solo.positions().map((p) => (p.at as Date).getTime()));
    expect(w.fixes()).toHaveLength(0);
  });

  it('чужий запис посеред перерахунку: старіший стан не затирає новіший', async () => {
    const w = world();
    const [a, b] = [await w.container(), await w.container()];
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(a);
    const batches = batchesOf(t.fixes);
    // доїхали до руху, далі — гонка: A порахував пакет k, але до його запису B прийняв і записав пакет k + 1
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 1) view = await send(w, a, ride, batches[k++]);
    const versionBefore = w.rows()[0].version as number;
    let fromB: RideView | null = null;
    a.hooks.beforeRideWrite = async () => {
      fromB = await send(w, b, ride, batches[k + 1]);
    };
    const fromA = await send(w, a, ride, batches[k]);
    const row = w.rows()[0];
    const sent = batches.slice(0, k + 2).flat().length;
    expect(w.fixes()).toHaveLength(sent);
    // запис A не пройшов за старою версією; він перечитав і порахував уже з пакетом B
    expect(row.fixCount).toBe(sent);
    expect(row.version).toBe(versionBefore + 2);
    expect(fromB).not.toBeNull();
    expect(fromA.stopsCounted).toBe(row.stopsCounted);
    expect(summaryOf(row).fixes).toBe(sent);
    expect((row.lastBatchAt as Date).getTime()).toBe(w.clock);
  });

  it('обидва бачать кінець поїздки водночас: завершення одне, точок у базі без повторів', async () => {
    const w = world();
    const [a, b] = [await w.container(), await w.container()];
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(a);
    const batches = batchesOf(t.fixes);
    let k = 0;
    // усе, крім хвоста, де людина вже відходить від зупинки
    for (; k < batches.length - 6; k++) await send(w, a, ride, batches[k]);
    expect(w.rows()[0].status).toBe('active');
    const tail = batches.slice(k).flat();
    w.clock = tail[tail.length - 1].t + 1000;
    const body = { rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: tail.map((f) => ({ t: f.t, lat: f.lat, lng: f.lng, acc: f.accuracy })) };
    // A вже порахував «кінець» і йде захоплювати завершення — у цю мить той самий пакет завершує B
    let fromB: RideView | null = null;
    a.hooks.beforeRideWrite = async () => {
      fromB = (await request(b.app).post('/transport/rides/points').send(body).expect(200)).body.ride;
    };
    const fromA = (await request(a.app).post('/transport/rides/points').send(body).expect(200)).body.ride as RideView;
    expect(fromB).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(fromA).toEqual(fromB);
    const row = w.rows()[0];
    expect(row).toMatchObject({ status: 'ended', endReason: 'alighted' });
    const times = w.positions().map((p) => (p.at as Date).getTime());
    expect(new Set(times).size).toBe(times.length);
    expect(w.fixes()).toHaveLength(0);
    expect((row.finalizingAt as Date).getTime()).toBe(w.clock);
  });
});

describe('збій посеред завершення', () => {
  const untilEnd = async (w: World, c: Container, ride: Started, fixes: RideFix[]) => {
    let failed = false;
    for (const batch of batchesOf(fixes)) {
      w.clock = batch[batch.length - 1].t + 1000;
      const res = await request(c.app)
        .post('/transport/rides/points')
        .send({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: batch.map((f) => ({ t: f.t, lat: f.lat, lng: f.lng, acc: f.accuracy })) });
      if (res.status === 500) {
        failed = true;
        break;
      }
      expect(res.status).toBe(200);
    }
    return failed;
  };

  it('упав запис точок: поїздка лишається захопленою, сторож доробляє — точки, `ended`, сирі точки геть', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    c.hooks.failPositions = 1;
    expect(await untilEnd(w, c, ride, t.fixes)).toBe(true);
    const row = w.rows()[0];
    expect(row).toMatchObject({ status: 'finalizing', phase: 'ended', endReason: 'alighted', stopsCounted: 6 });
    const trackLength = (row.track as unknown[]).length;
    expect(trackLength).toBeGreaterThan(10);
    expect(w.positions()).toHaveLength(0);
    expect(w.fixes().length).toBeGreaterThan(50);
    // браузер повторює пакет — бачить підсумок; нічого не пишеться вдруге
    const retry = await send(w, c, ride, t.fixes.slice(-5), { at: w.clock + 5000 });
    expect(retry).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(w.positions()).toHaveLength(0);

    // сторож іншого контейнера: одразу не чіпає (може, перший ще доробляє), за дві хвилини — доробляє
    const other = await w.container();
    w.clock += 60_000;
    expect(await other.rides.watch(new Date(w.clock))).toMatchObject({ finished: 0 });
    w.clock += 90_000;
    expect(await other.rides.watch(new Date(w.clock))).toMatchObject({ finished: 1 });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(Array.isArray(w.rows()[0].track)).toBe(false);
    expect(w.positions().length).toBe(trackLength);
    expect(w.fixes()).toHaveLength(0);
    // наступний обхід уже нічого не робить
    expect(await other.rides.watch(new Date(w.clock + MIN))).toEqual({ recomputed: 0, ended: 0, finished: 0, purgedFixes: 0, expiredPositions: 0, failed: 0 });
  });

  it('точки записано, а `ended` — ні: повтор не дублює точок', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    c.hooks.failEnded = 1;
    expect(await untilEnd(w, c, ride, t.fixes)).toBe(true);
    expect(w.rows()[0].status).toBe('finalizing');
    const written = w.positions().length;
    expect(written).toBeGreaterThan(10);
    expect(w.fixes().length).toBeGreaterThan(50);
    w.clock += 3 * MIN;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ finished: 1 });
    expect(w.rows()[0].status).toBe('ended');
    expect(w.positions()).toHaveLength(written);
    expect(w.fixes()).toHaveLength(0);
  });
});

describe('сторож', () => {
  it('телефон без мережі: сторож чекає `silentSec + lateBatchSec`; накопичені точки приходять кількома пакетами — поїздку дораховано', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    const lastFixAt = batches[k - 1][batches[k - 1].length - 1].t;
    // мережі немає до кінця поїздки й ще дві хвилини; точки копляться в телефоні
    w.clock = t.sim.t + 2 * MIN;
    expect(w.clock - lastFixAt).toBeGreaterThan(7 * MIN);
    expect(w.clock - lastFixAt).toBeLessThan(15 * MIN);
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ recomputed: 0, ended: 0 });
    expect(w.rows()[0].status).toBe('active');
    // мережа повернулась: пакети по 40 точок, найстарший — першим. Його остання точка давніша за `silentSec`,
    // але телефон на звʼязку, тож це не тиша
    const buffered = t.fixes.filter((f) => f.t > lastFixAt);
    const views: RideView[] = [];
    for (let i = 0; i < buffered.length; i += 40) views.push(await send(w, c, ride, buffered.slice(i, i + 40), { at: w.clock + 300 }));
    expect(w.clock - buffered[39].t).toBeGreaterThan(5 * MIN);
    expect(views.length).toBeGreaterThan(2);
    expect(views[0]).toMatchObject({ status: 'active', phase: 'riding' });
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(countedStops(w.rows()[0])).toEqual(STOPS);
  });

  it('сторінка жива, а точок немає: порожні пакети не тримають поїздку — за `silentSec` вона завершується', async () => {
    const w = world();
    const c = await w.container();
    const startedAt = w.clock;
    const ride = await start(c);
    const ping = async () => (await request(c.app).post('/transport/rides/points').send({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: [] }).expect(200)).body.ride as RideView;
    w.clock = startedAt + 2 * MIN;
    expect(await ping()).toMatchObject({ status: 'active', phase: 'waiting' });
    w.clock = startedAt + 6 * MIN;
    expect(await ping()).toMatchObject({ status: 'ended', endReason: 'silent', stopsCounted: 0 });
    expect((w.rows()[0].endedAt as Date).getTime()).toBe(startedAt);
  });

  it('…а якщо пакет так і не прийшов — сторож завершує сам', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 3) view = await send(w, c, ride, batches[k++]);
    const lastBatchAt = w.clock;
    w.clock = lastBatchAt + 14 * MIN;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ recomputed: 0 });
    w.clock = lastBatchAt + 15 * MIN + 1000;
    expect(await c.rides.watch(new Date(w.clock))).toEqual({ recomputed: 1, ended: 1, finished: 0, purgedFixes: 0, expiredPositions: 0, failed: 0 });
    const row = w.rows()[0];
    expect(row).toMatchObject({ status: 'ended', endReason: 'silent', stopsCounted: 3 });
    expect((row.endedAt as Date).getTime()).toBeLessThan(lastBatchAt);
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions().length).toBeGreaterThan(5);
    void ride;
  });

  it('натиснув і не сів: пів години на зупинці — `no_boarding`; жодного пакета — `silent` від сторожа; нічого не збережено', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    const sim = new RideSim(t.plan, { start: t.startAt, seed: 5 });
    sim.at('there', 'st_0043').wait(1900);
    w.clock = t.startAt;
    const views = await drive(w, c, await start(c), sim.fixes());
    const ended = views.findIndex((v) => v.status === 'ended');
    expect(views[ended]).toMatchObject({ endReason: 'no_boarding', stopsCounted: 0, board: null });
    expect(views.slice(0, ended).every((v) => v.phase === 'waiting')).toBe(true);
    const row = w.rows()[0];
    expect((row.finalizingAt as Date).getTime() - t.startAt).toBeGreaterThanOrEqual(30 * MIN);
    expect((row.finalizingAt as Date).getTime() - t.startAt).toBeLessThan(31 * MIN);
    expect(w.positions()).toHaveLength(0);
    expect(w.fixes()).toHaveLength(0);

    const idle = world();
    const c2 = await idle.container();
    const startedAt = idle.clock;
    await start(c2);
    idle.clock = startedAt + 14 * MIN;
    expect(await c2.rides.watch(new Date(idle.clock))).toMatchObject({ recomputed: 0 });
    expect(idle.rows()[0]).toMatchObject({ status: 'active', phase: 'waiting' });
    idle.clock = startedAt + 15 * MIN;
    expect(await c2.rides.watch(new Date(idle.clock))).toMatchObject({ recomputed: 1, ended: 1 });
    expect(idle.rows()[0]).toMatchObject({ status: 'ended', endReason: 'silent', stopsCounted: 0 });
    expect((idle.rows()[0].endedAt as Date).getTime()).toBe(startedAt);
    expect(idle.positions()).toHaveLength(0);
  });

  it('задовга поїздка (`session.maxRideSec`) — `expired`, і пакет, і сторож', async () => {
    const w = world({ session: { maxRideSec: 600 } });
    const c = await w.container();
    const t = trip();
    // натиснув за три хвилини до приходу на зупинку: десята хвилина поїздки припадає на середину дороги
    w.clock = t.startAt - 3 * MIN;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    const ended = views.find((v) => v.status === 'ended');
    expect(ended).toMatchObject({ endReason: 'expired' });
    const row = w.rows()[0];
    const lasted = (row.endedAt as Date).getTime() - (row.startedAt as Date).getTime();
    expect(lasted).toBeGreaterThanOrEqual(600_000);
    expect(lasted).toBeLessThan(620_000);
    expect(row.stopsCounted).toBeGreaterThan(0);
    expect(row.stopsCounted).toBeLessThan(6);
    expect(w.positions().length).toBeGreaterThan(3);

    const idle = world({ session: { maxRideSec: 600 } });
    const c2 = await idle.container();
    const startedAt = idle.clock;
    await start(c2);
    idle.clock = startedAt + 11 * MIN;
    expect(await c2.rides.watch(new Date(idle.clock))).toMatchObject({ recomputed: 1, ended: 1 });
    expect(idle.rows()[0]).toMatchObject({ status: 'ended', endReason: 'expired' });
  });

  it('дві активні поїздки однієї людини (гонка стартів) — лишається новіша', async () => {
    const w = world();
    const c = await w.container();
    const one = await start(c);
    // другий рядок зʼявився повз `start` — як у гонці двох стартів з різних вкладок
    w.store.tables.transportRide.push({ ...w.rows()[0], id: one.rideId + 1, clientId: 'tab-two-browser-1', clientRideId: 'ride-0002-bbbb', secret: 'b'.repeat(32) });
    w.clock += MIN;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ recomputed: 1, ended: 1 });
    expect(w.rows().map((r) => [r.id, r.status, r.endReason])).toEqual([
      [one.rideId, 'ended', 'replaced'],
      [one.rideId + 1, 'active', null],
    ]);
  });

  it('сирі точки без живої поїздки прибираються; старі точки пасажирів видаляються, точки фіду — ні', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await drive(w, c, ride, t.fixes);
    const kept = w.positions().length;
    // пакет дописався вже після завершення (гонка) — і точка поїздки, якої немає
    const raw = (rideId: number, at: number) => ({ cityCode: 'Malyn', id: 9000 + rideId + at, rideId, deviceAt: new Date(w.clock + at), lat: 50.77, lng: 29.24, accuracy: 5, sentAt: null, receivedAt: new Date(w.clock) });
    w.store.tables.transportRideFix.push(raw(ride.rideId, 1), raw(ride.rideId, 2), raw(777, 3));
    w.store.tables.transportVehiclePosition.push({ cityCode: 'Malyn', id: 5001, vehicleId: 'tracker-1', plate: 'АМ 0001', routeNo: '11', at: new Date(t.startAt), lat: 50.77, lng: 29.24, speed: 20, satellites: 9, source: 'feed', rideId: null, accuracy: null });
    w.clock += MIN;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ purgedFixes: 3, expiredPositions: 0 });
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions()).toHaveLength(kept + 1);
    // за 31 добу точки пасажира зникають, точка трекера лишається (її чистить цикл фіду)
    w.clock += 31 * 86_400_000;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ expiredPositions: kept });
    expect(w.positions().map((p) => p.vehicleId)).toEqual(['tracker-1']);
    // підсумок поїздки лишається
    expect(w.rows()[0]).toMatchObject({ status: 'ended', stopsCounted: 6 });
  });
});

describe('адмінка', () => {
  it('список і одна поїздка: лише адмін; активна — трек із сирих точок, завершена — з точок у базі', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await request(c.app).get('/admin/transport/rides').expect(401);
    await request(c.app).get(`/admin/transport/rides/${ride.rideId}`).expect(401);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);

    const live = (await request(c.app).get(`/admin/transport/rides/${ride.rideId}`).set(auth).expect(200)).body;
    expect(live.ride).toMatchObject({ id: ride.rideId, status: 'active', phase: 'riding', routeNo: '11/1', personId: TESTER.personId, stopsCounted: 2, fromStopId: 'st_0043', boardStopId: 'st_0043' });
    expect(live.ride.legs[0]).toMatchObject({ key: 'there', binding: 'confident', tripId: '11-07', stops: 2 });
    expect(live.track.length).toBeGreaterThan(3);
    expect(live.plan.routeId).toBe('11');
    expect(JSON.stringify(live)).not.toContain(ride.secret);
    expect(w.positions()).toHaveLength(0);

    for (; k < batches.length; k++) await send(w, c, ride, batches[k]);
    const list = (await request(c.app).get('/admin/transport/rides').set(auth).expect(200)).body;
    expect(list.cityCode).toBe('Malyn');
    expect(list.rides).toHaveLength(1);
    expect(list.rides[0]).toMatchObject({ id: ride.rideId, status: 'ended', endReason: 'alighted', stopsCounted: 6, fromStopId: 'st_0043', toStopId: 'st_0024' });
    expect(JSON.stringify(list)).not.toContain(ride.secret);
    expect(list.rides[0].plan).toBeUndefined();
    expect((await request(c.app).get('/admin/transport/rides?status=active').set(auth).expect(200)).body.rides).toHaveLength(0);
    expect((await request(c.app).get('/admin/transport/rides?city=Korosten').set(auth).expect(200)).body.rides).toHaveLength(0);
    await request(c.app).get('/admin/transport/rides?status=done').set(auth).expect(400);
    await request(c.app).get('/admin/transport/rides?limit=0').set(auth).expect(400);
    await request(c.app).get('/admin/transport/rides?city=Atlantis').set(auth).expect(404);

    const done = (await request(c.app).get(`/admin/transport/rides/${ride.rideId}`).set(auth).expect(200)).body;
    expect(done.track).toHaveLength(w.positions().length);
    expect(done.track[0]).toMatchObject({ accuracy: 8 });
    expect(done.summary.stopsCounted).toBe(6);
    await request(c.app).get(`/admin/transport/rides/${ride.rideId}?city=Korosten`).set(auth).expect(404);
    await request(c.app).get('/admin/transport/rides/999').set(auth).expect(404);
  });

  it('налаштування: читання, запис, скидання; ключ, якого розбір не прийняв би, — 400 зі списком', async () => {
    const w = world();
    const c = await w.container();
    await request(c.app).get('/admin/transport/rides/settings').expect(401);
    await request(c.app).put('/admin/transport/rides/settings').send({ value: {} }).expect(401);
    const got = (await request(c.app).get('/admin/transport/rides/settings').set(auth).expect(200)).body;
    expect(got.value).toEqual({ enabled: true, testers: [TESTER.phone], session: { alightHoldSec: 0 } });
    expect(got.config).toMatchObject({ enabled: true, access: 'testers', cities: ['Malyn'], testers: [TESTER.phone] });
    expect(got.defaults).toMatchObject({ enabled: false, testers: [] });

    const bad = await request(c.app).put('/admin/transport/rides/settings').set(auth).send({ value: { enabled: 'так', match: { silentSec: 5, magic: 1 }, surprise: true } }).expect(400);
    expect(bad.body.rejected).toEqual(['enabled', 'match.silentSec', 'match.magic', 'surprise']);
    // місто, якого немає серед міст із транспортом, вимкнуло б поїздки мовчки; дробова кількість точок зламала б запит до бази
    const quiet = await request(c.app).put('/admin/transport/rides/settings').set(auth).send({ value: { enabled: true, cities: ['Kyiv'], session: { maxFixes: 2500.5 } } }).expect(400);
    expect(quiet.body.rejected).toEqual(['cities', 'session.maxFixes']);
    await request(c.app).put('/admin/transport/rides/settings').set(auth).send({}).expect(400);
    expect((await request(c.app).get('/admin/transport/rides/settings').set(auth).expect(200)).body.value).toEqual(got.value);

    const saved = (await request(c.app).put('/admin/transport/rides/settings').set(auth).send({ value: { enabled: true, access: 'phone', match: { silentSec: 240 } } }).expect(200)).body;
    expect(saved.config).toMatchObject({ enabled: true, access: 'phone', testers: [] });
    expect(saved.config.match.silentSec).toBe(240);
    // інший контейнер бачить зміну (кеш у тесті вимкнено)
    const other = await w.container();
    expect((await request(other.app).get(`/transport/rides/config?clientId=${OTHER.clientId}`).expect(200)).body).toMatchObject({ allowed: true });

    const reset = (await request(c.app).put('/admin/transport/rides/settings').set(auth).send({ value: null }).expect(200)).body;
    expect(reset.value).toEqual({});
    expect(reset.config.enabled).toBe(false);
    expect((await request(c.app).get(`/transport/rides/config?clientId=${TESTER.clientId}`).expect(200)).body).toMatchObject({ enabled: false, reason: 'off' });
  });
});

describe('накопичені без мережі пакети не по порядку', () => {
  const ping = async (w: World, c: Container, ride: Started) =>
    (await request(c.app).post('/transport/rides/points').send({ rideId: ride.rideId, secret: ride.secret, sentAt: w.clock, fixes: [] }).expect(200)).body.ride as RideView;

  /** Хвилина на звʼязку, далі без мережі: 9 хв на зупинці, уся поїздка й дорога від зупинки. Накопичене — два пакети */
  async function offline(w: World, c: Container) {
    const plan = planOf('11', '2026-12-08 08:00');
    const busAt = scheduledAt(plan, '11-07', 'st_0043');
    const sim = new RideSim(plan, { start: busAt - 10 * MIN, seed: 1, everySec: 3 });
    sim.at('there', 'st_0043').wait(600).ride('st_0024').wait(20).walkAway(150, 90);
    const fixes = sim.fixes();
    w.clock = busAt - 10 * MIN;
    const ride = await start(c);
    for (const batch of batchesOf(fixes.filter((f) => f.t < busAt - 9 * MIN))) await send(w, c, ride, batch);
    const buffered = fixes.filter((f) => f.t >= busAt - 9 * MIN);
    expect(buffered.length).toBeGreaterThan(240);
    expect(buffered.length).toBeLessThanOrEqual(480);
    w.clock = sim.t + 5000;
    return { ride, older: buffered.slice(0, 240), newer: buffered.slice(240) };
  }

  it('новіший пакет прийшов першим: дірка в треку — ще не кінець; старший її закриває, і поїздку дораховано', async () => {
    const w = world();
    const c = await w.container();
    const { ride, older, newer } = await offline(w, c);
    const at = w.clock;
    expect(await send(w, c, ride, newer, { at: at + 400 })).toMatchObject({ status: 'active', stopsCounted: 0 });
    expect(w.rows()[0]).toMatchObject({ status: 'active', fixCount: w.fixes().length });
    expect(w.positions()).toHaveLength(0);
    expect(await send(w, c, ride, older, { at: at + 800 })).toMatchObject({ status: 'ended', endReason: 'alighted', stopsCounted: 6 });
    expect(countedStops(w.rows()[0])).toEqual(STOPS);
    expect(w.fixes()).toHaveLength(0);
  });

  it('старший пакет так і не прийшов: за `HOLE_GRACE_MS` поїздка завершується на дірці (`silent`)', async () => {
    const w = world();
    const c = await w.container();
    const { ride, newer } = await offline(w, c);
    const at = w.clock;
    await send(w, c, ride, newer, { at });
    w.clock = at + HOLE_GRACE_MS - 1000;
    expect(await ping(w, c, ride)).toMatchObject({ status: 'active' });
    w.clock = at + HOLE_GRACE_MS;
    expect(await ping(w, c, ride)).toMatchObject({ status: 'ended', endReason: 'silent', stopsCounted: 0 });
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions()).toHaveLength(0);
  });

  it('пакет із самих повторів поїздку не тримає: `silentSec` без нової точки — тиша', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    const last = batches[k - 1];
    const lastFixAt = last[last.length - 1].t;
    // GPS замовк, а сторінка шле той самий пакет далі
    expect(await send(w, c, ride, last, { at: lastFixAt + 2 * MIN })).toMatchObject({ status: 'active', phase: 'riding' });
    expect(await send(w, c, ride, last, { at: lastFixAt + 6 * MIN })).toMatchObject({ status: 'ended', endReason: 'silent', stopsCounted: view!.stopsCounted });
  });

  it('…а повтор накопиченого пакета, перша спроба якого дійшла до сервера, — ще не тиша', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    const lastFixAt = batches[k - 1][batches[k - 1].length - 1].t;
    w.clock = t.sim.t + 2 * MIN;
    const oldest = t.fixes.filter((f) => f.t > lastFixAt).slice(0, 40);
    expect(w.clock - oldest[39].t).toBeGreaterThan(5 * MIN);
    expect(await send(w, c, ride, oldest, { at: w.clock + 300 })).toMatchObject({ status: 'active', phase: 'riding' });
    const fixCount = w.fixes().length;
    // відповідь на першу спробу загубилась — сторінка шле той самий пакет удруге
    expect(await send(w, c, ride, oldest, { at: w.clock + 5000 })).toMatchObject({ status: 'active', phase: 'riding' });
    expect(w.fixes()).toHaveLength(fixCount);
  });
});

describe('поїздка, яку розбір не читає', () => {
  it('план іншої версії (поїздку почали до деплою): пакет не падає, поїздка завершується як `expired` з уже зарахованим', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    const row = w.rows()[0];
    row.plan = { ...(row.plan as StoreRow), v: 0 };
    // адмінка таку поїздку відкриває, просто без треку
    const detail = (await request(c.app).get(`/admin/transport/rides/${ride.rideId}`).set(auth).expect(200)).body;
    expect(detail.track).toEqual([]);
    const after = await send(w, c, ride, batches[k]);
    expect(after).toMatchObject({ status: 'ended', endReason: 'expired', stopsCounted: view!.stopsCounted });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'expired' });
    expect(Array.isArray(w.rows()[0].track)).toBe(false);
    expect(w.rows()[0].rawPurgedAt).not.toBeNull();
    expect(w.fixes()).toHaveLength(0);
    expect(w.positions()).toHaveLength(0);
    // «Завершити» й наступний пакет отримують той самий підсумок
    const again = await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret }).expect(200);
    expect(again.body.ride).toMatchObject({ status: 'ended', endReason: 'expired' });
  });

  it('зіпсований план у поїздки, що мовчить: сторож завершує її й не падає', async () => {
    const w = world();
    const c = await w.container();
    await start(c);
    w.rows()[0].plan = {};
    w.clock += 16 * MIN;
    expect(await c.rides.watch(new Date(w.clock))).toEqual({ recomputed: 1, ended: 1, finished: 0, purgedFixes: 0, expiredPositions: 0, failed: 0 });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'expired', stopsCounted: 0 });
  });
});

describe('сторож: збій на одній поїздці', () => {
  it('решту поїздок завершено, сирі точки прибрано; поїздку, що впала, доробляє наступний обхід', async () => {
    const w = world({ access: 'phone' });
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const first = await start(c, { clientId: OTHER.clientId, clientRideId: 'ride-0002-bbbb' });
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, first, batches[k++]);
    const second = await start(c);
    expect(w.rows().map((r) => r.status)).toEqual(['active', 'active']);
    // слід пакета, що дописався після завершення якоїсь давньої поїздки
    w.store.tables.transportRideFix.push({ cityCode: 'Malyn', id: 9999, rideId: 777, deviceAt: new Date(w.clock), lat: 50.77, lng: 29.24, accuracy: 5, sentAt: null, receivedAt: new Date(w.clock) });
    w.clock += 16 * MIN;
    // запис точок першої поїздки падає — вона найстарша, тож сторож бере її першою
    c.hooks.failPositions = 1;
    expect(await c.rides.watch(new Date(w.clock))).toEqual({ recomputed: 1, ended: 1, finished: 0, purgedFixes: 1, expiredPositions: 0, failed: 1 });
    const [a, b] = w.rows();
    expect(a).toMatchObject({ id: first.rideId, status: 'finalizing', endReason: 'silent' });
    expect(b).toMatchObject({ id: second.rideId, status: 'ended', endReason: 'silent' });
    expect(w.fixes().some((f) => f.rideId === 777)).toBe(false);
    // завершення ще не дороблено: серед точок автобусів треку немає, адмінка показує заморожений із рядка
    expect(w.positions()).toHaveLength(0);
    const detail = (await request(c.app).get(`/admin/transport/rides/${first.rideId}`).set(auth).expect(200)).body;
    expect(detail.ride.status).toBe('finalizing');
    expect(detail.track.length).toBeGreaterThan(5);
    expect(detail.track[0]).toMatchObject({ at: expect.any(String), lat: expect.any(Number), lng: expect.any(Number), speed: expect.any(Number) });
    w.clock += 3 * MIN;
    expect(await c.rides.watch(new Date(w.clock))).toMatchObject({ finished: 1, failed: 0 });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'silent' });
    expect(Array.isArray(w.rows()[0].track)).toBe(false);
    expect(w.positions()).toHaveLength(detail.track.length);
    expect(w.fixes()).toHaveLength(0);
  });

  it('«Завершити» записано, а перерахунок упав: сторож доробляє, не чекаючи тиші', async () => {
    const w = world();
    const c = await w.container();
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const batches = batchesOf(t.fixes);
    let k = 0;
    let view: RideView | null = null;
    while ((view?.stopsCounted ?? 0) < 2) view = await send(w, c, ride, batches[k++]);
    w.clock += 5000;
    c.hooks.beforeRideWrite = async () => {
      throw new Error('db down (state)');
    };
    await request(c.app).post('/transport/rides/end').send({ rideId: ride.rideId, secret: ride.secret, pressedAt: w.clock, sentAt: w.clock }).expect(500);
    expect(w.rows()[0].status).toBe('active');
    expect(w.rows()[0].endRequestedAt).not.toBeNull();
    // сторінку закрито, повтору не буде; до «тиші» ще чверть години
    w.clock += MIN;
    expect(await c.rides.watch(new Date(w.clock))).toEqual({ recomputed: 1, ended: 1, finished: 0, purgedFixes: 0, expiredPositions: 0, failed: 0 });
    expect(w.rows()[0]).toMatchObject({ status: 'ended', endReason: 'user', stopsCounted: view!.stopsCounted });
    expect(w.fixes()).toHaveLength(0);
  });
});

describe('ліміт стартів', () => {
  it('повтор того самого старту ліміту не витрачає; нових стартів з браузера — не більше 30 на добу', async () => {
    const w = world();
    const c = await w.container();
    const body = (clientRideId: string) => ({ clientId: TESTER.clientId, clientRideId, routeId: '11', tripId: '11-07', stopId: 'st_0043', ...CONSENT });
    const first = await request(c.app).post('/transport/rides').send(body('ride-0001-aaaa')).expect(201);
    // сторінка після перезавантаження повертає свою поїздку тим самим запитом — хоч сорок разів
    for (let i = 0; i < 40; i++) {
      const again = await request(c.app).post('/transport/rides').send(body('ride-0001-aaaa')).expect(200);
      expect(again.body).toMatchObject({ secret: first.body.secret, ride: { rideId: first.body.ride.rideId } });
    }
    for (let i = 2; i <= 30; i++) await request(c.app).post('/transport/rides').send(body(`ride-${String(i).padStart(4, '0')}-next`)).expect(201);
    await request(c.app).post('/transport/rides').send(body('ride-0031-next')).expect(429);
    expect(w.rows()).toHaveLength(30);
    // а свою поїздку людина повертає й після цього
    const last = await request(c.app).post('/transport/rides').send(body('ride-0030-next')).expect(200);
    expect(last.body.ride).toMatchObject({ status: 'active' });
  });
});

describe('бали (фаза 4)', () => {
  const sha = (v: string) => createHash('sha256').update(v).digest('hex');
  /** Meta й адмін-чат — у масиви; подія в Meta йде без очікування, тож тест чекає мить */
  function sinks() {
    const meta: MetaEvent[] = [];
    const alerts: string[] = [];
    return {
      meta,
      alerts,
      deps: {
        metaSend: async (events: MetaEvent[]) => {
          meta.push(...events);
          return { sent: events.length };
        },
        notifyAdmin: async (html: string) => {
          alerts.push(html);
          return true;
        },
      },
      settle: () => new Promise((r) => setTimeout(r, 20)),
    };
  }

  it('поїздка людини з номером: бали й баланс у відповіді, подія в історії людини, `RideCompleted` у Meta один раз', async () => {
    const w = world();
    const io = sinks();
    const c = await w.container(io.deps);
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    const last = views[views.length - 1];
    expect(last).toMatchObject({ status: 'ended', stopsCounted: 6, reward: { status: 'credited', points: 2, balance: 2, payoutPoints: 10, payoutUah: 100, payout: null } });
    // поки поїздка триває — нагороди у відповіді немає
    expect(views[0].reward).toBeNull();

    expect(w.store.tables.transportRideReward).toEqual([
      expect.objectContaining({ cityCode: 'Malyn', rideId: ride.rideId, personId: TESTER.personId, day: '2026-12-08', slot: 1, status: 'credited', points: 2, stops: 6, tripKey: '2026-12-08|11-07' }),
    ]);
    const events = w.store.tables.peopleEvent;
    expect(events).toEqual([
      expect.objectContaining({
        source: 'web',
        kind: 'ride',
        externalEventId: `ride:Malyn:${ride.rideId}`,
        cityCode: 'Malyn',
        placeType: 'stop',
        placeId: 'st_0043',
        detail: { route: '11/1', stops: 6, end: 'alighted', points: 2, reward: 'credited' },
      }),
    ]);
    // подія в людини того самого браузера
    expect(events[0].visitorId).toBe(1);

    await io.settle();
    expect(io.meta).toHaveLength(1);
    expect(io.meta[0]).toMatchObject({ event_name: 'RideCompleted', event_id: `ride:Malyn:${ride.rideId}`, action_source: 'other', custom_data: {} });
    expect(io.meta[0].user_data.ph).toEqual([sha(TESTER.phone)]);
    expect(io.meta[0].user_data.external_id).toEqual([sha(TESTER.clientId)]);
    // ні маршруту, ні зупинок, ні id браузера
    expect(JSON.stringify(io.meta)).not.toMatch(/st_00|11\/1|tester-browser|"lat"/);
    expect(io.alerts).toEqual([]);

    // сторож чи повтор завершення нічого не задвоюють
    await c.rides.finishFinalizing('Malyn', ride.rideId, new Date(w.clock));
    await io.settle();
    expect(w.store.tables.transportRideReward).toHaveLength(1);
    expect(w.store.tables.peopleEvent).toHaveLength(1);
    expect(io.meta).toHaveLength(1);

    // повтор старту тієї самої поїздки (сторінка після перезавантаження) теж бачить нагороду
    expect((await start(c)).ride.reward).toMatchObject({ status: 'credited', balance: 2 });
    const cfg = (await request(c.app).get(`/transport/rides/config?clientId=${TESTER.clientId}`).expect(200)).body;
    expect(cfg).toMatchObject({ allowed: true, points: { balance: 2, todayCredited: 1 }, reward: { dailyLimit: 2, payoutPoints: 10, payoutUah: 100, tiers: [{ minStops: 3, points: 1 }, { minStops: 6, points: 2 }] } });
  });

  it('людина видалила дані, поки поїздку завершували: ні балів, ні події в історії, ні Meta', async () => {
    const w = world();
    const io = sinks();
    const c = await w.container(io.deps);
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    // так поїздку лишає person-erase.ts detachPersonRides
    Object.assign(w.rows()[0], { personId: null, clientId: ERASED_RIDE_CLIENT });
    const views = await drive(w, c, ride, t.fixes);
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', reward: null });
    expect(w.store.tables.transportRideReward).toEqual([]);
    expect(w.store.tables.peopleEvent ?? []).toEqual([]);
    await io.settle();
    expect(io.meta).toEqual([]);
  });

  it('власник з адмін-токеном без номера: поїздка без балів, але в історії браузера є', async () => {
    const w = world();
    const io = sinks();
    const c = await w.container(io.deps);
    const t = trip();
    w.clock = t.startAt;
    const res = await request(c.app).post('/transport/rides').set(auth).send({ clientId: NOBODY, clientRideId: 'ride-0009-owner', routeId: '11', tripId: '11-07', stopId: 'st_0043', ...CONSENT }).expect(201);
    const views = await drive(w, c, { rideId: res.body.ride.rideId, secret: res.body.secret, ride: res.body.ride }, t.fixes);
    expect(views[views.length - 1]).toMatchObject({ status: 'ended', stopsCounted: 6, reward: null });
    expect(w.store.tables.transportRideReward).toEqual([]);
    expect(w.store.tables.peopleEvent).toEqual([expect.objectContaining({ kind: 'ride', visitorId: 3, detail: { route: '11/1', stops: 6, end: 'alighted' } })]);
    await io.settle();
    expect(io.meta).toEqual([]);
  });

  it('поріг виплати: повідомлення власникові один раз; адмінка показує й позначає «Виплачено»', async () => {
    const w = world({ reward: { payoutPoints: 2, payoutUah: 50 } });
    const io = sinks();
    const c = await w.container(io.deps);
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    const views = await drive(w, c, ride, t.fixes);
    expect(views[views.length - 1].reward).toMatchObject({ status: 'credited', points: 2, balance: 0, payoutPoints: 2, payoutUah: 50, payout: { points: 2, uah: 50, status: 'due' } });
    await io.settle();
    expect(io.alerts).toHaveLength(1);
    expect(io.alerts[0]).toContain('2 балів — поповнити 50 ₴');
    expect(io.alerts[0]).toContain('+380 67 111 22 33');

    await request(c.app).get('/admin/transport/rides/rewards').expect(401);
    const view = (await request(c.app).get('/admin/transport/rides/rewards').set(auth).expect(200)).body;
    expect(view).toMatchObject({ cityCode: 'Malyn', budget: { used: 2, limit: 300 }, people: [{ personId: TESTER.personId, phone: TESTER.phone, balance: 0, due: 2, credited: 1 }] });
    const payout = view.payouts[0];
    expect(payout).toMatchObject({ status: 'due', points: 2, uah: 50, seq: 1, phone: TESTER.phone });
    await request(c.app).post(`/admin/transport/rides/payouts/${payout.id}`).set(auth).send({ action: 'later' }).expect(400);
    await request(c.app).post(`/admin/transport/rides/payouts/${payout.id}`).send({ action: 'paid' }).expect(401);
    const paid = (await request(c.app).post(`/admin/transport/rides/payouts/${payout.id}`).set(auth).send({ action: 'paid', note: 'Київстар' }).expect(200)).body;
    expect(paid.payout).toMatchObject({ status: 'paid', note: 'Київстар' });
    await request(c.app).post(`/admin/transport/rides/payouts/${payout.id}`).set(auth).send({ action: 'paid' }).expect(409);
    // список поїздок адмінки знає, що поїздка дала
    const list = (await request(c.app).get('/admin/transport/rides').set(auth).expect(200)).body;
    expect(list.rides[0].reward).toEqual({ status: 'credited', points: 2, voidReason: null });
  });

  it('анулювати бали поїздки й повернути; відключений номер: старт — 403 `blocked`, поїздка, що вже йшла, балів не дає', async () => {
    const w = world();
    const io = sinks();
    const c = await w.container(io.deps);
    const t = trip();
    w.clock = t.startAt;
    const ride = await start(c);
    await drive(w, c, ride, t.fixes);
    await request(c.app).post(`/admin/transport/rides/${ride.rideId}/reward`).set(auth).send({ action: 'void', reason: 'їхав машиною' }).expect(200);
    expect(w.store.tables.transportRideReward[0]).toMatchObject({ status: 'void', voidReason: 'їхав машиною' });
    await request(c.app).post(`/admin/transport/rides/${ride.rideId}/reward`).set(auth).send({ action: 'void' }).expect(409);
    expect((await request(c.app).get(`/transport/rides/config?clientId=${TESTER.clientId}`).expect(200)).body.points).toEqual({ balance: 0, todayCredited: 0 });
    await request(c.app).post(`/admin/transport/rides/${ride.rideId}/reward`).set(auth).send({ action: 'restore' }).expect(200);
    expect(w.store.tables.transportRideReward[0]).toMatchObject({ status: 'credited', voidReason: null });

    // друга поїздка: номер відключили, поки вона йшла
    const t2 = trip(2);
    const shift = t2.startAt + 3 * 3600_000 - t2.startAt;
    w.clock = t.startAt + shift;
    const second = await start(c, { clientRideId: 'ride-0002-bbbb' });
    await request(c.app).put('/admin/transport/rides/settings').set(auth).send({ value: { enabled: true, testers: [TESTER.phone], blocked: [TESTER.phone], session: { alightHoldSec: 0 } } }).expect(200);
    const fixes = t2.fixes.map((f) => ({ ...f, t: f.t + shift }));
    const views = await drive(w, c, second, fixes);
    expect(views[views.length - 1].reward).toMatchObject({ status: 'blocked', points: 2, balance: 2 });
    await io.settle();
    // у Meta — лише перша поїздка
    expect(io.meta).toHaveLength(1);
    const cfg = (await request(c.app).get(`/transport/rides/config?clientId=${TESTER.clientId}`).expect(200)).body;
    expect(cfg).toMatchObject({ allowed: false, reason: 'blocked', points: null });
    const denied = await request(c.app).post('/transport/rides').send({ clientId: TESTER.clientId, clientRideId: 'ride-0003-cccc', routeId: '11', ...CONSENT }).expect(403);
    expect(denied.body.reason).toBe('blocked');
  });
});
