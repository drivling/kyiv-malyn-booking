/**
 * Живе табло (live/transportLive.ts, GET /transport/live): позначка пасажира зсуває час лише свого рейсу на зупинці
 * позначки й далі; «автобуса не було» — попередження на наступних зупинках. Київський час фіксований (фальшивий лише
 * Date), датасет і живі дані — MSW, RouteMap замокано.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { TransportLive } from '@/types';
import { invalidateTransportDatasetCache } from '../dataset/useTransportDataset';
import { LocalTransportPage } from '../LocalTransportPage';
import { LocalTransportStopBoardPage } from '../LocalTransportStopBoardPage';
import {
  fadedDelaySec,
  hasRiderData,
  hasVehicleData,
  hasVehicleTrips,
  liveAt,
  liveExtrasAt,
  liveExtraText,
  liveHint,
  liveSourceText,
  liveStateText,
  liveWarningAt,
  liveWarningText,
  passedText,
} from './transportLive';

vi.mock('../RouteMap', () => ({ RouteMap: () => <div data-testid="route-map" /> }));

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
    { id: 't2', routeId: '2', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '08:38:00', blockId: null },
    { id: 't3', routeId: '2', serviceId: 'everyday', headsign: 'Лікарня', directionId: '1', departureTime: '09:40:00', blockId: null },
  ],
  segments: [
    { routeId: '2', fromStopId: 'st_a', toStopId: 'st_b', seconds: 240 },
    { routeId: '2', fromStopId: 'st_b', toStopId: 'st_c', seconds: 300 },
    { routeId: '2', fromStopId: 'st_c', toStopId: 'st_b', seconds: 300 },
    { routeId: '2', fromStopId: 'st_b', toStopId: 'st_a', seconds: 240 },
  ],
  meta: { defaultSec: 120, center: [50.768, 29.242] },
};

/** 9 жовтня 2026, 08:38 за Києвом (UTC+3) */
const NOW = new Date('2026-10-09T08:38:00+03:00');
const TODAY = '09.10.26';

/** Рейс t1 (08:30 з «Базару», 08:34 «Вокзал», 08:39 «Лікарня»): на «Базарі» був о 08:36 — запізнюється на 6 хв */
const LATE: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [
    {
      serviceDate: '2026-10-09',
      tripId: 't1',
      routeId: '2',
      delaySec: 360,
      lastStopId: 'st_a',
      lastStopScheduled: '08:30',
      lastStopAt: '2026-10-09T05:36:00.000Z',
      lastSeenAt: '2026-10-09T05:36:00.000Z',
      source: 'report',
    },
  ],
  warnings: [],
  extra: [],
  ridesOpen: false,
};

const MISSED: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [],
  warnings: [{ serviceDate: '2026-10-09', tripId: 't1', routeId: '2', stopId: 'st_a', scheduledTime: '08:30', at: '2026-10-09T05:35:00.000Z', waitedMin: 20, source: 'report' }],
  extra: [],
  ridesOpen: false,
};

let liveAnswer: TransportLive = LATE;
let liveCalls = 0;

