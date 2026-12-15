/**
 * Табло зупинки й «Маячок»: коли участь відкрито всім (`ridesOpen`), кнопки бачать усі, а номер просить екран поїздки;
 * закрито — лише браузер, якому сервер дозволив. Поки людина не натиснула, відвідувач без підказки запиту про доступ не
 * робить. RouteMap замокано, датасет і API — MSW.
 */
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { invalidateTransportDatasetCache } from './dataset/useTransportDataset';
import { LocalTransportStopBoardPage } from './LocalTransportStopBoardPage';
import { forgetRideConfig, RIDE_TESTER_KEY } from './ride/rideAccess';
import { RIDE_CONSENT_VERSION, RIDE_SESSION_KEY } from './ride/rideSession';

vi.mock('./RouteMap', () => ({ RouteMap: () => <div data-testid="route-map" /> }));
// «зараз» — сьогодні 08:25 за Києвом: рейс о 08:30 у вікні кнопки, о 09:00 — ні
vi.mock('./kyivTime', async (original) => ({
  ...(await original<typeof import('./kyivTime')>()),
  getKyivMinutesNow: () => 8 * 60 + 25,
  searchDateKyivOffsetDays: () => 0,
}));

const dataset = {
  stops: [
    { id: 'st_a', name: 'Базар', lat: 50.77, lng: 29.24 },
    { id: 'st_b', name: 'Вокзал', lat: 50.78, lng: 29.25 },
    { id: 'st_c', name: 'Лікарня', lat: 50.79, lng: 29.26 },
  ],
  routes: [{ id: '2', fromName: 'Базар', toName: 'Лікарня', scheme: 'city', note: '', sourceUrl: '', schedule: null }],
  routeStops: [
    { routeId: '2', stopId: 'st_a', orderThere: 1, orderBack: 3, mapOnly: false },
    { routeId: '2', stopId: 'st_b', orderThere: 2, orderBack: 2, mapOnly: false },
    { routeId: '2', stopId: 'st_c', orderThere: 3, orderBack: 1, mapOnly: false },
  ],
  trips: [
    { id: 't1', routeId: '2', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '08:30:00', blockId: null },
    { id: 't2', routeId: '2', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '09:00:00', blockId: null },
  ],
  segments: [
    { routeId: '2', fromStopId: 'st_a', toStopId: 'st_b', seconds: 240 },
    { routeId: '2', fromStopId: 'st_b', toStopId: 'st_c', seconds: 300 },
  ],
  meta: { defaultSec: 120, center: [50.768, 29.242] },
};

const rideView = {
  rideId: 7, status: 'active', phase: 'waiting', endReason: null, routeId: '2', startedAt: new Date().toISOString(), endedAt: null,
  stopsCounted: 0, minStops: 3, board: null, line: null, lastStopId: null, nextStopId: null, trip: null, sendEverySec: 15,
};

let configCalls: URL[] = [];
let starts: Array<Record<string, unknown>> = [];
let phones: Array<Record<string, unknown>> = [];

/** Участь відкрито всім, хто лишив номер */
function openToAll() {
  server.use(http.get(`${TEST_API_URL}/transport/live`, () => HttpResponse.json({ asOf: new Date().toISOString(), trips: [], warnings: [], extra: [], ridesOpen: true })));
}

/** Сервер номера: прийняв — наступна відповідь про доступ уже `after` */
function servePhone(after: Record<string, unknown>) {
  server.use(
    http.post(`${TEST_API_URL}/people/phone`, async ({ request }) => {
      phones.push((await request.json()) as Record<string, unknown>);
      serveConfig(after);
      return HttpResponse.json({ ok: true }, { status: 201 });
    }),
  );
}

function serveConfig(body: Record<string, unknown>) {
  server.use(
    http.get(`${TEST_API_URL}/transport/rides/config`, ({ request }) => {
      configCalls.push(new URL(request.url));
      return HttpResponse.json({ consentVersion: 'rides-2026-12', sendEverySec: 15, minStops: 3, ...body });
    }),
  );
}

