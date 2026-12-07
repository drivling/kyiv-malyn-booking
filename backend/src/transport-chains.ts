/**
 * Ланцюжки маршруту з координатами: основні «туди» й «назад» і варіанти шляху, разом із технічними точками
 * (`mapOnly`), що вигинають лінію дорогами. Одне місце для всіх, кому потрібна геометрія маршруту: звіт «Час у
 * дорозі за GPS» (`transport-gps-times.ts`) і план поїздки «Маячка» (`rides/plan.ts`); лінію з точок будує
 * `buildChainLine`. Перелік ланцюжків — той самий `segmentChains`, що й у перерахунку сегментів. Чистий модуль.
 */
import type { TransportRouteStopInput, TransportRouteVariantInput } from './local-transport';
import { tripDirection, type Direction } from './gtfs-stop-times';
import { segmentChains } from './transport-segments';

export interface ChainPoint {
  id: string;
  lat: number;
  lng: number;
  technical: boolean;
}

export interface RouteChain {
  /** `there` | `back` | id варіанта шляху */
  key: string;
  direction: Direction;
  /** Варіант шляху; null — основний ланцюжок напрямку */
  variantId: string | null;
  points: ChainPoint[];
}

/**
 * Усі ланцюжки одного маршруту: спершу «туди» й «назад», далі варіанти в порядку датасету. Точка без координат
 * (немає в `stops`) пропускається; ланцюжок, у якому лишилося менше двох точок, — теж.
 * @param routeStops рядки лише цього маршруту
 */
export function chainLinesForRoute(
  routeStops: TransportRouteStopInput[],
  variants: TransportRouteVariantInput[] | null | undefined,
  stops: ReadonlyMap<string, { lat: number; lng: number }>
): RouteChain[] {
  const list = variants ?? [];
  const out: RouteChain[] = [];
  for (const chain of segmentChains(routeStops, list)) {
    const variant = chain.variant ? list.find((v) => `variant ${v.id}` === chain.label) : undefined;
    if (chain.variant && !variant) continue;
    const points: ChainPoint[] = [];
    chain.ids.forEach((id, i) => {
      const stop = stops.get(id);
      if (stop) points.push({ id, lat: stop.lat, lng: stop.lng, technical: chain.technical[i] });
    });
    if (points.length < 2) continue;
    out.push({
      key: variant ? variant.id : chain.label,
      direction: variant ? tripDirection(variant.directionId) : (chain.label as Direction),
      variantId: variant ? variant.id : null,
      points,
    });
  }
  return out;
}