function renderAt(path: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/transport/route/:routeId" element={<LocalTransportPage />} />
      <Route path="/transport/stop/:stopSlug" element={<LocalTransportStopBoardPage />} />
    </Routes>,
    { initialEntries: [path] }
  );
}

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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  liveAnswer = LATE;
  liveCalls = 0;
  invalidateTransportDatasetCache();
  server.use(
    http.get(`${TEST_API_URL}/transport/dataset`, () => HttpResponse.json(dataset)),
    http.get(`${TEST_API_URL}/transport/live`, () => {
      liveCalls += 1;
      return HttpResponse.json(liveAnswer);
    })
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe('transportLive helpers', () => {
  const nowMs = NOW.getTime();
  const base = { tripId: 't1', serviceDate: '2026-10-09', nowMs };

  it('shifts only its own trip, from the reported stop on; the reported stop is «passed»', () => {
    expect(liveAt(LATE, { ...base, stopId: 'st_a', scheduledMins: 8 * 60 + 30 })).toMatchObject({ state: 'passed', shownMins: 8 * 60 + 36, delayMin: 6, agoMin: 2 });
    expect(liveAt(LATE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ state: 'late', shownMins: 8 * 60 + 40, scheduledMins: 8 * 60 + 34 });
    // раніша зупинка (рейс її вже проїхав), інший рейс, інша доба — без поправки
    expect(liveAt(LATE, { ...base, stopId: 'st_z', scheduledMins: 8 * 60 + 20 })).toBeNull();
    expect(liveAt(LATE, { ...base, tripId: 't2', stopId: 'st_b', scheduledMins: 8 * 60 + 42 })).toBeNull();
    expect(liveAt(LATE, { ...base, serviceDate: '2026-10-08', stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toBeNull();
    expect(liveAt(null, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toBeNull();
  });

  it('on time within a minute, early, across midnight', () => {
    const at = (delaySec: number, lastStopScheduled = '08:30') =>
      ({ ...LATE, trips: [{ ...LATE.trips[0], delaySec, lastStopScheduled }] }) as TransportLive;
    expect(liveAt(at(50), { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ state: 'ontime', shownMins: 8 * 60 + 34 });
    expect(liveAt(at(-180), { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ state: 'early', shownMins: 8 * 60 + 31 });
    expect(liveAt(at(300, '23:58'), { ...base, stopId: 'st_b', scheduledMins: 3 })).toMatchObject({ state: 'late', shownMins: 8 });
  });

  it('texts', () => {
    const late = liveAt(LATE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })!;
    expect(liveStateText(late)).toBe('запізнюється на 6 хв');
    expect(liveStateText({ ...late, state: 'early', delayMin: -3 })).toBe('їде раніше на 3 хв');
    expect(liveStateText({ ...late, state: 'ontime', delayMin: 0 })).toBe('їде за графіком');
    expect(liveSourceText(late)).toBe('за словами пасажира 2 хв тому');
    expect(liveSourceText({ agoMin: 0, source: 'rider' })).toBe('за GPS пасажира щойно');
    const w = liveWarningAt(MISSED, { ...base, scheduledMins: 8 * 60 + 34 })!;
    expect(liveWarningText(w, 'Базар')).toBe('на «Базар» о 08:30 автобуса не дочекались (чекали 20 хв)');
    expect(liveWarningAt(MISSED, { ...base, scheduledMins: 8 * 60 + 20 })).toBeNull();
  });

  it('liveHint: what the reporter is told', () => {
    expect(liveHint('arrived', 'shown', 6)).toBe('Люди на наступних зупинках уже бачать: запізнюється на 6 хв.');
    expect(liveHint('arrived', 'shown', -3)).toBe('Люди на наступних зупинках уже бачать: їде раніше на 3 хв.');
    expect(liveHint('arrived', 'shown', 1)).toMatch(/іде за графіком/);
    expect(liveHint('missed', 'shown', null)).toMatch(/бачать попередження/);
    expect(liveHint('arrived', 'other_bus', 40)).toMatch(/інший автобус/);
    expect(liveHint('arrived', 'off', 6)).toBeUndefined();
    expect(liveHint('arrived', undefined, 6)).toBeUndefined();
  });
});

describe('stop board with live data', () => {
  it('a late trip keeps its card, shows the new time over the struck-out schedule and is sorted by it', async () => {
    renderAt(`/transport/stop/st_b?d=${TODAY}`);
    const late = await screen.findByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:40/ }, { timeout: 5000 });
    expect(late).toHaveAccessibleName(/запізнюється на 6 хв · за словами пасажира 2 хв тому/);
    expect(within(late).getByText('08:34', { selector: 's' })).toBeInTheDocument();
    expect(late).toHaveTextContent('через 2 хв');
    // t2 за розкладом 08:42 — після рейсу, що запізнюється
    const cards = screen.getAllByRole('link', { name: /^Маршрут 2/ });
    expect(cards[0]).toBe(late);
    expect(cards[1]).toHaveAccessibleName(/відправлення 08:42/);
    expect(liveCalls).toBeGreaterThan(0);
  });

  it('the stop of the report says «проїхав о …»', async () => {
    renderAt(`/transport/stop/st_a?d=${TODAY}&h=08%3A00`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:30, Лікарня, проїхав о 08:36/ }, { timeout: 5000 });
    expect(card).toHaveTextContent('проїхав о 08:36');
    expect(card).toHaveTextContent('за словами пасажира 2 хв тому');
  });

  it('«автобуса не було» puts a warning on the next stops and hides nothing', async () => {
    liveAnswer = MISSED;
    renderAt(`/transport/stop/st_b?d=${TODAY}&h=08%3A00`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:34, .*⚠/ }, { timeout: 5000 });
    expect(card).toHaveTextContent('⚠ на «Базар» о 08:30 автобуса не дочекались (чекали 20 хв)');
  });

  it('another date asks no live data', async () => {
    renderAt('/transport/stop/st_b?d=10.10.26&h=08%3A00');
    await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:34/ }, { timeout: 5000 });
    expect(liveCalls).toBe(0);
    expect(screen.queryByText(/за словами пасажира/)).not.toBeInTheDocument();
  });

  it('own report refreshes the board at once and tells the reporter what others see', async () => {
    const user = userEvent.setup();
    liveAnswer = { ...LATE, trips: [] };
    server.use(
      http.post(`${TEST_API_URL}/transport/arrival-reports`, () =>
        HttpResponse.json({ ok: true, counted: true, actualTime: '08:38', delayMin: 4, live: 'shown' }, { status: 201 })
      )
    );
    renderAt(`/transport/stop/st_b?d=${TODAY}&h=08%3A00`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:34/ }, { timeout: 5000 });
    await waitFor(() => expect(liveCalls).toBe(1));
    fireEvent.contextMenu(card);
    const dialog = await screen.findByRole('dialog');
    liveAnswer = LATE;
    await user.click(within(dialog).getByRole('button', { name: 'Автобус тут — зараз 08:38' }));
    await within(dialog).findByText('Люди на наступних зупинках уже бачать: запізнюється на 4 хв.');
    await waitFor(() => expect(liveCalls).toBe(2));
  });
});

