/**
 * «Маячок», фаза 3 «у тіні»: блоки «Зараз на лінії», «Точність прогнозу» й «Знахідки графіка». API — MSW.
 */
import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderWithProviders, screen, waitFor, within } from '@/test/utils';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { RidesAccuracyPanel } from './RidesAccuracyPanel';
import { RidesFindingsPanel } from './RidesFindingsPanel';
import { RidesLivePanel } from './RidesLivePanel';

const NAMES = new Map([
  ['st_a', 'Базар'],
  ['st_b', 'Вокзал'],
]);
const stopName = (id: string) => NAMES.get(id) ?? id;
const ASOF = '2026-12-08T06:24:00.000Z';

describe('Зараз на лінії — у тіні', () => {
  it('рейс із поїздки поруч із позначкою, поза графіком, «не показали б» і «не було»; перемикачі — що бачать люди', async () => {
    const calls: URL[] = [];
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/live`, ({ request }) => {
        calls.push(new URL(request.url));
        return HttpResponse.json({
          cityCode: 'Malyn',
          asOf: ASOF,
          rides: {
            trips: [{ serviceDate: '2026-12-08', tripId: '9-03', routeId: '9', delaySec: 250, lastStopId: 'st_a', lastStopScheduled: '08:14', lastSeenAt: '2026-12-08T06:23:30.000Z', freshness: 'live', source: 'rider', rideIds: [1, 2], riders: 2 }],
            held: [{ rideId: 3, routeId: '9', serviceDate: '2026-12-08', tripId: '9-03', delaySec: 900, lastSeenAt: ASOF, freshness: 'live', reason: 'conflict', other: { rideId: 1 }, gapM: 820 }],
            extra: [{ rideIds: [4], routeId: '9', direction: 'back', variantId: null, lastStopId: 'st_b', lastStopAt: '2026-12-08T06:18:00.000Z', lastSeenAt: '2026-12-08T06:20:00.000Z', freshness: 'recent', stopsWithDwell: 1, riders: 1, seenBefore: true, shown: false }],
          },
          reports: {
            trips: [{ serviceDate: '2026-12-08', tripId: '9-03', routeId: '9', delaySec: 180, lastStopId: 'st_b', lastStopScheduled: '08:16', lastStopAt: ASOF, lastSeenAt: ASOF, source: 'report' }],
            warnings: [{ serviceDate: '2026-12-08', tripId: '9-07', routeId: '9', stopId: 'st_a', scheduledTime: '12:10', at: '2026-12-08T06:14:00.000Z', waitedMin: 15, source: 'report' }],
          },
          shown: { reportsDelay: true, reportsMissed: false, ridesDelays: false, ridesUnscheduled: false, unscheduledConfidence: 'two_stops' },
        });
      })
    );
    renderWithProviders(<RidesLivePanel city="Korosten" stopName={stopName} />);
    const table = await screen.findByRole('table', { name: 'Рейси на лінії' });
    expect(calls[0].searchParams.get('city')).toBe('Korosten');
    const row = within(table).getAllByRole('row')[1];
    expect(row).toHaveTextContent('9-03');
    expect(row).toHaveTextContent('+4 хв · наживо · пасажирів: 2 · поїздка № 1, 2');
    expect(row).toHaveTextContent('+3 хв');
    expect(row).toHaveTextContent('Базар · щойно');
    expect(screen.getByText('Позначки зсувають табло')).toBeInTheDocument();
    expect(screen.getByText('«Не було» — не на табло')).toBeInTheDocument();
    expect(screen.getByText('Час за GPS — лише тут')).toBeInTheDocument();
    expect(screen.getByText('Поза графіком — лише тут')).toBeInTheDocument();
    expect(screen.getByText(/після двох зупинок, двох пасажирів або якщо такий рейс уже бачили/)).toBeInTheDocument();
    expect(screen.getByText(/від «Вокзал» о 08:18 · 4 хв тому/)).toHaveTextContent('такий рейс уже бачили в цей тип дня');
    expect(screen.getByText('ще не показали б')).toBeInTheDocument();
    expect(screen.getByText(/Поїздка № 3: № 9, рейс 9-03 \+15 хв — розходиться з поїздкою № 1 на 820 м/)).toBeInTheDocument();
    expect(screen.getByText(/рейс 9-07: на зупинці «Базар» о 12:10 не було · 10 хв тому · чекали 15 хв/)).toBeInTheDocument();
  });

  it('«Оновити», а відповідь прийшла вже після зміни міста — її не показуємо', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let malynCalls = 0;
    const empty = (cityCode: string) => ({
      cityCode,
      asOf: ASOF,
      rides: { trips: [], held: [], extra: [] },
      reports: { trips: [], warnings: [] },
      shown: { reportsDelay: false, reportsMissed: false, ridesDelays: false, ridesUnscheduled: false, unscheduledConfidence: 'two_stops' },
    });
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/live`, async ({ request }) => {
        if (new URL(request.url).searchParams.get('city') === 'Korosten') {
          const view = empty('Korosten');
          view.rides.trips = [{ serviceDate: '2026-12-08', tripId: 'k-01', routeId: '1', delaySec: 120, lastStopId: 'st_a', lastStopScheduled: '08:14', lastSeenAt: ASOF, freshness: 'live', source: 'rider', rideIds: [9], riders: 1 }] as never[];
          return HttpResponse.json(view);
        }
        malynCalls += 1;
        if (malynCalls > 1) await gate;
        return HttpResponse.json(empty('Malyn'));
      })
    );
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(<RidesLivePanel city="Malyn" stopName={stopName} />);
    await screen.findByText(/Зараз на лінії нікого/);
    await user.click(screen.getByRole('button', { name: 'Оновити' }));
    rerender(<RidesLivePanel city="Korosten" stopName={stopName} />);
    expect(await screen.findByText('k-01')).toBeInTheDocument();
    release();
    await waitFor(() => expect(malynCalls).toBe(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('k-01')).toBeInTheDocument();
    expect(screen.queryByText(/Зараз на лінії нікого/)).toBeNull();
  });

  it('нікого на лінії — так і пише', async () => {
    renderWithProviders(<RidesLivePanel city="Malyn" stopName={stopName} />);
    expect(await screen.findByText(/Зараз на лінії нікого/)).toBeInTheDocument();
  });
});

