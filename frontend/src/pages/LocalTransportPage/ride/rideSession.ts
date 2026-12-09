/**
 * «Маячок»: що браузер памʼятає про поїздку, яка триває (Docs/transport-rides-roadmap.md, фаза 2б).
 *
 * Два сховища з різним життям:
 * - `localStorage['transport-ride:v1']` — сама поїздка (номер, секрет, маршрут, коли почали, вкладка-власник), лише
 *   після того, як сервер прийняв старт: перезавантаження чи нова вкладка повертають екран поїздки, і нова вкладка
 *   забирає її собі. Координат тут немає.
 * - `sessionStorage['transport-ride-buf:v1']` — точки GPS, що ще не дійшли до сервера. Живуть лише у вкладці: закрили
 *   вкладку — недослані координати зникли разом із нею.
 */
import type { RideFix, RideView } from '@/types';

/**
 * Версія тексту екрана згоди (RideScreen.tsx) — та сама, що `RIDE_CONSENT_VERSION` у backend/src/rides/session.ts
 * (тест звіряє). Новий текст згоди = нова версія тут і там: сервер приймає старт лише з поточною (старій вкладці — 409).
 */
export const RIDE_CONSENT_VERSION = 'rides-2026-12-points';

export const RIDE_SESSION_KEY = 'transport-ride:v1';
export const RIDE_BUFFER_KEY = 'transport-ride-buf:v1';
/** Поїздка, старша за це, вже не поновлюється (сервер завершує її раніше — `maxRideSec` 3 год) */
export const RIDE_SESSION_MAX_AGE_MS = 4 * 3600_000;
/** Більше точок у буфері не тримаємо: сервер однаково приймає не більше 3000 на поїздку */
export const RIDE_BUFFER_MAX = 3000;

/** Що людина обрала на табло: картка рейсу або лише маршрут («сідаю в інший автобус») */
export interface RideTarget {
  routeId: string;
  tripId?: string;
  stopId?: string;
  /** куди їде рейс — лише для заголовка екрана */
  destination?: string;
}

export interface RideSession extends RideTarget {
  /** id поїздки з боку браузера: з ним повтор старту повертає ту саму поїздку */
  clientRideId: string;
  clientId: string;
  city: string;
  /** мить «Почати», годинник телефона */
  startedAt: number;
  rideId?: number;
  secret?: string;
  /** мить «Завершити поїздку», якщо запит ще не дійшов */
  endPressedAt?: number;
  /** мить «Ні, я ще їду» (годинник телефона), поки сервер її не прийняв — піде з наступним пакетом */
  stillRidingAt?: number;
  /** вихід (`view.alighting.at`), на який людина відповіла «Ні, я ще їду»: питання про нього вже не показуємо */
  deniedAlightAt?: string;
  /** остання відповідь сервера — екран після перезавантаження не порожній */
  view?: RideView;
  /** вкладка, що веде поїздку (rideTracker.ts): інша, побачивши чужого власника, нічого не шле */
  owner?: string;
}

function isSession(v: unknown): v is RideSession {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<RideSession>;
  return (
    typeof s.clientRideId === 'string' &&
    typeof s.clientId === 'string' &&
    typeof s.city === 'string' &&
    typeof s.routeId === 'string' &&
    typeof s.startedAt === 'number'
  );
}

/** Сховище поїздки; в тестах — на звичайних обʼєктах `Storage` jsdom або на підставних */
export interface RideStore {
  load(now: number): RideSession | null;
  save(session: RideSession): void;
  clear(): void;
  loadBuffer(): RideFix[];
  saveBuffer(fixes: readonly RideFix[]): void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storageOf(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window[kind];
  } catch {
    return null;
  }
}

export function createRideStore(
  local: StorageLike | null = storageOf('localStorage'),
  session: StorageLike | null = storageOf('sessionStorage'),
): RideStore {
  return {
    load(now) {
      try {
        const raw = local?.getItem(RIDE_SESSION_KEY);
        const v: unknown = raw ? JSON.parse(raw) : null;
        if (!isSession(v)) return null;
        if (now - v.startedAt > RIDE_SESSION_MAX_AGE_MS || v.startedAt - now > 3600_000) {
          this.clear();
          return null;
        }
        return v;
      } catch {
        return null;
      }
    },
    save(s) {
      try {
        local?.setItem(RIDE_SESSION_KEY, JSON.stringify(s));
      } catch {
        /* приватний режим: поїздка триває, просто не переживе перезавантаження */
      }
    },
    clear() {
      try {
        local?.removeItem(RIDE_SESSION_KEY);
        session?.removeItem(RIDE_BUFFER_KEY);
      } catch {
        /* нема сховища — нема чого чистити */
      }
    },
    loadBuffer() {
      try {
        const raw = session?.getItem(RIDE_BUFFER_KEY);
        const v: unknown = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(v)) return [];
        return v.filter(
          (f): f is RideFix => !!f && typeof f === 'object' && Number.isFinite(f.t) && Number.isFinite(f.lat) && Number.isFinite(f.lng),
        );
      } catch {
        return [];
      }
    },
    saveBuffer(fixes) {
      try {
        if (fixes.length) session?.setItem(RIDE_BUFFER_KEY, JSON.stringify(fixes));
        else session?.removeItem(RIDE_BUFFER_KEY);
      } catch {
        /* переповнене сховище: точки лишаються в памʼяті вкладки */
      }
    },
  };
}

/** Новий id поїздки з боку браузера: 8–64 символи `[A-Za-z0-9-]`, як чекає сервер */
export function newClientRideId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* нижче — запасний варіант */
  }
  let out = 'r-';
  for (let i = 0; i < 24; i += 1) out += Math.floor(Math.random() * 36).toString(36);
  return out;
}
