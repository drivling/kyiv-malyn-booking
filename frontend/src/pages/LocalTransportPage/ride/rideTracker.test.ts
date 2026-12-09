/**
 * «Маячок»: трекер поїздки у браузері — буфер, пакети, повтори, завершення. Геолокація, API, годинник і сховище
 * підставні, час рухає `tick()`.
 */
import { describe, expect, it, vi } from 'vitest';
import type { RideFix, RideView } from '@/types';
import { RIDE_CONSENT_VERSION, RIDE_SESSION_KEY, RIDE_BUFFER_KEY, createRideStore, type RideSession } from './rideSession';
import { MIN_FIX_GAP_MS, NOT_FOUND_LIMIT, RIDE_BATCH_MAX, START_ATTEMPTS, createRideTracker, type GeoLike, type RideApi, type RideEvent } from './rideTracker';

const T0 = Date.UTC(2026, 11, 7, 8, 0, 0);

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const view = (patch: Partial<RideView> = {}): RideView => ({
  rideId: 7,
  status: 'active',
  phase: 'waiting',
  endReason: null,
  routeId: '9',
  startedAt: new Date(T0).toISOString(),
  endedAt: null,
  stopsCounted: 0,
  minStops: 3,
  board: null,
  line: null,
  lastStopId: null,
  nextStopId: null,
  trip: null,
  sendEverySec: 15,
  ...patch,
});

const httpError = (status?: number) => Object.assign(new Error(status ? `HTTP ${status}` : 'Failed to fetch'), status ? { status } : {});

function setup(opts: { session?: Partial<RideSession>; geo?: boolean } = {}) {
  let clock = T0;
  const local = memoryStorage();
  const tab = memoryStorage();
  const store = createRideStore(local, tab);
  const api = {
    start: vi.fn<RideApi['start']>(async () => ({ ride: view(), secret: 's3cret' })),
    points: vi.fn<RideApi['points']>(async () => ({ ride: view({ phase: 'riding' }) })),
    end: vi.fn<RideApi['end']>(async () => ({ ride: view({ status: 'ended', phase: 'ended', endReason: 'user', stopsCounted: 2 }) })),
  };
  let onPos: Parameters<GeoLike['watchPosition']>[0] | null = null;
  let onErr: Parameters<GeoLike['watchPosition']>[1] | null = null;
  const geo: GeoLike = {
    watchPosition: vi.fn((ok, fail) => {
      onPos = ok;
      onErr = fail ?? null;
      return 1;
    }),
    clearWatch: vi.fn(() => {
      onPos = null;
    }),
  };
  const events: RideEvent[] = [];
  const session: RideSession = { clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '9', tripId: 't-9-1', stopId: 'st_0004', startedAt: T0, ...opts.session };
  const tracker = createRideTracker(
    { api, geo: opts.geo === false ? null : geo, store, now: () => clock, cityField: (c) => (c === 'Malyn' ? {} : { city: c }), onEvent: (e) => events.push(e) },
    session,
  );
  return {
    tracker,
    api,
    geo,
    events,
    local,
    tab,
    store,
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    /** точка GPS «зараз» */
    fix: (lat = 50.77, lng = 29.24, accuracy = 12) => onPos?.({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: clock }),
    geoError: (code: number) => onErr?.({ code }),
    watching: () => onPos !== null,
  };
}

/** Старт дійшов, поїздка активна */
async function started(opts: Parameters<typeof setup>[0] = {}) {
  const s = setup(opts);
  s.tracker.begin();
  await s.tracker.tick();
  expect(s.tracker.getState().step).toBe('active');
  return s;
}

