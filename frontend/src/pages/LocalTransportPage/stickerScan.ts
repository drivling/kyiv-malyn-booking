import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaTrackEvent } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';
import { sendOrQueue } from '@/pwa/outbox';
import type { PassengerSummary } from '@/types';
import { getKyivDateString } from './kyivTime';
import { parseStickerCampaign } from './stickerCampaign';
import { isStaleStickerLoad, noteStickerScan, readStickerPassport, rememberPassengerNumber, undoStickerScan } from './stickerPassport';
import { rememberStickerOrigin } from './stickerReturn';
import { noteHundredth } from './hundredthPassenger';

export { parseStickerCampaign };

const SEEN_PREFIX = 'sticker-scan:';

/**
 * Адреса після зарахованого скану: `utm_source=sticker` → `utm_source=reload` (кампанія з кодом
 * наклейки лишається). Відновлена браузером вкладка — уже не новий скан, а в GA окреме джерело
 * «reload / qr»: люди з наклейки, що повернулись до табло.
 */
export function toReloadMark(search: string): string {
  const p = new URLSearchParams(search);
  if (p.get('utm_source') === 'sticker') p.set('utm_source', 'reload');
  const q = p.toString();
  return q ? `?${q}` : '';
}

type PassengerListener = (person: PassengerSummary) => void;
const passengerListeners = new Set<PassengerListener>();

/**
 * Відповідь сервера на скан приніс номер пасажира — для ролика тисячному (LocalTransportStopBoardPage.tsx): табло
 * дізнається номер, коли ролик уже на екрані. Повертає відписку.
 */
export function onPassengerReply(listener: PassengerListener): () => void {
  passengerListeners.add(listener);
  return () => passengerListeners.delete(listener);
}

/** Стан переходу, який GoogleAnalyticsTracker не рахує як новий page_view */
export const GA_SKIP_STATE = { gaSkip: true } as const;

/**
 * Відкриття табло з наклейки: подія GA4 `transport_sticker_open` і запис у базу
 * (POST /transport/sticker-scans → лічильники в адмінці). Один раз за сесію браузера на наклейку —
 * перезавантаження й «назад» не рахуються; без sessionStorage повтори відсіює сервер. Без мережі запис
 * чекає в outbox (`src/pwa/outbox.ts`, ключ «наклейка + київська доба») і йде, щойно вона з'явиться.
 *
 * Потім мітку на адресі міняємо на `utm_source=reload` (toReloadMark): інакше вкладка, яку браузер
 * відновить завтра, знову прийде з `utm_source=sticker` і порахується як новий скан. Міняємо після
 * першого page_view (GA уже записав кампанію в сесію) заміною адреси, яку GoogleAnalyticsTracker не
 * рахує повторно. Браузер запамʼятовує наклейку — для обліку повернень (stickerReturn.ts) — і дописує її в паспорт
 * пасажира (stickerPassport.ts); номер пасажира приходить у відповіді сервера.
 *
 * Стара вкладка — не скан (`isStaleStickerLoad`, stickerPassport.ts): сторінку браузер відновив чи перезавантажив із
 * `utm_source=sticker` в адресі (мітку не встигли зняти або браузер зберіг першу адресу), а цю зупинку паспорт знає
 * ще з попередніх відкриттів. Нічого не рахуємо, мітку знімаємо, а людину як таку, що повернулась, порахує
 * stickerReturn.ts. Перезавантаження, коли паспорт зупинки ще не знає, — скан: людина оновила сторінку, що не
 * встигла завантажитись (слабка мережа на зупинці), і першого разу нічого не пішло.
 *
 * Тіло скану несе `occurredAt` — час на телефоні, а `apiClient.trackStickerScan` дописує `sentAt` у мить відправки:
 * сервер за різницею знає, скільки скан чекав у черзі, і відсіює «іншу зупинку раніше ніж за 2 хв» без огляду на
 * те, чи правильно йде годинник телефона. Сервер відсіяв скан як такий стрибок (`hop` у відповіді) — прибираємо
 * його з паспорта; подія GA / Meta і ролик на той час уже були.
 */
export function useStickerScan(search: string): void {
  const navigate = useNavigate();
  const location = useLocation();
  // останні navigate/адреса: табло могло вже уточнити URL, а ефект не має перезапускатись від них
  const latest = useRef({ navigate, location });
  latest.current = { navigate, location };
  useEffect(() => {
    const scan = parseStickerCampaign(search);
    if (!scan) return;
    const stale = isStaleStickerLoad(scan.stopId);
    const key = `${SEEN_PREFIX}${scan.stopId}-${scan.side}`;
    let seen = false;
    if (!stale) {
      try {
        seen = Boolean(sessionStorage.getItem(key));
        if (!seen) sessionStorage.setItem(key, '1');
      } catch {
        /* приватний режим — рахуємо, сервер відсіє повтори */
      }
    }
    if (!stale && !seen) {
      gaTrackEvent('transport_sticker_open', { stop: scan.stopId, side: scan.side });
      metaTrackEvent('StickerScan', { stop: scan.stopId }, true);
      const at = Date.now();
      const before = readStickerPassport();
      noteStickerScan(scan, at);
      const clientId = visitorId();
      const key = `scan:${scan.stopId}-${scan.side}:${getKyivDateString()}`;
      const occurredAt = new Date(at).toISOString();
      void sendOrQueue('sticker-scan', clientId ? { ...scan, clientId, occurredAt } : { ...scan, occurredAt }, key)
        .then((sent) => {
          // скан із черги офлайн номера не дасть — допише наступний
          if (sent.queued) return;
          // сервер не зарахував: інша зупинка раніше ніж за 2 хв після попереднього скану — у паспорті її не було
          if (sent.result.hop) undoStickerScan(before, at);
          const person = sent.result.person;
          rememberPassengerNumber(person);
          // кожен сотий — своя мітка в пікселі й GA (hundredthPassenger.ts)
          noteHundredth(person?.number);
          if (person) for (const listener of [...passengerListeners]) listener(person);
        })
        .catch(() => undefined);
    }
    // перша наклейка для повернень — після паспорта: інакше новий паспорт засіявся б із цього ж скану й порахував його двічі.
    // Стара вкладка наклейку не запамʼятовує й часу візиту не чіпає: це повернення, його рахує stickerReturn.ts
    if (!stale) rememberStickerOrigin(scan);
    // після ефектів батьків, тобто вже після page_view з міткою
    const strip = window.setTimeout(() => {
      const { pathname, search: now, hash } = latest.current.location;
      latest.current.navigate({ pathname, search: toReloadMark(now), hash }, { replace: true, state: GA_SKIP_STATE });
    }, 0);
    return () => window.clearTimeout(strip);
  }, [search]);
}
