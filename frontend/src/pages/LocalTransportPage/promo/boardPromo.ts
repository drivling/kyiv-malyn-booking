/**
 * Слот акцій на табло зупинки (BoardPromoSlot.tsx): що памʼятає браузер і як читається номер. Зараз у слоті одна
 * пропозиція — лишити номер, щоб дізнаватись про акції й нові функції; далі тут зʼявляться акції закладів.
 *
 * Браузер памʼятає лише факт: номер уже лишили (слот більше не питає) або пропозицію закрили (питає знову через
 * `ASK_AGAIN_DAYS`). Сам номер у браузері не зберігається.
 */
const STORAGE_KEY = 'board-promo:v1';
export const ASK_AGAIN_DAYS = 30;
/** З якого за ліком рейсу в списку табло стоїть слот: найближчі відправлення лишаються над ним */
export const PROMO_AFTER_CARDS = 3;

type Stored = { phone?: 'left'; dismissedAt?: number };

function read(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const v = raw ? (JSON.parse(raw) as Stored) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function write(v: Stored): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
  } catch {
    /* приватний режим — спитаємо ще раз наступного разу */
  }
}

/** Чи пропонувати лишити номер: ще не лишали й не закривали пропозицію останні `ASK_AGAIN_DAYS` діб */
export function shouldOfferPhone(now = Date.now()): boolean {
  const s = read();
  if (s.phone === 'left') return false;
  return !(typeof s.dismissedAt === 'number' && now - s.dismissedAt < ASK_AGAIN_DAYS * 86400_000);
}

/** Цей браузер уже лишав номер (у слоті, бронюванні чи на сторінці подарунка) — підказка «Маячку», чи питати сервер про доступ */
export function hasLeftPhone(): boolean {
  return read().phone === 'left';
}

/**
 * Подія вікна «номер лишили»: слот, що вже на екрані, ховається одразу, а не з наступним відкриттям сайту (номер дали
 * на сторінці подарунка пасажирові № 1000 чи у формі бронювання поверх табло)
 */
export const PHONE_LEFT_EVENT = 'board-promo:phone-left';

/** Номер лишили (у слоті, у формі бронювання маршрутки чи на сторінці подарунка) — слот більше не питає */
export function markPhoneLeft(): void {
  write({ phone: 'left' });
  try {
    window.dispatchEvent(new Event(PHONE_LEFT_EVENT));
  } catch {
    /* поза браузером подій нема — слот однаково не спитає наступного разу */
  }
}

export function dismissPhoneOffer(now = Date.now()): void {
  write({ ...read(), dismissedAt: now });
}

/**
 * Український мобільний з того, що набрала людина: «067 955 19 52», «+38 (067) 955-19-52», «679551952» →
 * `380679551952`; інше — null.
 */
export function uaMobile(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 9) d = `380${d}`;
  else if (d.length === 10 && d.startsWith('0')) d = `38${d}`;
  else if (d.length === 11 && d.startsWith('80')) d = `3${d}`;
  return /^380\d{9}$/.test(d) ? d : null;
}
