/**
 * «Маячок»: бали за поїздку. Типово 3–5 зупинок — 1 бал, 6 і більше — 2 (рішення власника, 2026-12-07);
 * рівні міняються налаштуванням `transport.rides`. Ліміт на добу й бюджет тримає база (фаза 4), тут — лише число.
 */
import { DEFAULT_REWARD, type RideRewardConfig } from './config';

export interface RidePoints {
  points: number;
  /** скільки зупинок бракує до наступного рівня; null — це вже найвищий */
  toNext: number | null;
  /** бали наступного рівня; null — це вже найвищий */
  nextPoints: number | null;
}

/** Бали за кількість зарахованих зупинок і відстань до наступного рівня (для шкали на екрані поїздки) */
export function ridePoints(stopsCounted: number, cfg: RideRewardConfig = DEFAULT_REWARD): RidePoints {
  const stops = Number.isFinite(stopsCounted) ? Math.max(0, Math.floor(stopsCounted)) : 0;
  const tiers = [...cfg.tiers].sort((a, b) => a.minStops - b.minStops);
  let points = 0;
  for (const tier of tiers) if (stops >= tier.minStops) points = Math.max(points, tier.points);
  const next = tiers.find((tier) => tier.minStops > stops && tier.points > points);
  return { points, toNext: next ? next.minStops - stops : null, nextPoints: next ? next.points : null };
}
