import { gaShouldTrackPath } from '@/analytics/googleAnalytics';
import { isPrerendering } from '@/utils/prerender';

/**
 * Піксель Meta (Facebook / Instagram): щоб рекламний кабінет Meta сам збирав аудиторію відвідувачів сайту — без
 * номерів телефонів і без нашого id браузера. Id пікселя власника (`META_PIXEL_ID`) лежить у репозиторії, як і id
 * Google Analytics: у продакшен-збірці піксель працює сам. У розробці, тестах і e2e (не продакшен-збірка) скрипт Meta
 * не вантажиться. `VITE_META_PIXEL_ID` у збірці перекриває це: число — свій піксель (і в розробці теж), будь-що
 * інше (`off`) — вимкнути.
 *
 * Що йде в Meta: перегляд сторінки (`PageView`; SPA-переходи рахуємо самі, як і в GA), скан наклейки зупинки
 * (`StickerScan`, лише id зупинки) і «лишив номер» (`Lead`, без самого номера). Адмінка й «Доведе» не відстежуються —
 * ті самі винятки, що в Google Analytics (`gaShouldTrackPath`).
 */
type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue: unknown[][]; loaded: boolean; version: string; push: unknown; disablePushState?: boolean };

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

const PIXEL_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

/** Піксель власника в Meta Events Manager (публічний id — його видно в коді будь-якої сторінки з пікселем) */
export const META_PIXEL_ID = '1526194683906022';

/**
 * Id пікселя для цієї збірки. `VITE_META_PIXEL_ID` задано: число — цей піксель, інше — пікселя нема. Не задано:
 * піксель власника в продакшен-збірці, нічого — в розробці й тестах.
 */
export function metaPixelId(): string | undefined {
  const override = String(import.meta.env.VITE_META_PIXEL_ID ?? '').trim();
  if (override) return /^\d{5,20}$/.test(override) ? override : undefined;
  return import.meta.env.PROD ? META_PIXEL_ID : undefined;
}

/** Підключити піксель один раз (черга викликів до завантаження скрипта — як у стандартному сніпеті Meta) */
function ensurePixel(): Fbq | null {
  const id = metaPixelId();
  if (!id || typeof window === 'undefined' || isPrerendering()) return null;
  if (window.fbq) return window.fbq;
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = '2.0';
  fbq.queue = [];
  // перегляди SPA рахує MetaPixelTracker: інакше піксель сам рахував би кожну зміну адреси, і службову теж
  fbq.disablePushState = true;
  window.fbq = fbq;
  window._fbq = fbq;
  const script = document.createElement('script');
  script.async = true;
  script.src = PIXEL_SRC;
  document.head.appendChild(script);
  // без автоподій: піксель сам не шле натиски кнопок і метадані сторінок (зокрема з адмінки, куди людина перейшла
  // вже з підключеним пікселем) — у Meta йде лише те, що названо в цьому файлі
  fbq('set', 'autoConfig', false, id);
  fbq('init', id);
  return fbq;
}

/** Перегляд сторінки (SPA). Без пікселя й на невідстежуваних шляхах — нічого */
export function metaTrackPageView(pathname: string): void {
  if (!gaShouldTrackPath(pathname)) return;
  ensurePixel()?.('track', 'PageView');
}

/** Подія Meta: стандартна (`Lead`) чи власна (`StickerScan`). Параметри — лише службові id, без номера й імені */
export function metaTrackEvent(name: string, params: Record<string, string | number> = {}, custom = false): void {
  if (typeof window === 'undefined' || !gaShouldTrackPath(window.location.pathname)) return;
  ensurePixel()?.(custom ? 'trackCustom' : 'track', name, params);
}
