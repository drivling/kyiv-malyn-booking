/**
 * Піксель Meta: у продакшен-збірці — піксель власника, поза нею (розробка, тести) не вантажиться; змінна збірки
 * перекриває або вимикає; init без автоподій, PageView і події лише на відстежуваних шляхах; з «Доведе» — лише
 * названі події маячком без адреси сторінки
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_PIXEL_ID, metaBeaconUrl, metaPixelId, metaTrackEvent, metaTrackPageView } from './metaPixel';

const scripts = () => Array.from(document.head.querySelectorAll('script[src*="connect.facebook.net"]'));
const queued = () => (window.fbq?.queue ?? []).map((args) => Array.from(args as ArrayLike<unknown>));

describe('metaPixel', () => {
  beforeEach(() => {
    delete window.fbq;
    delete window._fbq;
    scripts().forEach((s) => s.remove());
    window.history.replaceState(null, '', '/transport');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('продакшен-збірка без змінної — піксель власника; змінна «off» його вимикає, число — підміняє', () => {
    vi.stubEnv('PROD', true);
    expect(metaPixelId()).toBe(META_PIXEL_ID);
    expect(META_PIXEL_ID).toBe('1526194683906022');
    vi.stubEnv('VITE_META_PIXEL_ID', 'off');
    expect(metaPixelId()).toBeUndefined();
    vi.stubEnv('VITE_META_PIXEL_ID', '999999999999');
    expect(metaPixelId()).toBe('999999999999');
    vi.stubEnv('VITE_META_PIXEL_ID', '');
    metaTrackPageView('/transport');
    expect(queued().slice(0, 2)).toEqual([
      ['set', 'autoConfig', false, META_PIXEL_ID],
      ['init', META_PIXEL_ID],
    ]);
  });

  it('поза продакшен-збіркою без VITE_META_PIXEL_ID (чи з не числом) скрипт Meta не вантажиться', () => {
    expect(metaPixelId()).toBeUndefined();
    metaTrackPageView('/transport');
    metaTrackEvent('Lead');
    vi.stubEnv('VITE_META_PIXEL_ID', 'not-a-number');
    expect(metaPixelId()).toBeUndefined();
    metaTrackPageView('/transport');
    expect(scripts()).toHaveLength(0);
    expect(window.fbq).toBeUndefined();
  });

  it('з id: один скрипт, автоподії вимкнено до init, далі PageView і події', () => {
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    metaTrackPageView('/transport/stop/st_0019');
    metaTrackEvent('StickerScan', { stop: 'st_0019' }, true);
    metaTrackEvent('Lead', { content_name: 'board_phone' });
    expect(scripts()).toHaveLength(1);
    expect(window.fbq?.disablePushState).toBe(true);
    expect(queued()).toEqual([
      ['set', 'autoConfig', false, '123456789012345'],
      ['init', '123456789012345'],
      ['track', 'PageView'],
      ['trackCustom', 'StickerScan', { stop: 'st_0019' }],
      ['track', 'Lead', { content_name: 'board_phone' }],
    ]);
  });

  it('адмінка не відстежується зовсім; переглядів «Доведе» теж нема', () => {
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal('fetch', fetchMock);
    metaTrackPageView('/admin/people');
    metaTrackPageView('/dovede');
    window.history.replaceState(null, '', '/admin/people');
    metaTrackEvent('Lead');
    expect(scripts()).toHaveLength(0);
    expect(window.fbq).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('подія з «Доведе» — маячок без скрипта Meta й без адреси сторінки: лише назва події та параметри', () => {
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(null)));
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/dovede?q=%D0%B7+%D0%B2%D0%BE%D0%BA%D0%B7%D0%B0%D0%BB%D1%83');
    metaTrackEvent('AdPunched', { placement: 'dovede', video: 'intro v2' }, true);
    metaTrackEvent('Schedule', { content_name: 'bus_booking', seats: 2 });

    expect(scripts()).toHaveLength(0);
    expect(window.fbq).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://www.facebook.com/tr?id=123456789012345&ev=AdPunched&noscript=1&cd%5Bplacement%5D=dovede&cd%5Bvideo%5D=intro%20v2');
    expect(init).toMatchObject({ method: 'GET', mode: 'no-cors', keepalive: true, referrerPolicy: 'no-referrer' });
    expect(fetchMock.mock.calls[1]![0]).toBe(metaBeaconUrl('123456789012345', 'Schedule', { content_name: 'bus_booking', seats: 2 }));
    // ні адреси сторінки, ні тексту питання в запиті нема
    for (const [u] of fetchMock.mock.calls) expect(u).not.toMatch(/dovede\?|q=|dl=|rl=/);
  });

  it('маячок «Доведе» поза продакшен-збіркою не шлеться; збій fetch події не ламає', () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/dovede');
    metaTrackEvent('AdPage', { placement: 'dovede' }, true);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    expect(() => metaTrackEvent('AdPage', { placement: 'dovede' }, true)).not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
