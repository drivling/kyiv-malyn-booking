/**
 * «Поїздки» в адмінці: вимикач і тестові номери, список поїздок, одна поїздка з «частина маршруту A → B».
 * Карту (Leaflet) замокано, API — MSW.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { RidesSection } from './RidesSection';

vi.mock('./RideTrackMap', () => ({
  default: (props: { detail: { track: unknown[] }; passes: unknown[] }) => (
    <div data-testid="ride-map">
      трек: {props.detail.track.length}, зупинок: {props.passes.length}
    </div>
  ),
}));

const NAMES = new Map([
  ['st_a', 'Базар'],
  ['st_b', 'Вокзал'],
  ['st_c', 'Лікарня'],
]);

const config = { enabled: false, access: 'testers', testers: ['380931234567'], cities: ['Malyn'], session: { sendEverySec: 15, maxRideSec: 10800, maxFixes: 3000, lateBatchSec: 600 } };
const settingsView = (patch: Record<string, unknown> = {}, value: Record<string, unknown> = { match: { offLineM: 70 } }) => ({ value, config: { ...config, ...patch }, defaults: config, updatedAt: null });

const row = (patch: Record<string, unknown> = {}) => ({
  cityCode: 'Malyn', id: 12, clientId: 'visitor-0001', personId: 5, routeId: '9', routeNo: '9', pickedTripId: 't-9-07', boardStopId: 'st_a', datasetRevision: null,
  consentVersion: 'rides-2026-12', status: 'ended', phase: 'ended', endReason: 'alighted', startedAt: '2026-12-07T06:15:00.000Z', lastBatchAt: '2026-12-07T06:27:00.000Z',
  endRequestedAt: null, endedAt: '2026-12-07T06:27:00.000Z', rawPurgedAt: '2026-12-07T06:27:05.000Z', fixCount: 180, stopsCounted: 2, fromStopId: 'st_a', toStopId: 'st_c',
  legs: [{ key: 'there', direction: 'there', variantId: null, startAt: '2026-12-07T06:16:00.000Z', endAt: '2026-12-07T06:26:00.000Z', stops: 2, binding: 'confident', tripId: 't-9-07', serviceDate: '2026-12-07', lateMin: 3 }],
  ...patch,
});

let puts: Array<{ value: Record<string, unknown> }> = [];
let listCalls: URL[] = [];

beforeEach(() => {
  puts = [];
  listCalls = [];
  server.use(
    http.get(`${TEST_API_URL}/admin/transport/rides/settings`, () => HttpResponse.json(settingsView())),
    http.put(`${TEST_API_URL}/admin/transport/rides/settings`, async ({ request }) => {
      const body = (await request.json()) as { value: Record<string, unknown> };
      puts.push(body);
      return HttpResponse.json(settingsView({ enabled: body.value.enabled ?? false, testers: body.value.testers ?? config.testers }, body.value));
    }),
    http.get(`${TEST_API_URL}/admin/transport/rides`, ({ request }) => {
      listCalls.push(new URL(request.url));
      return HttpResponse.json({ cityCode: 'Malyn', rides: [row(), row({ id: 13, status: 'active', phase: 'waiting', endReason: null, endedAt: null, stopsCounted: 0, fromStopId: null, toStopId: null, legs: [], pickedTripId: null })] });
    }),
    http.get(`${TEST_API_URL}/admin/transport/rides/12`, () =>
      HttpResponse.json({
        ride: row(),
        summary: { legs: [{ passes: [{ stopId: 'st_a', arrivedAt: null, departedAt: Date.UTC(2026, 11, 7, 6, 16), boarding: true, counted: false }, { stopId: 'st_b', arrivedAt: Date.UTC(2026, 11, 7, 6, 20), counted: true }, { stopId: 'st_c', arrivedAt: Date.UTC(2026, 11, 7, 6, 25), counted: true }] }] },
        plan: { chains: [{ key: 'there', direction: 'there', variantId: null, ids: ['st_a', 'st_b', 'st_c'], technical: [false, false, false], lat: [50.77, 50.78, 50.79], lng: [29.24, 29.25, 29.26] }] },
        track: [{ at: '2026-12-07T06:16:00.000Z', lat: 50.77, lng: 29.24, speed: 0, accuracy: 10 }, { at: '2026-12-07T06:20:00.000Z', lat: 50.78, lng: 29.25, speed: 30, accuracy: 8 }],
      }),
    ),
  );
});

const renderSection = (path = '/admin/route-schedule/rides') => renderWithProviders(<RidesSection city="Malyn" stopNames={NAMES} />, { initialEntries: [path] });

describe('RidesSection', () => {
  it('список: час за Києвом, стан, частина маршруту з назвами зупинок, рейс', async () => {
    renderSection();
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('07.12 08:15');
    expect(rows[1]).toHaveTextContent('№ 9');
    expect(rows[1]).toHaveTextContent('вийшов');
    expect(rows[1]).toHaveTextContent('Базар → Лікарня');
    expect(rows[1]).toHaveTextContent('12 хв');
    expect(rows[1]).toHaveTextContent('рейс t-9-07 · +3 хв');
    expect(rows[2]).toHaveTextContent('чекає автобус');
    expect(listCalls[0].searchParams.get('city')).toBe('Malyn');
    expect(listCalls[0].searchParams.has('status')).toBe(false);
  });

  it('фільтр «Тривають» питає сервер зі status=active', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Тривають' }));
    await waitFor(() => expect(listCalls[listCalls.length - 1]?.searchParams.get('status')).toBe('active'));
  });

  it('«Трек» відкриває поїздку: частина маршруту A → B, відрізки, зупинки й карта', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Показати трек поїздки 12' }));
    const detail = await screen.findByRole('region', { name: 'Поїздка 12' });
    await within(detail).findByTestId('ride-map');
    expect(detail).toHaveTextContent('Маршрут № 9 · частина маршруту Базар → Лікарня');
    expect(detail).toHaveTextContent('зараховано зупинок: 2');
    expect(detail).toHaveTextContent('обрано рейс t-9-07');
    expect(within(detail).getByTestId('ride-map')).toHaveTextContent('трек: 2, зупинок: 3');
    const passes = within(detail).getByRole('list', { name: 'Зупинки поїздки' });
    expect(within(passes).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['08:16 Базар — посадка', '08:20 Вокзал', '08:25 Лікарня']);
    await user.click(within(detail).getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('region', { name: 'Поїздка 12' })).toBeNull();
  });

  it('поїздка з адреси (?ride=12) відкрита одразу', async () => {
    renderSection('/admin/route-schedule/rides?ride=12');
    expect(await screen.findByRole('region', { name: 'Поїздка 12' })).toBeInTheDocument();
  });

  it('вимикач пише enabled поверх уже записаного значення — решта ключів лишається', async () => {
    const user = userEvent.setup();
    renderSection();
    expect(await screen.findByText('Поїздки вимкнено')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Увімкнути' }));
    expect(await screen.findByText('Поїздки ввімкнено')).toBeInTheDocument();
    expect(puts).toEqual([{ value: { match: { offLineM: 70 }, enabled: true } }]);
  });

  it('тестові номери зберігаються у вигляді сервера; рядок, що не є номером, не дає зберегти', async () => {
    const user = userEvent.setup();
    renderSection();
    const field = await screen.findByLabelText(/Тестові номери/);
    expect(field).toHaveValue('093 123 45 67');
    await user.type(field, '\n067 111 22 33\nне номер');
    await user.click(screen.getByRole('button', { name: 'Зберегти список' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не схоже на номер: не номер');
    expect(puts).toHaveLength(0);
    await user.clear(field);
    await user.type(field, '093 123 45 67\n+380671112233');
    await user.click(screen.getByRole('button', { name: 'Зберегти список' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Список збережено: 2');
    expect(puts).toEqual([{ value: { match: { offLineM: 70 }, testers: ['380931234567', '380671112233'] } }]);
  });

  it('поїздок немає — підказка, з чого почати', async () => {
    server.use(http.get(`${TEST_API_URL}/admin/transport/rides`, () => HttpResponse.json({ cityCode: 'Malyn', rides: [] })));
    renderSection();
    expect(await screen.findByText(/Поїздок ще немає/)).toBeInTheDocument();
  });

  it('сервер не відповів — помилка, а не порожній список', async () => {
    server.use(http.get(`${TEST_API_URL}/admin/transport/rides`, () => HttpResponse.json({ error: 'Failed to load rides' }, { status: 500 })));
    renderSection();
    expect(await screen.findByText('Failed to load rides')).toBeInTheDocument();
    expect(screen.queryByText(/Поїздок ще немає/)).toBeNull();
  });
});