describe('rideTracker — старт', () => {
  it('begin вмикає GPS і шле старт; відповідь робить поїздку активною й лягає у сховище', async () => {
    const s = setup();
    s.tracker.begin();
    // до відповіді сервера поїздки у сховищі немає
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    expect(s.geo.watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ enableHighAccuracy: true }));
    await s.tracker.tick();
    expect(s.api.start).toHaveBeenCalledWith({ clientId: 'visitor-0001', clientRideId: 'ride-0001', routeId: '9', tripId: 't-9-1', stopId: 'st_0004', consent: true, age14: true, consentVersion: RIDE_CONSENT_VERSION });
    expect(s.tracker.getState()).toMatchObject({ step: 'active', view: { rideId: 7 }, failure: null });
    const saved = JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}');
    expect(saved).toMatchObject({ rideId: 7, secret: 's3cret', clientRideId: 'ride-0001' });
    expect(s.events).toEqual([{ action: 'start', routeId: '9', picked: true }]);
  });

  it('інше місто йде в тілі запитів, а без рейсу («інший автобус») tripId немає', async () => {
    const s = setup({ session: { city: 'Korosten', tripId: undefined } });
    s.tracker.begin();
    await s.tracker.tick();
    expect(s.api.start).toHaveBeenCalledWith({ clientId: 'visitor-0001', clientRideId: 'ride-0001', routeId: '9', stopId: 'st_0004', consent: true, age14: true, consentVersion: RIDE_CONSENT_VERSION, city: 'Korosten' });
    expect(s.events[0]).toEqual({ action: 'start', routeId: '9', picked: false });
  });

  it('без мережі старт повторюється з тим самим clientRideId, а точки тим часом копляться', async () => {
    const s = setup();
    s.api.start.mockRejectedValueOnce(httpError()).mockRejectedValueOnce(httpError(502));
    s.tracker.begin();
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ step: 'starting', offline: true });
    s.fix();
    await s.tracker.tick(); // ще не час повторювати
    expect(s.api.start).toHaveBeenCalledTimes(1);
    s.advance(3000);
    await s.tracker.tick();
    s.advance(6000);
    await s.tracker.tick();
    expect(s.api.start).toHaveBeenCalledTimes(3);
    expect(new Set(s.api.start.mock.calls.map((c) => c[0].clientRideId))).toEqual(new Set(['ride-0001']));
    expect(s.tracker.getState()).toMatchObject({ step: 'active', offline: false, pending: 1 });
  });

  it('мережі так і немає — «спробувати ще раз»; retryStart починає знову', async () => {
    const s = setup();
    s.api.start.mockRejectedValue(httpError());
    s.tracker.begin();
    for (let i = 0; i < START_ATTEMPTS; i += 1) {
      await s.tracker.tick();
      s.advance(20_000);
    }
    expect(s.tracker.getState()).toMatchObject({ step: 'failed', failure: 'network' });
    expect(s.watching()).toBe(false);
    // старт не дійшов — у сховищі поїздки немає: закриють вкладку, і наступне табло нічого не почне саме
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    s.api.start.mockResolvedValue({ ride: view(), secret: 's3cret' });
    await s.tracker.retryStart();
    expect(s.tracker.getState().step).toBe('active');
    expect(s.watching()).toBe(true);
  });

  it.each([
    [403, 'access'],
    [404, 'route'],
    [429, 'limit'],
    [400, 'invalid'],
  ] as const)('відмова сервера %i остаточна: %s, сховище чисте', async (status, failure) => {
    const s = setup();
    s.api.start.mockRejectedValue(httpError(status));
    s.tracker.begin();
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ step: 'failed', failure });
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    expect(s.events).toEqual([{ action: 'fail', routeId: '9', reason: failure }]);
    expect(s.api.start).toHaveBeenCalledTimes(1);
  });

  it('«Скасувати» до старту нічого не шле на сервер', async () => {
    const s = setup();
    s.api.start.mockRejectedValue(httpError());
    s.tracker.begin();
    await s.tracker.tick();
    await s.tracker.end();
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', cancelled: true });
    expect(s.api.end).not.toHaveBeenCalled();
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
  });
});

