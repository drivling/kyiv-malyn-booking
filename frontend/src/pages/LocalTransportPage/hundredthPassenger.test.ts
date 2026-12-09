/** Кожен сотий пасажир: мітка в Meta й GA раз на браузер, лише для № 100, 200 … */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableMetaPixel, metaEvents, resetMetaPixel } from '@/test/metaPixelProbe';
import { HUNDREDTH_KEY, noteHundredth } from './hundredthPassenger';

describe('сотий пасажир', () => {
  beforeEach(() => {
    localStorage.clear();
    window.gtag = vi.fn();
    enableMetaPixel();
    window.history.replaceState(null, '', '/transport/stop/st_0019');
  });
  afterEach(() => {
    delete window.gtag;
    resetMetaPixel();
    window.history.replaceState(null, '', '/');
  });

  it('№ 1100 — HundredthPassenger у Meta й transport_passenger_hundredth у GA, один раз; не сотий — нічого', () => {
    expect(noteHundredth(1099, 'Malyn')).toBe(false);
    expect(noteHundredth(null, 'Malyn')).toBe(false);
    expect(noteHundredth(1100, 'Malyn')).toBe(true);
    expect(noteHundredth(1100, 'Malyn')).toBe(false);
    expect(localStorage.getItem(HUNDREDTH_KEY)).toBe('Malyn:1100');
    expect(metaEvents()).toEqual([['trackCustom', 'HundredthPassenger', { passenger: 1100, city: 'Malyn' }]]);
    expect(window.gtag).toHaveBeenCalledWith('event', 'transport_passenger_hundredth', expect.objectContaining({ passenger: 1100, city: 'Malyn' }));
    expect(window.gtag).toHaveBeenCalledTimes(1);
  });
});
