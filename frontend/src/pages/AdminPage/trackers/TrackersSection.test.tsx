/**
 * Живий час за трекерами, фази 1–2 (Docs/korosten-live-roadmap.md): розділ «Живий час за трекерами» з перемикачем
 * показу на табло. API — MSW.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { RideAccuracyTable, TrackerBoard } from '@/types';
import { TrackersSection } from './TrackersSection';
import { boardConfirmText, boardRoutesText, delayRangeText, earlierPairText, earlierText, maePairText, onBoardNow, pctText, routeVerdict, shareText, tripText } from './trackersText';

const NAMES = new Map([['st_1002', 'Залізничний вокзал']]);
const stopName = (id: string) => NAMES.get(id) ?? id;
const ASOF = '2026-12-10T06:40:00.000Z';

const stats = (n: number, maeSec: number) => ({ n, maeSec, p90Sec: maeSec * 2, biasSec: 10 });
const table = (n: number, model: number, schedule: number, better: boolean | null): RideAccuracyTable => ({
  rows: [{ bucket: '0-5', model: stats(n, model), schedule: stats(n, schedule) }],
  total: { bucket: 'all', model: stats(n, model), schedule: stats(n, schedule) },
  better,
});

const vehicle = {
  routeNo: '4',
  routeId: '4',
  lastPointAt: '2026-12-10T06:36:00.000Z',
  chainKey: null,
  direction: null,
  serviceDate: null,
  tripId: null,
  tripDeparture: null,
  delaySec: null,
  cost: null,
  runnerUp: null,
  lastStopId: null,
  lastStopAt: null,
  lastSeenAt: null,
  freshness: null,
  movingPoints: 0,
  conflictWith: null,
};

const BOARD: TrackerBoard = {
  enabled: false,
  at: ASOF,
  days: 7,
  shown: ['4'],
  routes: [
    { routeId: '6', better: false, pairs: 3270 },
    { routeId: '4', better: true, pairs: 651 },
    { routeId: '2b', better: null, pairs: 8 },
  ],
  failed: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('trackersText', () => {
  it('показ на табло: які маршрути йдуть, які ні, чий час зараз на табло, питання перед показом', () => {
    const no = (id: string) => id.toUpperCase();
    expect(boardRoutesText(BOARD, no)).toEqual({ shown: '№ 4', hidden: '№ 2B (замало пар), № 6 (не краще)' });
    expect(boardRoutesText({ routes: [], failed: false }, no).shown).toBe('— (жоден маршрут ще не «краще»)');
    expect(boardRoutesText({ routes: [], failed: true }, no).shown).toMatch(/не порахувався/);
    const bus = { state: 'trip' as const, freshness: 'live' as const, routeId: '4' };
    expect(onBoardNow(bus, { ...BOARD, enabled: true })).toBe(true);
    expect(onBoardNow(bus, BOARD)).toBe(false);
    expect(onBoardNow({ ...bus, routeId: '6' }, { ...BOARD, enabled: true })).toBe(false);
    expect(onBoardNow({ ...bus, freshness: 'stale' as never }, { ...BOARD, enabled: true })).toBe(false);
    expect(onBoardNow({ ...bus, state: 'ambiguous' }, { ...BOARD, enabled: true })).toBe(false);
    const ask = boardConfirmText(BOARD, no);
    expect(ask).toMatch(/за 7 діб каже «краще»: № 4\./);
    expect(ask).toMatch(/Не підуть: № 2B \(замало пар\), № 6 \(не краще\)\./);
  });

  it('частки, зсув, «раніше за показане», рейс і висновок маршруту', () => {
    expect(shareText(3, 12)).toBe('3 з 12 (25 %)');
    expect(shareText(0, 0)).toBe('—');
    expect(delayRangeText({ n: 5, medianSec: 120, p10Sec: -100, p90Sec: 350 })).toBe('+2 хв (від −1 хв 40 с до +5 хв 50 с)');
    expect(delayRangeText({ n: 0, medianSec: null, p10Sec: null, p90Sec: null })).toBe('—');
    expect(earlierText({ model: 20, schedule: 13 })).toBe('20 % проти 13 % за розкладом');
    expect(earlierText({ model: null, schedule: null })).toBe('—');
    expect(earlierPairText({ model: 33, schedule: 24 })).toBe('33 % / 24 %');
    expect(pctText(1, 3)).toBe('33 %');
    expect(pctText(0, 0)).toBe('—');
    expect(maePairText(stats(10, 117), stats(10, 176))).toBe('1 хв 57 с / 2 хв 56 с');
    expect(maePairText(stats(0, 0), stats(0, 0))).toBe('—');
    expect(tripText({ tripDeparture: '09:20', direction: 'back', chainKey: 'back' })).toBe('09:20 назад');
    expect(tripText({ tripDeparture: '09:20', direction: 'there', chainKey: '6-south' })).toBe('09:20 шлях 6-south');
    expect(tripText({ tripDeparture: null, direction: null, chainKey: null })).toBe('—');
    expect(routeVerdict({ table: table(40, 100, 200, true) })).toEqual({ tone: 'ok', label: 'краще' });
    expect(routeVerdict({ table: table(40, 200, 100, false) })).toEqual({ tone: 'warn', label: 'не краще' });
    expect(routeVerdict({ table: table(5, 100, 200, null) })).toEqual({ tone: 'off', label: 'замало пар' });
  });
});

describe('Живий час за трекерами', () => {
  it('автобуси зараз зі станом, рейсом і зсувом; точність за маршрутами', async () => {
    const live: URL[] = [];
    const accuracy: URL[] = [];
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/trackers/live`, ({ request }) => {
        live.push(new URL(request.url));
        return HttpResponse.json({
          cityCode: 'Korosten',
          asOf: ASOF,
          revision: 'r1',
          trips: [{ serviceDate: '2026-12-10', tripId: '4-106', routeId: '4', delaySec: 190, lastStopId: 'st_1002', lastStopScheduled: '08:31', lastStopAt: '2026-12-10T06:34:00.000Z', lastSeenAt: '2026-12-10T06:36:00.000Z', freshness: 'live', fadeFrom: '08:33', fadeSec: 1800, passed: [], source: 'vehicle' }],
          vehicles: [
            { ...vehicle, vehicleId: 'imei-1', plate: 'AM 0001 AA', state: 'trip', chainKey: 'there', direction: 'there', serviceDate: '2026-12-10', tripId: '4-106', tripDeparture: '08:20', delaySec: 190, cost: 3, lastStopId: 'st_1002', lastStopAt: '2026-12-10T06:34:00.000Z', lastSeenAt: '2026-12-10T06:36:00.000Z', freshness: 'live', movingPoints: 3 },
            { ...vehicle, vehicleId: 'imei-2', plate: '', routeNo: '12', routeId: null, state: 'unknown_route', lastPointAt: '2026-12-10T06:20:00.000Z' },
          ],
          board: BOARD,
        });
      }),
      http.get(`${TEST_API_URL}/admin/transport/trackers/accuracy`, ({ request }) => {
        accuracy.push(new URL(request.url));
        return HttpResponse.json({
          cityCode: 'Korosten',
          days: 7,
          from: '2026-12-03T07:39:00.000Z',
          to: ASOF,
          revision: 'r1',
          points: 13643,
          vehicles: 18,
          vehicleDays: 118,
          unknownRouteNos: ['12'],
          movingPoints: 8442,
          states: { trip: 8063, ambiguous: 19, unscheduled: 360 },
          delay: { n: 8063, medianSec: 115, p10Sec: -103, p90Sec: 344 },
          table: table(14459, 134, 202, true),
          earlier: { model: 20, schedule: 13 },
          routes: [
            { routeId: '6', movingPoints: 1558, trip: 1541, ambiguous: 0, unscheduled: 17, delay: { n: 1541, medianSec: 6, p10Sec: -173, p90Sec: 205 }, table: table(3270, 162, 141, false), earlier: { model: 11, schedule: 16 } },
            { routeId: '4', movingPoints: 1008, trip: 915, ambiguous: 13, unscheduled: 80, delay: { n: 915, medianSec: 141, p10Sec: 19, p90Sec: 300 }, table: table(651, 89, 189, true), earlier: { model: 18, schedule: 9 } },
          ],
        });
      }),
    );
    renderWithProviders(<TrackersSection city="Korosten" stopName={stopName} />);

    const buses = await screen.findByRole('table', { name: 'Автобуси з трекерами' });
    expect(live[0].searchParams.get('city')).toBe('Korosten');
    const [, first, second] = within(buses).getAllByRole('row');
    expect(first).toHaveTextContent('AM 0001 AA');
    expect(first).toHaveTextContent('на рейсі');
    expect(first).toHaveTextContent('08:20 туди');
    expect(first).toHaveTextContent('+3 хв · наживо');
    expect(first).toHaveTextContent('«Залізничний вокзал» о');
    expect(first).toHaveTextContent('4 хв тому');
    expect(second).toHaveTextContent('«12» у фіді');
    expect(second).toHaveTextContent('невідомий маршрут');
    expect(screen.getByText('на табло пішло б: 1')).toBeInTheDocument();

    const routes = await screen.findByRole('table', { name: 'Точність за маршрутами' });
    expect(accuracy[0].searchParams.get('days')).toBe('7');
    expect(screen.getByText(/Точок: 13643, автобусів: 18 \(118 автобусо-днів\)/)).toHaveTextContent('Номери з фіду, яких немає в розкладі: 12.');
    expect(screen.getByText('краще за розклад')).toBeInTheDocument();
    expect(screen.getByText(/могла його пропустити\): 20 % проти 13 % за розкладом/)).toBeInTheDocument();
    const [, r4, r6] = within(routes).getAllByRole('row');
    expect(r4).toHaveTextContent('№ 4');
    expect(r4).toHaveTextContent('91 %');
    expect(r4).toHaveTextContent('1 хв 29 с / 3 хв 9 с');
    expect(r4).toHaveTextContent('18 % / 9 %');
    expect(r4).toHaveTextContent('краще');
    expect(r6).toHaveTextContent('№ 6');
    expect(r6).toHaveTextContent('не краще');
  });

  it('трекери нічого не надіслали — порожній стан; звіт без точок руху — теж', async () => {
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/trackers/live`, () =>
        HttpResponse.json({ cityCode: 'Malyn', asOf: ASOF, revision: null, trips: [], vehicles: [], board: { ...BOARD, shown: [], routes: [] } }),
      ),
      http.get(`${TEST_API_URL}/admin/transport/trackers/accuracy`, () =>
        HttpResponse.json({
          cityCode: 'Malyn',
          days: 7,
          from: null,
          to: null,
          revision: null,
          points: 0,
          vehicles: 0,
          vehicleDays: 0,
          unknownRouteNos: [],
          movingPoints: 0,
          states: { trip: 0, ambiguous: 0, unscheduled: 0 },
          delay: { n: 0, medianSec: null, p10Sec: null, p90Sec: null },
          table: table(0, 0, 0, null),
          earlier: { model: null, schedule: null },
          routes: [],
        }),
      ),
    );
    renderWithProviders(<TrackersSection city="Malyn" stopName={stopName} />);
    expect(await screen.findByText('За останні півтори години трекери нічого не надіслали.')).toBeInTheDocument();
    expect(await screen.findByText('Точок руху автобусів за цей період немає — порівнювати ні з чим.')).toBeInTheDocument();
    expect(screen.getByText(/каже «краще» \(перевіряється щогодини\): — \(жоден маршрут ще не «краще»\)/)).toBeInTheDocument();
  });

  it('«Показати на табло»: питає з переліком маршрутів, пише `trackers.delay`, рядок автобуса — «на табло»', async () => {
    let enabled = false;
    const saved: unknown[] = [];
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/trackers/live`, () =>
        HttpResponse.json({
          cityCode: 'Korosten',
          asOf: ASOF,
          revision: 'r1',
          trips: [],
          vehicles: [{ ...vehicle, vehicleId: 'imei-1', plate: 'AM 0001 AA', state: 'trip', tripId: '4-106', serviceDate: '2026-12-10', tripDeparture: '08:20', delaySec: 190, freshness: 'live', lastSeenAt: ASOF }],
          board: { ...BOARD, enabled },
        }),
      ),
      http.put(`${TEST_API_URL}/admin/transport/live/settings`, async ({ request }) => {
        const body = (await request.json()) as { key: string; value: boolean };
        saved.push({ ...body, city: new URL(request.url).searchParams.get('city') });
        enabled = body.value;
        return HttpResponse.json({ key: body.key, value: body.value });
      }),
      http.get(`${TEST_API_URL}/admin/transport/trackers/accuracy`, () => HttpResponse.json({ error: 'skip' }, { status: 500 })),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderWithProviders(<TrackersSection city="Korosten" stopName={stopName} />);
    expect(await screen.findByText('Час за трекерами — лише в адмінці')).toBeInTheDocument();
    expect(screen.getByText(/Не йдуть: № 2b \(замало пар\), № 6 \(не краще\)\./)).toBeInTheDocument();
    const show = screen.getByRole('button', { name: 'Показати на табло' });
    // відмовився — нічого не записано
    await userEvent.click(show);
    expect(saved).toEqual([]);
    await userEvent.click(show);
    expect(confirm.mock.calls[1][0]).toMatch(/каже «краще»: № 4\./);
    await waitFor(() => expect(saved).toEqual([{ key: 'trackers.delay', value: true, city: 'Korosten' }]));
    expect(await screen.findByText('Час за трекерами — на табло')).toBeInTheDocument();
    const [, row] = within(screen.getByRole('table', { name: 'Автобуси з трекерами' })).getAllByRole('row');
    expect(row).toHaveTextContent('на рейсі · на табло');
    // прибрати — без питань
    await userEvent.click(screen.getByRole('button', { name: 'Прибрати з табло' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]).toEqual({ key: 'trackers.delay', value: false, city: 'Korosten' });
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
