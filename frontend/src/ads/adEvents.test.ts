/**
 * Облік реклами: подія йде на сервер (черга outbox) і в рекламні кабінети — у піксель Meta під назвою виду події з
 * бази людей (`ad_completed` → `AdCompleted`), у Google Analytics `transport_ad_view` для ролика на табло. З «Доведе»
 * в Meta йде лише маячок без адреси сторінки, у Google Analytics — нічого.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_PIXEL_ID, enableMetaPixel, metaEvents, resetMetaPixel } from '@/test/metaPixelProbe';

const sendOrQueue = vi.hoisted(() => vi.fn<(kind: string, body: unknown, key: string) => Promise<{ queued: boolean }>>(() => Promise.resolve({ queued: false })));
vi.mock('@/pwa/outbox', () => ({ sendOrQueue }));

import { trackAd } from './adEvents';

describe('trackAd', () => {
  beforeEach(() => {
    sendOrQueue.mockClear();
    enableMetaPixel();
  });
  afterEach(() => {
    resetMetaPixel();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'gtag');
    window.history.replaceState(null, '', '/');
  });

  it('ролик на табло зупинки: сервер, Google Analytics і піксель Meta — назва ролика й id зупинки, без назв зупинок', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    window.history.replaceState(null, '', '/transport/stop/st_0019');
    trackAd({ placement: 'sticker', event: 'shown', viewId: 'v-1', video: 'welcome', stopId: 'st_0019' });
    trackAd({ placement: 'sticker', event: 'completed', viewId: 'v-1', video: 'welcome', stopId: 'st_0019' });
    // повтор того самого кроку (подвійний ефект React у розробці): сервер відсіє його за ключем, у кабінети не йде
    trackAd({ placement: 'sticker', event: 'completed', viewId: 'v-1', video: 'welcome', stopId: 'st_0019' });

    expect(sendOrQueue).toHaveBeenCalledTimes(3);
    expect(gtag).toHaveBeenCalledTimes(2);
    expect(sendOrQueue.mock.calls[1]![0]).toBe('ad-event');
    expect(sendOrQueue.mock.calls[1]![2]).toBe('ad:v-1:completed');
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ad_view', { action: 'shown', video: 'welcome', stop: 'st_0019' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_ad_view', { action: 'completed', video: 'welcome', stop: 'st_0019' });
    expect(metaEvents()).toEqual([
      ['trackCustom', 'AdShown', { placement: 'sticker', video: 'welcome', stop: 'st_0019' }],
      ['trackCustom', 'AdCompleted', { placement: 'sticker', video: 'welcome', stop: 'st_0019' }],
    ]);
  });

  it('«Доведе»: у Meta — маячок із назвою події без адреси сторінки; у Google Analytics нічого; скрипт Meta не вантажиться', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(null)));
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/dovede?q=%D0%B4%D0%BE+%D0%BB%D1%96%D0%BA%D0%B0%D1%80%D0%BD%D1%96');
    trackAd({ placement: 'dovede', event: 'page', viewId: 'v-2' });
    trackAd({ placement: 'dovede', event: 'punched', viewId: 'v-3', video: 'intro' });

    expect(sendOrQueue).toHaveBeenCalledTimes(2);
    expect(gtag).not.toHaveBeenCalled();
    expect(window.fbq).toBeUndefined();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      `https://www.facebook.com/tr?id=${TEST_PIXEL_ID}&ev=AdPage&noscript=1&cd%5Bplacement%5D=dovede`,
      `https://www.facebook.com/tr?id=${TEST_PIXEL_ID}&ev=AdPunched&noscript=1&cd%5Bplacement%5D=dovede&cd%5Bvideo%5D=intro`,
    ]);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ referrerPolicy: 'no-referrer', keepalive: true });
  });
});
