/**
 * «Люди» (/admin/people): список таблицею із зупинками назвами, фільтри (панель, позначки, адреса сторінки),
 * розділ «Перший візит» (стовпчик — фільтр), картка людини (адреса, Esc, зведений показ реклами, дрібниці словами),
 * розділ «Аудиторія» (без номерів — пояснення й вимкнені кнопки).
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { PeopleCard, PeopleList, PeopleOverview, PeoplePlace } from '@/types';
import { PeopleTab } from './PeopleTab';

const OVERVIEW: PeopleOverview = {
  total: 2,
  withPhone: 1,
  crossService: 1,
  returning: 1,
  byHour: Array.from({ length: 24 }, (_, h) => (h === 23 ? 1 : h === 9 ? 1 : 0)),
  byWeekday: [1, 0, 0, 0, 0, 1, 0],
  byDay: [
    { day: '2026-11-28', n: 1 },
    { day: '2026-11-30', n: 1 },
  ],
  byFirstKind: [
    { kind: 'sticker_scan', n: 1 },
    { kind: 'menu_open', n: 1 },
  ],
  byFirstPlace: [
    { placeType: 'store', placeId: 'shablya', placeName: 'Шабля', city: 'Malyn', n: 1 },
    { placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', city: 'Malyn', n: 1 },
  ],
  kinds: ['ad_completed', 'menu_open', 'sticker_scan'],
  sources: ['liveshop', 'web'],
  cities: ['Malyn'],
};

const PLACES: PeoplePlace[] = [
  { placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', city: 'Malyn', people: 4 },
  { placeType: 'store', placeId: 'shablya', placeName: 'Шабля', city: 'Malyn', people: 2 },
];

const LIST: PeopleList = {
  total: 2,
  rows: [
    {
      id: 7,
      firstSeenAt: '2026-11-28T21:30:00.000Z',
      firstSource: 'liveshop',
      firstKind: 'menu_open',
      firstPlaceType: 'store',
      firstPlaceId: 'shablya',
      firstPlaceName: 'Шабля',
      firstCity: 'Malyn',
      lastSeenAt: '2026-11-30T22:30:00.000Z',
      events: 3,
      activeDays: 2,
      sources: ['liveshop', 'web'],
      kinds: ['menu_open', 'sticker_scan'],
      cities: ['Malyn'],
      personId: 4,
      fullName: 'Олена',
      phone: '380679551952',
      passengers: [{ city: 'Malyn', number: 1100 }],
    },
    {
      id: 9,
      firstSeenAt: '2026-11-30T07:00:00.000Z',
      firstSource: 'web',
      firstKind: 'sticker_scan',
      firstPlaceType: 'stop',
      firstPlaceId: 'st_0019',
      firstPlaceName: 'Залізничний вокзал',
      firstCity: 'Malyn',
      lastSeenAt: '2026-11-30T07:00:00.000Z',
      events: 1,
      activeDays: 1,
      sources: ['web'],
      kinds: ['sticker_scan'],
      cities: ['Malyn'],
      personId: null,
      fullName: null,
      phone: null,
      passengers: [],
    },
  ],
};

const { events: eventCount, ...ROW } = LIST.rows[0]!;
const VIEW = { placement: 'sticker', viewId: 'b4af3d79-785b-448f-a06b-7aaf0a6ca57a', video: 'welcome-1d8fc14e', device: 'ios' };
const CARD: PeopleCard = {
  ...ROW,
  eventCount: eventCount + 2,
  person: { id: 4, fullName: 'Олена', phoneNormalized: '380679551952', telegramUsername: null },
  identities: [
    { source: 'liveshop', externalId: 'g_abcdef…', linkedVia: 'first', createdAt: '2026-11-28T21:30:00.000Z' },
    { source: 'web', externalId: '0f4c2a8e…', linkedVia: 'hop', createdAt: '2026-11-30T21:00:00.000Z' },
  ],
  events: [
    { id: 5, source: 'web', kind: 'ad_completed', occurredAt: '2026-11-30T22:31:41.000Z', cityCode: 'Malyn', placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', detail: VIEW },
    { id: 4, source: 'web', kind: 'ad_shown', occurredAt: '2026-11-30T22:30:32.000Z', cityCode: 'Malyn', placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', detail: VIEW },
    { id: 3, source: 'web', kind: 'sticker_scan', occurredAt: '2026-11-30T22:30:00.000Z', cityCode: 'Malyn', placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', detail: { side: 'a' } },
    { id: 1, source: 'liveshop', kind: 'menu_open', occurredAt: '2026-11-28T21:30:00.000Z', cityCode: 'Malyn', placeType: 'store', placeId: 'shablya', placeName: 'Шабля', detail: { table: 5 } },
  ],
  eventsShown: 4,
};

function mock(overview: PeopleOverview = OVERVIEW) {
  const calls: string[] = [];
  server.use(
    http.get(`${TEST_API_URL}/admin/people/overview`, ({ request }) => {
      calls.push(`overview:${new URL(request.url).search}`);
      return HttpResponse.json(overview);
    }),
    http.get(`${TEST_API_URL}/admin/people/places`, () => HttpResponse.json({ places: PLACES })),
    http.get(`${TEST_API_URL}/admin/people/:id`, ({ params }) => HttpResponse.json(params.id === '7' ? CARD : { error: 'nope' }, { status: params.id === '7' ? 200 : 404 })),
    http.get(`${TEST_API_URL}/admin/people`, ({ request }) => {
      calls.push(`list:${new URL(request.url).search}`);
      return HttpResponse.json(LIST);
    }),
  );
  return calls;
}

const Host = () => <PeopleTab section={useParams<{ section?: string }>().section} />;
const Where = () => {
  const l = useLocation();
  return <output data-testid="where">{`${l.pathname}${l.search}`}</output>;
};
const where = () => screen.getByTestId('where').textContent;

function renderAt(path = '/admin/people') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/people/:section?" element={<Host />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

describe('PeopleTab', () => {
  it('список: плитки, розділи, рядки з назвою зупинки й номером', async () => {
    mock();
    renderAt();
    const tiles = await screen.findByRole('group', { name: 'Підсумок за фільтром' });
    expect(within(tiles).getByText('Людей').parentElement).toHaveTextContent('2');
    expect(within(tiles).getByText('З номером').closest('a')).toHaveAttribute('href', '/admin/people/audience');
    const nav = screen.getByRole('navigation', { name: 'Розділи вкладки «Люди»' });
    expect(within(nav).getByRole('link', { name: 'Люди' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Перший візит' })).toHaveAttribute('href', '/admin/people/first-visit');

    expect(await screen.findByRole('heading', { name: '2 людини' })).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Відкрив меню закладу · Шабля');
    expect(rows[1]).toHaveTextContent('+380 67 955 19 52');
    expect(rows[1]).toHaveTextContent('Олена');
    // людина в базі #7 (наскрізний), пасажир транспорту — свій номер у місті
    expect(rows[1]).toHaveTextContent('#7пасажир № 1100');
    expect(rows[2]).not.toHaveTextContent('пасажир №');
    // зупинка — назвою, а не st_0019
    expect(rows[2]).toHaveTextContent('Скан наклейки · Залізничний вокзал');
    expect(rows[2]).not.toHaveTextContent('st_0019');
    expect(rows[2]).toHaveTextContent('немає');
  });

  it('фільтри: місце вибирають за назвою — запит, адреса й позначка; позначку можна прибрати', async () => {
    const calls = mock();
    renderAt();
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Місце (зупинка чи заклад)')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Фільтри' }));
    await userEvent.selectOptions(screen.getByLabelText('Місце (зупинка чи заклад)'), 'Залізничний вокзал — 4');
    await waitFor(() => expect(calls).toContain('list:?place=st_0019&sort=last&limit=50'));
    expect(calls).toContain('overview:?place=st_0019');
    expect(where()).toBe('/admin/people?place=st_0019');
    expect(screen.getByRole('button', { name: 'Фільтри · 1' })).toHaveAttribute('aria-expanded', 'true');
    // розділи тримають фільтр
    expect(screen.getByRole('link', { name: 'Перший візит' })).toHaveAttribute('href', '/admin/people/first-visit?place=st_0019');

    await userEvent.click(screen.getByRole('button', { name: 'Прибрати фільтр «Місце: Залізничний вокзал»' }));
    await waitFor(() => expect(where()).toBe('/admin/people'));
    expect(screen.queryByRole('list', { name: 'Вибрані фільтри' })).not.toBeInTheDocument();
  });

  it('пошук і «Номер» — у рядку над списком; «Скинути все» чистить адресу', async () => {
    const calls = mock();
    renderAt();
    await screen.findByRole('table');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Пошук' }), 'Олена');
    await waitFor(() => expect(calls).toContain('list:?q=%D0%9E%D0%BB%D0%B5%D0%BD%D0%B0&sort=last&limit=50'));
    await userEvent.click(within(screen.getByRole('group', { name: 'Номер' })).getByRole('button', { name: 'з номером' }));
    await waitFor(() => expect(where()).toBe('/admin/people?phone=yes&q=%D0%9E%D0%BB%D0%B5%D0%BD%D0%B0'));
    await userEvent.click(within(screen.getByRole('group', { name: 'Де буває' })).getByRole('button', { name: 'і транспорт, і заклади' }));
    await waitFor(() => expect(where()).toBe('/admin/people?phone=yes&both=yes&q=%D0%9E%D0%BB%D0%B5%D0%BD%D0%B0'));
    expect(calls).toContain('overview:?phone=yes&both=yes&q=%D0%9E%D0%BB%D0%B5%D0%BD%D0%B0');
    await userEvent.click(screen.getByRole('button', { name: 'Скинути все' }));
    await waitFor(() => expect(where()).toBe('/admin/people'));
    expect(screen.getByRole('searchbox', { name: 'Пошук' })).toHaveValue('');
  });

  it('сортування — натиск на заголовок стовпця', async () => {
    const calls = mock();
    renderAt();
    await screen.findByRole('table');
    expect(screen.getByRole('columnheader', { name: /Остання подія/ })).toHaveAttribute('aria-sort', 'descending');
    await userEvent.click(screen.getByRole('button', { name: /^Подій/ }));
    await waitFor(() => expect(calls).toContain('list:?sort=events&limit=50'));
    expect(where()).toBe('/admin/people?sort=events');
    expect(screen.getByRole('columnheader', { name: /Подій/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('«Перший візит»: натиск на годину — фільтр у запиті списку й плиток і в адресі', async () => {
    const calls = mock();
    renderAt('/admin/people/first-visit');
    const hours = await screen.findByRole('group', { name: 'Година першого візиту' });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Залізничний вокзал/ })).toBeInTheDocument();
    await userEvent.click(within(hours).getByRole('button', { name: '23: 1' }));
    await waitFor(() => expect(calls).toContain('overview:?hourFrom=23&hourTo=23'));
    expect(calls).toContain('list:?hourFrom=23&hourTo=23&sort=last&limit=50');
    expect(where()).toBe('/admin/people/first-visit?hourFrom=23&hourTo=23');
    expect(within(hours).getByRole('button', { name: '23: 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Прибрати фільтр «Година першого візиту: 23:00–23:59»' })).toBeInTheDocument();
  });

  it('картка людини: адреса, зупинка назвою з id, показ реклами одним рядком, дрібниці словами, Esc закриває', async () => {
    mock();
    renderAt();
    await userEvent.click(await screen.findByRole('button', { name: 'Людина #7' }));
    expect(where()).toBe('/admin/people?person=7');
    const card = await screen.findByRole('dialog', { name: 'Людина #7' });
    // 5 подій, картка принесла останні 4 — заголовок каже про це
    await within(card).findByText('Історія (останні 4 з 5)');
    expect(card).toHaveTextContent('+380 67 955 19 52 · Олена');
    expect(card).toHaveTextContent(/Сайт транспорту 0f4c2a8e… — склеєно/);
    expect(card).toHaveTextContent('ПристроїiPhone / iPad');
    expect(card).toHaveTextContent('Пасажир транспорту№ 1100 Малин');

    const days = within(card).getAllByRole('listitem').filter((li) => li.classList.contains('people-timeline-daygroup'));
    expect(days).toHaveLength(2);
    const events = days[0]!.querySelectorAll('.people-event');
    // показ і досмотр одного ролика — один рядок із кроками; скан — окремо
    expect(events).toHaveLength(2);
    expect(events[0]).toHaveTextContent('Реклама: «Вітаємо в Малині»');
    expect(within(events[0] as HTMLElement).getByRole('list', { name: 'Кроки показу' })).toHaveTextContent(/показ.*додивився/);
    expect(events[0]).toHaveTextContent('перед табло зупинки · iPhone / iPad');
    expect(events[0]).not.toHaveTextContent('b4af3d79');
    expect(events[1]).toHaveTextContent('Скан наклейки');
    expect(events[1]).toHaveTextContent('бік А');
    const stop = within(events[1] as HTMLElement).getByRole('link', { name: 'Залізничний вокзал' });
    expect(stop).toHaveAttribute('href', '/transport/stop/st_0019');
    expect(events[1]).toHaveTextContent('st_0019');
    expect(days[1]).toHaveTextContent('Відкрив меню закладу');
    expect(days[1]).toHaveTextContent('стіл 5');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(where()).toBe('/admin/people');
  });

  it('адреса сторінки відновлює фільтр, сортування й відкриту людину', async () => {
    const calls = mock();
    renderAt('/admin/people?misto=Malyn&phone=yes&sort=events&person=7');
    expect(await screen.findByRole('dialog', { name: 'Людина #7' })).toBeInTheDocument();
    await waitFor(() => expect(calls).toContain('list:?city=Malyn&phone=yes&sort=events&limit=50'));
    expect(within(screen.getByRole('group', { name: 'Номер' })).getByRole('button', { name: 'з номером' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Прибрати фільтр «Місто: Малин»' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Закрити' }));
    expect(where()).toBe('/admin/people?phone=yes&misto=Malyn&sort=events');
  });

  it('«Аудиторія»: з номерами — кнопки й скільки піде у файл', async () => {
    mock();
    renderAt('/admin/people/audience');
    expect(await screen.findByRole('button', { name: 'CSV для Google Ads' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'CSV для Meta' })).toBeEnabled();
    const tiles = screen.getByRole('group', { name: 'Аудиторія за фільтром' });
    expect(within(tiles).getByText('З номером').parentElement).toHaveTextContent('1 підуть у файл');
    expect(within(tiles).getByText('Без номера').parentElement).toHaveTextContent('1 не підуть');
    expect(screen.getByText('У файлі буде 1 хешований номер.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Підсумок за фільтром' })).not.toBeInTheDocument();
  });

  it('«Аудиторія» без номерів: вивантажувати нічого, і сказано чому та звідки береться номер', async () => {
    mock({ ...OVERVIEW, withPhone: 0 });
    renderAt('/admin/people/audience');
    expect(await screen.findByRole('button', { name: 'CSV для Google Ads' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'CSV для Meta' })).toBeDisabled();
    expect(screen.getByText(/За цим фільтром 2 людини і жодного номера — вивантажувати нічого/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Звідки в людини береться номер' })).toBeInTheDocument();
  });

  it('невідомий розділ веде на список і тримає фільтр', async () => {
    mock();
    renderAt('/admin/people/nope?phone=yes');
    await screen.findByRole('table');
    expect(where()).toBe('/admin/people?phone=yes');
  });
});
