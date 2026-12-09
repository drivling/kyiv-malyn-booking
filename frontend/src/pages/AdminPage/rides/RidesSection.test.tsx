/**
 * «Поїздки» в адмінці: вимикач, доступ, тестові й відключені номери, правила балів, «Бали й виплати», список поїздок,
 * одна поїздка з «частина маршруту A → B».
 * Карту (Leaflet) замокано, API — MSW.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/utils';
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

const reward = { tiers: [{ minStops: 3, points: 1 }, { minStops: 6, points: 2 }], dailyLimit: 2, monthlyBudget: 300, payoutPoints: 10, payoutUah: 100, perTripLimit: 3 };
const config = { enabled: false, access: 'testers', testers: ['380931234567'], blocked: [] as string[], cities: ['Malyn'], session: { sendEverySec: 15, maxRideSec: 10800, maxFixes: 3000, lateBatchSec: 600 }, reward };

const rewards = {
  cityCode: 'Malyn',
  month: '2026-12',
  rules: reward,
  budget: { used: 14, limit: 300 },
  people: [{ personId: 5, phone: '380671112233', name: 'Оля', blocked: false, rides: 13, credited: 12, earned: 14, paid: 10, due: 0, balance: 4, lastAt: '2026-12-07T06:27:00.000Z' }],
  payouts: [
    { id: 3, personId: 5, phone: '380671112233', seq: 2, points: 10, uah: 100, status: 'due', note: null, createdAt: '2026-12-07T06:27:00.000Z', paidAt: null },
    { id: 1, personId: 5, phone: '380671112233', seq: 1, points: 10, uah: 100, status: 'paid', note: null, createdAt: '2026-12-01T06:27:00.000Z', paidAt: '2026-12-02T09:00:00.000Z' },
  ],
  recent: [
    { rideId: 12, personId: 5, phone: '380671112233', day: '2026-12-07', status: 'credited', points: 1, stops: 4, voidReason: null, createdAt: '2026-12-07T06:27:00.000Z' },
    { rideId: 11, personId: 5, phone: '380671112233', day: '2026-12-07', status: 'daily', points: 1, stops: 3, voidReason: null, createdAt: '2026-12-07T05:27:00.000Z' },
  ],
  truncated: false,
};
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
let posts: Array<{ path: string; body: Record<string, unknown> }> = [];
/** останній запис налаштувань */
const last = () => puts[puts.length - 1];

