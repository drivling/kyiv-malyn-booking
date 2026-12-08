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
import { liveAt, liveHint, liveSourceText, liveStateText, liveWarningAt, liveWarningText } from './transportLive';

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
};

const MISSED: TransportLive = {
  asOf: NOW.toISOString(),
  trips: [],
  warnings: [{ serviceDate: '2026-10-09', tripId: 't1', routeId: '2', stopId: 'st_a', scheduledTime: '08:30', at: '2026-10-09T05:35:00.000Z', waitedMin: 20, source: 'report' }],
  extra: [],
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
