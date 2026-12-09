/**
 * «Маячок» на стіні наклейок (`/admin/wall`, фаза 6 — Docs/transport-rides-roadmap.md): сьогоднішні поїздки міста, щоб
 * стіна святкувала кожну зараховану. Лише читання ключем стіни (`GET /transport/sticker-wall/rides`, routes/transport-rides.ts).
 *
 * Що віддаємо: маршрут, зупинки посадки й виходу, скільки зупинок зараховано, бали. Ні номера телефону, ні людини, ні
 * браузера, ні треку чи координат — стіна стоїть на видноті.
 */
import type { PrismaClient } from '@prisma/client';
import { kyivClock } from '../kyiv-time';
import type { RideSummary } from './session';

/** Зарахованих поїздок у знімку не більше за стільки останніх (стіна святкує лише нові) */
export const WALL_RIDES_MAX = 30;

export interface RideWallRide {
  id: number;
  routeId: string;
  /** номер, який бачили люди на мить старту */
  routeNo: string;
  fromStopId: string | null;
  toStopId: string | null;
  stops: number;
  /** бали, коли їх нараховано; null — ні (власник без номера, денний ліміт, межа рейсу, …) */
  points: number | null;
  endedAt: string;
}

export interface RideWallSnapshot {
  /** київська доба знімка (YYYY-MM-DD) */
  day: string;
  /** від стількох зупинок поїздку зараховано (перший рівень балів) */
  minStops: number;
  /** сьогодні за київською добою: почали поїздку, зараз їдуть, зараховано */
  today: { started: number; riding: number; counted: number };
  /** зараховані поїздки, що завершились сьогодні, старші першими */
  counted: RideWallRide[];
}

function summaryOf(raw: unknown): RideSummary | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as RideSummary) : null;
}

/**
 * Знімок поїздок міста за київську добу `now`. Поїздка «сьогоднішня», якщо почалась сьогодні; зарахована — завершена
 * (`ended`: бали вже пораховано) сьогодні з `stopsCounted ≥ minStops`.
 */
export async function rideWallSnapshot(prisma: PrismaClient, opts: { cityCode: string; minStops: number; now: Date }): Promise<RideWallSnapshot> {
  const { cityCode, now } = opts;
  const minStops = Math.max(1, opts.minStops);
  const day = kyivClock(now).date;
  // доба за Києвом — щонайбільше 26 год тому; поїздка триває до 3 год, тож завершену сьогодні почали не раніше за це
  const since = new Date(now.getTime() - 30 * 3600_000);
  const rows = await prisma.transportRide.findMany({
    where: { cityCode, startedAt: { gte: since } },
    // найсвіжіші: за добу поїздок у місті — десятки, межа лише від зіпсованих даних
    orderBy: { id: 'desc' },
    take: 2000,
    select: { id: true, routeId: true, routeNo: true, status: true, phase: true, startedAt: true, endedAt: true, stopsCounted: true, summary: true },
  });
  let started = 0;
  let riding = 0;
  const done: typeof rows = [];
  for (const row of rows) {
    if (kyivClock(row.startedAt).date === day) started += 1;
    if (row.status === 'active' && row.phase === 'riding') riding += 1;
    if (row.status === 'ended' && row.endedAt && kyivClock(row.endedAt).date === day && row.stopsCounted >= minStops) done.push(row);
  }
  done.sort((a, b) => (a.endedAt?.getTime() ?? 0) - (b.endedAt?.getTime() ?? 0) || a.id - b.id);
  const shown = done.slice(-WALL_RIDES_MAX);
  const rewards = shown.length
    ? await prisma.transportRideReward.findMany({
        where: { cityCode, rideId: { in: shown.map((r) => r.id) } },
        select: { rideId: true, status: true, points: true },
      })
    : [];
  const pointsOf = new Map(rewards.filter((r) => r.status === 'credited').map((r) => [r.rideId, r.points]));
  return {
    day,
    minStops,
    today: { started, riding, counted: done.length },
    counted: shown.map((row) => {
      const summary = summaryOf(row.summary);
      return {
        id: row.id,
        routeId: row.routeId,
        routeNo: row.routeNo,
        fromStopId: summary?.boarding?.stopId ?? null,
        toStopId: summary?.lastStopId ?? null,
        stops: row.stopsCounted,
        points: pointsOf.get(row.id) ?? null,
        endedAt: (row.endedAt as Date).toISOString(),
      };
    }),
  };
}