describe('rideTracker — точки', () => {
  it('точки частіші за MIN_FIX_GAP_MS не беруться; координати округлено, точність — ціла', async () => {
    const s = await started();
    s.fix(50.7712345678, 29.2412345678, 11.6);
    s.advance(1000);
    s.fix();
    s.advance(MIN_FIX_GAP_MS - 1000);
    s.fix(50.772, 29.242, 9);
    expect(s.tracker.getState()).toMatchObject({ pending: 2, gps: 'ok' });
    const stored: RideFix[] = JSON.parse(s.tab.data.get(RIDE_BUFFER_KEY) ?? '[]');
    expect(stored[0]).toEqual({ t: T0, lat: 50.771235, lng: 29.241235, acc: 12 });
    expect(stored[1].t).toBe(T0 + MIN_FIX_GAP_MS);
  });

  it('пакет іде раз на sendEverySec, найстаріші першими; після відповіді буфер порожній', async () => {
    const s = await started();
    for (let i = 0; i < 5; i += 1) {
      s.fix(50.77 + i * 0.001);
      s.advance(3000);
      await s.tracker.tick();
    }
    expect(s.api.points).toHaveBeenCalledTimes(1);
    const body = s.api.points.mock.calls[0][0];
    expect(body).toMatchObject({ rideId: 7, secret: 's3cret', sentAt: T0 + 15_000 });
    expect(body.fixes.map((f) => f.t)).toEqual([T0, T0 + 3000, T0 + 6000, T0 + 9000, T0 + 12_000]);
    expect(s.tracker.getState()).toMatchObject({ pending: 0, view: { phase: 'riding' } });
    expect(s.tab.data.has(RIDE_BUFFER_KEY)).toBe(false);
  });

  it('немає мережі або 5xx: точки лишаються й ідуть наступним пакетом разом із новими', async () => {
    const s = await started();
    s.api.points.mockRejectedValueOnce(httpError()).mockRejectedValueOnce(httpError(503));
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ offline: true, pending: 1, step: 'active' });
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.api.points).toHaveBeenCalledTimes(3);
    expect(s.api.points.mock.calls[2][0].fixes).toHaveLength(3);
    expect(s.tracker.getState()).toMatchObject({ offline: false, pending: 0 });
  });

  it('накопичене без мережі йде пакетами не більше RIDE_BATCH_MAX, одразу один за одним', async () => {
    const s = await started();
    s.api.points.mockRejectedValueOnce(httpError());
    for (let i = 0; i < RIDE_BATCH_MAX + 60; i += 1) {
      s.fix(50.7 + i * 0.0001);
      s.advance(3000);
    }
    await s.tracker.tick(); // не дійшло
    s.advance(15_000);
    await s.tracker.tick();
    const sizes = s.api.points.mock.calls.slice(1).map((c) => c[0].fixes.length);
    expect(sizes).toEqual([RIDE_BATCH_MAX, 60]);
    const first = s.api.points.mock.calls[1][0].fixes;
    const second = s.api.points.mock.calls[2][0].fixes;
    expect(first[0].t).toBeLessThan(second[0].t);
    expect(s.tracker.getState().pending).toBe(0);
  });

  it('пакет, який сервер відхилив (400), повторно не шлеться', async () => {
    const s = await started();
    s.api.points.mockRejectedValueOnce(httpError(400));
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ pending: 0, step: 'active' });
  });

  it('404 — ще не кінець; лише кілька поспіль означають, що поїздки на сервері немає', async () => {
    const s = await started();
    s.api.points.mockRejectedValue(httpError(404));
    for (let i = 0; i < NOT_FOUND_LIMIT - 1; i += 1) {
      s.fix(50.77 + i * 0.001);
      s.advance(15_000);
      await s.tracker.tick();
    }
    expect(s.tracker.getState()).toMatchObject({ step: 'active', lost: false });
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', lost: true });
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    expect(s.events[s.events.length - 1]).toEqual({ action: 'end', routeId: '9', reason: 'lost', stops: 0 });
  });

  it('одна вдала відповідь скидає лік 404', async () => {
    const s = await started();
    for (let round = 0; round < 3; round += 1) {
      for (let i = 0; i < NOT_FOUND_LIMIT - 1; i += 1) {
        s.api.points.mockRejectedValueOnce(httpError(404));
        s.fix(50.77 + round * 0.01 + i * 0.001);
        s.advance(15_000);
        await s.tracker.tick();
      }
      s.advance(15_000);
      await s.tracker.tick();
    }
    expect(s.tracker.getState()).toMatchObject({ step: 'active', pending: 0 });
  });

  it('сервер каже «завершено» — GPS знято, сховище чисте, подія з причиною й зупинками', async () => {
    const s = await started();
    s.api.points.mockResolvedValueOnce({ ride: view({ status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 4 }) });
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', view: { endReason: 'alighted', stopsCounted: 4 } });
    expect(s.watching()).toBe(false);
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    expect(s.tab.data.has(RIDE_BUFFER_KEY)).toBe(false);
    expect(s.events[s.events.length - 1]).toEqual({ action: 'end', routeId: '9', reason: 'alighted', stops: 4 });
    s.advance(60_000);
    await s.tracker.tick();
    expect(s.api.points).toHaveBeenCalledTimes(1);
  });

  it('без точок сервер питаємо порожнім пакетом лише раз на хвилину — так дізнаємось про «тишу»', async () => {
    const s = await started();
    for (let i = 0; i < 3; i += 1) {
      s.advance(15_000);
      await s.tracker.tick();
    }
    expect(s.api.points).not.toHaveBeenCalled();
    s.api.points.mockResolvedValueOnce({ ride: view({ status: 'ended', phase: 'ended', endReason: 'silent' }) });
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.api.points).toHaveBeenCalledTimes(1);
    expect(s.api.points.mock.calls[0][0].fixes).toEqual([]);
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', view: { endReason: 'silent' } });
  });

  it('kick шле одразу, не чекаючи свого часу (сторінка повернулась на екран)', async () => {
    const s = await started();
    s.fix();
    s.advance(2000);
    await s.tracker.tick();
    expect(s.api.points).not.toHaveBeenCalled();
    await s.tracker.kick();
    expect(s.api.points).toHaveBeenCalledTimes(1);
  });
});