describe('route page with live data', () => {
  it('the trip chip and the selected trip stops show the corrected time; the note names the source', async () => {
    renderAt(`/transport/route/2?stop=st_b&dir=there&time=08%3A34&d=${TODAY}&h=08%3A00`);
    const strip = await screen.findByRole('group', { name: 'Відправлення за день' }, { timeout: 5000 });
    const chip = await within(strip).findByRole('button', { name: /08:40, за розкладом 08:34, запізнюється на 6 хв/ });
    expect(chip).toHaveClass('lt-departure-chip--late');
    expect(within(chip).getByText('08:34', { selector: 's' })).toBeInTheDocument();
    // інші рейси — за розкладом
    expect(within(strip).getAllByRole('button').filter((b) => b.className.includes('lt-departure-chip--late'))).toHaveLength(1);
    expect(await screen.findByText(/Рейс 08:30 запізнюється на 6 хв · з зупинки «Базар»/)).toBeInTheDocument();
    expect(screen.getByLabelText('очікується о 08:45, за розкладом 08:39')).toBeInTheDocument();
    expect(screen.getByLabelText('проїхав о 08:36, за розкладом 08:30')).toBeInTheDocument();
  });

  it('a missed trip gets a warning note above its stops', async () => {
    liveAnswer = MISSED;
    renderAt(`/transport/route/2?stop=st_b&dir=there&time=08%3A34&d=${TODAY}&h=08%3A00`);
    expect(await screen.findByText(/⚠ на «Базар» о 08:30 автобуса не дочекались/, undefined, { timeout: 5000 })).toBeInTheDocument();
  });
});

// ── «Маячок», фаза 5: GPS пасажирів на табло ──

