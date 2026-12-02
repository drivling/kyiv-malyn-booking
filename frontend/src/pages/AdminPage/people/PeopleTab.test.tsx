/**
 * «Люди» (/admin/people): плитки й розподіли першого візиту, натиск на стовпчик години — фільтр у запиті, список,
 * картка людини з історією по добах, вивантаження аудиторії вимкнене без номерів.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { PeopleCard, PeopleList, PeopleOverview } from '@/types';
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
  byFirstPlace: [{ placeType: 'store', placeId: 'shablya', placeName: 'Шабля', n: 1 }],
  kinds: ['ad_completed', 'menu_open', 'sticker_scan'],
  sources: ['liveshop', 'web'],
  cities: ['Malyn'],
};

const LIST: PeopleList = {
  total: 1,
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
    },
  ],
};

const { events: eventCount, ...ROW } = LIST.rows[0]!;
const CARD: PeopleCard = {
  ...ROW,
  eventCount,
  person: { id: 4, fullName: 'Олена', phoneNormalized: '380679551952', telegramUsername: null },
  identities: [
    { source: 'liveshop', externalId: 'g_abcdef…', linkedVia: 'first', createdAt: '2026-11-28T21:30:00.000Z' },
    { source: 'web', externalId: '0f4c2a8e…', linkedVia: 'hop', createdAt: '2026-11-30T21:00:00.000Z' },
  ],
  events: [
    { id: 3, source: 'web', kind: 'sticker_scan', occurredAt: '2026-11-30T22:30:00.000Z', cityCode: 'Malyn', placeType: 'stop', placeId: 'st_0015', placeName: null, detail: { side: 'a' } },
    { id: 1, source: 'liveshop', kind: 'menu_open', occurredAt: '2026-11-28T21:30:00.000Z', cityCode: 'Malyn', placeType: 'store', placeId: 'shablya', placeName: 'Шабля', detail: { table: 5 } },
  ],
  eventsShown: 2,
};

function mock(overview: PeopleOverview = OVERVIEW) {
  const calls: string[] = [];
  server.use(
    http.get(`${TEST_API_URL}/admin/people/overview`, ({ request }) => {
      calls.push(`overview:${new URL(request.url).search}`);
      return HttpResponse.json(overview);
    }),
    http.get(`${TEST_API_URL}/admin/people/:id`, ({ params }) => HttpResponse.json(params.id === '7' ? CARD : { error: 'nope' }, { status: params.id === '7' ? 200 : 404 })),
    http.get(`${TEST_API_URL}/admin/people`, ({ request }) => {
      calls.push(`list:${new URL(request.url).search}`);
      return HttpResponse.json(LIST);
    }),
  );
  return calls;
}

describe('PeopleTab', () => {
  it('плитки, «чим прийшли вперше», список людей', async () => {
    mock();
    render(<PeopleTab />);
    const tiles = await screen.findByRole('group', { name: 'Підсумок за фільтром' });
    expect(within(tiles).getByText('Людей').parentElement).toHaveTextContent('2');
    expect(within(tiles).getByText('З номером').parentElement).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Відкрив меню закладу' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Шабля' })).toBeInTheDocument();
    expect(screen.getByText('Людей: 1')).toBeInTheDocument();
    expect(screen.getByText(/#7/).closest('button')).toHaveTextContent('+380 67 955 19 52 Олена');
  });

  it('натиск на годину першого візиту — фільтр у запиті списку й плиток', async () => {
    const calls = mock();
    render(<PeopleTab />);
    const hours = await screen.findByRole('group', { name: 'Година першого візиту' });
    await userEvent.click(within(hours).getByRole('button', { name: '23: 1' }));
    await waitFor(() => expect(calls).toContain('overview:?hourFrom=23&hourTo=23'));
    expect(calls).toContain('list:?hourFrom=23&hourTo=23&sort=last&limit=50');
    expect(within(hours).getByRole('button', { name: '23: 1' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('картка людини: номер, склейка й історія по київських добах', async () => {
    mock();
    render(<PeopleTab />);
    await userEvent.click(await screen.findByText(/#7/));
    const card = await screen.findByRole('dialog', { name: 'Людина #7' });
    // 3 events, the card brought the last 2: the header says so.
    await within(card).findByText('Історія (останні 2 з 3)');
    expect(card).toHaveTextContent('+380 67 955 19 52 · Олена');
    expect(card).toHaveTextContent('Подій / діб3 / 2');
    expect(card).toHaveTextContent(/Сайт транспорту 0f4c2a8e… \(склеєно/);
    const days = within(card).getAllByRole('listitem').filter((li) => li.querySelector('.people-timeline-day'));
    expect(days).toHaveLength(2);
    expect(days[0]).toHaveTextContent('Скан наклейки');
    expect(days[0]).toHaveTextContent('бік a');
    expect(days[1]).toHaveTextContent('Відкрив меню закладу');
    expect(days[1]).toHaveTextContent('стіл 5');
    await userEvent.click(within(card).getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('без номерів вивантажувати нічого', async () => {
    mock({ ...OVERVIEW, withPhone: 0 });
    render(<PeopleTab />);
    expect(await screen.findByRole('button', { name: 'CSV для Google Ads' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'CSV для Meta' })).toBeDisabled();
  });
});
