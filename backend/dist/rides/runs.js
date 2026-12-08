"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rideRunObservations = rideRunObservations;
function rideRunObservations(routeId, summary) {
    const out = [];
    for (const leg of summary.legs) {
        if (leg.variantId)
            continue;
        const seen = leg.passes.filter((p) => p.chain === leg.chain && !p.interpolated && (p.counted || p.boarding));
        for (let i = 1; i < seen.length; i++) {
            const a = seen[i - 1];
            const b = seen[i];
            if (!b.counted)
                continue;
            const sec = a.departedAt !== null && b.departedAt !== null
                ? (b.departedAt - a.departedAt) / 1000
                : a.arrivedAt !== null && b.arrivedAt !== null
                    ? (b.arrivedAt - a.arrivedAt) / 1000
                    : a.departedAt !== null && b.arrivedAt !== null
                        ? (b.arrivedAt - a.departedAt) / 1000
                        : null;
            if (sec === null || !(sec > 0))
                continue;
            out.push({ routeId, direction: leg.direction, fromStopId: a.stopId, toStopId: b.stopId, sec: Math.round(sec) });
        }
    }
    return out;
}
