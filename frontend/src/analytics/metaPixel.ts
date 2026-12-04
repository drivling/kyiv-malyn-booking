import { gaShouldTrackPath } from '@/analytics/googleAnalytics';
import { isPrerendering } from '@/utils/prerender';

/**
 * Піксель Meta (Facebook / Instagram): щоб рекламний кабінет Meta сам збирав аудиторію відвідувачів сайту. З браузера
 * в Meta не йде ні номер телефону, ні наш id браузера. Id пікселя власника (`META_PIXEL_ID`) лежить у репозиторії, як і id
 * Google Analytics: у продакшен-збірці піксель працює сам. У розробці, тестах і e2e (не продакшен-збірка) скрипт Meta
 * не вантажиться. `VITE_META_PIXEL_ID` у збірці перекриває це: число — свій піксель (і в розробці теж), будь-що
 * інше (`off`) — вимкнути.
 *
 * Що йде в Meta: перегляд сторінки (`PageView`; SPA-переходи рахуємо самі, як і в GA) і ті самі дії, з яких
 * складається історія людини в адмінці «Люди» (Docs/people.md, «Події сайту в рекламних кабінетах»). Власна подія
 * зветься так само, як вид події в базі, лише ВеликимиЛітерами: `sticker_scan` → `StickerScan`, `sticker_return` →
 * `StickerReturn`, `ad_shown` → `AdShown`, `arrival_report` → `ArrivalReport`… Параметри — лише службові id (зупинка,
 * маршрут, назва ролика), без номера й імені.
 *
 * Дві події, в яких людина сама називає номер, — «забронював маршрутку» (`Schedule`) і «лишив номер» (`Lead`) — звідси
 * не йдуть: їх шле в Meta наш сервер разом із хешем номера (backend people/meta-capi.ts, `siteMetaEvent`), щоб кабінет
 * Meta сам збирав аудиторію «бронювали». Браузер лише передає серверу в цих двох запитах власні мітки пікселя з кук
 * (`metaBrowserIds`), щоб Meta звела подію сервера з тим самим браузером. Номер для подарунка пасажирові № 1000 —
 * виняток: сторінка обіцяє «лише для подарунка», тож `GiftPhone` іде звідси, з браузера, без номера й без хешу.
 *
 * Адмінка не відстежується зовсім. «Доведе» — без скрипта Meta й без адреси сторінки (у ній текст питання): названі
 * події звідти (`AdPage`, `AdPunched`, перегляд вступного ролика) йдуть одним запитом-маячком, у якому є лише назва
 * події та її параметри (`metaBeaconUrl`). Переглядів сторінок «Доведе» в Meta нема.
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
 * Подія Meta: власна (`StickerScan`, `custom = true`) чи стандартна. Параметри — лише службові id, без номера й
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

/** `fb.1.1700000000000.1234567890` — так піксель Meta сам пише свої куки; той самий вигляд перевіряє сервер */
const FB_COOKIE_RE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,500}$/;

/**
 * Власні мітки пікселя Meta з кук цього сайту: `_fbp` (цей браузер) і `_fbc` (перехід з реклами Meta). Їх несуть на
 * наш сервер запити бронювання й форми номера: подію `Schedule` / `Lead` у Meta шле сервер, і за цими мітками Meta
 * зводить її з браузером, який бачив піксель. Кук нема (піксель не вантажився) — порожньо.
 */
export function metaBrowserIds(): { fbp?: string; fbc?: string } {
  if (typeof document === 'undefined') return {};
  const out: { fbp?: string; fbc?: string } = {};
  for (const part of document.cookie.split(';')) {
    const at = part.indexOf('=');
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at > 0 && (name === '_fbp' || name === '_fbc') && FB_COOKIE_RE.test(value)) out[name === '_fbp' ? 'fbp' : 'fbc'] = value;
  }
  return out;
}
