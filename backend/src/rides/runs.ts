/**
 * «Маячок», фаза 3 (Docs/transport-rides-roadmap.md): час у дорозі між зупинками з поїздок — для картки «Час у
 * дорозі за GPS» (`buildRunTimes`, `extraPasses` у плані). У Малині трекерів немає, тож поїздки — єдине джерело.
 *
 * Береться кожна пара сусідніх прямо побачених проїздів одного відрізка поїздки на основному ланцюжку напрямку
 * (варіанти шляху звіт не показує): від відправлення з першої до відправлення з другої — так само, як сегмент у
 * датасеті містить стоянку на зупинці. Остання зупинка, з якої автобус не поїхав (людина вийшла), — від прибуття до
 * прибуття. Зупинки, час яких відновлено через прогалину, пропускаються: пара тоді охоплює кілька перегонів, і
 * `buildRunTimes` розкладе час між ними за довжиною. Не зараховані зупинки (пішки) — не проїзд.
 *
 * Чистий модуль.
 */
import type { RunObservation } from '../transport-gps-times';
import type { RideSummary } from './session';
import type { StopPass } from './track';

export function rideRunObservations(routeId: string, summary: RideSummary): RunObservation[] {
  const out: RunObservation[] = [];
  for (const leg of summary.legs) {
    if (leg.variantId) continue;
    const seen = leg.passes.filter((p): p is StopPass => p.chain === leg.chain && !p.interpolated && (p.counted || p.boarding));
    for (let i = 1; i < seen.length; i++) {
      const a = seen[i - 1];
      const b = seen[i];
      if (!b.counted) continue;
      const sec =
        a.departedAt !== null && b.departedAt !== null
          ? (b.departedAt - a.departedAt) / 1000
          : a.arrivedAt !== null && b.arrivedAt !== null
            ? (b.arrivedAt - a.arrivedAt) / 1000
            : a.departedAt !== null && b.arrivedAt !== null
              ? (b.arrivedAt - a.departedAt) / 1000
              : null;
      if (sec === null || !(sec > 0)) continue;
      out.push({ routeId, direction: leg.direction, fromStopId: a.stopId, toStopId: b.stopId, sec: Math.round(sec) });
    }
  }
  return out;
}
