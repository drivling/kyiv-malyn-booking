import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { flushOutbox, readOutbox } from '@/pwa/outbox';
import { mockNavigationType } from '@/test/navigationType';
import { isFreshPageLoad } from '@/utils/pageLoad';
import { getKyivDateString } from './kyivTime';
import { isStaleStickerLoad, noteStickerScan, readStickerPassport } from './stickerPassport';
import { noteStickerVisit, rememberStickerOrigin } from './stickerReturn';
import { parseStickerCampaign, toReloadMark, useStickerScan } from './stickerScan';

describe('parseStickerCampaign', () => {
  it('код наклейки з utm_campaign лише для utm_source=sticker', () => {
    expect(parseStickerCampaign('?utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a')).toEqual({ stopId: 'st_0015', side: 'a' });
    expect(parseStickerCampaign('utm_source=sticker&utm_campaign=st_0019-s')).toEqual({ stopId: 'st_0019', side: 's' });
    expect(parseStickerCampaign('?utm_source=facebook&utm_campaign=st_0015-a')).toBeNull();
    expect(parseStickerCampaign('?utm_source=sticker&utm_campaign=st_0015-x')).toBeNull();
    expect(parseStickerCampaign('?utm_source=sticker&utm_medium=qr')).toBeNull();
    expect(parseStickerCampaign('')).toBeNull();
  });
});

describe('toReloadMark', () => {
  it('utm_source=sticker → reload, кампанія й решта параметрів лишаються', () => {
    expect(toReloadMark('?utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a')).toBe('?utm_source=reload&utm_medium=qr&utm_campaign=st_0015-a');
    expect(toReloadMark('?d=10.10.26&utm_source=sticker&utm_campaign=st_0015-a')).toBe('?d=10.10.26&utm_source=reload&utm_campaign=st_0015-a');
    expect(toReloadMark('?utm_source=facebook')).toBe('?utm_source=facebook');
    expect(toReloadMark('')).toBe('');
  });
});

describe('useStickerScan без мережі (Docs/transport-offline-writes-2026-10.md)', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'onLine');
  });

  it('скан стає в чергу outbox з ключем «наклейка + київська доба» і йде на сервер, коли мережа є', async () => {
    let online = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
    const posted: unknown[] = [];
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ ok: true, counted: true }, { status: 201 });
      })
    );
    const search = 'utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a';
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: [`/transport/stop/st_0015?${search}`] }, children);
    renderHook(() => useStickerScan(search), { wrapper });
    await waitFor(() => expect(readOutbox()).toHaveLength(1));
    expect(readOutbox()[0]).toMatchObject({
      kind: 'sticker-scan',
      key: `scan:st_0015-a:${getKyivDateString()}`,
      body: { stopId: 'st_0015', side: 'a' },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(posted).toEqual([]);

    online = true;
    await flushOutbox();
    // occurredAt — час скану на телефоні, sentAt — коли запис нарешті пішов: сервер бачить, скільки він чекав
    expect(posted).toEqual([
      {
        stopId: 'st_0015',
        side: 'a',
        clientId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/),
        occurredAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        sentAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      },
    ]);
    const [sent] = posted as Array<{ occurredAt: string; sentAt: string }>;
    expect(Date.parse(sent.sentAt)).toBeGreaterThanOrEqual(Date.parse(sent.occurredAt));
    expect(readOutbox()).toEqual([]);
  });
});

describe('isFreshPageLoad', () => {
  afterEach(() => vi.restoreAllMocks());

  it('свіжий перехід — так; перезавантаження й відновлена вкладка — ні; тип невідомий — так', () => {
    expect(isFreshPageLoad()).toBe(true);
    mockNavigationType('navigate');
    expect(isFreshPageLoad()).toBe(true);
    mockNavigationType('reload');
    expect(isFreshPageLoad()).toBe(false);
    mockNavigationType('back_forward');
    expect(isFreshPageLoad()).toBe(false);
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => {
      throw new Error('no performance timeline');
    });
    expect(isFreshPageLoad()).toBe(true);
  });
});