describe('Точність прогнозу', () => {
  it('рахується, коли блок відкрили; період у запиті; вердикт і пари «позначка — GPS»', async () => {
    const calls: URL[] = [];
    const stats = (n: number, mae: number) => ({ n, maeSec: mae, p90Sec: mae * 2, biasSec: 5 });
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/rides/accuracy`, ({ request }) => {
        calls.push(new URL(request.url));
        return HttpResponse.json({
          cityCode: 'Malyn',
          days: Number(new URL(request.url).searchParams.get('days')),
          truncated: false,
          rides: 5,
          legs: 5,
          ride: { rows: [{ bucket: '0-5', model: stats(30, 25), schedule: stats(30, 280) }, { bucket: '5-10', model: stats(0, 0), schedule: stats(0, 0) }], total: { bucket: 'all', model: stats(30, 25), schedule: stats(30, 280) }, better: true },
          reports: { rows: [], total: { bucket: 'all', model: stats(4, 60), schedule: stats(4, 200) }, better: null },
          agreement: { n: 1, maeSec: 40, p90Sec: 40, biasSec: 40, pairs: [{ serviceDate: '2026-12-08', tripId: '9-03', stopId: 'st_a', rideId: 1, diffSec: 40 }] },
        });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(<RidesAccuracyPanel city="Malyn" stopName={stopName} />);
    expect(calls).toHaveLength(0);
    await user.click(screen.getByText('Точність прогнозу'));
    expect(await screen.findByText('краще за розклад')).toBeInTheDocument();
    expect(calls[0].searchParams.get('days')).toBe('30');
    const table = screen.getByRole('table', { name: 'Прогноз із поїздки' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('сер. 25 с · 90 % — 50 с');
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('сер. 4 хв 40 с');
    expect(screen.getByText('замало даних: 4 з 20 пар')).toBeInTheDocument();
    expect(screen.getByText(/08\.12 · рейс 9-03 · «Базар» · поїздка № 1: \+40 с/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '90 днів' }));
    await waitFor(() => expect(calls[calls.length - 1]?.searchParams.get('days')).toBe('90'));
  });
});

describe('Знахідки графіка', () => {
  it('за типом дня: поза графіком, стійкий зсув, не бачили', async () => {
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/rides/findings`, () =>
        HttpResponse.json({
          cityCode: 'Malyn',
          days: 56,
          rides: 12,
          reports: 30,
          truncated: false,
          unscheduled: [{ kind: 'unscheduled', dayType: 'saturday', routeId: '9', chainKey: 'there', direction: 'there', variantId: null, departure: '14:03', earliest: '13:58', latest: '14:05', dates: ['2026-12-19', '2026-12-12', '2026-12-05'], sightings: 4, rides: 3, reports: 1, rideIds: [3, 2, 1], nearest: { tripId: '9-09', departure: '15:00', diffMin: -57 } }],
          shifts: [{ kind: 'shift', dayType: 'weekday', routeId: '9', tripId: '9-05', direction: 'there', departure: '10:00', medianMin: 14, minMin: 12, maxMin: 14, dates: ['2026-12-03', '2026-12-02', '2026-12-01'], rides: 3, reports: 1, suggested: '10:14' }],
          notSeen: [{ kind: 'not_seen', dayType: 'sunday', routeId: '9', tripId: '9-10', direction: 'there', departure: '16:00', dates: ['2026-12-06'], reports: 2 }],
        })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<RidesFindingsPanel city="Malyn" />);
    await user.click(screen.getByText('Знахідки графіка'));
    const sat = await screen.findByRole('region', { name: 'Субота' });
    expect(sat).toHaveTextContent('Рейсу немає в графіку: № 9 туди ≈ 14:03 (13:58–14:05) — бачили 3 рази (05.12, 12.12, 19.12) · поїздок 3, позначок 1 · найближчий у розкладі — 15:00 (9-09), знахідка на 57 хв раніше');
    expect(screen.getByRole('region', { name: 'Будні' })).toHaveTextContent('Стійкий зсув: № 9 рейс 10:00 (9-05) — 3 рази їде пізніше на 12–14 хв (медіана 14) · 01.12, 02.12, 03.12 · новий час відправлення ≈ 10:14?');
    expect(screen.getByRole('region', { name: 'Неділя' })).toHaveTextContent('Не бачили: № 9 рейс 16:00 (9-10) — «автобуса не було» від 2 людей (06.12), жодної поїздки · перевірити на місці');
    expect(screen.getByText(/Поїздок: 12, позначок «Факт прибуття»: 30/)).toBeInTheDocument();
  });

  it('знахідок немає — так і пише', async () => {
    server.use(http.get(`${TEST_API_URL}/admin/transport/rides/findings`, () => HttpResponse.json({ cityCode: 'Malyn', days: 56, rides: 0, reports: 0, truncated: false, unscheduled: [], shifts: [], notSeen: [] })));
    const user = userEvent.setup();
    renderWithProviders(<RidesFindingsPanel city="Malyn" />);
    await user.click(screen.getByText('Знахідки графіка'));
    expect(await screen.findByText(/Знахідок немає/)).toBeInTheDocument();
  });
});
