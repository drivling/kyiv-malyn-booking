/**
 * Подарунок пасажирові з наклейок із круглим номером (Docs/stop-stickers.md, «Подарунок тисячному»; сервер —
 * backend/src/passenger-gift.ts). Пасажир № 1000 після ролика «Тисяча крапок» бачить сторінку подарунка
 * (PassengerGiftSheet.tsx): 250 ₴ на мобільний і, за бажанням, зустріч. Відклав — сервер покаже її ще раз на третьому
 * візиті. Хто тисячний, вирішує сервер; браузер питає лише тоді, коли паспорт пасажира (stickerPassport.ts) має номер
 * зі списку нижче, тож решта людей зайвого запиту не робить.
 */
import { apiClient } from '@/api/client';
import { visitorId } from '@/analytics/visitorId';
import { cityField } from '@/site/transportCity';
import type { PassengerGiftState } from '@/types';
import { isPrerendering } from '@/utils/prerender';

/** Круглі номери з подарунком — копія `GIFT_NUMBERS` з backend/src/passenger-gift.ts (змінювати разом) */
export const GIFT_NUMBERS: Readonly<Record<string, readonly number[]>> = { Malyn: [1000], Korosten: [1000] };

/** Браузер памʼятає лише «номер для подарунка вже дали» — тоді більше не питає */
export const GIFT_CLAIMED_KEY = 'passenger-gift:v1';

function claimedHere(): boolean {
  try {
    return localStorage.getItem(GIFT_CLAIMED_KEY) === 'claimed';
  } catch {
    return false;
  }
}

export function markGiftClaimed(): void {
  try {
    localStorage.setItem(GIFT_CLAIMED_KEY, 'claimed');
  } catch {
    /* без сховища спитаємо сервер ще раз — він відповість «номер уже є» */
  }
}

/** Чи питати сервер про подарунок: номер пасажира зі списку міста й номер ще не дали */
export function shouldAskGift(number: number | null | undefined, city: string): boolean {
  if (!number || isPrerendering() || claimedHere()) return false;
  return (GIFT_NUMBERS[city] ?? []).includes(number);
}

/** Візит на табло: чи показати пропозицію зараз; збій мережі — null (спитаємо наступного візиту) */
export async function askPassengerGift(city: string): Promise<PassengerGiftState | null> {
  const clientId = visitorId();
  if (!clientId) return null;
  try {
    const { gift } = await apiClient.checkPassengerGift({ clientId, ...cityField(city) });
    if (gift?.claimed) markGiftClaimed();
    return gift;
  } catch {
    return null;
  }
}
