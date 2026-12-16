/**
 * Екран поїздки «Маячок»: згода → поїздка → підсумок. API й геолокація підставні, час — фальшиві таймери.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { RideView } from '@/types';
import { RIDE_CONSENT_VERSION, RIDE_SESSION_KEY } from './rideSession';

const api = vi.hoisted(() => ({ startRide: vi.fn(), sendRidePoints: vi.fn(), endRide: vi.fn() }));
vi.mock('@/api/client', () => ({ apiClient: api }));

import RideScreen from './RideScreen';

const view = (patch: Partial<RideView> = {}): RideView => ({
  rideId: 7,
  status: 'active',
  phase: 'waiting',
  endReason: null,
  routeId: '2',
  startedAt: new Date().toISOString(),
  endedAt: null,
  stopsCounted: 0,
  minStops: 3,
  board: null,
  line: null,
  lastStopId: null,
  nextStopId: null,
  trip: null,
  sendEverySec: 5,
  ...patch,
});

const NAMES: Record<string, string> = { st_a: 'Базар', st_b: 'Вокзал', st_c: 'Лікарня', st_d: 'Поліклініка' };
const LINE = ['st_a', 'st_b', 'st_c', 'st_d'].map((id) => ({ id, name: NAMES[id] }));

let emitFix: ((lat: number, lng: number) => void) | null = null;
let gtag: ReturnType<typeof vi.fn>;
const onClose = vi.fn();

function renderScreen(props: Partial<Parameters<typeof RideScreen>[0]> = {}) {
  return render(
    <RideScreen
      city="Malyn"
      clientId="visitor-0001"
      target={{ routeId: '2', tripId: 't1', stopId: 'st_a', destination: 'Лікарня' }}
      stopName={(id) => NAMES[id] ?? id}
      lineStops={() => LINE}
      onClose={onClose}
      {...props}
    />,
  );
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Згода: «Мені вже є 14 років» → «Почати» */
function begin() {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Мені вже є 14 років' }));
  fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  onClose.mockReset();
  api.startRide.mockReset().mockResolvedValue({ ride: view(), secret: 's3cret' });
  api.sendRidePoints.mockReset().mockResolvedValue({ ride: view() });
  api.endRide.mockReset().mockResolvedValue({ ride: view({ status: 'ended', phase: 'ended', endReason: 'user' }) });
  emitFix = null;
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition: vi.fn((ok: PositionCallback) => {
        emitFix = (latitude, longitude) => ok({ coords: { latitude, longitude, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition);
        return 1;
      }),
      clearWatch: vi.fn(),
    },
  });
  gtag = vi.fn();
  window.gtag = gtag as unknown as typeof window.gtag;
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'gtag');
});

