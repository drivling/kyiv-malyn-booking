/**
 * Табло зупинки (/transport/stop/:stopSlug): зупинка з URL — джерело істини; текст у полі не
 * чіпає URL/заголовок/розклад, поки не обрано зупинку зі списку. RouteMap замокано, датасет — MSW.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { invalidateTransportDatasetCache } from './dataset/useTransportDataset';
import { tomorrowDateUrl } from './dateUrl';
import { LocalTransportStopBoardPage } from './LocalTransportStopBoardPage';
import { AD_SEEN_KEYS, HINT_SEEN_KEY, WELCOME_SEEN_KEY } from '@/ads/stickerAd';
import { PASSPORT_KEY } from './stickerPassport';

// Карта: замість Leaflet — кнопка, що імітує тап по маркеру зупинки st_c
vi.mock('./RouteMap', () => ({
  RouteMap: (props: { onStopMarkerClick?: (id: string) => void }) => (
    <div data-testid="route-map">
      <button type="button" onClick={() => props.onStopMarkerClick?.('st_c')}>
        map: marker st_c
      </button>
    </div>
  ),
}));

const dataset = {
  stops: [
    { id: 'st_a', name: 'Базар', lat: 50.77, lng: 29.24 },
    { id: 'st_b', name: 'Вокзал', lat: 50.78, lng: 29.25 },
    { id: 'st_c', name: 'Лікарня', lat: 50.79, lng: 29.26 },
    // Зупинка вузла схеми «Лікарня · Поліклініка» (головна st_0035) — для нотатки під міні-схемою
    { id: 'st_0072', name: 'Поліклініка', lat: 50.795, lng: 29.262 },
  ],
  routes: [
    { id: '2', fromName: 'Базар', toName: 'Лікарня', scheme: 'city', note: '', sourceUrl: '', schedule: null },
  ],
  routeStops: [
    { routeId: '2', stopId: 'st_a', orderThere: 1, orderBack: 3, mapOnly: false },
    { routeId: '2', stopId: 'st_b', orderThere: 2, orderBack: 2, mapOnly: false },
    { routeId: '2', stopId: 'st_c', orderThere: 3, orderBack: 1, mapOnly: false },
    { routeId: '2', stopId: 'st_0072', orderThere: 4, orderBack: 0, mapOnly: false },
  ],
  trips: [
    { id: 't1', routeId: '2', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '08:30:00', blockId: null },
    { id: 't2', routeId: '2', serviceId: 'everyday', headsign: 'Базар', directionId: '0', departureTime: '09:00:00', blockId: null },
  ],
  segments: [
    { routeId: '2', fromStopId: 'st_a', toStopId: 'st_b', seconds: 240 },
    { routeId: '2', fromStopId: 'st_b', toStopId: 'st_c', seconds: 300 },
  ],
  meta: { defaultSec: 120, center: [50.768, 29.242] },
};

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location">{location.pathname + location.search}</div>
      <button type="button" onClick={() => navigate('/transport/stop')}>
        probe: to hub
      </button>
    </>
  );
}

function renderBoard(path: string) {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/transport/stop/:stopSlug" element={<LocalTransportStopBoardPage />} />
        <Route path="/transport/stop" element={<LocalTransportStopBoardPage />} />
      </Routes>
      <LocationProbe />
    </>,
    { initialEntries: [path] }
  );
}

// Дата в минулому і ранній час: усі рейси мок-датасету видимі, відлік не показується.
const BOARD_URL = '/transport/stop/st_a?d=01.03.26&h=07%3A00';
const HUB_URL = '/transport/stop?d=01.03.26&h=07%3A00';

/** Друга лінія через Базар (№3 о 08:45) — для чіпів-фільтрів під заголовком */
const twoLinesDataset = {
  ...dataset,
  routes: [
    ...dataset.routes,
    { id: '3', fromName: 'Базар', toName: 'Лікарня', scheme: 'city', note: '', sourceUrl: '', schedule: null },
  ],
  routeStops: [
    ...dataset.routeStops,
    { routeId: '3', stopId: 'st_a', orderThere: 1, orderBack: 2, mapOnly: false },
    { routeId: '3', stopId: 'st_c', orderThere: 2, orderBack: 1, mapOnly: false },
  ],
  trips: [
    ...dataset.trips,
    { id: 't3', routeId: '3', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '08:45:00', blockId: null },
  ],
  segments: [...dataset.segments, { routeId: '3', fromStopId: 'st_a', toStopId: 'st_c', seconds: 600 }],
};
const location = () => screen.getByTestId('location').textContent ?? '';
const h1 = () => screen.getByRole('heading', { level: 1 });

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

