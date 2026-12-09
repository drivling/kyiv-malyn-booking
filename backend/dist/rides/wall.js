"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WALL_RIDES_MAX = void 0;
exports.rideWallSnapshot = rideWallSnapshot;
const kyiv_time_1 = require("../kyiv-time");
/** Зарахованих поїздок у знімку не більше за стільки останніх (стіна святкує лише нові) */
exports.WALL_RIDES_MAX = 30;
function summaryOf(raw) {
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
}
/**
 * Знімок поїздок міста за київську добу `now`. Поїздка «сьогоднішня», якщо почалась сьогодні; зарахована — завершена
 * (`ended`: бали вже пораховано) сьогодні з `stopsCounted ≥ minStops`.
 */
async function rideWallSnapshot(prisma, opts) {
    const { cityCode, now } = opts;
    const minStops = Math.max(1, opts.minStops);
    const day = (0, kyiv_time_1.kyivClock)(now).date;
    // доба за Києвом — щонайбільше 26 год тому; поїздка триває до 3 год, тож завершену сьогодні почали не раніше за це
    const since = new Date(now.getTime() - 30 * 3600000);
    const rows = await prisma.transportRide.findMany({
        where: { cityCode, startedAt: { gte: since } },
        // найсвіжіші: за добу поїздок у місті — десятки, межа лише від зіпсованих даних
        orderBy: { id: 'desc' },
        take: 2000,
        select: { id: true, routeId: true, routeNo: true, status: true, phase: true, startedAt: true, endedAt: true, stopsCounted: true, summary: true },
    });
    let started = 0;
    let riding = 0;
    const done = [];
    for (const row of rows) {
        if ((0, kyiv_time_1.kyivClock)(row.startedAt).date === day)
            started += 1;
        if (row.status === 'active' && row.phase === 'riding')
            riding += 1;
        if (row.status === 'ended' && row.endedAt && (0, kyiv_time_1.kyivClock)(row.endedAt).date === day && row.stopsCounted >= minStops)
            done.push(row);
    }
    done.sort((a, b) => (a.endedAt?.getTime() ?? 0) - (b.endedAt?.getTime() ?? 0) || a.id - b.id);
    const shown = done.slice(-exports.WALL_RIDES_MAX);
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
                endedAt: row.endedAt.toISOString(),
            };
        }),
    };
}