describe('RideScreen', () => {
  it('сервер не пускає (`gate: denied`): відмова замість згоди, Esc закриває', () => {
    renderScreen({ gate: 'denied' });
    expect(screen.getByRole('alert')).toHaveTextContent('Поїздки зараз недоступні');
    expect(screen.queryByRole('button', { name: 'Почати' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('згода каже, що збираємо й навіщо; «Не зараз» закриває й нічого не шле', () => {
    renderScreen();
    const dialog = screen.getByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(dialog).toHaveTextContent('Місце телефона (GPS) від «Почати» до кінця поїздки');
    expect(dialog).toHaveTextContent('Тримайте цю сторінку відкритою');
    expect(dialog).toHaveTextContent('№2');
    fireEvent.click(screen.getByRole('button', { name: 'Не зараз' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.startRide).not.toHaveBeenCalled();
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it('«Почати» → чекаємо автобус → їдемо: наступна зупинка, шматок лінії, зараховані зупинки', async () => {
    renderScreen();
    begin();
    await advance(0);
    expect(api.startRide).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'visitor-0001', routeId: '2', tripId: 't1', stopId: 'st_a', consent: true, age14: true, consentVersion: RIDE_CONSENT_VERSION }));
    expect(screen.getByRole('heading', { name: 'Чекаємо автобус' })).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('Ваша зупинкаБазар');
    expect(JSON.parse(localStorage.getItem(RIDE_SESSION_KEY) ?? '{}')).toMatchObject({ rideId: 7, secret: 's3cret' });

    api.sendRidePoints.mockResolvedValue({
      ride: view({ phase: 'riding', stopsCounted: 2, board: { stopId: 'st_a', at: new Date().toISOString(), seated: true }, line: { key: 'there', direction: 'there', variantId: null }, lastStopId: 'st_b', nextStopId: 'st_c' }),
    });
    act(() => emitFix?.(50.77, 29.24));
    await advance(5000);
    expect(api.sendRidePoints).toHaveBeenCalledWith(expect.objectContaining({ rideId: 7, secret: 's3cret', fixes: [expect.objectContaining({ lat: 50.77, lng: 29.24, acc: 10 })] }));
    expect(screen.getByRole('heading', { name: 'Їдемо' })).toBeInTheDocument();
    expect(screen.getByText('Наступна зупинка')).toBeInTheDocument();
    const line = screen.getByRole('list', { name: 'Зупинки попереду' });
    expect(line).toHaveTextContent('Вокзал');
    expect(line).toHaveTextContent('Лікарня');
    expect(line).toHaveTextContent('наступна');
    expect(screen.getByText('2 зупинки з 3 · ще одна, і поїздку зараховано')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Зараховані зупинки' })).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('GPS: сигнал є')).toBeInTheDocument();
  });

  it('сервер завершив поїздку — підсумок зі шляхом; «До розкладу» закриває', async () => {
    renderScreen();
    begin();
    await advance(0);
    api.sendRidePoints.mockResolvedValue({
      ride: view({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 3, board: { stopId: 'st_a', at: new Date().toISOString(), seated: true }, lastStopId: 'st_d' }),
    });
    act(() => emitFix?.(50.78, 29.25));
    await advance(5000);
    expect(screen.getByRole('heading', { name: 'Ви вийшли — поїздку завершено' })).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('3 зупинки');
    expect(dialog).toHaveTextContent('Базар → Поліклініка');
    expect(localStorage.getItem(RIDE_SESSION_KEY)).toBeNull();
    expect(navigator.geolocation.clearWatch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'До розкладу' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('згода (фаза 4б): правила балів із сервера; без «Мені вже є 14 років» «Почати» не працює', () => {
    renderScreen({
      config: {
        enabled: true,
        allowed: true,
        reason: null,
        reward: { tiers: [{ minStops: 4, points: 1 }], dailyLimit: 3, payoutPoints: 20, payoutUah: 150 },
        points: { balance: 5, todayCredited: 3 },
      },
    });
    const dialog = screen.getByRole('dialog', { name: 'Поїздка з Маячком' });
    expect(dialog).toHaveTextContent('Від 4 зупинок — 1 бал. Зараховуємо до 3 поїздок на добу. 20 балів — поповнення мобільного на 150 ₴ на ваш номер.');
    expect(dialog).toHaveTextContent('Сьогодні вже зараховано 3 поїздки');
    expect(dialog).not.toHaveTextContent('Тестовий режим');
    // правила участі й політику власник пише з юристами окремо: екран згоди нікуди не посилає
    expect(screen.queryByRole('link')).toBeNull();
    const go = screen.getByRole('button', { name: 'Почати' });
    expect(go).toBeDisabled();
    fireEvent.click(go);
    expect(api.startRide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Мені вже є 14 років' }));
    expect(go).toBeEnabled();
  });

  it('браузер без номера (адмін) — згода попереджає, що балів не буде', () => {
    renderScreen({ config: { enabled: true, allowed: true, reason: null, points: null } });
    expect(screen.getByRole('dialog')).toHaveTextContent('Цей браузер не повʼязаний із номером телефону — бали за поїздку не нарахуємо.');
  });

  it('підсумок із балами: «+1 бал» і баланс, без «Тестовий режим»', async () => {
    renderScreen();
    begin();
    await advance(0);
    api.sendRidePoints.mockResolvedValue({
      ride: view({
        status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 4, board: { stopId: 'st_a', at: new Date().toISOString(), seated: true }, lastStopId: 'st_d',
        reward: { status: 'credited', points: 1, balance: 3, payoutPoints: 10, payoutUah: 100 },
      }),
    });
    act(() => emitFix?.(50.78, 29.25));
    await advance(5000);
    const done = screen.getByRole('dialog');
    expect(done).toHaveTextContent('+1 бал');
    expect(done).toHaveTextContent('Тепер у вас 3 бали з 10. За 10 балів поповнимо мобільний на 100 ₴.');
    expect(done).not.toHaveTextContent('Тестовий режим');
  });

  it('сервер чекає новіший текст згоди (409) — пояснення, а не «не вдалося»', async () => {
    api.startRide.mockReset().mockRejectedValue(Object.assign(new Error('Consent text changed'), { status: 409 }));
    renderScreen();
    begin();
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Поїздка не почалась' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Умови поїздок оновились. Оновіть сторінку й почніть ще раз.');
  });

  it('«Завершити поїздку» шле мить натискання; без мережі кнопка чекає', async () => {
    renderScreen();
    begin();
    await advance(0);
    api.endRide.mockRejectedValueOnce(new Error('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Завершити поїздку' }));
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Завершуємо поїздку…' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Завершуємо…' })).toBeDisabled();
    expect(screen.getByText(/Немає мережі/)).toBeInTheDocument();
    await advance(4000);
    expect(api.endRide).toHaveBeenCalledTimes(2);
    expect(api.endRide.mock.calls[1][0]).toMatchObject({ rideId: 7, secret: 's3cret', pressedAt: api.endRide.mock.calls[0][0].pressedAt });
    expect(screen.getByRole('heading', { name: 'Поїздку завершено' })).toBeInTheDocument();
  });

  it('сервер відмовив у старті — пояснення й «Закрити»', async () => {
    api.startRide.mockRejectedValue(Object.assign(new Error('Rides are not available'), { status: 403 }));
    renderScreen();
    begin();
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Поїздка не почалась' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Поїздки зараз недоступні для цього телефона.');
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('поїздка зі сховища відкривається одразу на екрані поїздки, без згоди й без нового старту', async () => {
    const resume = { clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', stopId: 'st_a', startedAt: Date.now(), rideId: 7, secret: 's3cret', view: view({ phase: 'riding', stopsCounted: 1, line: { key: 'there', direction: 'there' as const, variantId: null }, lastStopId: 'st_a', nextStopId: 'st_b' }) };
    // одразу після повернення сторінка питає сервер, що з поїздкою (порожнім пакетом)
    api.sendRidePoints.mockResolvedValue({ ride: resume.view });
    renderScreen({ resume, target: resume });
    expect(screen.getByRole('heading', { name: 'Їдемо' })).toBeInTheDocument();
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Їдемо' })).toBeInTheDocument();
    expect(api.sendRidePoints).toHaveBeenCalledWith(expect.objectContaining({ rideId: 7, secret: 's3cret', fixes: [] }));
    expect(api.startRide).not.toHaveBeenCalled();
    expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1);
  });

  it('«Схоже, ви вийшли»: питання з зупинкою й строком; «Ні, я ще їду» шле відповідь і повертає «Їдемо»', async () => {
    const riding = view({ phase: 'riding', stopsCounted: 3, line: { key: 'there', direction: 'there' as const, variantId: null }, lastStopId: 'st_c', nextStopId: 'st_d' });
    const resume = { clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', stopId: 'st_a', startedAt: Date.now(), rideId: 7, secret: 's3cret', view: riding };
    const alighting = { stopId: 'st_c', at: '2026-12-09T06:19:00.000Z', until: '2026-12-09T06:19:30.000Z' };
    api.sendRidePoints.mockResolvedValue({ ride: { ...riding, alighting } });
    renderScreen({ resume, target: resume });
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Схоже, ви вийшли' })).toBeInTheDocument();
    expect(screen.getByText('Ви вийшли на зупинці?')).toBeInTheDocument();
    expect(screen.getByText('Лікарня')).toBeInTheDocument();
    // строк словами: типові 30 с — «пів хвилини»
    expect(screen.getByRole('status')).toHaveTextContent('Інакше поїздка завершиться сама за пів хвилини.');
    expect(screen.queryByRole('list', { name: 'Зупинки попереду' })).toBeNull();

    api.sendRidePoints.mockResolvedValue({ ride: { ...riding, alighting: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Ні, я ще їду' }));
    await advance(0);
    expect(api.sendRidePoints).toHaveBeenLastCalledWith(expect.objectContaining({ rideId: 7, secret: 's3cret', stillRidingAt: expect.any(Number) }));
    expect(screen.getByRole('heading', { name: 'Їдемо' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ні, я ще їду' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Завершити поїздку' })).toBeInTheDocument();
  });

  it('«Так, завершити поїздку» на питанні — звичайне завершення', async () => {
    const riding = view({ phase: 'riding', stopsCounted: 3, line: { key: 'there', direction: 'there' as const, variantId: null }, lastStopId: 'st_c', nextStopId: 'st_d' });
    const resume = { clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', stopId: 'st_a', startedAt: Date.now(), rideId: 7, secret: 's3cret', view: riding };
    api.sendRidePoints.mockResolvedValue({ ride: { ...riding, alighting: { stopId: 'st_c', at: '2026-12-09T06:19:00.000Z', until: '2026-12-09T06:21:00.000Z' } } });
    api.endRide.mockResolvedValue({ ride: view({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 3, board: { stopId: 'st_a', at: new Date().toISOString(), seated: false }, lastStopId: 'st_c' }) });
    renderScreen({ resume, target: resume });
    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: 'Так, завершити поїздку' }));
    await advance(0);
    expect(api.endRide).toHaveBeenCalledWith(expect.objectContaining({ rideId: 7, secret: 's3cret' }));
    expect(screen.getByText('Базар → Лікарня')).toBeInTheDocument();
  });

  it('Esc не обриває поїздку, що триває, але закриває згоду', async () => {
    renderScreen();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockReset();
    begin();
    await advance(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(api.endRide).not.toHaveBeenCalled();
  });

  it('GA4 отримує лише дію, маршрут і підсумок — без координат і зупинок', async () => {
    renderScreen();
    begin();
    await advance(0);
    api.sendRidePoints.mockResolvedValue({ ride: view({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 3, lastStopId: 'st_d' }) });
    act(() => emitFix?.(50.7712, 29.2434));
    await advance(5000);
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ride', { action: 'start', route_id: '2', picked: true });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ride', { action: 'end', route_id: '2', reason: 'alighted', stops: 3 });
    const sent = JSON.stringify(gtag.mock.calls);
    expect(sent).not.toMatch(/50\.77|29\.24|st_a|st_d|s3cret|visitor-0001/);
  });

  it('«Назад» посеред поїздки лишає людину на екрані поїздки й підказує, як вийти', async () => {
    renderScreen();
    begin();
    await advance(0);
    expect(window.history.state).toMatchObject({ rideGuard: true });
    const length = window.history.length;
    // «Назад» забрав запис-запобіжник: браузер уже на попередньому записі тієї самої адреси
    window.history.replaceState(null, '');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    expect(window.history.state).toMatchObject({ rideGuard: true });
    expect(window.history.length).toBe(length + 1);
    expect(screen.getByText('Щоб вийти, спершу натисніть «Завершити поїздку»')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Чекаємо автобус' })).toBeInTheDocument();
    expect(navigator.geolocation.clearWatch).not.toHaveBeenCalled();
  });

  it('поїздку забрала інша вкладка — ця знімає GPS і каже, де поїздка', async () => {
    const resume = { clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '2', stopId: 'st_a', startedAt: Date.now(), rideId: 7, secret: 's3cret', view: view({ phase: 'riding' }) };
    renderScreen({ resume, target: resume });
    await advance(0);
    const calls = api.sendRidePoints.mock.calls.length;
    // інша вкладка відкрила табло й записала себе власником
    localStorage.setItem(RIDE_SESSION_KEY, JSON.stringify({ ...resume, owner: 'other-tab-0001' }));
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: RIDE_SESSION_KEY }));
    });
    await advance(0);
    expect(screen.getByRole('heading', { name: 'Поїздка в іншій вкладці' })).toBeInTheDocument();
    expect(navigator.geolocation.clearWatch).toHaveBeenCalled();
    await advance(20_000);
    expect(api.sendRidePoints).toHaveBeenCalledTimes(calls);
    expect(JSON.parse(localStorage.getItem(RIDE_SESSION_KEY) ?? '{}').owner).toBe('other-tab-0001');
    fireEvent.click(screen.getByRole('button', { name: 'До розкладу' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(RIDE_SESSION_KEY)).not.toBeNull();
  });

  it('поки екран відкрито, сторінка під ним недоступна', () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
    const { unmount } = renderScreen();
    expect(root).toHaveAttribute('aria-hidden', 'true');
    unmount();
    expect(root).not.toHaveAttribute('aria-hidden');
    root.remove();
  });
});