describe('rideTracker — стан GPS', () => {
  it('слабка точність, тиша, заборона', async () => {
    const s = await started();
    s.fix(50.77, 29.24, 140);
    expect(s.tracker.getState().gps).toBe('weak');
    s.advance(31_000);
    await s.tracker.tick();
    expect(s.tracker.getState().gps).toBe('silent');
    s.fix();
    expect(s.tracker.getState().gps).toBe('ok');
    s.geoError(1);
    expect(s.tracker.getState().gps).toBe('denied');
  });

  it('браузер без геолокації — «недоступно», старт однаково йде', async () => {
    const s = setup({ geo: false });
    s.tracker.begin();
    await s.tracker.tick();
    expect(s.tracker.getState()).toMatchObject({ step: 'active', gps: 'unavailable' });
  });

  it('час точки, що розійшовся з годинником сторінки, замінюється на «зараз»', async () => {
    const s = await started();
    s.advance(5000);
    // деякі браузери дають timestamp не від епохи
    (s.geo.watchPosition as ReturnType<typeof vi.fn>).mock.calls[0][0]({ coords: { latitude: 50.77, longitude: 29.24, accuracy: 10 }, timestamp: 123_456 });
    const stored: RideFix[] = JSON.parse(s.tab.data.get(RIDE_BUFFER_KEY) ?? '[]');
    expect(stored[0].t).toBe(s.now());
  });
});