/** t1 за GPS: «Базар» проїхав о 08:35 (запізнення 5 хв), дані щойно */
const RIDER: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [
    {
      serviceDate: '2026-10-09',
      tripId: 't1',
      routeId: '2',
      delaySec: 300,
      lastStopId: 'st_a',
      lastStopScheduled: '08:30',
      lastStopAt: '2026-10-09T05:35:00.000Z',
      lastSeenAt: '2026-10-09T05:37:45.000Z',
      source: 'rider',
      freshness: 'live',
      riders: 1,
      passed: [{ stopId: 'st_a', at: '2026-10-09T05:35:00.000Z' }],
    },
  ],
  warnings: [],
  extra: [],
  ridesOpen: false,
};

/** Автобус №2 поза графіком: «Базар» о 08:36, далі «Вокзал» ≈ 08:41 і кінцева «Лікарня» ≈ 08:46 */
const EXTRA: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [],
  warnings: [],
  extra: [
    {
      id: 'abc123def456',
      routeId: '2',
      direction: 'there',
      variantId: null,
      lastStopId: 'st_a',
      lastStopAt: '2026-10-09T05:36:00.000Z',
      lastSeenAt: '2026-10-09T05:37:45.000Z',
      freshness: 'live',
      riders: 1,
      toStopId: 'st_c',
      ahead: [
        { stopId: 'st_b', at: '2026-10-09T05:41:00.000Z' },
        { stopId: 'st_c', at: '2026-10-09T05:46:00.000Z' },
      ],
      source: 'rider',
    },
  ],
  ridesOpen: false,
};

describe('«Маячок»: GPS пасажирів — helpers', () => {
  const nowMs = NOW.getTime();
  const base = { tripId: 't1', serviceDate: '2026-10-09', nowMs };

  it('a stop the GPS saw the bus pass is «passed» at that moment; the next stops are shifted; fresh data is not stale', () => {
    expect(liveAt(RIDER, { ...base, stopId: 'st_a', scheduledMins: 8 * 60 + 30 })).toMatchObject({ state: 'passed', shownMins: 8 * 60 + 35, source: 'rider', stale: false });
    expect(liveAt(RIDER, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ state: 'late', shownMins: 8 * 60 + 39, agoMin: 0, stale: false });
  });

  it('GPS older than 2 minutes (or `recent` from the server) is stale; a report never is', () => {
    const old = { ...RIDER, trips: [{ ...RIDER.trips[0], lastSeenAt: '2026-10-09T05:32:00.000Z' }] };
    expect(liveAt(old, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ stale: true, agoMin: 6 });
    const recent = { ...RIDER, trips: [{ ...RIDER.trips[0], freshness: 'recent' as const }] };
    expect(liveAt(recent, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })?.stale).toBe(true);
    expect(liveAt(LATE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })?.stale).toBe(false);
  });

  it('an unscheduled bus is a card on the stops ahead, never at its own terminus; text says so', () => {
    expect(liveExtrasAt(EXTRA, { stopId: 'st_b', nowMs })).toEqual([
      { id: 'abc123def456', routeId: '2', direction: 'there', toStopId: 'st_c', shownMins: 8 * 60 + 41, agoMin: 0, stale: false, riders: 1 },
    ]);
    expect(liveExtrasAt(EXTRA, { stopId: 'st_c', nowMs })).toEqual([]);
    expect(liveExtrasAt(EXTRA, { stopId: 'st_a', nowMs })).toEqual([]);
    expect(liveExtrasAt(null, { stopId: 'st_b', nowMs })).toEqual([]);
    expect(liveExtraText({ agoMin: 0 })).toBe('поза графіком · за GPS пасажира щойно');
    expect(liveExtraText({ agoMin: 4 })).toBe('поза графіком · за GPS пасажира 4 хв тому');
  });

  it('hasRiderData: a GPS card or an extra card — yes; reports only — no', () => {
    const rider = liveAt(RIDER, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 });
    const report = liveAt(LATE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 });
    expect(hasRiderData([{ live: rider }], [])).toBe(true);
    expect(hasRiderData([{ live: report }, { live: null }], [])).toBe(false);
    expect(hasRiderData([], liveExtrasAt(EXTRA, { stopId: 'st_b', nowMs }))).toBe(true);
  });
});

