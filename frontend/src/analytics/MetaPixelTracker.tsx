import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { metaPixelId, metaTrackPageView } from '@/analytics/metaPixel';

/**
 * PageView пікселя Meta — один на сторінку: коли змінюється шлях. Зміна самого рядка запиту (фільтр табло, час,
 * службова заміна utm-мітки QR) — та сама сторінка, а не новий перегляд. Без `VITE_META_PIXEL_ID` нічого не робить.
 */
export function MetaPixelTracker() {
  const { pathname } = useLocation();
  const id = metaPixelId();
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!id || lastPath.current === pathname) return;
    lastPath.current = pathname;
    metaTrackPageView(pathname);
  }, [id, pathname]);

  return null;
}
