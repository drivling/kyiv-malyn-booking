/**
 * Піксель Meta: у продакшен-збірці — піксель власника, поза нею (розробка, тести) не вантажиться; змінна збірки
 * перекриває або вимикає; init без автоподій, PageView і події лише на відстежуваних шляхах
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_PIXEL_ID, metaPixelId, metaTrackEvent, metaTrackPageView } from './metaPixel';

const scripts = () => Array.from(document.head.querySelectorAll('script[src*="connect.facebook.net"]'));
const queued = () => (window.fbq?.queue ?? []).map((args) => Array.from(args as ArrayLike<unknown>));

describe('metaPixel', () => {
  beforeEach(() => {
    delete window.fbq;
    delete window._fbq;
    scripts().forEach((s) => s.remove());
    window.history.replaceState(null, '', '/transport');
  });
  afterEach(() => vi.unstubAllEnvs());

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

  it('адмінка й «Доведе» не відстежуються — як у Google Analytics', () => {
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    metaTrackPageView('/admin/people');
    metaTrackPageView('/dovede');
    window.history.replaceState(null, '', '/admin/people');
    metaTrackEvent('Lead');
    expect(scripts()).toHaveLength(0);
    expect(window.fbq).toBeUndefined();
  });
});