beforeEach(() => {
  puts = [];
  listCalls = [];
  posts = [];
  server.use(
    http.get(`${TEST_API_URL}/admin/transport/rides/rewards`, () => HttpResponse.json(rewards)),
    http.post(`${TEST_API_URL}/admin/transport/rides/payouts/:id`, async ({ request, params }) => {
      posts.push({ path: `payouts/${String(params.id)}`, body: (await request.json()) as Record<string, unknown> });
      return HttpResponse.json({ payout: {} });
    }),
    http.post(`${TEST_API_URL}/admin/transport/rides/:id/reward`, async ({ request, params }) => {
      posts.push({ path: `${String(params.id)}/reward`, body: (await request.json()) as Record<string, unknown> });
      return HttpResponse.json({ reward: {} });
    }),
    http.get(`${TEST_API_URL}/admin/transport/rides/settings`, () => HttpResponse.json(settingsView())),
    http.put(`${TEST_API_URL}/admin/transport/rides/settings`, async ({ request }) => {
      const body = (await request.json()) as { value: Record<string, unknown> };
      puts.push(body);
      return HttpResponse.json(
        settingsView(
          {
            enabled: body.value.enabled ?? false,
            testers: body.value.testers ?? config.testers,
            blocked: body.value.blocked ?? [],
            access: body.value.access ?? 'testers',
            reward: { ...reward, ...(body.value.reward as object) },
            publicDelays: body.value.publicDelays ?? false,
            publicUnscheduled: body.value.publicUnscheduled ?? false,
            unscheduledConfidence: body.value.unscheduledConfidence ?? 'two_stops',
          },
          body.value,
        ),
      );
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
    const table = await screen.findByRole('table', { name: 'Поїздки' });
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
    await screen.findByRole('table', { name: 'Поїздки' });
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

  it('доступ «усі, хто лишив номер» — лише після підтвердження; відключені номери й правила балів пишуться поверх збереженого', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderSection();
    const access = await screen.findByRole('combobox', { name: /Хто може їхати/ });
    await user.selectOptions(access, 'phone');
    expect(puts).toHaveLength(0);
    await user.selectOptions(access, 'phone');
    await waitFor(() => expect(puts).toEqual([{ value: { match: { offLineM: 70 }, access: 'phone' } }]));
    expect(confirm).toHaveBeenCalledTimes(2);

    await user.type(screen.getByLabelText(/Відключені номери/), '067 111 22 33');
    await user.click(screen.getByRole('button', { name: 'Зберегти відключені' }));
    await waitFor(() => expect(puts[1]?.value).toMatchObject({ access: 'phone', blocked: ['380671112233'] }));

    const daily = screen.getByRole('textbox', { name: 'Поїздок на добу' });
    await user.clear(daily);
    await user.type(daily, 'два');
    await user.click(screen.getByRole('button', { name: 'Зберегти правила' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Перевірте числа');
    await user.clear(daily);
    await user.type(daily, '3');
    await user.clear(screen.getByRole('textbox', { name: 'Балів на місяць (місто)' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти правила' }));
    await waitFor(() =>
      expect(puts[2]?.value.reward).toEqual({ tiers: [{ minStops: 3, points: 1 }, { minStops: 6, points: 2 }], dailyLimit: 3, perTripLimit: 3, monthlyBudget: null, payoutPoints: 10, payoutUah: 100 }),
    );
    confirm.mockRestore();
  });

  it('«Бали й виплати»: виплата, що чекає, — «Поповнено»; бали поїздки — «Анулювати» з причиною; номер — «Відключити»', async () => {
    const user = userEvent.setup();
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('дві поїздки одночасно');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSection();
    const panel = await screen.findByRole('region', { name: 'Бали й виплати' });
    expect(await within(panel).findByText(/нараховано 14 з 300 балів/)).toBeInTheDocument();
    const payouts = within(panel).getByRole('table', { name: 'Виплати' });
    const [, due, paid] = within(payouts).getAllByRole('row');
    expect(due).toHaveTextContent('067 111 22 33');
    expect(due).toHaveTextContent('чекає поповнення');
    expect(paid).toHaveTextContent('поповнено');
    expect(within(paid).queryByRole('button', { name: 'Поповнено' })).toBeNull();
    await user.click(within(due).getByRole('button', { name: 'Поповнено' }));
    await waitFor(() => expect(posts).toEqual([{ path: 'payouts/3', body: { action: 'paid', city: 'Malyn' } }]));

    const recent = within(panel).getByRole('table', { name: 'Останні нарахування' });
    const [, credited, daily] = within(recent).getAllByRole('row');
    expect(daily).toHaveTextContent('понад денний ліміт');
    expect(within(daily).queryByRole('button', { name: 'Анулювати' })).toBeNull();
    await user.click(within(credited).getByRole('button', { name: 'Анулювати' }));
    await waitFor(() => expect(posts[1]).toEqual({ path: '12/reward', body: { action: 'void', city: 'Malyn', reason: 'дві поїздки одночасно' } }));

    const people = within(panel).getByRole('table', { name: 'Люди з балами' });
    expect(people).toHaveTextContent('Оля');
    await user.click(within(people).getByRole('button', { name: 'Відключити' }));
    await waitFor(() => expect(puts[0]?.value).toMatchObject({ blocked: ['380671112233'] }));
    prompt.mockRestore();
    confirm.mockRestore();
  });

  it('строк «Схоже, ви вийшли»: пишеться в сесію поверх збереженої; поза межами — помилка; 0 — без питання', async () => {
    // типове значення сервера навмисно інше, ніж записане, — підказка має брати саме його
    const withHold = (session: Record<string, unknown>, value: Record<string, unknown>) => ({
      ...settingsView({ session: { ...config.session, alightHoldSec: 30, ...session } }, value),
      defaults: { ...config, session: { ...config.session, alightHoldSec: 40 } },
    });
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/rides/settings`, () => HttpResponse.json(withHold({}, { session: { maxRideSec: 7200 } }))),
      http.put(`${TEST_API_URL}/admin/transport/rides/settings`, async ({ request }) => {
        const body = (await request.json()) as { value: Record<string, unknown> };
        puts.push(body);
        return HttpResponse.json(withHold(body.value.session as Record<string, unknown>, body.value));
      }),
    );
    const user = userEvent.setup();
    renderSection();
    const field = await screen.findByRole('textbox', { name: /Скільки секунд чекати відповіді/ });
    expect(field).toHaveValue('30');
    // типове значення під полем — від сервера (`defaults`), не вписане в код
    expect(screen.getByText(/раз на 15 с, тож менший строк діє як ≈ 15 с; якщо вкладку закрили — до хвилини\. Типово 40 с\./)).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '901');
    await user.click(screen.getByRole('button', { name: 'Зберегти строк' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Строк — ціле число секунд від 0 до 900');
    expect(puts).toEqual([]);
    await user.clear(field);
    await user.type(field, '45');
    await user.click(screen.getByRole('button', { name: 'Зберегти строк' }));
    expect(await screen.findByText('Питання «Схоже, ви вийшли»: 45 с')).toBeInTheDocument();
    expect(last()).toEqual({ value: { session: { maxRideSec: 7200, alightHoldSec: 45 } } });
    await user.clear(field);
    await user.type(field, '0');
    await user.click(screen.getByRole('button', { name: 'Зберегти строк' }));
    expect(await screen.findByText('Без питання: вихід завершує поїздку одразу')).toBeInTheDocument();
    expect(last()).toEqual({ value: { session: { maxRideSec: 7200, alightHoldSec: 0 } } });
  });

  it('сервер без строку «Схоже, ви вийшли» — поля немає', async () => {
    renderSection();
    expect(await screen.findByText('Поїздки вимкнено')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Скільки секунд чекати відповіді/ })).toBeNull();
  });

  it('правила: рівні з третього форма не губить; денний ліміт — у межах сервера (до 50)', async () => {
    const tiers3 = [{ minStops: 3, points: 1 }, { minStops: 6, points: 2 }, { minStops: 10, points: 4 }];
    server.use(http.get(`${TEST_API_URL}/admin/transport/rides/settings`, () => HttpResponse.json(settingsView({ reward: { ...reward, tiers: tiers3 } }, { reward: { tiers: tiers3 } }))));
    const user = userEvent.setup();
    renderSection();
    expect(await screen.findByText(/Вищі рівні, яких тут немає, зберігаються як є: від 10 зупинок — 4/)).toBeInTheDocument();
    const daily = screen.getByRole('textbox', { name: 'Поїздок на добу' });
    await user.clear(daily);
    await user.type(daily, '30');
    await user.click(screen.getByRole('button', { name: 'Зберегти правила' }));
    await waitFor(() => expect(puts[0]?.value.reward).toMatchObject({ tiers: tiers3, dailyLimit: 30 }));
  });

  it('збереження з іншого блоку не стирає набране; два збереження поспіль не затирають одне одного', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSection();
    const testers = await screen.findByLabelText(/Тестові номери/);
    await user.type(testers, '\n050 999 88 77');
    const panel = await screen.findByRole('region', { name: 'Бали й виплати' });
    const people = await within(panel).findByRole('table', { name: 'Люди з балами' });
    await user.click(within(people).getByRole('button', { name: 'Відключити' }));
    await waitFor(() => expect(puts[0]?.value).toMatchObject({ blocked: ['380671112233'] }));
    // набране, але не збережене, лишилось у полі
    expect(testers).toHaveValue('093 123 45 67\n050 999 88 77');
    await user.click(screen.getByRole('button', { name: 'Зберегти список' }));
    // другий запис будується з відповіді на перший: відключений номер не загубився
    await waitFor(() => expect(puts[1]?.value).toMatchObject({ blocked: ['380671112233'], testers: ['380931234567', '380509998877'] }));
    confirm.mockRestore();
  });

  it('показ на табло: час за GPS — лише після підтвердження з висновком звіту точності; поза графіком і поріг — поверх збереженого', async () => {
    const stats = { n: 25, maeSec: 90, p90Sec: 200, biasSec: 10 };
    let accuracyAsked = 0;
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/rides/accuracy`, ({ request }) => {
        accuracyAsked += 1;
        expect(new URL(request.url).searchParams.get('days')).toBe('30');
        const table = { rows: [], total: { bucket: 'all', model: stats, schedule: { ...stats, maeSec: 60 } }, better: false };
        return HttpResponse.json({ cityCode: 'Malyn', days: 30, truncated: false, rides: 4, legs: 4, ride: table, reports: table, agreement: { ...stats, pairs: [] } });
      }),
    );
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    renderSection();
    const block = await screen.findByRole('group', { name: /Показ на табло/ });
    expect(within(block).getByText('Час за GPS — лише в адмінці')).toBeInTheDocument();
    expect(within(block).getByText('Поза графіком — лише в адмінці')).toBeInTheDocument();
    const [delays, extra] = within(block).getAllByRole('button', { name: 'Показати на табло' });

    // подвійний клік, поки вантажиться звіт, — одне питання й один звіт
    fireEvent.click(delays);
    fireEvent.click(delays);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(accuracyAsked).toBe(1);
    expect(confirm.mock.calls[0][0]).toMatch(/Увага: звіт точності за 30 днів: не краще за розклад/);
    expect(puts).toEqual([]);
    await waitFor(() => expect(delays).toBeEnabled());
    await user.click(delays);
    expect(await within(block).findByText('Час за GPS — на табло')).toBeInTheDocument();
    expect(accuracyAsked).toBe(2);
    expect(last()).toEqual({ value: { match: { offLineM: 70 }, publicDelays: true } });
    // перемикач увімкнено, а самі поїздки — ні: табло нічого не покаже, і блок так і каже
    expect(within(block).getByRole('note')).toHaveTextContent('Табло поки нічого з поїздок не покаже: поїздки вимкнено.');

    await user.click(extra);
    expect(await within(block).findByText('Поза графіком — на табло')).toBeInTheDocument();
    expect(last()?.value).toMatchObject({ publicDelays: true, publicUnscheduled: true });
    await user.selectOptions(within(block).getByRole('combobox'), 'immediate');
    await waitFor(() => expect(last()?.value).toMatchObject({ unscheduledConfidence: 'immediate', publicUnscheduled: true, match: { offLineM: 70 } }));
    // прибрати з табло — без питань
    const asked = confirm.mock.calls.length;
    await user.click(within(block).getAllByRole('button', { name: 'Прибрати з табло' })[0]);
    await waitFor(() => expect(last()?.value).toMatchObject({ publicDelays: false }));
    expect(confirm).toHaveBeenCalledTimes(asked);
    confirm.mockRestore();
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
