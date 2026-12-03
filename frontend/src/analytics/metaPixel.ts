import { gaShouldTrackPath } from '@/analytics/googleAnalytics';
import { isPrerendering } from '@/utils/prerender';

/**
 * Піксель Meta (Facebook / Instagram): щоб рекламний кабінет Meta сам збирав аудиторію відвідувачів сайту — без
 * номерів телефонів і без нашого id браузера. Id пікселя власника (`META_PIXEL_ID`) лежить у репозиторії, як і id
 * Google Analytics: у продакшен-збірці піксель працює сам. У розробці, тестах і e2e (не продакшен-збірка) скрипт Meta
 * не вантажиться. `VITE_META_PIXEL_ID` у збірці перекриває це: число — свій піксель (і в розробці теж), будь-що
 * інше (`off`) — вимкнути.
 *
 * Що йде в Meta: перегляд сторінки (`PageView`; SPA-переходи рахуємо самі, як і в GA) і ті самі дії, з яких
 * складається історія людини в адмінці «Люди» (Docs/people.md, «Події сайту в рекламних кабінетах»). Власна подія
 * зветься так само, як вид події в базі, лише ВеликимиЛітерами: `sticker_scan` → `StickerScan`, `sticker_return` →
 * `StickerReturn`, `ad_shown` → `AdShown`, `arrival_report` → `ArrivalReport`… Два винятки — стандартні події Meta:
 * «лишив номер» = `Lead`, «забронював маршрутку» = `Schedule`. Параметри — лише службові id (зупинка, маршрут,
 * назва ролика), без номера й імені.
 *
 * Адмінка не відстежується зовсім. «Доведе» — без скрипта Meta й без адреси сторінки (у ній текст питання): названі
 * події звідти (`AdPage`, `AdPunched`, перегляд вступного ролика, бронювання) йдуть одним запитом-маячком, у якому є
 * лише назва події та її параметри (`metaBeaconUrl`). Переглядів сторінок «Доведе» в Meta нема.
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

const isDovedePath = (pathname: string) => pathname === '/dovede' || pathname.startsWith('/dovede/');

/**
 * Адреса маячка події: той самий запит, яким піксель працює без скрипта (`<img>` зі сніпета Meta). У ньому лише id
 * пікселя, назва події та її параметри — адреси сторінки нема.
 */
export function metaBeaconUrl(id: string, name: string, params: Record<string, string | number> = {}): string {
  const cd = Object.entries(params)
    .map(([k, v]) => `&cd%5B${encodeURIComponent(k)}%5D=${encodeURIComponent(String(v))}`)
    .join('');
  return `https://www.facebook.com/tr?id=${id}&ev=${encodeURIComponent(name)}&noscript=1${cd}`;
}

/** Маячок не чекаємо й не перевіряємо: будь-яка помилка тут людини не стосується */
function sendBeacon(name: string, params: Record<string, string | number>): void {
  const id = metaPixelId();
  if (!id || isPrerendering()) return;
  try {
    void fetch(metaBeaconUrl(id, name, params), { method: 'GET', mode: 'no-cors', credentials: 'include', keepalive: true, referrerPolicy: 'no-referrer' }).catch(
      () => undefined,
    );
  } catch {
    /* без fetch — без події */
  }
}

/**
 * Подія Meta: стандартна (`Lead`, `Schedule`) чи власна (`StickerScan`). Параметри — лише службові id, без номера й
 * імені. На звичайних сторінках — через піксель; на «Доведе» — маячком без адреси сторінки; в адмінці — нічого.
 */
export function metaTrackEvent(name: string, params: Record<string, string | number> = {}, custom = false): void {
  if (typeof window === 'undefined') return;
  const { pathname } = window.location;
  if (isDovedePath(pathname)) {
    sendBeacon(name, params);
    return;
  }
  if (!gaShouldTrackPath(pathname)) return;
  ensurePixel()?.(custom ? 'trackCustom' : 'track', name, params);
}
