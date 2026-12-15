/**
 * «Маячок» на табло зупинки: чи показувати кнопки й який екран поїздки відкрито. Коли участь відкрито всім із
 * номером (`ridesOpen`), кнопки бачать усі, а номер просить уже екран — першим кроком (`gate`, rideAccess.ts).
 * Поїздка, що лежить у сховищі (перезавантаження, нова вкладка), відкриває екран сама — лише та, чий старт сервер
 * прийняв. Самі кнопки — RideEntry.tsx.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { isPrerendering } from '@/utils/prerender';
import { visitorId } from '@/analytics/visitorId';
import { noteRideTesterFlag, refreshRideConfig, rideGate, useRideAccess, type RideGate } from './rideAccess';
import { createRideStore, type RideSession, type RideTarget } from './rideSession';
import type { RideConfig } from '@/types';

/** Кнопка «Я їду цим» — на рейсах, що за розкладом мали відійти до 15 хв тому або відійдуть за 10 хв */
export const RIDE_WINDOW_BEFORE_MIN = 10;
export const RIDE_WINDOW_AFTER_MIN = 15;

export function inRideWindow(departureMins: number, nowMins: number): boolean {
  let delta = departureMins - nowMins;
  // рейс після півночі, коли зараз пізній вечір, і навпаки
  if (delta < -12 * 60) delta += 24 * 60;
  else if (delta > 12 * 60) delta -= 24 * 60;
  return delta >= -RIDE_WINDOW_AFTER_MIN && delta <= RIDE_WINDOW_BEFORE_MIN;
}

/**
 * Де стоїть блок «Сідаєте в автобус?» у списку карток. Поки жоден рейс не у вікні кнопки, «Маячка» на табло не видно
 * взагалі (кнопки ще нема), тож блок стає під найближчими рейсами — туди ж, де слот акцій, після картки з цим індексом.
 * `null` — під усіма картками, як завжди: кнопка вже є на картці (`anyInWindow`) або найближчих рейсів нема.
 *
 * `firstUpcoming` — індекс найближчого рейсу в списку (0 у режимі «з часу», далі — у режимі «весь день»; −1 — нема).
 */
export function rideOtherSlotIndex(opts: { anyInWindow: boolean; count: number; firstUpcoming: number; after: number }): number | null {
  if (opts.anyInWindow || opts.count <= 0 || opts.firstUpcoming < 0) return null;
  return Math.min(opts.firstUpcoming + opts.after, opts.count) - 1;
}

export interface RideEntry {
  /** показуємо кнопки: сервер дозволив цьому браузеру або участь відкрито всім, і бракує лише номера */
  visible: boolean;
  /** що стоїть перед згодою на екрані поїздки: номер, відмова чи нічого */
  gate: RideGate;
  /** підказка тестувальникові, чому кнопок немає */
  note: string | null;
  /** відповідь сервера: правила балів і баланс — для екрана згоди */
  config: RideConfig | null;
  /** відкритий екран поїздки; null — закрито */
  open: { target: RideTarget; resume: RideSession | null } | null;
  /** `card` — корінець «Я їду цим», `sheet` — аркуш дій картки, `other` — «Сідаєте в інший автобус?» */
  start: (target: RideTarget, source: 'card' | 'sheet' | 'other') => void;
  close: () => void;
}

/** `ridesOpen` — участь у місті відкрито всім, хто лишив номер (відповідь живого табло); вимкнули поїздки — false */
export function useRideEntry(city: string, ridesOpen: boolean): RideEntry {
  // `?ride=1` треба помітити до першого запиту про доступ (табло одразу переписує адресу)
  const { search } = useLocation();
  useState(() => {
    if (!isPrerendering()) noteRideTesterFlag(search);
    return null;
  });
  const access = useRideAccess(city);
  const { allowed, config, ask } = access;
  const gate = rideGate(access);
  // без сховища в браузері (нема id) поїздки не буде; відмова не через номер — вимкнено, заблоковано — кнопок теж нема
  const visible = allowed || (ridesOpen && (!config || config.reason === 'phone') && visitorId() !== null);
  const [open, setOpen] = useState<RideEntry['open']>(null);

  useEffect(() => {
    if (isPrerendering()) return;
    const store = createRideStore();
    const stored = store.load(Date.now());
    if (!stored) return;
    // поїздка без номера з сервера — старт так і не дійшов (запис старішої версії сторінки): сама вона не почнеться
    if (stored.rideId == null) {
      store.clear();
      return;
    }
    // відкрили табло ще в одній вкладці — поїздку забирає вона, а та, що вела, зупиняється (rideTracker.ts)
    if (stored.city === city) setOpen({ target: stored, resume: stored });
  }, [city]);

  const start = useCallback((target: RideTarget, source: 'card' | 'sheet' | 'other') => {
    gaTrackEvent('transport_ride', { action: 'open', route_id: target.routeId, source });
    // сервер ще не пускав — питаємо зараз: номер міг привʼязатись деінде, а участь — уже закритись
    if (!allowed) ask();
    setOpen({ target, resume: null });
  }, [allowed, ask]);
  // екран поїздки закрили — після поїздки (чи без неї) баланс і ліміт доби могли змінитись: питаємо сервер знову
  const close = useCallback(() => {
    setOpen(null);
    refreshRideConfig();
  }, []);

  return { visible, gate, note: visible ? null : access.note, config, open, start, close };
}