describe('useStickerScan — стара вкладка з міткою наклейки (6.12.2026: три зупинки за 20 с з одного браузера)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  const openBoard = (search: string) => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: [`/transport/stop/st_0015?${search}`] }, children);
    return renderHook(() => useStickerScan(search), { wrapper });
  };

  const DAY = 24 * 60 * 60 * 1000;
  const catchScans = (reply: Record<string, unknown> = { ok: true, counted: true }, status = 201) => {
    const posted: unknown[] = [];
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(reply, { status });
      })
    );
    return posted;
  };

  it('вкладку відновив чи перезавантажив браузер, а зупинку паспорт уже знає — не скан: ні запиту, ні паспорта, ні позначки сесії', async () => {
    sessionStorage.clear();
    localStorage.clear();
    const posted = catchScans();
    // людина сканувала цю наклейку вчора — вкладка лишилась
    noteStickerScan({ stopId: 'st_0015', side: 'a' }, Date.now() - DAY);
    const search = 'utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a';
    for (const type of ['reload', 'back_forward'] as const) {
      mockNavigationType(type);
      expect(isStaleStickerLoad('st_0015')).toBe(true);
      openBoard(search).unmount();
    }
    await new Promise((r) => setTimeout(r, 30));
    expect(posted).toEqual([]);
    expect(readOutbox()).toEqual([]);
    expect(readStickerPassport()?.scans).toBe(1);
    expect(sessionStorage.getItem('sticker-scan:st_0015-a')).toBeNull();

    // та сама адреса свіжим переходом (людина справді сканує наклейку) — рахується
    mockNavigationType('navigate');
    expect(isStaleStickerLoad('st_0015')).toBe(false);
    openBoard(search);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(readStickerPassport()?.scans).toBe(2);
  });

  it('перезавантаження, коли паспорт зупинки ще не знає, — скан: сторінка не встигла завантажитись першого разу', async () => {
    sessionStorage.clear();
    localStorage.clear();
    const posted = catchScans();
    mockNavigationType('reload');
    // нова людина: паспорта ще нема
    expect(isStaleStickerLoad('st_0015')).toBe(false);
    openBoard('utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a');
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(readStickerPassport()).toMatchObject({ scans: 1, first: { stopId: 'st_0015', side: 'a' } });
    // цей самий скан дописав зупинку — вкладка від того не стала «старою» (про неї ще спитає stickerReturn)
    expect(isStaleStickerLoad('st_0015')).toBe(false);

    // постійний пасажир на новій для нього зупинці — так само
    noteStickerScan({ stopId: 'st_0019', side: 's' }, Date.now() - DAY);
    expect(isStaleStickerLoad('st_0019')).toBe(true);
    expect(isStaleStickerLoad('st_0044')).toBe(false);
  });

  it('стара вкладка не чіпає час візиту людини з наклейки — повернення порахує stickerReturn', () => {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    rememberStickerOrigin({ stopId: 'st_0019', side: 's' }, hourAgo);
    noteStickerScan({ stopId: 'st_0015', side: 'a' }, Date.now() - DAY);
    mockNavigationType('reload');
    openBoard('utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a');
    expect(noteStickerVisit()).toMatchObject({ stopId: 'st_0019', side: 's' });
  });

  it('сервер відсіяв скан як стрибок між зупинками — зупинка з паспорта зникає, номер пасажира лишається', async () => {
    sessionStorage.clear();
    localStorage.clear();
    noteStickerScan({ stopId: 'st_0019', side: 's' }, Date.now() - DAY);
    const before = readStickerPassport();
    const posted = catchScans({ ok: true, counted: false, hop: true, person: { number: 346, scans: 20, stops: 3, firstStopId: 'st_0019', firstAt: '2026-10-31T10:00:00.000Z', isNew: false } }, 200);
    openBoard('utm_source=sticker&utm_medium=qr&utm_campaign=st_0015-a');
    // до відповіді сервера скан у паспорті є (офлайн він там і лишиться)
    expect(readStickerPassport()?.stops.map((s) => s.stopId)).toEqual(['st_0019', 'st_0015']);
    await waitFor(() => expect(posted).toHaveLength(1));
    await waitFor(() => expect(readStickerPassport()?.number).toBe(346));
    expect(readStickerPassport()).toEqual({ ...before, number: 346 });
  });
});

describe('useStickerScan — паспорт пасажира', () => {
  it('скан дописує зупинку в паспорт, номер пасажира — з відповіді сервера', async () => {
    sessionStorage.clear();
    localStorage.clear();
    server.use(
      http.post(`${TEST_API_URL}/transport/sticker-scans`, () =>
        HttpResponse.json(
          { ok: true, counted: true, person: { number: 37, scans: 1, stops: 1, firstStopId: 'st_0019', firstAt: '2026-11-17T08:00:00.000Z', isNew: true } },
          { status: 201 }
        )
      )
    );
    const search = 'utm_source=sticker&utm_medium=qr&utm_campaign=st_0019-b';
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: [`/transport/stop/st_0019?${search}`] }, children);
    renderHook(() => useStickerScan(search), { wrapper });
    expect(readStickerPassport()?.first).toMatchObject({ stopId: 'st_0019', side: 'b' });
    // один скан — один (а не засів із sticker-origin цього ж скану плюс він сам)
    expect(readStickerPassport()?.scans).toBe(1);
    expect(readStickerPassport()?.stops).toEqual([expect.objectContaining({ stopId: 'st_0019', scans: 1 })]);
    await waitFor(() => expect(readStickerPassport()?.number).toBe(37));
    localStorage.clear();
    sessionStorage.clear();
  });
});
