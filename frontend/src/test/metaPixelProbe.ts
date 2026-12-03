/**
 * Піксель Meta в тестах: поза продакшен-збіркою він вимкнений, тож тест, який перевіряє подію, вмикає його змінною
 * збірки (скрипт Meta jsdom не вантажить — виклики лишаються в черзі `fbq.queue`) і читає з черги названі події.
 */
import { vi } from 'vitest';

export const TEST_PIXEL_ID = '123456789012345';

/** Увімкнути піксель для тесту з чистою чергою; прибирає `resetMetaPixel` */
export function enableMetaPixel(): void {
  resetMetaPixel();
  vi.stubEnv('VITE_META_PIXEL_ID', TEST_PIXEL_ID);
}

export function resetMetaPixel(): void {
  vi.unstubAllEnvs();
  delete window.fbq;
  delete window._fbq;
  document.head.querySelectorAll('script[src*="connect.facebook.net"]').forEach((s) => s.remove());
}

/** Події, що пішли б у Meta з браузера: `['trackCustom', 'StickerReturn', {…}]`, `['track', 'PageView']` */
export function metaEvents(): unknown[][] {
  return (window.fbq?.queue ?? []).map((args) => Array.from(args as ArrayLike<unknown>)).filter((a) => a[0] === 'track' || a[0] === 'trackCustom');
}
