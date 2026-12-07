import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { siteTransportCity } from '@/site/transportCity';
import type { PassengerGiftState } from '@/types';
import { readStickerPassport } from '../stickerPassport';
import { askPassengerGift, shouldAskGift, siteGiftPath } from './passengerGift';

const PassengerGiftSheet = lazy(() => import('./PassengerGiftSheet'));

/**
 * Подарунок пасажирові № 1000 поза табло (backend passenger-gift.ts, `where: 'site'`): тисячний, що номера ще не
 * дав, просто відкрив сайт — одразу сторінка подарунка. Сервер дає такий показ лише раз (окремо від розкладу
 * табло), тож тут питаємо один раз за відкриття сайту, на першій сторінці, де можна. Решта браузерів (номер не зі
 * списку) нічого не питає.
 */
export function SiteGiftOffer() {
  const { pathname } = useLocation();
  const [gift, setGift] = useState<PassengerGiftState | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !siteGiftPath(pathname)) return;
    const city = siteTransportCity();
    if (!shouldAskGift(readStickerPassport()?.number, city)) return;
    asked.current = true;
    void askPassengerGift(city, 'site').then((g) => {
      if (g?.offer) setGift(g);
    });
  }, [pathname]);
  if (!gift) return null;
  return (
    <Suspense fallback={null}>
      <PassengerGiftSheet gift={gift} city={siteTransportCity()} where="site" onClose={() => setGift(null)} />
    </Suspense>
  );
}