describe('rideTracker — завершення', () => {
  it('«Завершити поїздку»: мить натискання й останні точки; підсумок сервера — кінець', async () => {
    const s = await started();
    s.fix();
    s.advance(4000);
    s.fix(50.771);
    await s.tracker.end();
    expect(s.api.end).toHaveBeenCalledWith({ rideId: 7, secret: 's3cret', pressedAt: T0 + 4000, sentAt: T0 + 4000, fixes: [expect.objectContaining({ t: T0 }), expect.objectContaining({ t: T0 + 4000 })] });
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', ending: false, view: { endReason: 'user', stopsCounted: 2 } });
    expect(s.watching()).toBe(false);
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
  });

  it('без мережі завершення чекає й доходить пізніше з тією самою миттю натискання', async () => {
    const s = await started();
    s.api.end.mockRejectedValueOnce(httpError()).mockRejectedValueOnce(httpError(500));
    await s.tracker.end();
    expect(s.tracker.getState()).toMatchObject({ step: 'active', ending: true, offline: true });
    expect(JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}').endPressedAt).toBe(T0);
    s.advance(3000);
    await s.tracker.tick();
    s.advance(3000);
    await s.tracker.tick();
    expect(s.api.end).toHaveBeenCalledTimes(3);
    expect(s.api.end.mock.calls[2][0]).toMatchObject({ pressedAt: T0, sentAt: T0 + 6000 });
    expect(s.tracker.getState().step).toBe('ended');
  });

  it('після «Завершити» нові точки не беруться', async () => {
    const s = await started();
    s.api.end.mockRejectedValueOnce(httpError());
    await s.tracker.end();
    s.advance(5000);
    s.fix();
    expect(s.tracker.getState().pending).toBe(0);
  });

  it('великий буфер перед завершенням досилається звичайними пакетами', async () => {
    const s = await started();
    s.api.points.mockRejectedValueOnce(httpError());
    for (let i = 0; i < RIDE_BATCH_MAX + 30; i += 1) {
      s.fix(50.7 + i * 0.0001);
      s.advance(3000);
    }
    await s.tracker.tick(); // не дійшло
    await s.tracker.end();
    expect(s.api.points.mock.calls[1][0].fixes).toHaveLength(RIDE_BATCH_MAX);
    expect(s.api.end.mock.calls[0][0].fixes).toHaveLength(30);
    expect(s.tracker.getState().step).toBe('ended');
  });

  it('сервер прийняв «Завершити», але підсумок ще дописує — для сторінки це кінець', async () => {
    const s = await started();
    s.api.end.mockResolvedValueOnce({ ride: view({ status: 'active', phase: 'riding', stopsCounted: 1 }) });
    await s.tracker.end();
    expect(s.tracker.getState()).toMatchObject({ step: 'ended', view: { status: 'ended', endReason: 'user', stopsCounted: 1 } });
  });
});

describe('rideTracker — поновлення після перезавантаження', () => {
  it('поїздка зі сховища продовжується без нового старту, недослані точки йдуть першим пакетом', async () => {
    const first = await started();
    first.fix();
    first.advance(3000);
    first.fix(50.771);
    first.tracker.detach();

    const session = first.store.load(first.now());
    expect(session).toMatchObject({ rideId: 7, secret: 's3cret' });
    const api = { start: vi.fn(), points: vi.fn(async () => ({ ride: view({ phase: 'riding', stopsCounted: 1 }) })), end: vi.fn() };
    const again = createRideTracker(
      { api, geo: first.geo, store: first.store, now: first.now, cityField: () => ({}) },
      session as RideSession,
    );
    expect(again.getState()).toMatchObject({ step: 'active', pending: 2, view: { rideId: 7 } });
    again.begin();
    await again.tick();
    expect(api.start).not.toHaveBeenCalled();
    expect(api.points).toHaveBeenCalledTimes(1);
    expect((api.points.mock.calls[0] as unknown as [{ fixes: RideFix[] }])[0].fixes).toHaveLength(2);
  });

  it('перезавантажили посеред «Завершити» — запит завершення йде знову, GPS не вмикається', async () => {
    const first = await started();
    first.api.end.mockRejectedValueOnce(httpError());
    await first.tracker.end();
    first.tracker.detach();
    const session = first.store.load(first.now()) as RideSession;
    const api = { start: vi.fn(), points: vi.fn(), end: vi.fn(async () => ({ ride: view({ status: 'ended', phase: 'ended', endReason: 'user' }) })) };
    const geo: GeoLike = { watchPosition: vi.fn(() => 2), clearWatch: vi.fn() };
    const again = createRideTracker({ api, geo, store: first.store, now: first.now, cityField: () => ({}) }, session);
    expect(again.getState().ending).toBe(true);
    again.begin();
    await again.tick();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(api.end).toHaveBeenCalledWith(expect.objectContaining({ pressedAt: T0 }));
    expect(again.getState().step).toBe('ended');
  });

  it('стара поїздка у сховищі не поновлюється', () => {
    const s = setup();
    s.store.save({ clientRideId: 'ride-0001', clientId: 'visitor-0001', city: 'Malyn', routeId: '9', startedAt: T0 });
    expect(s.store.load(T0 + 3600_000)).not.toBeNull();
    expect(s.store.load(T0 + 5 * 3600_000)).toBeNull();
    expect(s.local.data.has(RIDE_SESSION_KEY)).toBe(false);
  });
});