/**
 * Рейс t1 за трекером автобуса (Docs/korosten-live-roadmap.md, фаза 2): на «Базарі» о 08:36, запізнюється на 10 хв,
 * виміряно там, де за розкладом 08:31; поправка вперед згасає за 30 хв
 */
const VEHICLE: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [
    {
      serviceDate: '2026-10-09',
      tripId: 't1',
      routeId: '2',
      delaySec: 600,
      lastStopId: 'st_a',
      lastStopScheduled: '08:30',
      lastStopAt: '2026-10-09T05:36:00.000Z',
      lastSeenAt: '2026-10-09T05:37:00.000Z',
      freshness: 'live',
      passed: [{ stopId: 'st_a', at: '2026-10-09T05:36:00.000Z' }],
      fadeFrom: '08:31',
      fadeSec: 1800,
      source: 'vehicle',
    },
  ],
  warnings: [],
  extra: [],
  ridesOpen: false,
};

describe('Трекер автобуса — helpers', () => {
  const nowMs = NOW.getTime();
  const base = { tripId: 't1', serviceDate: '2026-10-09', nowMs };

  it('the delay fades ahead: 10 min measured at 08:31 → 9 min at 08:34, 8 min at 08:39; other sources do not fade', () => {
    expect(liveAt(VEHICLE, { ...base, stopId: 'st_a', scheduledMins: 8 * 60 + 30 })).toMatchObject({ state: 'passed', shownMins: 8 * 60 + 36, source: 'vehicle' });
    expect(liveAt(VEHICLE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ state: 'late', delayMin: 9, shownMins: 8 * 60 + 43, agoMin: 1, stale: false });
    expect(liveAt(VEHICLE, { ...base, stopId: 'st_c', scheduledMins: 8 * 60 + 39 })).toMatchObject({ state: 'late', delayMin: 8, shownMins: 8 * 60 + 47 });
    const flat = { ...VEHICLE, trips: [{ ...VEHICLE.trips[0], fadeSec: 0 }] };
    expect(liveAt(flat, { ...base, stopId: 'st_c', scheduledMins: 8 * 60 + 39 })).toMatchObject({ delayMin: 10, shownMins: 8 * 60 + 49 });
    expect(fadedDelaySec({ delaySec: 600 }, 8 * 60 + 39)).toBe(600);
    // через північ: виміряно о 23:58, зупинка о 00:28 — 30 хв розкладу, лишається третина
    expect(Math.round(fadedDelaySec({ delaySec: 600, fadeFrom: '23:58', fadeSec: 1800 }, 28))).toBe(221);
    // місце позаду виміру — без підсилення
    expect(fadedDelaySec({ delaySec: 600, fadeFrom: '08:31', fadeSec: 1800 }, 8 * 60 + 20)).toBe(600);
  });

  it('a tracker point comes every ~5 min: stale only after 7 minutes or `recent`; «за GPS автобуса»', () => {
    const at = (lastSeenAt: string, freshness: 'live' | 'recent' = 'live') => ({ ...VEHICLE, trips: [{ ...VEHICLE.trips[0], lastSeenAt, freshness }] });
    expect(liveAt(at('2026-10-09T05:32:00.000Z'), { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ stale: false, agoMin: 6 });
    expect(liveAt(at('2026-10-09T05:30:00.000Z'), { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })).toMatchObject({ stale: true, agoMin: 8 });
    expect(liveAt(at('2026-10-09T05:37:00.000Z', 'recent'), { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 })?.stale).toBe(true);
    expect(liveSourceText({ agoMin: 3, source: 'vehicle' })).toBe('за GPS автобуса 3 хв тому');
    expect(liveSourceText({ agoMin: 0, source: 'vehicle' })).toBe('за GPS автобуса щойно');
  });

  it('hasVehicleData: only tracker time — not riders or reports', () => {
    const vehicle = liveAt(VEHICLE, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 });
    const rider = liveAt(RIDER, { ...base, stopId: 'st_b', scheduledMins: 8 * 60 + 34 });
    expect(hasVehicleData([{ live: vehicle }])).toBe(true);
    expect(hasVehicleData([{ live: rider }, { live: null }])).toBe(false);
    expect(hasRiderData([{ live: vehicle }], [])).toBe(false);
  });

  it('hasVehicleTrips: tracker time on trips of this route today', () => {
    expect(hasVehicleTrips(VEHICLE, { routeId: '2', serviceDate: '2026-10-09' })).toBe(true);
    expect(hasVehicleTrips(VEHICLE, { routeId: '3', serviceDate: '2026-10-09' })).toBe(false);
    expect(hasVehicleTrips(VEHICLE, { routeId: '2', serviceDate: '2026-10-10' })).toBe(false);
    expect(hasVehicleTrips(RIDER, { routeId: '2', serviceDate: '2026-10-09' })).toBe(false);
    expect(hasVehicleTrips(null, { routeId: '2', serviceDate: '2026-10-09' })).toBe(false);
  });

  it('passedText: a tracker passage is between two points ~5 min apart — «≈», other sources saw it', () => {
    expect(passedText('08:36', 'vehicle')).toBe('проїхав ≈ 08:36');
    expect(passedText('08:36', 'vehicle', true)).toBe('проїхав приблизно о 08:36');
    expect(passedText('08:36', 'rider')).toBe('проїхав о 08:36');
    expect(passedText('08:36', 'report', true)).toBe('проїхав о 08:36');
  });
});

