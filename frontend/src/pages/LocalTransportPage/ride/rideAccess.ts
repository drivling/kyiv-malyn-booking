/**
 * «Маячок»: що цьому браузеру можна (Docs/transport-rides-roadmap.md, «Маячок видно всім»).
 *
 * Кнопки бачать усі, коли участь відкрито всім із номером (`ridesOpen` у `GET /transport/live`, useRideEntry.ts), а
 * почати поїздку може лише той, кого пускає сервер (`GET /transport/rides/config` — він же аварійний вимикач). Без
 * місцевої підказки табло цього запиту не робить — він іде, коли людина натиснула «Я їду цим» (`ask(true)`):
 * - браузер уже лишав номер (слот акцій, бронювання, сторінка подарунка);
 * - у браузері є адмін-токен (власник);
 * - у сховищі лежить поїздка, що триває;
 * - людина відкрила табло з `?ride=1` (тестувальник, чий номер привʼязано інакше) — запамʼятовуємо; `?ride=0` знімає.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import { visitorId } from '@/analytics/visitorId';
import { readAdminToken } from '@/utils/adminTokenStorage';
import { isPrerendering } from '@/utils/prerender';
import type { RideConfig } from '@/types';
import { PHONE_LEFT_EVENT, hasLeftPhone } from '../promo/boardPromo';
import { RIDE_SESSION_KEY } from './rideSession';

export const RIDE_TESTER_KEY = 'transport-ride-tester:v1';

function testerFlag(): boolean {
  try {
    return localStorage.getItem(RIDE_TESTER_KEY) === '1';
  } catch {
    return false;
  }
}

/** `?ride=1` в адресі табло вмикає перевірку доступу для цього браузера, `?ride=0` — вимикає */
export function noteRideTesterFlag(search: string): void {
  try {
    const v = new URLSearchParams(search).get('ride');
    if (v === '1') localStorage.setItem(RIDE_TESTER_KEY, '1');
    else if (v === '0') localStorage.removeItem(RIDE_TESTER_KEY);
  } catch {
    /* без сховища підказки немає — кнопки просто не буде */
  }
}

function hasStoredRide(): boolean {
  try {
    return !!localStorage.getItem(RIDE_SESSION_KEY);
  } catch {
    return false;
  }
}

/** Чому варто спитати сервер про доступ; null — не питаємо */
export function rideHint(): 'tester' | 'admin' | 'phone' | 'ride' | null {
  if (typeof window === 'undefined' || isPrerendering()) return null;
  if (testerFlag()) return 'tester';
  if (hasStoredRide()) return 'ride';
  if (readAdminToken()) return 'admin';
  if (hasLeftPhone()) return 'phone';
  return null;
}

const cache = new Map<string, Promise<RideConfig | null>>();

/** Відповідь сервера про доступ, одна на місто за відкриття сторінки; збій — null (кнопки немає) */
export function loadRideConfig(city: string): Promise<RideConfig | null> {
  const known = cache.get(city);
  if (known) return known;
  const clientId = visitorId();
  const asked: Promise<RideConfig | null> = clientId
    ? apiClient.getRideConfig(clientId, city).catch(() => {
        cache.delete(city); // наступне відкриття табло спитає ще раз
        return null;
      })
    : Promise.resolve(null);
  cache.set(city, asked);
  return asked;
}

/** Для тестів і для моменту «номер щойно лишили» */
export function forgetRideConfig(): void {
  cache.clear();
}

/** Подія «відповідь сервера про доступ застаріла» — табло питає знову (`useRideAccess`) */
export const RIDE_CONFIG_STALE_EVENT = 'transport-ride-config-stale';

/**
 * Поїздка скінчилась (екран поїздки закрили): баланс і зараховані сьогодні поїздки в збереженій відповіді вже не ті —
 * наступний екран згоди має показати свіжі (денний ліміт, баланс).
 */
export function refreshRideConfig(): void {
  forgetRideConfig();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(RIDE_CONFIG_STALE_EVENT));
}

/** Що стоїть перед згодою: попросити номер, відмова сервера, нічого */
export type RideGate = 'phone' | 'denied' | null;

/**
 * Чи просити номер, перш ніж показати згоду. Відповідь сервера головніша за памʼять браузера: номер могли стерти. Поки її
 * нема (чи нема мережі), того, хто вже лишав номер, і власника вдруге не питаємо — старт однаково перевірить сервер.
 */
export function rideGate(access: Pick<RideAccess, 'allowed' | 'config'>): RideGate {
  if (access.allowed) return null;
  if (access.config) return access.config.reason === 'phone' ? 'phone' : 'denied';
  return hasLeftPhone() || readAdminToken() ? null : 'phone';
}

export interface RideAccess {
  /** сервер дозволив цьому браузеру поїздки в цьому місті */
  allowed: boolean;
  config: RideConfig | null;
  /** підказка тестувальникові, чому кнопки немає; звичайним відвідувачам — null */
  note: string | null;
}

const NO_ACCESS: RideAccess = { allowed: false, config: null, note: null };

function noteFor(config: RideConfig | null): string | null {
  if (!testerFlag() || !config || config.allowed) return null;
  if (config.reason === 'phone') return 'Маячок: цей браузер ще не лишав номера телефону — залиште його у формі нижче, і зʼявиться кнопка «Я їду цим».';
  if (config.reason === 'testers') return 'Маячок: поїздки зараз відкриті лише тестовим номерам, а вашого у списку немає.';
  return 'Маячок: поїздки зараз вимкнено.';
}

export function useRideAccess(city: string): RideAccess & { ask: () => void } {
  const [access, setAccess] = useState<RideAccess>(NO_ACCESS);
  const asker = useRef<(force: boolean) => void>(() => {});
  useEffect(() => {
    let alive = true;
    setAccess(NO_ACCESS); // інше місто — інша відповідь
    const request = (force: boolean) => {
      if (!force && !rideHint()) return;
      void loadRideConfig(city).then((config) => {
        if (alive) setAccess({ allowed: !!config?.enabled && !!config.allowed, config, note: noteFor(config) });
      });
    };
    asker.current = request;
    const ask = () => request(false);
    ask();
    // номер лишили просто зараз (слот акцій на цьому ж табло) — питаємо сервер знову
    const onPhone = () => {
      forgetRideConfig();
      ask();
    };
    window.addEventListener(PHONE_LEFT_EVENT, onPhone);
    // поїздка скінчилась — бали й ліміт доби змінились (кеш уже очистив `refreshRideConfig`)
    window.addEventListener(RIDE_CONFIG_STALE_EVENT, ask);
    return () => {
      alive = false;
      window.removeEventListener(PHONE_LEFT_EVENT, onPhone);
      window.removeEventListener(RIDE_CONFIG_STALE_EVENT, ask);
    };
  }, [city]);
  /** Спитати сервер і без місцевої підказки — людина сама натиснула «Я їду цим» */
  const ask = useCallback(() => asker.current(true), []);
  return { ...access, ask };
}
