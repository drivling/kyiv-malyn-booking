import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaTrackEvent } from '@/analytics/metaPixel';
import { siteTransportCity } from '@/site/transportCity';

/** Браузер уже відзначив свого сотого (місто й номер) — піксель і GA ідуть один раз */
export const HUNDREDTH_KEY = 'hundredth-passenger:v1';

export const isHundredth = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n % 100 === 0;

/**
 * Кожен сотий пасажир із наклейок (№ 100, 200 … свого міста; backend passenger-hundredth.ts): щойно відповідь на скан
 * принесла такий номер — окрема мітка в Meta (`HundredthPassenger`) і GA4 (`transport_passenger_hundredth`), раз на
 * браузер. У нашій базі людей мітку ставить сервер (подія `passenger_hundredth`), стіна святкує сама.
 * Повертає, чи відзначено зараз.
 */
export function noteHundredth(number: number | null | undefined, city: string = siteTransportCity()): boolean {
  if (!isHundredth(number)) return false;
  const mark = `${city}:${number}`;
  try {
    if (localStorage.getItem(HUNDREDTH_KEY) === mark) return false;
    localStorage.setItem(HUNDREDTH_KEY, mark);
  } catch {
    /* без сховища — може піти ще раз; Meta й GA це переживуть */
  }
  gaTrackEvent('transport_passenger_hundredth', { passenger: number, city });
  metaTrackEvent('HundredthPassenger', { passenger: number, city }, true);
  return true;
}