describe('Трекер автобуса на табло', () => {
  it('a tracker card: faded time, «за GPS автобуса»; under the cards — where the time comes from, no rider invite', async () => {
    liveAnswer = VEHICLE;
    renderAt(`/transport/stop/st_b?d=${TODAY}`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:43/ }, { timeout: 5000 });
    expect(card).toHaveAccessibleName(/запізнюється на 9 хв · за GPS автобуса 1 хв тому/);
    expect(card.querySelector('.lt-live-dot')).not.toHaveClass('lt-live-dot--stale');
    expect(screen.getByText(/Час «за GPS автобуса» — від трекера в самому автобусі/)).toHaveTextContent('На дальших зупинках поправка менша');
    expect(screen.queryByText(/уточнює пасажир із «Маячком»/)).not.toBeInTheDocument();
  });

  it('the stop the tracker passed says «проїхав ≈ …»: the moment is an estimate between two points', async () => {
    liveAnswer = VEHICLE;
    renderAt(`/transport/stop/st_a?d=${TODAY}&h=08%3A00`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, відправлення 08:30, Лікарня, проїхав приблизно о 08:36 · за GPS автобуса 1 хв тому/ }, { timeout: 5000 });
    expect(card).toHaveTextContent('проїхав ≈ 08:36');
    expect(card).not.toHaveTextContent('проїхав о 08:36');
  });

  it('route page: tracker time names its source under the departures; passed stops are «приблизно»', async () => {
    liveAnswer = VEHICLE;
    renderAt(`/transport/route/2?stop=st_b&dir=there&time=08%3A34&d=${TODAY}&h=08%3A00`);
    const strip = await screen.findByRole('group', { name: 'Відправлення за день' }, { timeout: 5000 });
    await within(strip).findByRole('button', { name: /08:43, за розкладом 08:34, запізнюється на 9 хв, за GPS автобуса 1 хв тому/ });
    expect(screen.getByText(/Час «за GPS автобуса» — від трекера в самому автобусі/)).toHaveTextContent('Час проїзду зупинок приблизний');
    expect(await screen.findByLabelText('проїхав приблизно о 08:36, за розкладом 08:30')).toBeInTheDocument();
  });
});