function renderBoard(path = '/transport/stop/st_a?h=08%3A00') {
  return renderWithProviders(
    <Routes>
      <Route path="/transport/stop/:stopSlug" element={<LocalTransportStopBoardPage />} />
    </Routes>,
    { initialEntries: [path] },
  );
}

async function boardReady() {
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
  await screen.findByRole('link', { name: /відправлення 08:30/ });
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  invalidateTransportDatasetCache();
  forgetRideConfig();
  configCalls = [];
  starts = [];
  phones = [];
  server.use(
    http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(dataset)),
    http.post(`${TEST_API_URL}/transport/rides`, async ({ request }) => {
      starts.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ ride: rideView, secret: 's3cret' }, { status: 201 });
    }),
    http.post(`${TEST_API_URL}/transport/rides/points`, () => HttpResponse.json({ ride: rideView })),
  );
  serveConfig({ enabled: true, allowed: true, reason: null });
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: vi.fn(() => 1), clearWatch: vi.fn(), getCurrentPosition: vi.fn() } });
});

afterEach(() => {
  Reflect.deleteProperty(window, 'gtag');
});

describe('Табло зупинки: вхід у поїздку «Маячок»', () => {
  it('«⋯» на картці відкриває аркуш дій: «Я їду цим» — лише на рейсі у вікні й лише браузеру, якому можна', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    const gtag = vi.fn();
    window.gtag = gtag as unknown as typeof window.gtag;
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await screen.findAllByRole('button', { name: 'Я їду цим автобусом, маршрут 2' });

    await user.click(screen.getByRole('button', { name: 'Дії з рейсом №2 о 09:00: автобус тут, автобуса не було' }));
    let sheet = await screen.findByRole('dialog', { name: /№2 · 09:00 за розкладом/ });
    expect(within(sheet).queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Закрити' }));

    await user.click(screen.getByRole('button', { name: 'Дії з рейсом №2 о 08:30: я їду цим, автобус тут, автобуса не було' }));
    sheet = await screen.findByRole('dialog', { name: /№2 · 08:30 за розкладом/ });
    expect(within(sheet).getByRole('button', { name: /Автобус тут — зараз/ })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Я їду цим — увімкнути Маячок' }));
    const consent = await screen.findByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(screen.queryByRole('dialog', { name: /за розкладом/ })).toBeNull();
    await user.click(within(consent).getByRole('checkbox', { name: 'Мені вже є 14 років' }));
    await user.click(within(consent).getByRole('button', { name: 'Почати' }));
    await screen.findByRole('heading', { name: 'Чекаємо автобус' });
    expect(starts[0]).toMatchObject({ routeId: '2', tripId: 't1', stopId: 'st_a', age14: true });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_arrival_open', { route_id: '2', source: 'board', via: 'button' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ride', { action: 'open', route_id: '2', source: 'sheet' });
  });

  it('участь не відкрито всім, відвідувач без номера: «⋯» відкриває «Автобус тут» / «Автобуса не було» без «Я їду цим»', async () => {
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(screen.getByRole('button', { name: 'Дії з рейсом №2 о 08:30: автобус тут, автобуса не було' }));
    const sheet = await screen.findByRole('dialog', { name: /№2 · 08:30 за розкладом/ });
    expect(within(sheet).queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    expect(within(sheet).getByRole('button', { name: /Автобус тут — зараз/ })).toBeInTheDocument();
    expect(configCalls).toHaveLength(0);
  });

  it('участь не відкрито всім, відвідувач без номера: ні кнопки, ні запиту про доступ', async () => {
    renderBoard();
    await boardReady();
    expect(screen.queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    expect(screen.queryByText('Сідаєте в інший автобус?')).toBeNull();
    expect(screen.queryByText('Сідаєте в автобус?')).toBeNull();
    expect(configCalls).toHaveLength(0);
  });

  it('участь відкрито всім: кнопки бачить і той, хто закрив пропозицію номера; екран просить номер, а тоді — згоду на той самий рейс', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ dismissedAt: Date.now() }));
    const gtag = vi.fn();
    window.gtag = gtag as unknown as typeof window.gtag;
    openToAll();
    serveConfig({ enabled: true, allowed: false, reason: 'phone' });
    servePhone({ enabled: true, allowed: true, reason: null, points: { balance: 0, todayCredited: 0 } });
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    const button = await screen.findByRole('button', { name: 'Я їду цим автобусом, маршрут 2' });
    expect(screen.getByText('Сідаєте в інший автобус?')).toBeInTheDocument();
    // слот акцій закрито — «Маячок» від нього не залежить; сервер про доступ ще не питали
    expect(screen.queryByText(/дізнавайтесь першими/)).toBeNull();
    expect(configCalls).toHaveLength(0);

    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(dialog).toHaveTextContent('лише пасажири, які залишили номер телефону');
    expect(dialog).toHaveTextContent('ви погоджуєтесь отримувати від нас повідомлення про акції й нові функції');
    expect(within(dialog).queryByRole('button', { name: 'Почати' })).toBeNull();
    await waitFor(() => expect(configCalls).toHaveLength(1));

    // не номер — поле каже, що не так, і нікуди не йде
    const field = within(dialog).getByLabelText('Ваш номер телефону');
    await user.type(field, '123');
    await user.click(within(dialog).getByRole('button', { name: 'Залишити номер' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Перевірте номер');
    expect(phones).toHaveLength(0);

    await user.clear(field);
    await user.type(field, '067 000 00 01{Enter}');
    const age = await screen.findByRole('checkbox', { name: 'Мені вже є 14 років' });
    expect(phones).toHaveLength(1);
    expect(phones[0]).toMatchObject({ phone: '380670000001', consent: true, from: 'ride', stopId: 'st_a' });
    expect(JSON.parse(localStorage.getItem('board-promo:v1') ?? '{}')).toEqual({ phone: 'left' });
    expect(screen.queryByText(/не повʼязаний із номером/)).toBeNull();
    await user.click(age);
    await user.click(screen.getByRole('button', { name: 'Почати' }));
    await screen.findByRole('heading', { name: 'Чекаємо автобус' });
    expect(starts[0]).toMatchObject({ routeId: '2', tripId: 't1', stopId: 'st_a' });
    const rideEvents = gtag.mock.calls.filter((c) => c[1] === 'transport_ride').map((c) => c[2]);
    expect(rideEvents.map((e) => e.action)).toEqual(['open', 'phone_ask', 'phone_sent', 'start']);
    expect(JSON.stringify(gtag.mock.calls)).not.toContain('670000001');
  });

  it('«Не зараз» на кроці номера: табло як було, слот акцій лишається, кнопка питає знову', async () => {
    openToAll();
    serveConfig({ enabled: true, allowed: false, reason: 'phone' });
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    expect(await screen.findByText(/дізнавайтесь першими/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Не зараз' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(localStorage.getItem('board-promo:v1')).toBeNull();
    expect(screen.getByText(/дізнавайтесь першими/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Я їду маршрутом 2' }));
    expect(await screen.findByLabelText('Ваш номер телефону')).toBeInTheDocument();
  });

  it('номер лишили, а сервер однаково не пускає: кажемо про це на тому самому полі, без згоди', async () => {
    openToAll();
    serveConfig({ enabled: true, allowed: false, reason: 'phone' });
    servePhone({ enabled: true, allowed: false, reason: 'phone' });
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    await user.type(await screen.findByLabelText('Ваш номер телефону'), '0670000001{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('З цим номером увімкнути «Маячок» не вдалося');
    expect(screen.queryByRole('button', { name: 'Почати' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Залишити номер' })).toBeEnabled();
  });

  it('забагато спроб номера: текст сервера під полем', async () => {
    openToAll();
    serveConfig({ enabled: true, allowed: false, reason: 'phone' });
    server.use(http.post(`${TEST_API_URL}/people/phone`, () => HttpResponse.json({ error: 'Забагато спроб. Спробуйте пізніше.' }, { status: 429 })));
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    await user.type(await screen.findByLabelText('Ваш номер телефону'), '0670000001{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Забагато спроб');
    expect(localStorage.getItem('board-promo:v1')).toBeNull();
  });

  it('номер уже привʼязано деінде, а браузер цього не знав: екран сам переходить до згоди', async () => {
    openToAll();
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    expect(await screen.findByRole('checkbox', { name: 'Мені вже є 14 років' })).toBeInTheDocument();
    expect(phones).toHaveLength(0);
  });

  it('участь відкрито всім, але цей номер відключено: кнопок немає', async () => {
    openToAll();
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    serveConfig({ enabled: true, allowed: false, reason: 'blocked' });
    renderBoard();
    await boardReady();
    await waitFor(() => expect(configCalls).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Я їду/ })).toBeNull());
  });

  it('браузер лишав номер і сервер дозволив: кнопка лише на найближчому рейсі, під картками — «інший автобус»', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    renderBoard();
    await boardReady();
    const buttons = await screen.findAllByRole('button', { name: 'Я їду цим автобусом, маршрут 2' });
    expect(buttons).toHaveLength(1);
    const near = screen.getByRole('link', { name: /відправлення 08:30/ }).closest('li') as HTMLElement;
    expect(within(near).getByRole('button', { name: /Я їду цим/ })).toBeInTheDocument();
    const later = screen.getByRole('link', { name: /відправлення 09:00/ }).closest('li') as HTMLElement;
    expect(within(later).queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    // кнопка на картці є — блок «інший автобус» під усіма картками, не серед них
    const other = screen.getByText('Сідаєте в інший автобус?');
    expect(other.closest('.lt-board-cards')).toBeNull();
    expect(screen.queryByText('Сідаєте в автобус?')).toBeNull();
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].searchParams.get('clientId')).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    // Малин — типове місто: параметра city немає
    expect(configCalls[0].searchParams.has('city')).toBe(false);
  });

  it('до найближчого рейсу ще далеко (кнопки нема на жодній картці): блок «Маячка» — серед карток і каже, коли зʼявиться кнопка', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    const user = userEvent.setup();
    // табло з 08:45: лишається рейс о 09:00, а «зараз» 08:25 — до нього 35 хв
    renderBoard('/transport/stop/st_a?h=08%3A45');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Зупинка «Базар»'), { timeout: 5000 });
    const card = (await screen.findByRole('link', { name: /відправлення 09:00/ })).closest('li') as HTMLElement;
    const title = await screen.findByText('Сідаєте в автобус?');
    expect(screen.queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    const block = title.closest('li') as HTMLElement;
    // у списку карток, одразу під найближчими рейсами
    expect(block.parentElement).toHaveClass('lt-board-cards');
    expect(card.nextElementSibling).toBe(block);
    expect(block).toHaveTextContent('Маячок');
    expect(block).toHaveTextContent('Кнопка «Я їду цим» зʼявиться на картці рейсу за 10 хв до відправлення');
    expect(screen.queryByText('Сідаєте в інший автобус?')).toBeNull();
    // маршрут звідси так само відкриває згоду на поїздку
    await user.click(within(block).getByRole('button', { name: 'Я їду маршрутом 2' }));
    expect(await screen.findByRole('dialog', { name: 'Поїздка з Маячком' })).toBeInTheDocument();
  });

  it('екран поїздки закрили — табло питає сервер знову: наступна згода бачить свіжий ліміт доби', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    serveConfig({ enabled: true, allowed: true, reason: null, reward: { tiers: [{ minStops: 3, points: 1 }], dailyLimit: 2, payoutPoints: 10, payoutUah: 100 }, points: { balance: 1, todayCredited: 1 } });
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    let consent = await screen.findByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(consent).not.toHaveTextContent('Сьогодні вже зараховано');
    // тим часом поїздку зараховано: сервер тепер каже 2 з 2
    serveConfig({ enabled: true, allowed: true, reason: null, reward: { tiers: [{ minStops: 3, points: 1 }], dailyLimit: 2, payoutPoints: 10, payoutUah: 100 }, points: { balance: 2, todayCredited: 2 } });
    await user.click(within(consent).getByRole('button', { name: 'Не зараз' }));
    await waitFor(() => expect(configCalls).toHaveLength(2));
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    consent = await screen.findByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(consent).toHaveTextContent('Сьогодні вже зараховано 2 поїздки');
  });

  it('«Я їду цим» → згода → «Почати»: старт несе рейс картки й зупинку табло', async () => {
    const gtag = vi.fn();
    window.gtag = gtag as unknown as typeof window.gtag;
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: /Я їду цим/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(dialog).toHaveTextContent('→ Лікарня');
    expect(starts).toHaveLength(0);
    // без «Мені вже є 14 років» почати не можна
    expect(within(dialog).getByRole('button', { name: 'Почати' })).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Мені вже є 14 років' }));
    await user.click(within(dialog).getByRole('button', { name: 'Почати' }));
    await screen.findByRole('heading', { name: 'Чекаємо автобус' });
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ routeId: '2', tripId: 't1', stopId: 'st_a', consent: true, age14: true, consentVersion: RIDE_CONSENT_VERSION });
    expect(starts[0].clientRideId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(JSON.parse(localStorage.getItem(RIDE_SESSION_KEY) ?? '{}')).toMatchObject({ rideId: 7, routeId: '2' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ride', { action: 'open', route_id: '2', source: 'card' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ride', { action: 'start', route_id: '2', picked: true });
  });

  it('«інший автобус»: поїздка маршрутом без рейсу', async () => {
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    const user = userEvent.setup();
    renderBoard();
    await boardReady();
    await user.click(await screen.findByRole('button', { name: 'Я їду маршрутом 2' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Мені вже є 14 років' }));
    await user.click(within(dialog).getByRole('button', { name: 'Почати' }));
    await screen.findByRole('heading', { name: 'Чекаємо автобус' });
    expect(starts[0]).toMatchObject({ routeId: '2', stopId: 'st_a' });
    expect(starts[0]).not.toHaveProperty('tripId');
  });

  it('сервер не дозволив — кнопок немає; тестувальникові з ?ride=1 пояснюємо чому', async () => {
    serveConfig({ enabled: true, allowed: false, reason: 'testers' });
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    const first = renderBoard();
    await boardReady();
    await waitFor(() => expect(configCalls).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Я їду цим/ })).toBeNull();
    expect(screen.queryByText(/Маячок:/)).toBeNull();
    first.unmount();

    forgetRideConfig();
    localStorage.clear();
    renderBoard('/transport/stop/st_a?h=08%3A00&ride=1');
    await boardReady();
    expect(await screen.findByText(/поїздки зараз відкриті лише тестовим номерам/)).toBeInTheDocument();
    expect(localStorage.getItem(RIDE_TESTER_KEY)).toBe('1');
    expect(screen.queryByRole('button', { name: /Я їду цим/ })).toBeNull();
  });

  it('вимкнено на сервері (аварійний вимикач) — кнопок немає навіть у того, хто лишав номер', async () => {
    serveConfig({ enabled: false, allowed: false, reason: 'off' });
    localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    renderBoard();
    await boardReady();
    await waitFor(() => expect(configCalls).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Я їду цим/ })).toBeNull();
  });

  it('поїздка зі сховища (перезавантажили сторінку) повертає екран сама', async () => {
    localStorage.setItem(
      RIDE_SESSION_KEY,
      JSON.stringify({ clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', stopId: 'st_a', startedAt: Date.now(), rideId: 7, secret: 's3cret', view: rideView }),
    );
    renderBoard();
    expect(await screen.findByRole('heading', { name: 'Чекаємо автобус' }, { timeout: 5000 })).toBeInTheDocument();
    expect(starts).toHaveLength(0);
  });

  it('старт, якого сервер так і не прийняв, на наступному табло сам не починається', async () => {
    localStorage.setItem(
      RIDE_SESSION_KEY,
      JSON.stringify({ clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', tripId: 't1', stopId: 'st_a', startedAt: Date.now() }),
    );
    renderBoard();
    await boardReady();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(starts).toHaveLength(0);
    expect(localStorage.getItem(RIDE_SESSION_KEY)).toBeNull();
  });

  it('поїздка іншого міста на цьому табло не відкривається', async () => {
    localStorage.setItem(
      RIDE_SESSION_KEY,
      JSON.stringify({ clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Korosten', routeId: '2', startedAt: Date.now(), rideId: 7, secret: 's3cret' }),
    );
    renderBoard();
    await boardReady();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
