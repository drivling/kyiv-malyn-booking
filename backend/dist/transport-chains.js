"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.chainLinesForRoute = chainLinesForRoute;
const gtfs_stop_times_1 = require("./gtfs-stop-times");
const transport_segments_1 = require("./transport-segments");
/**
 * Усі ланцюжки одного маршруту: спершу «туди» й «назад», далі варіанти в порядку датасету. Точка без координат
 * (немає в `stops`) пропускається; ланцюжок, у якому лишилося менше двох точок, — теж.
 * @param routeStops рядки лише цього маршруту
 */
function chainLinesForRoute(routeStops, variants, stops) {
    const list = variants ?? [];
    const out = [];
    for (const chain of (0, transport_segments_1.segmentChains)(routeStops, list)) {
        const variant = chain.variant ? list.find((v) => `variant ${v.id}` === chain.label) : undefined;
        if (chain.variant && !variant)
            continue;
        const points = [];
        chain.ids.forEach((id, i) => {
            const stop = stops.get(id);
            if (stop)
                points.push({ id, lat: stop.lat, lng: stop.lng, technical: chain.technical[i] });
        });
        if (points.length < 2)
            continue;
        out.push({
            key: variant ? variant.id : chain.label,
            direction: variant ? (0, gtfs_stop_times_1.tripDirection)(variant.directionId) : chain.label,
            variantId: variant ? variant.id : null,
            points,
        });
    }
    return out;
}
