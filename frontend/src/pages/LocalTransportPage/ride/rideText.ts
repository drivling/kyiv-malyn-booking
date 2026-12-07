/**
 * «Маячок»: тексти екрана поїздки й вікно зупинок лінії — чисті функції (RideScreen.tsx).
 */
import type { RideEndReason, RideView } from '@/types';
import type { GpsState, RideFailure, RideState } from './rideTracker';

/** «1 зупинка», «2 зупинки», «5 зупинок» */
export function stopsWord(n: number): string {
  const d = Math.abs(n) % 10;
  const dd = Math.abs(n) % 100;
  if (d === 1 && dd !== 11) return 'зупинка';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'зупинки';
  return 'зупинок';
}

export function stopsCount(n: number): string {
  return `${n} ${stopsWord(n)}`;
}

/** Заголовок підсумку: чим скінчилась поїздка */
export function endTitle(state: Pick<RideState, 'view' | 'lost' | 'cancelled'>): string {
  if (state.cancelled) return 'Поїздку скасовано';
  if (state.lost) return 'Поїздку втрачено';
  const reason: RideEndReason | null = state.view?.endReason ?? null;
  if (reason === 'alighted') return 'Ви вийшли — поїздку завершено';
  if (reason === 'no_boarding') return 'Посадки не побачили';
  return 'Поїздку завершено';
}

/** Пояснення під заголовком підсумку; null — пояснювати нічого */
export function endNote(state: Pick<RideState, 'view' | 'lost' | 'cancelled'>): string | null {
  if (state.cancelled) return null;
  if (state.lost) return 'Сервер не знайшов цієї поїздки. Те, що встигло дійти, збережено.';
  switch (state.view?.endReason) {
    case 'off_route':
      return 'Телефон зійшов з лінії маршруту, тож запис зупинено.';
    case 'stalled':
      return 'Довго без руху — запис зупинено.';
    case 'silent':
      return 'Телефон перестав передавати місце (сторінку згорнули або зник GPS) — запис зупинено.';
    case 'no_boarding':
      return 'Ми так і не побачили, що ви поїхали автобусом цього маршруту.';
    case 'expired':
      return 'Поїздка тривала надто довго — запис зупинено.';
    case 'replaced':
      return 'Ви почали іншу поїздку — цю завершено.';
    default:
      return null;
  }
}

export function failureText(failure: RideFailure | null): string {
  switch (failure) {
    case 'access':
      return 'Поїздки зараз недоступні для цього телефона.';
    case 'route':
      return 'Цього маршруту немає в даних — оновіть сторінку й спробуйте ще раз.';
    case 'limit':
      return 'Забагато поїздок за сьогодні. Спробуйте пізніше.';
    case 'network':
      return 'Немає звʼязку із сервером. Перевірте мережу й спробуйте ще раз.';
    default:
      return 'Не вдалося почати поїздку.';
  }
}

export function gpsText(gps: GpsState): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  switch (gps) {
    case 'ok':
      return { text: 'GPS: сигнал є', tone: 'ok' };
    case 'weak':
      return { text: 'GPS: слабкий сигнал — тримайте телефон ближче до вікна', tone: 'warn' };
    case 'silent':
      return { text: 'GPS мовчить — тримайте сторінку відкритою, а екран увімкненим', tone: 'warn' };
    case 'denied':
      return { text: 'Браузер не дав доступу до місця. Дозвольте геолокацію для сайту в налаштуваннях і почніть ще раз', tone: 'bad' };
    case 'unavailable':
      return { text: 'Телефон не може визначити місце', tone: 'bad' };
    default:
      return { text: 'Шукаємо сигнал GPS…', tone: 'warn' };
  }
}

/** Рядок про зараховані зупинки: «2 зупинки з 3 · ще одна, і поїздку зараховано» */
export function progressText(view: Pick<RideView, 'stopsCounted' | 'minStops'>): string {
  const { stopsCounted: n, minStops: min } = view;
  if (min <= 0) return `Проїхали: ${stopsCount(n)}`;
  if (n >= min) return `Проїхали: ${stopsCount(n)} — поїздку зараховано`;
  const left = min - n;
  return `${stopsCount(n)} з ${min} · ще ${left === 1 ? 'одна' : left}, і поїздку зараховано`;
}

/** Те саме на корінці завершеної поїздки: «ще одна, і…» там уже не до речі */
export function summaryText(view: Pick<RideView, 'stopsCounted' | 'minStops'>): string {
  const { stopsCounted: n, minStops: min } = view;
  if (min <= 0 || n >= min) return progressText(view);
  return `Проїхали: ${stopsCount(n)} · зараховуємо від ${min}`;
}

export interface LineStop {
  id: string;
  name: string;
}

export interface LineWindowItem extends LineStop {
  state: 'passed' | 'next' | 'ahead';
}

/**
 * Шматок лінії довкола автобуса: остання пройдена зупинка, наступна і ще кілька попереду. `lastStopId` невідомий
 * (щойно сіли) — від зупинки посадки; ні тієї, ні тієї на лінії немає — порожньо.
 */
export function lineWindow(stops: readonly LineStop[], lastStopId: string | null, nextStopId: string | null, ahead = 4): LineWindowItem[] {
  if (!stops.length) return [];
  const nextAt = nextStopId ? stops.findIndex((s) => s.id === nextStopId) : -1;
  let lastAt = lastStopId ? stops.findIndex((s) => s.id === lastStopId) : -1;
  if (lastAt < 0 && nextAt > 0) lastAt = nextAt - 1;
  if (lastAt < 0 && nextAt < 0) return [];
  const from = Math.max(0, lastAt);
  const upcoming = nextAt >= 0 ? nextAt : lastAt + 1;
  return stops.slice(from, Math.max(upcoming, from) + ahead).map((s, i) => {
    const at = from + i;
    return { ...s, state: at < upcoming ? 'passed' : at === upcoming ? 'next' : 'ahead' };
  });
}
