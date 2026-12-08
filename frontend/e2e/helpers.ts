import type { Page, Route } from '@playwright/test';

const API_HOST = /localhost:3000|127\.0\.0\.1:3000/;

/** Ролик-вступ «Доведе» уже бачили — сторінка відкривається одразу (ключ — intro/introState.ts) */
export async function skipDovedeIntro(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('dovede-intro:v2', '2026-11-16T00:00:00.000Z');
    } catch {
      /* ignore */
    }
  });
}

export async function dismissCookieNotice(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('malin_kiev_ua_cookie_notice_v1', '1');
    } catch {
      /* ignore */
    }
  });
}

async function json(route: Route, status: number, body: unknown) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/** Mock backend API the built client calls (default http://localhost:3000). */
export async function mockBackendApi(page: Page) {
  await page.route((url) => API_HOST.test(url.host), async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const path = u.pathname;
    const method = req.method();

    if (method === 'POST' && path === '/admin/login') {
      const body = req.postDataJSON() as { password?: string };
      if (body?.password) {
        return json(route, 200, { success: true, token: 'admin-authenticated' });
      }
      return json(route, 401, { error: 'Невірний пароль' });
    }

    if (method === 'GET' && path === '/admin/check') {
      const auth = req.headers()['authorization'];
      if (auth === 'admin-authenticated') {
        return json(route, 200, { authenticated: true });
      }
      return json(route, 401, { error: 'Unauthorized' });
    }

    if (method === 'GET' && path === '/bookings') {
      return json(route, 200, []);
    }

    if (method === 'POST' && path === '/transport/arrival-reports') {
      const body = req.postDataJSON() as { kind?: string };
      return json(
        route,
        201,
        body?.kind === 'arrived'
          ? { ok: true, counted: true, actualTime: '08:33', delayMin: 3 }
          : { ok: true, counted: true, actualTime: null, delayMin: null }
      );
    }

    // Живе табло: за замовчуванням поправок немає (спеки підміняють своїм page.route)
    if (method === 'GET' && path === '/transport/live') {
      return json(route, 200, { asOf: new Date().toISOString(), trips: [], warnings: [], extra: [] });
    }

    if (method === 'GET' && path === '/transport/dataset') {
      return json(route, 200, {
        // Маршрут №2: Базар → Вокзал → Лікарня (обидва напрямки), сегменти 4 хв і 5 хв.
        // Маршрут №3: Ринок (за ~20 м від Базару) → Лікарня → Парк — для підказки сусідніх зупинок.
        stops: [
          { id: 'st_a', name: 'Базар', lat: 50.77, lng: 29.24 },
          { id: 'st_b', name: 'Вокзал', lat: 50.78, lng: 29.25 },
          { id: 'st_c', name: 'Лікарня', lat: 50.79, lng: 29.26 },
          { id: 'st_d', name: 'Парк', lat: 50.8, lng: 29.27 },
          { id: 'st_e', name: 'Ринок', lat: 50.77015, lng: 29.24012 },
          // Зупинка вузла схеми «Лікарня · Поліклініка» (головна st_0035): перевірка «вузол бачить усі маршрути»
          { id: 'st_0072', name: 'Поліклініка', lat: 50.795, lng: 29.262 },
        ],
        routes: [
          {
            id: '2',
            fromName: 'Базар',
            toName: 'Лікарня',
            scheme: 'city',
            note: '',
            sourceUrl: '',
            schedule: null,
          },
          {
            id: '3',
            fromName: 'Ринок',
            toName: 'Парк',
            scheme: 'city',
            note: '',
            sourceUrl: '',
            schedule: null,
          },
        ],
        routeStops: [
          { routeId: '2', stopId: 'st_a', orderThere: 1, orderBack: 3, mapOnly: false },
          { routeId: '2', stopId: 'st_b', orderThere: 2, orderBack: 2, mapOnly: false },
          { routeId: '2', stopId: 'st_c', orderThere: 3, orderBack: 1, mapOnly: false },
          { routeId: '2', stopId: 'st_0072', orderThere: 4, orderBack: 0, mapOnly: false },
          { routeId: '3', stopId: 'st_e', orderThere: 1, orderBack: 3, mapOnly: false },
          { routeId: '3', stopId: 'st_c', orderThere: 2, orderBack: 2, mapOnly: false },
          { routeId: '3', stopId: 'st_d', orderThere: 3, orderBack: 1, mapOnly: false },
        ],
        trips: [
          {
            id: 't1',
            routeId: '2',
            serviceId: 'everyday',
            headsign: 'Лікарня',
            directionId: '1',
            departureTime: '08:30:00',
            blockId: null,
          },
          {
            id: 't2',
            routeId: '2',
            serviceId: 'everyday',
            headsign: 'Базар',
            directionId: '0',
            departureTime: '09:00:00',
            blockId: null,
          },
          {
            id: 't3',
            routeId: '3',
            serviceId: 'everyday',
            headsign: 'Парк',
            directionId: '1',
            departureTime: '10:00:00',
            blockId: null,
          },
        ],
        segments: [
          { routeId: '2', fromStopId: 'st_a', toStopId: 'st_b', seconds: 240 },
          { routeId: '2', fromStopId: 'st_b', toStopId: 'st_c', seconds: 300 },
          { routeId: '3', fromStopId: 'st_e', toStopId: 'st_c', seconds: 600 },
          { routeId: '3', fromStopId: 'st_c', toStopId: 'st_d', seconds: 420 },
        ],
        meta: { defaultSec: 120, center: [50.768, 29.242] },
      });
    }

    if (method === 'GET' && (path === '/viber-listings' || path === '/viber-listings/search')) {
      return json(route, 200, []);
    }

    const marshrutkaKyivMalyn = {
      id: 101,
      route: 'Kyiv-Malyn-Irpin',
      tripRouteId: 1,
      departureTime: '09:00',
      maxSeats: 8,
      priceUah: 280,
      supportPhone: '+380501112233',
      vehicleType: 'marshrutka',
      activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
      isActive: true,
      startPointId: 1,
      endPointId: 2,
    };

    const elektrichkaKorostenMalyn = {
      id: 201,
      route: 'Korosten-Malyn',
      tripRouteId: 3,
      departureTime: '07:10',
      maxSeats: 0,
      priceUah: null,
      supportPhone: null,
      vehicleType: 'elektrichka',
      tripNumber: '6102',
      ticketPurchaseUrl: 'https://tickets.example/buy',
      boardingPlace: 'Вокзал',
      alightingPlace: null,
      activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
      startPointId: 3,
      endPointId: 2,
    };

    if (method === 'GET' && path.startsWith('/schedules/')) {
      // /schedules/by-id/:id/availability | /schedules/:route/:time/availability | /schedules/:route
      if (path.includes('/availability')) {
        return json(route, 200, {
          scheduleId: 101,
          availableSeats: 5,
          maxSeats: 8,
          isAvailable: true,
          bookedSeats: 3,
        });
      }
      const routeId = decodeURIComponent(path.replace('/schedules/', '').split('?')[0]);
      if (routeId.startsWith('Korosten-Malyn') || routeId.startsWith('Malyn-Korosten')) {
        return json(route, 200, [{ ...elektrichkaKorostenMalyn, route: routeId }]);
      }
      return json(route, 200, [{ ...marshrutkaKyivMalyn, route: routeId || marshrutkaKyivMalyn.route }]);
    }

    if (method === 'GET' && path === '/trip-points') {
      return json(route, 200, [
        {
          id: 1,
          code: 'Kyiv',
          nameUk: 'Київ',
          requiredOnTrip: false,
          appearInFromTo: true,
          appearInPoputky: true,
          sortOrder: 10,
        },
        {
          id: 2,
          code: 'Malyn',
          nameUk: 'Малин',
          requiredOnTrip: true,
          appearInFromTo: true,
          appearInPoputky: true,
          hasLocalTransport: true,
          quickDirectPointIds: [1, 3],
          sortOrder: 20,
        },
        {
          id: 3,
          code: 'Korosten',
          nameUk: 'Коростень',
          requiredOnTrip: false,
          appearInFromTo: true,
          appearInPoputky: true,
          hasLocalTransport: false,
          sortOrder: 40,
        },
      ]);
    }

    if (method === 'GET' && path === '/trip-routes') {
      return json(route, 200, [
        {
          id: 1,
          slug: 'Kyiv-Malyn',
          labelUk: 'Київ → Малин',
          startPointId: 1,
          endPointId: 2,
          corridorTripRouteId: null,
          stops: [
            { position: 0, pointId: 1, point: { id: 1, code: 'Kyiv', nameUk: 'Київ' } },
            { position: 1, pointId: 2, point: { id: 2, code: 'Malyn', nameUk: 'Малин' } },
          ],
        },
        {
          id: 2,
          slug: 'Malyn-Kyiv',
          labelUk: 'Малин → Київ',
          startPointId: 2,
          endPointId: 1,
          corridorTripRouteId: null,
          stops: [
            { position: 0, pointId: 2, point: { id: 2, code: 'Malyn', nameUk: 'Малин' } },
            { position: 1, pointId: 1, point: { id: 1, code: 'Kyiv', nameUk: 'Київ' } },
          ],
        },
        {
          id: 3,
          slug: 'Korosten-Malyn',
          labelUk: 'Коростень → Малин',
          startPointId: 3,
          endPointId: 2,
          corridorTripRouteId: null,
          stops: [
            { position: 0, pointId: 3, point: { id: 3, code: 'Korosten', nameUk: 'Коростень' } },
            { position: 1, pointId: 2, point: { id: 2, code: 'Malyn', nameUk: 'Малин' } },
          ],
        },
      ]);
    }

    if (method === 'GET' && path === '/od-pairs') {
      return json(route, 200, [
        {
          fromCode: 'Kyiv',
          toCode: 'Malyn',
          fromNameUk: 'Київ',
          toNameUk: 'Малин',
          labelUk: 'Київ → Малин',
          corridorTripRouteId: 1,
          sourceTripRouteId: 1,
        },
        {
          fromCode: 'Malyn',
          toCode: 'Kyiv',
          fromNameUk: 'Малин',
          toNameUk: 'Київ',
          labelUk: 'Малин → Київ',
          corridorTripRouteId: 2,
          sourceTripRouteId: 2,
        },
        {
          fromCode: 'Korosten',
          toCode: 'Malyn',
          fromNameUk: 'Коростень',
          toNameUk: 'Малин',
          labelUk: 'Коростень → Малин',
          corridorTripRouteId: 3,
          sourceTripRouteId: 3,
        },
        {
          fromCode: 'Malyn',
          toCode: 'Korosten',
          fromNameUk: 'Малин',
          toNameUk: 'Коростень',
          labelUk: 'Малин → Коростень',
          corridorTripRouteId: 3,
          sourceTripRouteId: 3,
        },
      ]);
    }

    // Home search: one request for listings + schedules + availability
    if (method === 'GET' && path === '/poputky/search') {
      const from = (u.searchParams.get('from') || '').trim();
      const to = (u.searchParams.get('to') || '').trim();
      const date = u.searchParams.get('date') || '';
      const schedules =
        from === 'Kyiv' && to === 'Malyn'
          ? [marshrutkaKyivMalyn]
          : from === 'Korosten' && to === 'Malyn'
            ? [elektrichkaKorostenMalyn]
            : [];
      const availability: Record<number, unknown> = {};
      for (const s of schedules) {
        availability[s.id] =
          s.vehicleType === 'elektrichka'
            ? { scheduleId: s.id, maxSeats: 0, bookedSeats: 0, availableSeats: 0, isAvailable: false, vehicleType: 'elektrichka', ticketPurchaseUrl: (s as { ticketPurchaseUrl?: string }).ticketPurchaseUrl ?? null }
            : { scheduleId: s.id, maxSeats: 8, bookedSeats: 3, availableSeats: 5, isAvailable: true };
      }
      return json(route, 200, {
        from: from ? { id: 1, code: from, nameUk: from } : null,
        to: to ? { id: 2, code: to, nameUk: to } : null,
        date,
        listings: [],
        schedules,
        availability,
      });
    }

    // Primary list for Mizhgorodski / BookingPage: GET /schedules?fromCode=&toCode=
    if (method === 'GET' && path === '/schedules') {
      const fromCode = (u.searchParams.get('fromCode') || '').trim();
      const toCode = (u.searchParams.get('toCode') || '').trim();
      if (fromCode === 'Kyiv' && toCode === 'Malyn') {
        return json(route, 200, [marshrutkaKyivMalyn]);
      }
      if (fromCode === 'Korosten' && toCode === 'Malyn') {
        return json(route, 200, [elektrichkaKorostenMalyn]);
      }
      if (fromCode && toCode) {
        return json(route, 200, []);
      }
      return json(route, 200, [marshrutkaKyivMalyn, elektrichkaKorostenMalyn]);
    }

    if (method === 'POST' && path === '/bookings') {
      const body = req.postDataJSON() as Record<string, unknown>;
      return json(route, 201, {
        id: 1,
        ...body,
        createdAt: new Date().toISOString(),
      });
    }

    if (method === 'GET' && path.includes('telegram')) {
      return json(route, 200, { enabled: true, scenarios: {} });
    }

    // Soft default so incidental calls do not fail the page
    return json(route, 200, {});
  });
}