beforeEach(() => {
  invalidateTransportDatasetCache();
  server.use(http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(dataset)));
});

async function openBoard() {
  renderBoard(BOARD_URL);
  await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
  const field = screen.getByRole('combobox', { name: 'Зупинка' });
  await waitFor(() => expect(field).toHaveValue('Базар'));
  return field;
}

async function openHub() {
  renderBoard(HUB_URL);
  await waitFor(() => expect(h1()).toHaveTextContent('Табло зупинок'), { timeout: 5000 });
  await screen.findByRole('combobox', { name: 'Зупинка' });
}

function stubGeolocation(impl: (ok: PositionCallback, err?: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition: vi.fn(impl) },
    configurable: true,
  });
}

describe('LocalTransportStopBoardPage: route variants', () => {
  it('a stop that only a path variant serves has a board with that trip, going to the end of the variant', async () => {
    server.use(
      http.get(`${TEST_API_URL}/transport/dataset`, () =>
        HttpResponse.json({
          ...dataset,
          stops: [...dataset.stops, { id: 'st_v', name: 'Залізничний вокзал', lat: 50.781, lng: 29.27 }],
          routes: [
            {
              ...dataset.routes[0],
              variants: [{ id: '2-v2', directionId: '0', name: 'Від вокзалу', stops: [{ stopId: 'st_v' }, { stopId: 'st_b' }, { stopId: 'st_a' }] }],
            },
          ],
          trips: [
            ...dataset.trips,
            { id: 't9', routeId: '2', serviceId: 'everyday', headsign: '', directionId: '0', departureTime: '07:05:00', blockId: null, variantId: '2-v2' },
          ],
        })
      )
    );
    renderBoard('/transport/stop/st_v?d=01.03.26&h=07%3A00');
    await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Залізничний вокзал»'), { timeout: 5000 });
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 07:05, Базар/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Маршрут 2, відправлення/ })).toHaveLength(1);
  });
});

