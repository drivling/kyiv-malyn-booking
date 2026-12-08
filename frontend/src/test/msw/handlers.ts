import { http, HttpResponse } from 'msw';
import { ZUBASTYK_PHONES } from '@/pages/MizhgorodskiPage/zubastykContent';

/** Match default ApiClient base URL (`VITE_API_URL` or localhost:3000). */
export const TEST_API_URL = 'http://localhost:3000';

const emptyDataset = {
  stops: [],
  routes: [],
  routeStops: [],
  trips: [],
  segments: [],
  meta: { defaultSec: 120, center: [50.768, 29.242] as [number, number] },
};

/** Minimal API stubs for unit/integration tests. */
export const handlers = [
  // облік реклами «Доведе» (ads/adEvents.ts) — тести, що його перевіряють, ставлять свій обробник
  http.post(`${TEST_API_URL}/ads/events`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 })),
  http.post(`${TEST_API_URL}/admin/login`, async ({ request }) => {
    const body = (await request.json()) as { password?: string };
    if (body.password) {
      return HttpResponse.json({ success: true, token: 'admin-authenticated' });
    }
    return HttpResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }),

  http.get(`${TEST_API_URL}/admin/check`, ({ request }) => {
    const auth = request.headers.get('Authorization');
    if (auth === 'admin-authenticated') {
      return HttpResponse.json({ authenticated: true });
    }
    return HttpResponse.json({ authenticated: false }, { status: 401 });
  }),

  http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(emptyDataset)),
  // Живе табло (поправки рейсів за позначками пасажирів): за замовчуванням нічого — табло як за розкладом
  http.get(`${TEST_API_URL}/transport/live`, () => HttpResponse.json({ asOf: new Date().toISOString(), trips: [], warnings: [], extra: [] })),
  // Галочки «Показ на табло» у вкладці «Факт прибуття»: за замовчуванням порожньо
  http.get(`${TEST_API_URL}/admin/transport/live/settings`, () => HttpResponse.json({ items: [] })),
  // «Маячок», фаза 3 «у тіні» (розділ «Поїздки»): нікого на лінії, звітам ще нема з чого рахувати
  http.get(`${TEST_API_URL}/admin/transport/live`, () =>
    HttpResponse.json({
      cityCode: 'Malyn',
      asOf: new Date().toISOString(),
      rides: { trips: [], held: [], extra: [] },
      reports: { trips: [], warnings: [] },
      shown: { reportsDelay: false, reportsMissed: false, ridesDelays: false, ridesUnscheduled: false, unscheduledConfidence: 'two_stops' },
    })
  ),
  // телефони «Зубастика»: сервер відповідає типовими — сторінки показують ті самі, що в коді
  http.get(`${TEST_API_URL}/site/zubastyk-phones`, () => HttpResponse.json({ phones: ZUBASTYK_PHONES })),
  // Блок «Джерела розкладу» в редакторі графіка: за замовчуванням джерел немає
  http.get(`${TEST_API_URL}/admin/transport/sources`, () => HttpResponse.json({ sources: [] })),
  // Знімок збірки /transport/dataset.json (same-origin; jsdom теж живе на localhost:3000) — у тестах його нема
  http.get(`${TEST_API_URL}/transport/dataset.json`, () => new HttpResponse('Not found', { status: 404 })),

  /** Збереження з адмінського редактора: відповідь як у apiClient.putTransportDataset */
  http.put(`${TEST_API_URL}/transport/dataset`, async ({ request }) => {
    const d = (await request.json()) as Record<'stops' | 'routes' | 'routeStops' | 'trips' | 'segments', unknown[]>;
    return HttpResponse.json({
      ok: true,
      counts: {
        stops: d.stops.length,
        routes: d.routes.length,
        routeStops: d.routeStops.length,
        trips: d.trips.length,
        segments: d.segments.length,
      },
    });
  }),

  http.get(`${TEST_API_URL}/trip-points`, () =>
    HttpResponse.json([
      { id: 1, code: 'Kyiv', nameUk: 'Київ', requiredOnTrip: false, appearInFromTo: true, appearInPoputky: true, sortOrder: 10 },
      { id: 2, code: 'Malyn', nameUk: 'Малин', requiredOnTrip: true, appearInFromTo: true, appearInPoputky: true, sortOrder: 20 },
      { id: 3, code: 'Irpin', nameUk: 'Ірпінь', requiredOnTrip: false, appearInFromTo: false, appearInPoputky: true, sortOrder: 50 },
    ])
  ),

  http.get(`${TEST_API_URL}/trip-routes`, () =>
    HttpResponse.json([
      { id: 1, slug: 'Kyiv-Malyn', labelUk: 'Київ → Малин', startPointId: 1, endPointId: 2, corridorTripRouteId: null },
    ])
  ),

  http.get(`${TEST_API_URL}/bookings`, () => HttpResponse.json([])),
];
