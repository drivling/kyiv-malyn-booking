import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import type { TransportLive } from '@/types';
import { isPrerendering } from '@/utils/prerender';
import { LIVE_REFRESH_EVENT } from './transportLive';

/** Як часто табло питає живі дані, поки вкладка видима */
export const LIVE_POLL_MS = 30_000;

/** Відповідь не того вигляду (старий сервер, проксі) — порожні масиви замість падіння табло */
function normalizeLive(raw: Partial<TransportLive> | null | undefined): TransportLive {
  return {
    asOf: typeof raw?.asOf === 'string' ? raw.asOf : new Date().toISOString(),
    trips: Array.isArray(raw?.trips) ? raw.trips : [],
    warnings: Array.isArray(raw?.warnings) ? raw.warnings : [],
    // рейс поза графіком без списку зупинок попереду табло показати не може
    extra: Array.isArray(raw?.extra) ? raw.extra.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.ahead)) : [],
    ridesOpen: raw?.ridesOpen === true,
  };
}

/**
 * Живі дані міста для табло й сторінки маршруту: запит одразу, далі раз на 30 с — лише поки вкладка видима (у фоні
 * опитування стоїть, на поверненні — одразу запит) і лише коли `enabled` (сьогоднішня дата). Після власної позначки
 * сторінка просить оновитися подією `requestLiveRefresh()`. Помилка мережі лишає попередні дані.
 */
export function useTransportLive(city: string, enabled: boolean): TransportLive | null {
  const [live, setLive] = useState<TransportLive | null>(null);
  const alive = useRef(true);

  const load = useCallback(() => {
    apiClient
      .getTransportLive(city)
      .then((next) => {
        if (alive.current) setLive(normalizeLive(next));
      })
      .catch(() => undefined);
  }, [city]);

  useEffect(() => {
    alive.current = true;
    if (!enabled || isPrerendering() || typeof document === 'undefined') {
      setLive(null);
      return () => {
        alive.current = false;
      };
    }
    let timer: number | null = null;
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const start = () => {
      stop();
      load();
      timer = window.setInterval(load, LIVE_POLL_MS);
    };
    const onVisibility = () => (document.visibilityState === 'visible' ? start() : stop());
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(LIVE_REFRESH_EVENT, load);
    return () => {
      alive.current = false;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(LIVE_REFRESH_EVENT, load);
    };
  }, [enabled, load]);

  return enabled ? live : null;
}