describe('LocalTransportStopBoardPage: stop from the URL', () => {
  it('direct hit renders the stop, its departures and hands the stop to the planner tab', async () => {
    const field = await openBoard();
    expect(field).toHaveValue('Базар');
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30, Лікарня/ })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Режим розкладу' });
    expect(within(nav).getByRole('link', { name: 'Маршрути (Звідки → Куди)' }).getAttribute('href')).toContain('from=st_a');
    expect(document.title).toMatch(/^Зупинка «Базар»/);
    // Без вступної секції і без «Застосувати»: форма як у планувальника
    expect(screen.queryByRole('heading', { name: 'Розклад з зупинки' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Застосувати' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '01.03.26 о 07:00' })).toBeInTheDocument();
  });

  it('typing in the field does not touch the URL, heading or departures; a hint appears', async () => {
    const user = userEvent.setup();
    const field = await openBoard();
    await user.tripleClick(field);
    await user.keyboard('Вок');
    expect(field).toHaveValue('Вок');
    expect(location()).toBe(BOARD_URL);
    expect(h1()).toHaveTextContent('Зупинка «Базар»');
    expect(document.title).toMatch(/^Зупинка «Базар»/);
    expect(screen.getByText('Оберіть зупинку зі списку.')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeInTheDocument();
    expect(screen.queryByText(/немає розкладу в даних/)).not.toBeInTheDocument();
  });

  it('picking a stop from the list navigates to its board (replace) and updates the heading', async () => {
    const user = userEvent.setup();
    const field = await openBoard();
    await user.tripleClick(field);
    await user.keyboard('Вок');
    await user.click(await screen.findByRole('option', { name: 'Вокзал' }));
    await waitFor(() => expect(location()).toBe('/transport/stop/st_b?d=01.03.26&h=07%3A00'));
    expect(h1()).toHaveTextContent('Зупинка «Вокзал»');
    expect(field).toHaveValue('Вокзал');
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:34, Лікарня/ })).toBeInTheDocument();
    expect(screen.queryByText('Оберіть зупинку зі списку.')).not.toBeInTheDocument();
  });

  it('the «×» button opens the board without a stop', async () => {
    const user = userEvent.setup();
    await openBoard();
    await user.click(screen.getByRole('button', { name: 'Очистити' }));
    await waitFor(() => expect(location()).toBe('/transport/stop?d=01.03.26&h=07%3A00'));
    expect(h1()).toHaveTextContent('Табло зупинок');
    expect(screen.getByText('Оберіть зупинку, щоб побачити розклад відправлень.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Маршрут 2/ })).not.toBeInTheDocument();
  });

  it('clearing the field with the keyboard keeps the stop, URL and departures', async () => {
    const user = userEvent.setup();
    const field = await openBoard();
    await user.clear(field);
    expect(field).toHaveValue('');
    expect(location()).toBe(BOARD_URL);
    expect(h1()).toHaveTextContent('Зупинка «Базар»');
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeInTheDocument();
  });

  it('navigating to /transport/stop from a stop does not keep the stale stop', async () => {
    const user = userEvent.setup();
    await openBoard();
    await user.click(screen.getByRole('button', { name: 'probe: to hub' }));
    await waitFor(() => expect(h1()).toHaveTextContent('Табло зупинок'));
    expect(screen.queryByRole('link', { name: /Маршрут 2/ })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Зупинка' })).toHaveValue('');
  });
});

describe('LocalTransportStopBoardPage: date/time, geolocation, map', () => {
  it('«Завтра» applies at once: d= in the URL changes, the departures stay for the same stop', async () => {
    const user = userEvent.setup();
    await openBoard();
    await user.click(screen.getByRole('button', { name: '01.03.26 о 07:00' }));
    expect(screen.getByLabelText('Дата')).toHaveAttribute('type', 'date');
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    await waitFor(() => expect(location()).toBe(`/transport/stop/st_a?d=${tomorrowDateUrl()}&h=07%3A00`));
    expect(h1()).toHaveTextContent('Зупинка «Базар»');
    expect(screen.getByRole('button', { name: 'Завтра' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeInTheDocument();
  });

  it('«Поруч зі мною» on the hub lists the nearest stops; picking one opens its board', async () => {
    const user = userEvent.setup();
    stubGeolocation((ok) => ok({ coords: { latitude: 50.7701, longitude: 29.2401 } } as unknown as GeolocationPosition));
    try {
      await openHub();
      await user.click(screen.getByRole('button', { name: 'Знайти найближчі зупинки за геолокацією' }));
      const items = await screen.findAllByRole('button', { name: /^(Базар|Вокзал|Лікарня) — [\d.]+ (м|км)$/ });
      expect(items[0]).toHaveTextContent(/^Базар — \d+ м$/);
      await user.click(items[0]);
      await waitFor(() => expect(location()).toBe(BOARD_URL));
      expect(h1()).toHaveTextContent('Зупинка «Базар»');
      expect(screen.getByRole('combobox', { name: 'Зупинка' })).toHaveValue('Базар');
      expect(screen.queryByText('Найближчі зупинки:')).not.toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, 'geolocation');
    }
  });

  it('a geolocation error is announced in the live region', async () => {
    const user = userEvent.setup();
    stubGeolocation((_ok, err) => err?.({ code: 1, message: 'denied' } as GeolocationPositionError));
    try {
      await openHub();
      await user.click(screen.getByRole('button', { name: 'Знайти найближчі зупинки за геолокацією' }));
      const live = screen.getAllByRole('status').find((el) => el.classList.contains('lt-geo-error'));
      expect(live).toHaveTextContent('Дозвіл на геолокацію відхилено');
      expect(location()).toBe(HUB_URL);
    } finally {
      Reflect.deleteProperty(navigator, 'geolocation');
    }
  });

  it('line chips under the title filter the cards and live in ?line=', async () => {
    const user = userEvent.setup();
    server.use(http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(twoLinesDataset)));
    await openBoard();
    expect(screen.getByRole('link', { name: /Маршрут 3, відправлення 08:45/ })).toBeInTheDocument();
    const chips = screen.getByRole('group', { name: 'Маршрути через зупинку' });
    expect(within(chips).getAllByRole('button').map((c) => c.textContent)).toEqual(['№2', '№3']);
    await user.click(within(chips).getByRole('button', { name: '№3' }));
    await waitFor(() => expect(location()).toBe('/transport/stop/st_a?d=01.03.26&h=07%3A00&line=3'));
    expect(within(chips).getByRole('button', { name: '№3' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Маршрут 3, відправлення 08:45/ })).toBeInTheDocument();
    // «Завтра» зберігає фільтр; повторний тап по чіпу знімає його
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    await waitFor(() => expect(location()).toBe(`/transport/stop/st_a?d=${tomorrowDateUrl()}&h=07%3A00&line=3`));
    await user.click(within(chips).getByRole('button', { name: '№3' }));
    await waitFor(() => expect(location()).toBe(`/transport/stop/st_a?d=${tomorrowDateUrl()}&h=07%3A00`));
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeInTheDocument();
  });

  it('«Весь день» is a chip; after the last trip the empty state offers the whole day', async () => {
    const user = userEvent.setup();
    renderBoard('/transport/stop/st_a?d=01.03.26&h=09%3A00');
    await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
    expect(screen.getByText(/Після 09:00 на цій зупинці/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Маршрут 2/ })).toBeNull();
    const chip = screen.getByRole('button', { name: 'Весь день' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'Показати весь день' }));
    expect(screen.getByRole('link', { name: /Маршрут 2, відправлення 08:30/ })).toBeInTheDocument();
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Відправлення · 01.03.26 · весь день/)).toBeInTheDocument();
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('link', { name: /Маршрут 2/ })).toBeNull();
  });

  it('the departures come before the mini-scheme, the article and the FAQ', async () => {
    renderBoard('/transport/stop/st_0072?d=01.03.26&h=07%3A00');
    const mini = await screen.findByRole('heading', { level: 2, name: 'На схемі міста' });
    const board = screen.getByText('Для цієї зупинки немає розкладу в даних.');
    const faq = screen.getByRole('heading', { level: 2, name: 'Часті питання' });
    expect(board.compareDocumentPosition(mini) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mini.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a tap on a map marker opens that stop\'s board', async () => {
    const user = userEvent.setup();
    await openBoard();
    await user.click(screen.getByRole('button', { name: 'map: marker st_c' }));
    await waitFor(() => expect(location()).toBe('/transport/stop/st_c?d=01.03.26&h=07%3A00'));
    expect(h1()).toHaveTextContent('Зупинка «Лікарня»');
  });
  it('a stop that belongs to a scheme node gets the mini-scheme of the whole node', async () => {
    renderBoard('/transport/stop/st_0072?d=01.03.26&h=07%3A00');
    expect(await screen.findByRole('heading', { level: 2, name: 'На схемі міста' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити схему маршрутів: зупинка «Поліклініка»' })).toHaveAttribute(
      'href',
      '/transport/scheme?stop=st_0072&d=01.03.26&h=07%3A00'
    );
    // Маркер «ви тут» стоїть на головній зупинці вузла; нотатка називає вузол і його зупинки з датасету
    expect(document.querySelector('.lts-stop[data-stop="st_0035"]')).toHaveClass('lts-stop--here');
    expect(screen.getByText('Вузол «Лікарня · Поліклініка» — підсвічено лінії всього вузла: №2.')).toBeInTheDocument();
  });
});

describe('LocalTransportStopBoardPage: analytics events', () => {
  it('QR наклейки (utm_campaign=<зупинка>-<бік>) — подія GA4 і запис у базу один раз за сесію', async () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    sessionStorage.clear();
    const posted: unknown[] = [];
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ ok: true, counted: true }, { status: 201 });
      })
    );
    const url = '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-b';
    // міні-тизер «Доведе» перед табло цей браузер уже бачив — тут лише облік скану (тизер — окремий тест нижче)
    localStorage.setItem(HINT_SEEN_KEY, '2026-11-17T00:00:00.000Z');
    try {
      const first = renderBoard(url);
      await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
      await waitFor(() =>
        expect(posted).toEqual([{ stopId: 'st_a', side: 'b', clientId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/), occurredAt: expect.any(String), sentAt: expect.any(String) }])
      );
      expect(gtag).toHaveBeenCalledWith('event', 'transport_sticker_open', { stop: 'st_a', side: 'b' });
      // sticker → reload: відновлена завтра вкладка не прийде як новий скан, а в GA — окреме джерело
      await waitFor(() => expect(location()).toContain('utm_source=reload'));
      expect(location()).toMatch(/^\/transport\/stop\/st_a\?/);
      expect(location()).toContain('utm_campaign=st_a-b');
      expect(location()).not.toContain('utm_source=sticker');
      // браузер запамʼятав наклейку — для обліку повернень
      expect(JSON.parse(localStorage.getItem('sticker-origin') ?? '{}')).toMatchObject({ stopId: 'st_a', side: 'b' });
      first.unmount();
      renderBoard(url);
      await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
      await waitFor(() => expect(location()).toContain('utm_source=reload'));
      expect(posted).toHaveLength(1);
    } finally {
      Reflect.deleteProperty(window, 'gtag');
      sessionStorage.clear();
      localStorage.removeItem('sticker-origin');
      localStorage.removeItem(HINT_SEEN_KEY);
    }
  });

  it('скан наклейки вперше — міні-тизер «Доведе» перед табло, облік показу й досмотру; удруге — одразу табло', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    // без анімацій: після ролика табло відкривається затуханням, без кола
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const ads: { placement: string; event: string; stopId?: string; video?: string }[] = [];
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 })),
      http.post(`${TEST_API_URL}/ads/events`, async ({ request }) => {
        ads.push((await request.json()) as (typeof ads)[number]);
        return HttpResponse.json({ ok: true, counted: true }, { status: 201 });
      })
    );
    const url = '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-b';
    try {
      const first = renderBoard(url);
      const dialog = await screen.findByRole('dialog', { name: 'Ролик «Доведе.» перед розкладом зупинки' });
      const video = dialog.querySelector('video') as HTMLVideoElement;
      expect(video.getAttribute('src')).toMatch(/^\/ads\/hint-[0-9a-f]{8}\.mp4$/);
      expect(video).not.toHaveAttribute('controls');
      await waitFor(() => expect(play).toHaveBeenCalled());
      // табло під тизером уже вантажиться
      await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
      video.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('ended'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(localStorage.getItem(HINT_SEEN_KEY)).not.toBeNull();
      await waitFor(() => expect(ads.map((a) => a.event)).toEqual(['shown', 'started', 'completed']));
      expect(ads.every((a) => a.placement === 'sticker' && a.stopId === 'st_a' && /^hint-[0-9a-f]{8}$/.test(a.video ?? ''))).toBe(true);
      first.unmount();
      sessionStorage.clear();
      renderBoard(url);
      await waitFor(() => expect(h1()).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      sessionStorage.clear();
      localStorage.removeItem('sticker-origin');
      localStorage.removeItem(HINT_SEEN_KEY);
    }
  });

  it('браузер не дає звук без дотику — ролик одразу йде без звуку, «Увімкнути звук» вмикає його; не дає й без звуку — «Дивитися»', async () => {
    const blocked = () => Promise.reject(Object.assign(new Error('autoplay'), { name: 'NotAllowedError' }));
    let silentAllowed = true;
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      return this.muted && silentAllowed ? Promise.resolve() : blocked();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 })),
      http.post(`${TEST_API_URL}/ads/events`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 }))
    );
    const user = userEvent.setup();
    const url = '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-b';
    try {
      const first = renderBoard(url);
      const dialog = await screen.findByRole('dialog', { name: 'Ролик «Доведе.» перед розкладом зупинки' });
      const video = dialog.querySelector('video') as HTMLVideoElement;
      // спроба зі звуком, потім без нього — і ролик іде, кнопки «Дивитися» немає
      const sound = await within(dialog).findByRole('button', { name: 'Увімкнути звук' });
      expect(play).toHaveBeenCalledTimes(2);
      expect(video.muted).toBe(true);
      expect(within(dialog).queryByRole('button', { name: /Дивитися ролик/ })).not.toBeInTheDocument();
      await user.click(sound);
      expect(video.muted).toBe(false);
      expect(within(dialog).queryByRole('button', { name: 'Увімкнути звук' })).not.toBeInTheDocument();
      // звук увімкнули дотиком — ролик не перезапускали
      expect(play).toHaveBeenCalledTimes(2);
      first.unmount();

      // режим енергозбереження iPhone: не грає й без звуку — лишається «Дивитися», і вона запускає зі звуком
      silentAllowed = false;
      sessionStorage.clear();
      renderBoard(url);
      const again = await screen.findByRole('dialog', { name: 'Ролик «Доведе.» перед розкладом зупинки' });
      const tap = await within(again).findByRole('button', { name: 'Дивитися ролик, 8 с, зі звуком' });
      expect((again.querySelector('video') as HTMLVideoElement).muted).toBe(false);
      expect(within(again).queryByRole('button', { name: 'Увімкнути звук' })).not.toBeInTheDocument();
      expect(tap).toBeVisible();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      sessionStorage.clear();
      localStorage.removeItem('sticker-origin');
      localStorage.removeItem(HINT_SEEN_KEY);
    }
  });

  it('скан наклейки на вокзалі Малина — замість тизера привітання «Вітаємо в Малині», зі своєю позначкою «бачив»', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const ads: { placement: string; event: string; stopId?: string; video?: string }[] = [];
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 })),
      http.post(`${TEST_API_URL}/ads/events`, async ({ request }) => {
        ads.push((await request.json()) as (typeof ads)[number]);
        return HttpResponse.json({ ok: true, counted: true }, { status: 201 });
      })
    );
    const url = '/transport/stop/st_0019?utm_source=sticker&utm_medium=qr&utm_campaign=st_0019-a';
    // тизер «Крапка» цей браузер уже бачив на іншій зупинці — привітання на вокзалі це не скасовує
    localStorage.setItem(HINT_SEEN_KEY, '2026-11-17T00:00:00.000Z');
    try {
      const first = renderBoard(url);
      const dialog = await screen.findByRole('dialog', { name: 'Ролик «Вітаємо в Малині» перед розкладом зупинки' });
      const video = dialog.querySelector('video') as HTMLVideoElement;
      expect(video.getAttribute('src')).toMatch(/^\/ads\/welcome-[0-9a-f]{8}\.mp4$/);
      await waitFor(() => expect(play).toHaveBeenCalled());
      video.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('ended'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(localStorage.getItem(WELCOME_SEEN_KEY)).not.toBeNull();
      await waitFor(() => expect(ads.map((a) => a.event)).toEqual(['shown', 'started', 'completed']));
      expect(ads.every((a) => a.placement === 'sticker' && a.stopId === 'st_0019' && /^welcome-[0-9a-f]{8}$/.test(a.video ?? ''))).toBe(true);
      // удруге на вокзалі — одразу табло, без «Крапки»
      first.unmount();
      sessionStorage.clear();
      localStorage.removeItem(HINT_SEEN_KEY);
      renderBoard(url);
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      sessionStorage.clear();
      localStorage.removeItem('sticker-origin');
      localStorage.removeItem(HINT_SEEN_KEY);
      localStorage.removeItem(WELCOME_SEEN_KEY);
    }
  });

  it('відповідь на скан каже «пасажир № 1000» — тизер підміняється «Тисячею крапок», зі своєю позначкою «бачив» і обліком', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const ads: { placement: string; event: string; stopId?: string; video?: string }[] = [];
    const person = { number: 1000, scans: 1, stops: 1, firstStopId: 'st_a', firstAt: '2026-11-24T08:00:00.000Z', isNew: true };
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () => HttpResponse.json({ ok: true, counted: true, person }, { status: 201 })),
      // подарунок тут не перевіряємо — сервер каже «нічого не показувати» (окремий тест нижче)
      http.post(`${TEST_API_URL}/transport/passenger-gift`, () => HttpResponse.json({ gift: null })),
      http.post(`${TEST_API_URL}/ads/events`, async ({ request }) => {
        ads.push((await request.json()) as (typeof ads)[number]);
        return HttpResponse.json({ ok: true, counted: true }, { status: 201 });
      })
    );
    const url = '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-b';
    try {
      const first = renderBoard(url);
      const dialog = await screen.findByRole('dialog', { name: 'Ролик «Ви — тисячний пасажир» перед розкладом зупинки' });
      const video = dialog.querySelector('video') as HTMLVideoElement;
      expect(video.getAttribute('src')).toMatch(/^\/ads\/thousand-[0-9a-f]{8}\.mp4$/);
      await waitFor(() => expect(play).toHaveBeenCalled());
      video.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('ended'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(localStorage.getItem(AD_SEEN_KEYS.thousand)).not.toBeNull();
      // тизер так і не досмотріли — наступного разу він ще буде
      expect(localStorage.getItem(HINT_SEEN_KEY)).toBeNull();
      expect(JSON.parse(localStorage.getItem(PASSPORT_KEY) ?? '{}')).toMatchObject({ number: 1000 });
      const own = () => ads.filter((a) => /^thousand-[0-9a-f]{8}$/.test(a.video ?? ''));
      await waitFor(() => expect(own().map((a) => a.event)).toEqual(['shown', 'started', 'completed']));
      expect(own().every((a) => a.placement === 'sticker' && a.stopId === 'st_a')).toBe(true);
      // підмінений тизер (якщо встиг зʼявитись) досмотреним не рахується — на стіні святкуємо лише тисячного
      expect(ads.filter((a) => a.event === 'completed')).toHaveLength(1);
      // удруге з паспортом № 1000 — ролик уже бачив, далі звичайний тизер
      first.unmount();
      sessionStorage.clear();
      renderBoard(url);
      expect(await screen.findByRole('dialog', { name: 'Ролик «Доведе.» перед розкладом зупинки' })).toBeInTheDocument();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      sessionStorage.clear();
      for (const key of ['sticker-origin', PASSPORT_KEY, ...Object.values(AD_SEEN_KEYS)]) localStorage.removeItem(key);
    }
  });

  it('тисячний сканує наклейку на вокзалі Малина — «Тисяча крапок» замість «Вітаємо в Малині»; привітання вже бачив — ролик однаково', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const person = { number: 1000, scans: 1, stops: 1, firstStopId: 'st_0019', firstAt: '2026-12-05T08:00:00.000Z', isNew: true };
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () => HttpResponse.json({ ok: true, counted: true, person }, { status: 201 })),
      http.post(`${TEST_API_URL}/transport/passenger-gift`, () => HttpResponse.json({ gift: null })),
      http.post(`${TEST_API_URL}/ads/events`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 }))
    );
    const url = '/transport/stop/st_0019?utm_source=sticker&utm_medium=qr&utm_campaign=st_0019-a';
    const thousand = async () => {
      const dialog = await screen.findByRole('dialog', { name: 'Ролик «Ви — тисячний пасажир» перед розкладом зупинки' });
      const video = dialog.querySelector('video') as HTMLVideoElement;
      expect(video.getAttribute('src')).toMatch(/^\/ads\/thousand-[0-9a-f]{8}\.mp4$/);
      await waitFor(() => expect(play).toHaveBeenCalled());
      video.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('ended'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    };
    try {
      // уперше на вокзалі: спершу стоїть привітання, відповідь на скан підміняє його роликом тисячного
      const first = renderBoard(url);
      await thousand();
      expect(localStorage.getItem(AD_SEEN_KEYS.thousand)).not.toBeNull();
      // привітання не досмотріли — воно ще буде наступного разу
      expect(localStorage.getItem(WELCOME_SEEN_KEY)).toBeNull();
      first.unmount();

      // привітання вже бачив, паспорта ще нема: ролика спершу нема, номер із відповіді — ролик тисячного над табло
      sessionStorage.clear();
      for (const key of [PASSPORT_KEY, AD_SEEN_KEYS.thousand]) localStorage.removeItem(key);
      localStorage.setItem(WELCOME_SEEN_KEY, '2026-12-01T00:00:00.000Z');
      renderBoard(url);
      await thousand();
      expect(localStorage.getItem(AD_SEEN_KEYS.thousand)).not.toBeNull();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      sessionStorage.clear();
      for (const key of ['sticker-origin', PASSPORT_KEY, ...Object.values(AD_SEEN_KEYS)]) localStorage.removeItem(key);
    }
  });

  it('пасажир № 1000 відкриває табло — сторінка подарунка; «Спершу розклад» закриває її й каже серверу «відклав»', async () => {
    const calls: string[] = [];
    const gift = { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 };
    server.use(
      http.post(`${TEST_API_URL}/transport/passenger-gift`, () => (calls.push('check'), HttpResponse.json({ gift }))),
      http.post(`${TEST_API_URL}/transport/passenger-gift/shown`, () => (calls.push('shown'), HttpResponse.json({ ok: true }))),
      http.post(`${TEST_API_URL}/transport/passenger-gift/later`, () => (calls.push('later'), HttpResponse.json({ ok: true }))),
    );
    localStorage.setItem(PASSPORT_KEY, JSON.stringify({ v: 1, number: 1000, first: { stopId: 'st_a', side: 'a', at: 1 }, stops: [], scans: 1, lastAt: 1 }));
    // ролик «Тисяча крапок» уже бачив — подарунок одразу
    localStorage.setItem(AD_SEEN_KEYS.thousand, '2026-12-04T10:00:00.000Z');
    try {
      renderBoard('/transport/stop/st_a');
      const dialog = await screen.findByRole('dialog', { name: 'Тисячний пасажир — це ви!' });
      expect(dialog).toHaveTextContent('250 ₴');
      // сторінка зʼявилась — сервер рахує показ звідси
      await waitFor(() => expect(calls).toEqual(['check', 'shown']));
      await userEvent.click(screen.getByRole('button', { name: 'Спершу розклад' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(calls).toEqual(['check', 'shown', 'later']));
    } finally {
      for (const key of ['sticker-origin', PASSPORT_KEY, AD_SEEN_KEYS.thousand]) localStorage.removeItem(key);
    }
  });

  it('тисячний не додивився свій ролик і відкрив табло не з наклейки — спершу ролик, подарунок після нього', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const calls: string[] = [];
    const gift = { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 };
    server.use(
      http.post(`${TEST_API_URL}/transport/passenger-gift`, () => (calls.push('check'), HttpResponse.json({ gift }))),
      http.post(`${TEST_API_URL}/transport/passenger-gift/shown`, async ({ request }) => {
        calls.push(`shown:${String(((await request.json()) as { watched?: boolean }).watched)}`);
        return HttpResponse.json({ ok: true });
      }),
      http.post(`${TEST_API_URL}/ads/events`, () => HttpResponse.json({ ok: true, counted: true }, { status: 201 })),
    );
    localStorage.setItem(PASSPORT_KEY, JSON.stringify({ v: 1, number: 1000, first: { stopId: 'st_a', side: 'a', at: 1 }, stops: [], scans: 1, lastAt: 1 }));
    try {
      renderBoard('/transport/stop/st_a');
      const intro = await screen.findByRole('dialog', { name: 'Ролик «Ви — тисячний пасажир» перед розкладом зупинки' });
      // поки ролик на екрані, про подарунок не питаємо
      expect(calls).toEqual([]);
      const video = intro.querySelector('video') as HTMLVideoElement;
      await waitFor(() => expect(play).toHaveBeenCalled());
      video.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('ended'));
      expect(await screen.findByRole('dialog', { name: 'Тисячний пасажир — це ви!' })).toBeInTheDocument();
      await waitFor(() => expect(calls).toEqual(['check', 'shown:true']));
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      for (const key of ['sticker-origin', PASSPORT_KEY, ...Object.values(AD_SEEN_KEYS)]) localStorage.removeItem(key);
    }
  });

  it('сервер не відповів на запитання про подарунок — табло питає ще раз, коли повертається мережа', async () => {
    let answers = 0;
    const gift = { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 };
    server.use(
      http.post(`${TEST_API_URL}/transport/passenger-gift`, () => {
        answers += 1;
        return answers === 1 ? HttpResponse.json({ error: 'Failed' }, { status: 500 }) : HttpResponse.json({ gift });
      }),
      http.post(`${TEST_API_URL}/transport/passenger-gift/shown`, () => HttpResponse.json({ ok: true })),
    );
    localStorage.setItem(PASSPORT_KEY, JSON.stringify({ v: 1, number: 1000, first: { stopId: 'st_a', side: 'a', at: 1 }, stops: [], scans: 1, lastAt: 1 }));
    localStorage.setItem(AD_SEEN_KEYS.thousand, '2026-12-04T10:00:00.000Z');
    try {
      renderBoard('/transport/stop/st_a');
      await waitFor(() => expect(answers).toBe(1));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      // дочекатись, поки табло побачить відмову, і лише тоді «повернути мережу»
      await new Promise((r) => setTimeout(r, 50));
      window.dispatchEvent(new Event('online'));
      expect(await screen.findByRole('dialog', { name: 'Тисячний пасажир — це ви!' })).toBeInTheDocument();
      expect(answers).toBe(2);
    } finally {
      for (const key of ['sticker-origin', PASSPORT_KEY, AD_SEEN_KEYS.thousand]) localStorage.removeItem(key);
    }
  });

  it('a line chip, «Весь день» and a departure card reach gtag with ids only', async () => {
    const user = userEvent.setup();
    const gtag = vi.fn();
    window.gtag = gtag;
    server.use(http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(twoLinesDataset)));
    try {
      await openBoard();
      const chips = screen.getByRole('group', { name: 'Маршрути через зупинку' });
      await user.click(within(chips).getByRole('button', { name: '№3' }));
      expect(gtag).toHaveBeenCalledWith('event', 'transport_line_filter', { stop: 'st_a', line: '3', on: true });
      await user.click(within(chips).getByRole('button', { name: '№3' }));
      expect(gtag).toHaveBeenCalledWith('event', 'transport_line_filter', { stop: 'st_a', line: '3', on: false });

      await user.click(screen.getByRole('button', { name: 'Весь день' }));
      expect(gtag).toHaveBeenCalledWith('event', 'transport_full_day', { stop: 'st_a', on: true });

      await user.click(await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:30/ }));
      expect(gtag).toHaveBeenCalledWith('event', 'transport_board_card_click', expect.objectContaining({ route_id: '2' }));

      for (const call of gtag.mock.calls) {
        expect(JSON.stringify(call[2] ?? {})).not.toMatch(/Базар|Вокзал|Лікарня/);
      }
    } finally {
      Reflect.deleteProperty(window, 'gtag');
    }
  });
});

describe('редиректи зупинок (meta.stopRedirects, Docs/transport-open-protocols-2026-10.md)', () => {
  it('старий id злитої зупинки веде на чинну з тим самим query, replace', async () => {
    server.use(
      http.get(`${TEST_API_URL}/transport/dataset`, () =>
        HttpResponse.json({ ...dataset, meta: { ...dataset.meta, stopRedirects: { st_0042: 'st_c', st_a: 'st_b' } } })
      )
    );
    renderBoard('/transport/stop/st_0042?d=01.03.26&h=07%3A00');
    await waitFor(() => expect(location()).toBe('/transport/stop/st_c?d=01.03.26&h=07%3A00'));
    expect(h1().textContent).toContain('Лікарня');
  });

  it('жива зупинка не редиректиться, навіть якщо хтось вписав її ключем', async () => {
    server.use(
      http.get(`${TEST_API_URL}/transport/dataset`, () =>
        HttpResponse.json({ ...dataset, meta: { ...dataset.meta, stopRedirects: { st_a: 'st_b' } } })
      )
    );
    renderBoard(BOARD_URL);
    await waitFor(() => expect(h1().textContent).toContain('Базар'));
    expect(location()).toBe(BOARD_URL);
  });
});
