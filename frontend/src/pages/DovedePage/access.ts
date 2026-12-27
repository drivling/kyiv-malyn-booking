/**
 * Хто бачить «Доведе» (Docs/dovede-roadmap.md, «Доступ»). Вирішує сервер: GET /dovede/access.
 * Поки в адмінці вимкнено публічний доступ, сторінка просить пароль запрошених (DOVEDE_PASSWORD, окремий від
 * адмінського) прямо в рядку питання; POST /dovede/login дає токен, він живе в localStorage цього браузера.
 * 1 січня 2027 о 00:25 сервер відкриває сторінку всім; відкрита в цю мить вкладка питає його ще раз і відкривається сама.
 * Токен адміна відкриває й так. Змінили пароль — старий токен сервер не приймає, і поле знову просить пароль.
 */
import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/api/client';
import { NEW_YEAR_OPENING } from './newYearOpening';

export const DOVEDE_TOKEN_KEY = 'dovede-token:v1';

export type DovedeAccessState = 'checking' | 'locked' | 'open';

export function readDovedeToken(): string | null {
  try {
    return localStorage.getItem(DOVEDE_TOKEN_KEY);
  } catch {
    return null;
  }
}

function saveDovedeToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(DOVEDE_TOKEN_KEY, token);
    else localStorage.removeItem(DOVEDE_TOKEN_KEY);
  } catch {
    // сховище недоступне (приватний режим) — токен живе лише до закриття вкладки
  }
}

/** Після миті відкриття питаємо сервер кілька разів: годинник телефона може поспішати, а сервер — на мить не відповісти */
const OPENING_RETRY_MS = 5_000;
const OPENING_RETRIES = 24;
/** setTimeout не вміє чекати довше ~24,8 доби */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const NETWORK_ERROR = 'Сервер не відповідає. Спробуйте ще раз.';

function loginError(e: unknown): string {
  const status = (e as { status?: unknown } | null)?.status;
  if (status === 401) return 'Невірний пароль';
  if (typeof status === 'number' && e instanceof Error && e.message) return e.message;
  return NETWORK_ERROR;
}

export function useDovedeAccess(): {
  state: DovedeAccessState;
  /** Щойно ввели пароль: фокус переходить у рядок питання (на телефоні клавіатура не ховається) */
  justLoggedIn: boolean;
  error: string | null;
  busy: boolean;
  login: (password: string) => Promise<void>;
} {
  const [state, setState] = useState<DovedeAccessState>('checking');
  const [justLoggedIn, setJustLoggedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const stored = readDovedeToken();
    apiClient.setDovedeToken(stored);
    apiClient
      .dovedeAccess()
      .then((r) => {
        if (!alive) return;
        if (!r.allowed && stored) {
          // пароль змінили — старий токен більше не відкриває
          saveDovedeToken(null);
          apiClient.setDovedeToken(null);
        }
        setState(r.allowed ? 'open' : 'locked');
      })
      .catch(() => {
        if (!alive) return;
        setError(NETWORK_ERROR);
        setState('locked');
      });
    return () => {
      alive = false;
    };
  }, []);

  // Новий рік: закрита вкладка сама відкривається, щойно сервер каже «відкрито всім»
  useEffect(() => {
    if (state !== 'locked') return;
    const wait = NEW_YEAR_OPENING - Date.now();
    // сторінку завантажили вже після відкриття — відповідь сервера свіжа, перепитувати нема чого
    if (wait <= 0 || wait > MAX_TIMEOUT_MS) return;
    let alive = true;
    let left = OPENING_RETRIES;
    let timer = 0;
    const check = () => {
      apiClient
        .dovedeAccess()
        .then((r) => r.allowed, () => false)
        .then((allowed) => {
          if (!alive) return;
          if (allowed) setState('open');
          else if (--left > 0) timer = window.setTimeout(check, OPENING_RETRY_MS);
        });
    };
    timer = window.setTimeout(check, wait);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [state]);

  const login = useCallback(async (password: string) => {
    setBusy(true);
    setError(null);
    try {
      const { token } = await apiClient.dovedeLogin(password);
      saveDovedeToken(token);
      apiClient.setDovedeToken(token);
      setJustLoggedIn(true);
      setState('open');
    } catch (e) {
      setError(loginError(e));
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, justLoggedIn, error, busy, login };
}
