/**
 * Подарунок пасажирові з наклейок із круглим номером (Docs/stop-stickers.md, «Подарунок тисячному»; сервер —
 * backend/src/passenger-gift.ts). Пасажир № 1000 після ролика «Тисяча крапок» бачить сторінку подарунка
 * (PassengerGiftSheet.tsx): 250 ₴ на мобільний і, за бажанням, зустріч. Відклав — сервер покаже її ще на двох наступних
 * візитах, потім через візит ще двічі. Хто тисячний, вирішує сервер; браузер питає лише тоді, коли паспорт пасажира (stickerPassport.ts) має номер
 * зі списку нижче, тож решта людей зайвого запиту не робить. Показ сервер рахує, коли сторінка справді зʼявилась
 * (`showPassengerGift` з PassengerGiftSheet.tsx), тож відповідь, що не дійшла, пропозицію не витрачає.
 */
import { apiClient } from '@/api/client';
import { isSeen } from '@/ads/seen';
import { AD_SEEN_KEYS, passengerAdFor, type StickerAdVideo } from '@/ads/stickerAd';
import { visitorId } from '@/analytics/visitorId';
import { cityField } from '@/site/transportCity';
import type { PassengerGiftState } from '@/types';
import { isPrerendering } from '@/utils/prerender';
import { readStickerPassport } from '../stickerPassport';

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

/** Чи досмотрів цей браузер ролик «Тисяча крапок» — для повідомлення власникові (сервер цьому лише вірить на слово) */
export const sawGiftVideo = (): boolean => isSeen(AD_SEEN_KEYS.thousand);

/**
 * Тисячний, що не додивився свій ролик (закрив вкладку посеред нього) і відкрив табло не з наклейки: спершу ролик,
 * подарунок — після нього, як і задумано. Зупинка для обліку перегляду — його перша наклейка. null — ролик не потрібен
 * (не той пасажир, номер уже дали, ролик бачив).
 */
export function giftIntroFor(city: string): { stopId: string; video: StickerAdVideo } | null {
  const passport = readStickerPassport();
  if (!passport || !shouldAskGift(passport.number, city)) return null;
  const video = passengerAdFor(passport.number);
  return video ? { stopId: passport.first.stopId, video } : null;
}

/** Де людина бачить пропозицію: табло зупинки (свій розклад візитів) чи будь-яка інша сторінка сайту (один раз) */
export type GiftWhere = 'board' | 'site';

/** Тіло запиту: `where` — лише для сайту (табло — як було) */
export const whereField = (where: GiftWhere): { where?: 'site' } => (where === 'site' ? { where: 'site' } : {});

/**
 * Візит на табло (чи відкриття іншої сторінки сайту, `where: 'site'`): чи показати пропозицію зараз (null — ні).
 * `undefined` — сервер не відповів (нема мережі, збій): нічого не витрачено, можна спитати ще раз.
 */
export async function askPassengerGift(city: string, where: GiftWhere = 'board'): Promise<PassengerGiftState | null | undefined> {
  const clientId = visitorId();
  if (!clientId) return null;
  try {
    const { gift } = await apiClient.checkPassengerGift({ clientId, ...cityField(city), ...whereField(where) });
    if (gift?.claimed) markGiftClaimed();
    return gift;
  } catch {
    return undefined;
  }
}

/**
 * Сторінки, де сайт сам не питає про подарунок: табло зупинки (там свій розклад візитів —
 * LocalTransportStopBoardPage.tsx), адмінка, вхід, кабінет і «Доведе» (свій вступ і пароль)
 */
export function siteGiftPath(pathname: string): boolean {
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  return !['/transport/stop', '/admin', '/login', '/user', '/dovede'].some(under);
}