describe('rideTracker — одна поїздка, одна вкладка', () => {
  /** Друга вкладка того самого браузера: спільний localStorage, свій sessionStorage */
  function secondTab(first: Awaited<ReturnType<typeof started>>) {
    const tab = memoryStorage();
    const store = createRideStore(first.local, tab);
    const api = {
      start: vi.fn<RideApi['start']>(),
      points: vi.fn<RideApi['points']>(async () => ({ ride: view({ phase: 'riding' }) })),
      end: vi.fn<RideApi['end']>(async () => ({ ride: view({ status: 'ended', phase: 'ended', endReason: 'user' }) })),
    };
    const geo: GeoLike = { watchPosition: vi.fn(() => 3), clearWatch: vi.fn() };
    const session = store.load(first.now()) as RideSession;
    const tracker = createRideTracker({ api, geo, store, now: first.now, cityField: () => ({}) }, session);
    return { tracker, api, geo, store };
  }

  it('табло відкрили в новій вкладці — поїздку веде вона, а стара знімає GPS і нічого не шле', async () => {
    const first = await started();
    first.fix();
    const second = secondTab(first);
    second.tracker.begin();
    first.advance(20_000);
    await first.tracker.tick();
    expect(first.tracker.getState()).toMatchObject({ step: 'moved' });
    expect(first.watching()).toBe(false);
    expect(first.api.points).not.toHaveBeenCalled();
    expect(first.tab.data.size).toBe(0);
    await second.tracker.tick();
    expect(second.api.points).toHaveBeenCalledTimes(1);
    expect(second.tracker.getState().step).toBe('active');
  });

  it('стара вкладка, що вже шле пакет, не повертає собі поїздку: відповідь лише переводить її в moved', async () => {
    const first = await started();
    let answer: (v: { ride: RideView }) => void = () => {};
    first.api.points.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    first.fix();
    first.advance(20_000);
    const sending = first.tracker.tick();
    const second = secondTab(first);
    second.tracker.begin();
    const owner = (second.store.load(first.now()) as RideSession).owner;
    answer({ ride: view({ phase: 'riding' }) });
    await sending;
    expect(first.tracker.getState().step).toBe('moved');
    expect((second.store.load(first.now()) as RideSession).owner).toBe(owner);
    await second.tracker.tick();
    expect(second.tracker.getState().step).toBe('active');
  });

  it('поїздку завершили в іншій вкладці — ця не повертає її у сховище', async () => {
    const first = await started();
    const second = secondTab(first);
    second.tracker.begin();
    await second.tracker.end();
    expect(second.tracker.getState().step).toBe('ended');
    expect(first.local.data.has(RIDE_SESSION_KEY)).toBe(false);
    first.advance(20_000);
    await first.tracker.tick();
    expect(first.tracker.getState().step).toBe('moved');
    expect(first.local.data.has(RIDE_SESSION_KEY)).toBe(false);
  });

  it('сховище не працює (приватний режим) — поїздка просто триває у своїй вкладці', async () => {
    const s = setup();
    s.local.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    s.tracker.begin();
    await s.tracker.tick();
    s.fix();
    s.advance(20_000);
    await s.tracker.tick();
    expect(s.tracker.getState().step).toBe('active');
    expect(s.api.points).toHaveBeenCalledTimes(1);
  });
});

