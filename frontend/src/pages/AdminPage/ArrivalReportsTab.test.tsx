/**
 * «Факт прибуття» на спільних деталях адмінки (крок 12): плитки, рейси на зупинках і останні позначки щільними списками,
 * період у запиті, видалення хибного звіту лише після підтвердження, порожній період.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { ArrivalReportStats, TransportLiveSettingView } from '@/types';
import { ArrivalReportsTab } from './ArrivalReportsTab';

const STATS: ArrivalReportStats = {
  days: 30,
  total: 8,
  arrived: 6,
  missed: 2,
  summary: [{ routeId: '5', direction: 'there', stopId: 'st_0004', scheduledTime: '08:10', arrived: 3, missed: 1, avgDelay: 4, minDelay: -2, maxDelay: 9, days: 3, lastAt: '2026-11-18T06:20:00.000Z' }],
  recent: [
    { id: 41, kind: 'arrived', routeId: '5', tripId: 't1', direction: 'there', stopId: 'st_0004', serviceDate: '2026-11-18', scheduledTime: '08:10', actualTime: '08:16', delayMin: 6, waitedMin: null, source: 'board', clientId: 'abcdef123', createdAt: '2026-11-18T06:16:00.000Z' },
    { id: 42, kind: 'missed', routeId: '5', tripId: 't2', direction: 'back', stopId: 'st_0004', serviceDate: '2026-11-18', scheduledTime: '09:00', actualTime: null, delayMin: null, waitedMin: 15, source: 'route', clientId: null, createdAt: '2026-11-18T07:15:00.000Z' },
  ],
};

function mock(stats: ArrivalReportStats = STATS) {
  const calls: string[] = [];
  server.use(
    http.get(`${TEST_API_URL}/admin/transport/arrival-reports`, ({ request }) => {
      calls.push(new URL(request.url).search);
      return HttpResponse.json(stats);
    }),
    http.delete(`${TEST_API_URL}/admin/transport/arrival-reports/:id`, ({ params }) => {
      calls.push(`delete:${params.id}`);
      return HttpResponse.json({ ok: true });
    }),
  );
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('ArrivalReportsTab', () => {
  it('плитки: позначок, середнє відхилення, «не було» з часткою', async () => {
    mock();
    render(<ArrivalReportsTab />);
    const tiles = await screen.findByRole('group', { name: 'За період' });
    expect(within(tiles).getByText('Позначок').parentElement).toHaveTextContent('8');
    expect(within(tiles).getByText('Середнє відхилення').parentElement).toHaveTextContent('+4 хв');
    // 2 з 8 = 25 % — плитка жовтіє
    expect(within(tiles).getByText('Не було').closest('.admin-kit-tile')).toHaveClass('admin-kit-tile--warn');
    expect(within(tiles).getByText('Не було').parentElement).toHaveTextContent('25 %');
  });

  it('рейси на зупинках: проблемні вгорі, відхилення кольором, розкид смужкою', async () => {
    mock({
      ...STATS,
      summary: [
        STATS.summary[0],
        { ...STATS.summary[0], routeId: '7', scheduledTime: '09:00', arrived: 4, missed: 0, avgDelay: 1, minDelay: 0, maxDelay: 2 },
        { ...STATS.summary[0], routeId: '3', scheduledTime: '10:00', arrived: 2, missed: 2, avgDelay: 12, minDelay: 10, maxDelay: 14 },
      ],
    });
    render(<ArrivalReportsTab />);
    const list = await screen.findByRole('list', { name: 'Рейси на зупинках' });
    const items = within(list).getAllByRole('listitem');
    // спершу найбільше «не було», далі — найбільше запізнення
    expect(items.map((li) => li.querySelector('strong')?.textContent)).toEqual(['10:00', '08:10', '09:00']);
    expect(within(items[0]).getByText('+12 хв')).toHaveClass('arr-pill--bad');
    expect(within(items[0]).getByText('не було ×2')).toBeInTheDocument();
    expect(within(items[1]).getByText('+4 хв')).toHaveClass('arr-pill--warn');
    expect(within(items[1]).getByRole('img', { name: 'від −2 до +9 хв' })).toBeInTheDocument();
    expect(items[1]).toHaveTextContent('туди · позначок 4 за 3 дні');
    expect(within(items[2]).getByText('вчасно')).toHaveClass('arr-pill--ok');
  });

  it('останні позначки — одним рядком: відхилення, номер, час і зупинка, звідки й пристрій', async () => {
    mock();
    render(<ArrivalReportsTab />);
    const list = await screen.findByRole('list', { name: 'Останні позначки' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(within(first).getByText('+6 хв')).toHaveClass('arr-pill--warn');
    expect(first).toHaveTextContent('08:10 → 08:16 · st_0004');
    expect(first).toHaveTextContent('табло');
    expect(first).toHaveTextContent('abcdef');
    expect(second).toHaveClass('arr-mark--missed');
    expect(within(second).getByText('не було')).toBeInTheDocument();
    expect(second).toHaveTextContent('09:00 — чекав 15 хв');
  });

  it('період — у запиті; «Оновити» перепитує', async () => {
    const calls = mock();
    const user = userEvent.setup();
    render(<ArrivalReportsTab />);
    await screen.findByRole('group', { name: 'За період' });
    const period = screen.getByRole('group', { name: 'Період' });
    expect(within(period).getByRole('button', { name: '30 днів' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(period).getByRole('button', { name: 'Сьогодні' }));
    await waitFor(() => expect(calls).toContain('?days=1'));
    await user.click(screen.getByRole('button', { name: 'Оновити' }));
    await waitFor(() => expect(calls.filter((c) => c === '?days=1')).toHaveLength(2));
  });

  it('видаляє хибний звіт лише після підтвердження', async () => {
    const calls = mock();
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    render(<ArrivalReportsTab />);
    const del = await screen.findByRole('button', { name: 'Видалити звіт 41' });
    await user.click(del);
    expect(calls.some((c) => c.startsWith('delete'))).toBe(false);
    await user.click(del);
    await waitFor(() => expect(calls).toContain('delete:41'));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('порожній період — одне речення замість таблиць', async () => {
    mock({ ...STATS, total: 0, arrived: 0, missed: 0, summary: [], recent: [] });
    render(<ArrivalReportsTab />);
    expect(await screen.findByText('За цей період позначок ще немає.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Рейси на зупинках' })).toBeNull();
  });

  it('«Показ на табло»: галочка зберігається для міста вкладки; мітки «на табло зараз» та «інший автобус?»', async () => {
    const now = Date.now();
    // доба й час рейсу за Києвом для моменту «now − хвилин»
    const kyivSlot = (minsAgo: number) => {
      const p = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          .formatToParts(new Date(now - minsAgo * 60_000))
          .map((x) => [x.type, x.value])
      );
      return { serviceDate: `${p.year}-${p.month}-${p.day}`, scheduledTime: `${p.hour}:${p.minute}` };
    };
    const recent = [
      // розклад 11 хв тому + запізнення 6 → автобус був 5 хв тому
      { ...STATS.recent[0], id: 51, liveStatus: 'trip' as const, ...kyivSlot(11), createdAt: new Date(now - 5 * 60_000).toISOString() },
      { ...STATS.recent[0], id: 52, liveStatus: 'other_bus' as const, delayMin: 40, actualTime: '08:50' },
      // дійшла щойно (офлайн-черга), але автобус був 5 год тому — свіжість від події, не від приходу
      { ...STATS.recent[0], id: 53, liveStatus: 'trip' as const, ...kyivSlot(306), createdAt: new Date(now).toISOString() },
    ];
    mock({ ...STATS, summary: [{ ...STATS.summary[0], otherBus: 1 }], recent });
    const setting = (key: TransportLiveSettingView['key'], value: number | boolean): TransportLiveSettingView => ({
      key,
      kind: typeof value === 'boolean' ? 'bool' : 'int',
      label: key === 'arrivals.delay' ? 'Поправляти час рейсу' : key === 'arrivals.missed' ? 'Попереджати «автобуса не було»' : 'Скільки тримати позначку',
      help: '',
      value,
      default: typeof value === 'boolean' ? false : 90,
      defaultSource: 'code',
      stored: null,
      updatedAt: null,
      lockedBy: null,
    });
    let items = [setting('arrivals.delay', false), setting('arrivals.missed', false), setting('arrivals.ttlMin', 90)];
    const puts: { url: string; body: unknown }[] = [];
    server.use(
      http.get(`${TEST_API_URL}/admin/transport/live/settings`, () => HttpResponse.json({ items })),
      http.put(`${TEST_API_URL}/admin/transport/live/settings`, async ({ request }) => {
        const body = (await request.json()) as { key: TransportLiveSettingView['key']; value: boolean };
        puts.push({ url: new URL(request.url).search, body });
        items = items.map((s) => (s.key === body.key ? { ...s, value: body.value, stored: body.value } : s));
        return HttpResponse.json(items.find((s) => s.key === body.key));
      }),
    );
    const user = userEvent.setup();
    render(<ArrivalReportsTab city="Korosten" />);
    const group = await screen.findByRole('group', { name: 'Показ на табло' });
    const toggle = await within(group).findByLabelText('Поправляти час рейсу');
    const list = await screen.findByRole('list', { name: 'Останні позначки' });
    // показ вимкнено — на табло нічого; «інший автобус?» видно завжди
    expect(list).not.toHaveTextContent('на табло зараз');
    expect(within(list).getAllByText('інший автобус?')).toHaveLength(1);
    expect(screen.getByText('інший автобус ×1')).toBeInTheDocument();

    await user.click(toggle);
    await waitFor(() => expect(puts).toEqual([{ url: '?city=Korosten', body: { key: 'arrivals.delay', value: true } }]));
    // свіжа позначка рейсу — на табло; давніша за 90 хв — ні
    await waitFor(() => expect(within(list).getAllByText('на табло зараз')).toHaveLength(1));
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('на табло зараз');
  });
});
