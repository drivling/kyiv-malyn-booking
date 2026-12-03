/**
 * HTTP tests for trip-points + schedule vehicleType / elektrichka booking reject.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { listenLocal, type LocalServer } from './http-test-server';
import type { PrismaClient } from '@prisma/client';
import { createApp } from './create-app';
import type { MetaEvent, MetaSender } from './people/meta-capi';
import { resetTelegramPrismaForTests, setTelegramPrismaForTests } from './telegram';

const TEST_ADMIN_PASSWORD = 'trip-test-admin';

type Point = {
  id: number;
  code: string;
  nameUk: string;
  requiredOnTrip: boolean;
  appearInFromTo: boolean;
  appearInPoputky: boolean;
  hasLocalTransport: boolean;
  quickDirectPointIds: number[];
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

type Sched = {
  id: number;
  route: string;
  departureTime: string;
  maxSeats: number;
  supportPhone: string | null;
  priceUah: number | null;
  tripRouteId: number | null;
  startPointId: number | null;
  endPointId: number | null;
  viaPointIds: number[];
  vehicleType: string;
  boardingPlace: string | null;
  alightingPlace: string | null;
  tripNumber: string | null;
  arrivalTime: string | null;
  durationMinutes: number | null;
  ticketPurchaseUrl: string | null;
  activeWeekdays: number[];
  createdAt: Date;
  updatedAt: Date;
};

type TripRouteRow = {
  id: number;
  slug: string;
  labelUk: string;
  startPointId: number;
  endPointId: number;
  corridorTripRouteId: number | null;
};

function seedPoints(): Point[] {
  const now = new Date();
  return [
    { id: 1, code: 'Kyiv', nameUk: 'Київ', requiredOnTrip: false, appearInFromTo: true, appearInPoputky: true, hasLocalTransport: false, quickDirectPointIds: [], sortOrder: 10, createdAt: now, updatedAt: now },
    { id: 2, code: 'Malyn', nameUk: 'Малин', requiredOnTrip: true, appearInFromTo: true, appearInPoputky: true, hasLocalTransport: true, quickDirectPointIds: [], sortOrder: 20, createdAt: now, updatedAt: now },
    { id: 3, code: 'Irpin', nameUk: 'Ірпінь', requiredOnTrip: false, appearInFromTo: false, appearInPoputky: true, hasLocalTransport: false, quickDirectPointIds: [], sortOrder: 50, createdAt: now, updatedAt: now },
    { id: 4, code: 'Korosten', nameUk: 'Коростень', requiredOnTrip: false, appearInFromTo: true, appearInPoputky: true, hasLocalTransport: false, quickDirectPointIds: [], sortOrder: 40, createdAt: now, updatedAt: now },
  ];
}

function createTripPrismaStub(store: {
  points: Point[];
  schedules: Sched[];
  bookings: any[];
  tripRoutes?: TripRouteRow[];
}): PrismaClient {
  if (!store.tripRoutes) store.tripRoutes = [];
  const withPoints = (s: Sched) => ({
    ...s,
    startPoint: store.points.find((p) => p.id === s.startPointId) ?? null,
    endPoint: store.points.find((p) => p.id === s.endPointId) ?? null,
    tripRoute: store.tripRoutes!.find((t) => t.id === s.tripRouteId) ?? null,
  });

  const stub: any = {
    tripPoint: {
      findMany: async ({ where, orderBy }: any = {}) => {
        let rows = [...store.points];
        if (where?.appearInFromTo != null) rows = rows.filter((p) => p.appearInFromTo === where.appearInFromTo);
        if (where?.appearInPoputky != null) rows = rows.filter((p) => p.appearInPoputky === where.appearInPoputky);
        if (orderBy) rows.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
        return rows;
      },
      create: async ({ data }: any) => {
        const row: Point = {
          id: store.points.length + 1,
          code: data.code,
          nameUk: data.nameUk,
          requiredOnTrip: Boolean(data.requiredOnTrip),
          appearInFromTo: data.appearInFromTo !== false,
          appearInPoputky: Boolean(data.appearInPoputky),
          hasLocalTransport: Boolean(data.hasLocalTransport),
          quickDirectPointIds: Array.isArray(data.quickDirectPointIds) ? data.quickDirectPointIds : [],
          sortOrder: data.sortOrder ?? 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.points.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const i = store.points.findIndex((p) => p.id === where.id);
        if (i < 0) {
          const err: any = new Error('not found');
          err.code = 'P2025';
          throw err;
        }
        store.points[i] = { ...store.points[i], ...data, updatedAt: new Date() };
        return store.points[i];
      },
      delete: async ({ where }: any) => {
        const i = store.points.findIndex((p) => p.id === where.id);
        if (i < 0) {
          const err: any = new Error('not found');
          err.code = 'P2025';
          throw err;
        }
        const [row] = store.points.splice(i, 1);
        return row;
      },
    },
    tripRoute: {
      findUnique: async ({ where }: any) => store.tripRoutes!.find((t) => t.id === where.id || t.slug === where.slug) ?? null,
      findFirst: async ({ where }: any = {}) =>
        store.tripRoutes!.find((t) => {
          if (where?.slug) return t.slug === where.slug;
          return true;
        }) ?? null,
      findMany: async ({ where }: any = {}) => {
        let rows = [...store.tripRoutes!];
        if (where?.corridorTripRouteId === null) rows = rows.filter((t) => t.corridorTripRouteId == null);
        if (where?.corridorTripRouteId?.not != null) rows = rows.filter((t) => t.corridorTripRouteId != null);
        return rows.map((t) => ({ ...t, startPoint: store.points.find((p) => p.id === t.startPointId), endPoint: store.points.find((p) => p.id === t.endPointId), stops: [], corridorRoute: null }));
      },
      create: async ({ data }: any) => {
        const row: TripRouteRow = {
          id: store.tripRoutes!.length + 1,
          slug: data.slug,
          labelUk: data.labelUk,
          startPointId: data.startPointId,
          endPointId: data.endPointId,
          corridorTripRouteId: data.corridorTripRouteId ?? null,
        };
        store.tripRoutes!.push(row);
        return row;
      },
    },
    tripRouteStop: {
      createMany: async () => ({ count: 0 }),
    },
    schedule: {
      findMany: async ({ where }: any = {}) => {
        let rows = store.schedules.map(withPoints);
        if (where?.route) rows = rows.filter((s) => s.route === where.route);
        if (where?.vehicleType) rows = rows.filter((s) => s.vehicleType === where.vehicleType);
        return rows;
      },
      findUnique: async ({ where }: any) => {
        if (where?.route_departureTime) {
          const s = store.schedules.find(
            (x) => x.route === where.route_departureTime.route && x.departureTime === where.route_departureTime.departureTime
          );
          return s ? withPoints(s) : null;
        }
        if (where?.id != null) {
          const s = store.schedules.find((x) => x.id === where.id);
          return s ? withPoints(s) : null;
        }
        return null;
      },
      findFirst: async ({ where }: any = {}) => {
        const s = store.schedules.find((x) => {
          if (where?.supportPhone?.not != null) return x.supportPhone != null;
          return true;
        });
        return s ? withPoints(s) : null;
      },
      create: async ({ data }: any) => {
        const dup = store.schedules.some((s) => s.route === data.route && s.departureTime === data.departureTime);
        if (dup) {
          const err: any = new Error('dup');
          err.code = 'P2002';
          throw err;
        }
        const row: Sched = {
          id: store.schedules.length + 1,
          route: data.route,
          departureTime: data.departureTime,
          maxSeats: data.maxSeats ?? 20,
          supportPhone: data.supportPhone ?? null,
          priceUah: data.priceUah ?? null,
          tripRouteId: data.tripRouteId ?? null,
          startPointId: data.startPointId ?? null,
          endPointId: data.endPointId ?? null,
          viaPointIds: data.viaPointIds ?? [],
          vehicleType: data.vehicleType ?? 'marshrutka',
          boardingPlace: data.boardingPlace ?? null,
          alightingPlace: data.alightingPlace ?? null,
          tripNumber: data.tripNumber ?? null,
          arrivalTime: data.arrivalTime ?? null,
          durationMinutes: data.durationMinutes ?? null,
          ticketPurchaseUrl: data.ticketPurchaseUrl ?? null,
          activeWeekdays: data.activeWeekdays ?? [1, 2, 3, 4, 5, 6, 7],
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.schedules.push(row);
        return withPoints(row);
      },
      update: async ({ where, data }: any) => {
        const i = store.schedules.findIndex((s) => s.id === where.id);
        if (i < 0) {
          const err: any = new Error('not found');
          err.code = 'P2025';
          throw err;
        }
        store.schedules[i] = { ...store.schedules[i], ...data, updatedAt: new Date() };
        return withPoints(store.schedules[i]);
      },
      delete: async ({ where }: any) => {
        const i = store.schedules.findIndex((s) => s.id === where.id);
        if (i < 0) {
          const err: any = new Error('not found');
          err.code = 'P2025';
          throw err;
        }
        const [row] = store.schedules.splice(i, 1);
        return row;
      },
      count: async ({ where }: any = {}) => {
        return store.schedules.filter((s) => {
          if (where?.OR) {
            return where.OR.some((c: any) =>
              (c.startPointId != null && s.startPointId === c.startPointId) ||
              (c.endPointId != null && s.endPointId === c.endPointId)
            );
          }
          return true;
        }).length;
      },
    },
    booking: {
      findMany: async () => store.bookings,
      create: async ({ data }: any) => {
        const row = { id: store.bookings.length + 1, ...data, source: 'schedule', createdAt: new Date() };
        store.bookings.push(row);
        return row;
      },
      updateMany: async () => ({ count: 0 }),
      findFirst: async () => null,
      findUnique: async () => null,
      delete: async () => ({}),
    },
    viberListing: { updateMany: async () => ({ count: 0 }) },
    person: {
      findUnique: async () => null,
      findFirst: async () => null,
      create: async ({ data }: any) => ({ id: 1, ...data }),
      update: async ({ data }: any) => ({ id: 1, ...data }),
    },
  };

  return stub as PrismaClient;
}

async function appWith(store: { points: Point[]; schedules: Sched[]; bookings: any[] }) {
  return listenLocal(createApp({ prisma: createTripPrismaStub(store), adminPassword: TEST_ADMIN_PASSWORD }));
}

async function adminToken(app: LocalServer) {
  const res = await request(app).post('/admin/login').send({ password: TEST_ADMIN_PASSWORD });
  assert.equal(res.status, 200);
  return res.body.token as string;
}

test('GET /trip-points returns catalog', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const res = await request(await appWith(store)).get('/trip-points');
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 4);
});

test('GET /trip-points exposes hasLocalTransport (Malyn only)', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const res = await request(await appWith(store)).get('/trip-points');
  assert.equal(res.status, 200);
  const byCode = new Map(res.body.map((p: any) => [p.code, p.hasLocalTransport]));
  assert.equal(byCode.get('Malyn'), true);
  assert.equal(byCode.get('Korosten'), false);
});

test('PUT /trip-points updates hasLocalTransport, POST defaults it to false', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const app = await appWith(store);
  const token = await adminToken(app);

  const enabled = await request(app)
    .put('/trip-points/4')
    .set('Authorization', token)
    .send({ hasLocalTransport: true });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.body.hasLocalTransport, true);

  const disabled = await request(app)
    .put('/trip-points/2')
    .set('Authorization', token)
    .send({ hasLocalTransport: false });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.hasLocalTransport, false);

  const created = await request(app)
    .post('/trip-points')
    .set('Authorization', token)
    .send({ code: 'Ovruch', nameUk: 'Овруч' });
  assert.equal(created.status, 201);
  assert.equal(created.body.hasLocalTransport, false);
});

test('POST /schedules creates marshrutka with points', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const app = await appWith(store);
  const token = await adminToken(app);
  const res = await request(app)
    .post('/schedules')
    .set('Authorization', token)
    .send({
      startPointId: 1,
      endPointId: 2,
      viaPointIds: [3],
      departureTime: '09:00',
      vehicleType: 'marshrutka',
      boardingPlace: 'м. Ірпінь',
    });
  assert.equal(res.status, 201);
  assert.equal(res.body.route, 'Kyiv-Malyn-Irpin');
  assert.equal(res.body.vehicleType, 'marshrutka');
  assert.equal(res.body.boardingPlace, 'м. Ірпінь');
});

test('POST /schedules elektrichka requires ticket URL', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const app = await appWith(store);
  const token = await adminToken(app);
  const bad = await request(app)
    .post('/schedules')
    .set('Authorization', token)
    .send({
      startPointId: 4,
      endPointId: 2,
      departureTime: '07:10',
      vehicleType: 'elektrichka',
    });
  assert.equal(bad.status, 400);

  const ok = await request(app)
    .post('/schedules')
    .set('Authorization', token)
    .send({
      startPointId: 4,
      endPointId: 2,
      departureTime: '07:10',
      vehicleType: 'elektrichka',
      ticketPurchaseUrl: 'https://tickets.example/buy',
      tripNumber: '6102',
    });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.tripNumber, '6102');
});

test('POST /bookings rejects elektrichka', async () => {
  const now = new Date();
  const store = {
    points: seedPoints(),
    schedules: [
      {
        id: 1,
        route: 'Korosten-Malyn',
        departureTime: '07:10',
        maxSeats: 20,
        supportPhone: null,
        priceUah: null,
        startPointId: 4,
        endPointId: 2,
        viaPointIds: [],
        tripRouteId: 1,
        vehicleType: 'elektrichka',
        boardingPlace: null,
        alightingPlace: null,
        tripNumber: '6102',
        arrivalTime: null,
        durationMinutes: null,
        ticketPurchaseUrl: 'https://tickets.example/buy',
        activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
        createdAt: now,
        updatedAt: now,
      },
    ] as Sched[],
    bookings: [] as any[],
  };
  const res = await request(await appWith(store)).post('/bookings').send({
    route: 'Korosten-Malyn',
    date: '2026-08-12',
    departureTime: '07:10',
    seats: 1,
    name: 'Іван Петренко',
    phone: '+380501112233',
  });
  assert.equal(res.status, 400);
  assert.match(String(res.body.error), /Електричк/i);
});

test('POST /bookings: заблокований номер отримує 403 і бронювання не створюється', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const prisma = createTripPrismaStub(store) as any;
  // Номер заборонено адміном за скаргою
  prisma.person.findUnique = async () => ({ id: 7, phoneBlockedAt: new Date(), blockedAttemptAt: null });

  const app = await listenLocal(createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD }));
  const res = await request(app).post('/bookings').send({
    route: 'Korosten-Malyn',
    date: '2026-08-12',
    departureTime: '07:10',
    seats: 1,
    name: 'Іван Петренко',
    phone: '+380501112233',
  });

  assert.equal(res.status, 403);
  assert.match(String(res.body.error), /заблоковано/i);
  assert.equal(store.bookings.length, 0);
});

test('POST /bookings: незаблокований номер не блокується перевіркою', async () => {
  const store = { points: seedPoints(), schedules: [] as Sched[], bookings: [] as any[] };
  const prisma = createTripPrismaStub(store) as any;
  prisma.person.findUnique = async () => ({ id: 7, phoneBlockedAt: null, blockedAttemptAt: null });

  const app = await listenLocal(createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD }));
  const res = await request(app).post('/bookings').send({
    route: 'Korosten-Malyn',
    date: '2026-08-12',
    departureTime: '07:10',
    seats: 1,
    name: 'Іван Петренко',
    phone: '+380501112233',
  });

  // Рейсу в сторі немає — але відмова вже НЕ про заборону номера
  assert.notEqual(res.status, 403);
});

function busSchedule(id: number, route: string): Sched {
  const now = new Date();
  return {
    id,
    route,
    departureTime: '07:10',
    maxSeats: 20,
    supportPhone: '+380(93)1920008',
    priceUah: 280,
    startPointId: 1,
    endPointId: 2,
    viaPointIds: [],
    tripRouteId: null,
    vehicleType: 'marshrutka',
    boardingPlace: null,
    alightingPlace: null,
    tripNumber: null,
    arrivalTime: null,
    durationMinutes: null,
    ticketPurchaseUrl: null,
    activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
    createdAt: now,
    updatedAt: now,
  };
}

async function postBooking(
  store: { points: Point[]; schedules: Sched[]; bookings: any[] },
  scheduleId: number,
  opts: { metaSend?: MetaSender | null; extra?: Record<string, unknown>; userAgent?: string } = {},
) {
  const prisma = createTripPrismaStub(store) as any;
  prisma.person.upsert = async ({ create }: any) => ({ id: 1, fullName: null, ...create });
  // персону шукає/створює telegram.ts через власний клієнт
  setTelegramPrismaForTests(prisma);
  try {
    const app = createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD, ...(opts.metaSend !== undefined ? { metaSend: opts.metaSend } : {}) });
    const req = request(await listenLocal(app)).post('/bookings');
    if (opts.userAgent) req.set('User-Agent', opts.userAgent).set('Origin', 'https://malin.kiev.ua');
    return await req.send({
      scheduleId,
      date: '2026-08-12',
      seats: 1,
      name: 'Іван Петренко',
      phone: '+380501112233',
      ...opts.extra,
    });
  } finally {
    resetTelegramPrismaForTests();
  }
}

test('POST /bookings: «Зубастик» — заявку збережено, у відповіді phoneOnly і попередження «лише за телефоном»', async () => {
  const store = { points: seedPoints(), schedules: [busSchedule(1, 'Kyiv-Malyn-Irpin')], bookings: [] as any[] };
  const res = await postBooking(store, 1);
  assert.equal(res.status, 201);
  assert.equal(store.bookings.length, 1);
  assert.equal(store.bookings[0].scheduleId, 1);
  assert.equal(res.body.phoneOnly, true);
  assert.match(String(res.body.notice), /Онлайн-бронювання маршруток Київ ↔ Малин поки не працює/);
  assert.match(String(res.body.notice), /093 192 00 08/);
});

test('POST /bookings: інші маршрутки бронюються як раніше, без попередження', async () => {
  const store = { points: seedPoints(), schedules: [busSchedule(1, 'Korosten-Malyn')], bookings: [] as any[] };
  const res = await postBooking(store, 1);
  assert.equal(res.status, 201);
  assert.equal(store.bookings.length, 1);
  assert.equal(res.body.phoneOnly, false);
  assert.equal(res.body.notice, undefined);
});

test('POST /bookings: бронювання з сайту йде в Meta подією Schedule з хешем номера з форми — без імені й самого номера', async () => {
  const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const FBC = 'fb.1.1764750000000.IwAR2abc_DEF-123';
  const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
  const sent: MetaEvent[][] = [];
  let resolve!: () => void;
  const got = new Promise<void>((r) => (resolve = r));
  const metaSend: MetaSender = async (events) => {
    sent.push(events);
    resolve();
    return { sent: events.length };
  };
  const store = { points: seedPoints(), schedules: [busSchedule(1, 'Korosten-Malyn')], bookings: [] as any[] };
  // без id браузера (приватний режим): у Meta йде лише хеш номера
  const res = await postBooking(store, 1, { metaSend, userAgent: UA, extra: { fbc: FBC, fbp: 'сміття' } });
  assert.equal(res.status, 201);
  await got;
  assert.equal(sent.length, 1);
  const [ev] = sent[0]!;
  assert.deepEqual(ev, {
    event_name: 'Schedule',
    event_time: Math.floor(new Date(store.bookings[0].createdAt).getTime() / 1000),
    event_id: `booking:${res.body.id}`,
    action_source: 'website',
    event_source_url: 'https://malin.kiev.ua/',
    user_data: { ph: [sha('380501112233')], client_user_agent: UA, fbc: FBC },
    custom_data: { content_name: 'bus_booking', route: 'Korosten-Malyn', seats: 1 },
  });
  assert.ok(!JSON.stringify(ev).includes('501112233'));
  assert.ok(!JSON.stringify(ev).includes('Петренко'));

  // збій Meta бронювання не стосується
  let failed!: () => void;
  const tried = new Promise<void>((r) => (failed = r));
  const down = await postBooking(store, 1, {
    userAgent: UA,
    metaSend: async () => {
      failed();
      throw new Error('Meta Conversions API 500: down');
    },
  });
  assert.equal(down.status, 201);
  await tried;
  // канал вимкнено — бронювання як раніше, у Meta нічого
  assert.equal((await postBooking(store, 1, { metaSend: null, userAgent: UA })).status, 201);
  assert.equal(store.bookings.length, 3);
  assert.equal(sent.length, 1);
});