describe('rideTracker — «Схоже, ви вийшли»', () => {
  const ALIGHT = { stopId: 'st_0024', at: new Date(T0 + 5 * 60_000).toISOString(), until: new Date(T0 + 7 * 60_000).toISOString() };

  /** Поїздка, у якій сервер уже питає «схоже, ви вийшли» */
  async function asked() {
    const s = await started();
    s.api.points.mockResolvedValue({ ride: view({ phase: 'riding', alighting: ALIGHT }) });
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.tracker.getState().view?.alighting).toEqual(ALIGHT);
    s.api.points.mockClear();
    return s;
  }

  it('«Ні, я ще їду» — одразу пакет із миттю натискання, навіть порожній; питання про цей вихід зникає', async () => {
    const s = await asked();
    s.advance(2000);
    const pressedAt = s.now();
    s.api.points.mockResolvedValueOnce({ ride: view({ phase: 'riding', alighting: null }) });
    await s.tracker.stillRiding();
    expect(s.api.points).toHaveBeenCalledTimes(1);
    expect(s.api.points).toHaveBeenCalledWith(expect.objectContaining({ fixes: [], stillRidingAt: pressedAt }));
    expect(s.tracker.getState()).toMatchObject({ step: 'active', deniedAlightAt: ALIGHT.at, view: { alighting: null } });
    // відповідь дійшла — у наступних пакетах її вже немає
    s.fix();
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.api.points.mock.calls[1][0]).not.toHaveProperty('stillRidingAt');
  });

  it('немає мережі — відповідь лежить у сховищі й іде з наступним пакетом; перезавантаження її не губить', async () => {
    const s = await asked();
    s.api.points.mockRejectedValueOnce(httpError());
    await s.tracker.stillRiding();
    const pressedAt = s.now();
    expect(s.tracker.getState()).toMatchObject({ offline: true, deniedAlightAt: ALIGHT.at });
    expect(JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}')).toMatchObject({ stillRidingAt: pressedAt, deniedAlightAt: ALIGHT.at });
    // сервер досі каже про той самий вихід (відповідь ще не дійшла): питання вже не показується
    s.api.points.mockResolvedValueOnce({ ride: view({ phase: 'riding', alighting: ALIGHT }) });
    s.advance(15_000);
    await s.tracker.tick();
    expect(s.api.points.mock.calls[1][0]).toMatchObject({ stillRidingAt: pressedAt });
    expect(s.tracker.getState().deniedAlightAt).toBe(ALIGHT.at);
    expect(JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}').stillRidingAt).toBeUndefined();
  });

  it('«Ні», натиснуте, поки пакет у дорозі, іде одразу за ним, а не через 15 с', async () => {
    const s = await asked();
    let release: (v: { ride: RideView }) => void = () => undefined;
    s.api.points.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    s.fix();
    s.advance(15_000);
    const flying = s.tracker.tick();
    await Promise.resolve();
    expect(s.api.points).toHaveBeenCalledTimes(1);
    // пакет ще в дорозі — людина відповідає
    s.advance(500);
    const pressedAt = s.now();
    await s.tracker.stillRiding();
    expect(s.api.points).toHaveBeenCalledTimes(1);
    s.api.points.mockResolvedValueOnce({ ride: view({ phase: 'riding', alighting: null }) });
    release({ ride: view({ phase: 'riding', alighting: ALIGHT }) });
    await flying;
    expect(s.api.points).toHaveBeenCalledTimes(2);
    expect(s.api.points.mock.calls[0][0]).not.toHaveProperty('stillRidingAt');
    expect(s.api.points.mock.calls[1][0]).toMatchObject({ fixes: [], stillRidingAt: pressedAt });
    expect(JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}').stillRidingAt).toBeUndefined();
  });

  it('сервер відхилив пакет із відповіддю (400): відповіді він не знає — питання повертається, нічого не зациклюється', async () => {
    const s = await asked();
    s.api.points.mockRejectedValueOnce(httpError(400));
    await s.tracker.stillRiding();
    expect(s.api.points).toHaveBeenCalledTimes(1);
    expect(s.tracker.getState()).toMatchObject({ step: 'active', deniedAlightAt: null, view: { alighting: ALIGHT } });
    const saved = JSON.parse(s.local.data.get(RIDE_SESSION_KEY) ?? '{}');
    expect(saved.stillRidingAt).toBeUndefined();
    expect(saved.deniedAlightAt).toBeUndefined();
  });

  it('без питання «Ні» нічого не робить; «Завершити» під час питання — звичайне завершення', async () => {
    const s = await started();
    await s.tracker.stillRiding();
    expect(s.api.points).not.toHaveBeenCalled();
    const a = await asked();
    await a.tracker.end();
    expect(a.api.end).toHaveBeenCalledTimes(1);
    expect(a.tracker.getState().step).toBe('ended');
  });
});