describe('«Маячок»: GPS пасажирів на табло', () => {
  const ABOUT = /Час із позначкою «за GPS» уточнює пасажир із «Маячком» у цьому автобусі\./;

  it('a GPS card: new time, a live dot, «за GPS пасажира щойно»; under the cards — where the time comes from', async () => {
    liveAnswer = RIDER;
    renderAt(`/transport/stop/st_b?d=${TODAY}`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:39/ }, { timeout: 5000 });
    expect(card).toHaveAccessibleName(/запізнюється на 5 хв · за GPS пасажира щойно/);
    expect(card.querySelector('.lt-live-dot')).not.toHaveClass('lt-live-dot--stale');
    expect(card.querySelector('.lt-board-card__clock')).toHaveClass('lt-board-card__clock--late');
    expect(screen.getByText(ABOUT)).toBeInTheDocument();
    // участь не відкрита всім — номер не просимо
    expect(screen.queryByText(/Залиште номер на табло/)).not.toBeInTheDocument();
  });

  it('stale GPS: hollow dot, time in the normal colour, «за GPS пасажира 6 хв тому»', async () => {
    liveAnswer = { ...RIDER, trips: [{ ...RIDER.trips[0], lastSeenAt: '2026-10-09T05:32:00.000Z', freshness: 'recent' }] };
    renderAt(`/transport/stop/st_b?d=${TODAY}`);
    const card = await screen.findByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:39/ }, { timeout: 5000 });
    expect(card).toHaveAccessibleName(/за GPS пасажира 6 хв тому/);
    expect(card.querySelector('.lt-live-dot')).toHaveClass('lt-live-dot--stale');
    expect(card.querySelector('.lt-board-card__clock')).not.toHaveClass('lt-board-card__clock--late');
  });

  it('an unscheduled bus gets its own «≈» card among the trips by time; with rides open to everyone the note points at the button', async () => {
    liveAnswer = { ...EXTRA, ridesOpen: true };
    // «з якого часу» — явно: без `h` табло бере годинник браузера, а в CI він в UTC
    renderAt(`/transport/stop/st_b?d=${TODAY}&h=08%3A38`);
    const extra = await screen.findByRole('link', { name: /Маршрут 2, поза графіком, очікується приблизно о 08:41, Лікарня, поза графіком · за GPS пасажира щойно/ }, { timeout: 5000 });
    expect(extra).toHaveTextContent('≈ 08:41');
    expect(extra).toHaveTextContent('через 3 хв');
    expect(extra.querySelector('s')).toBeNull();
    expect(extra.getAttribute('href')).toBe(`/transport/route/2?stop=st_b&dir=there&d=${encodeURIComponent(TODAY)}`);
    // поза графіком — без «⋯»: позначати в розкладі нічого
    expect(within(extra.closest('li')!).queryByRole('button')).toBeNull();
    const cards = screen.getAllByRole('link', { name: /^Маршрут 2/ });
    expect(cards[0]).toBe(extra);
    expect(cards[1]).toHaveAccessibleName(/відправлення 08:42/);
    expect(screen.getByText(ABOUT)).toHaveTextContent('Натисніть «⋯» на його картці → «Я їду цим»');
  });

  it('the unscheduled bus is not a departure at its own terminus; reports alone get no GPS note', async () => {
    liveAnswer = EXTRA;
    renderAt(`/transport/stop/st_c?d=${TODAY}&h=08%3A00`);
    await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    await waitFor(() => expect(liveCalls).toBeGreaterThan(0));
    expect(screen.queryByText(/поза графіком/)).not.toBeInTheDocument();

    liveAnswer = LATE;
    renderAt(`/transport/stop/st_b?d=${TODAY}`);
    await screen.findAllByRole('link', { name: /очікується 08:40/ }, { timeout: 5000 });
    expect(screen.queryByText(ABOUT)).not.toBeInTheDocument();
  });

  it('route page: the stop the GPS saw is «проїхав о …», the chip shows the GPS time', async () => {
    liveAnswer = RIDER;
    renderAt(`/transport/route/2?stop=st_b&dir=there&time=08%3A34&d=${TODAY}&h=08%3A00`);
    const strip = await screen.findByRole('group', { name: 'Відправлення за день' }, { timeout: 5000 });
    await within(strip).findByRole('button', { name: /08:39, за розкладом 08:34, запізнюється на 5 хв, за GPS пасажира щойно/ });
    expect(await screen.findByLabelText('проїхав о 08:35, за розкладом 08:30')).toBeInTheDocument();
    // джерело трекерів — лише коли час справді з трекера
    expect(screen.queryByText(/від трекера в самому автобусі/)).not.toBeInTheDocument();
  });
});
