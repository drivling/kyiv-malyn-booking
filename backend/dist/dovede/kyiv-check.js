"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kptPointId = exports.KPT_POINT_RE = void 0;
exports.kptPoint = kptPoint;
exports.kyivCheckPairs = kyivCheckPairs;
/**
 * «Доведе» · «Звірити свій розклад з Google» для Києва (Docs/dovede-learning-roadmap.md, крок 8в-2): пари контрольних
 * точок «Київпастрансу» замість зупинок датасету. Точка — id `kpt-<route_id>-<напрямок>-<номер точки>` з координатами
 * з `KYIV_KPT` (Google питаємо координатами, не назвою: назви в архіві скорочені). Чисті функції.
 */
const korosten_osm_1 = require("../korosten-osm");
const city_check_1 = require("./city-check");
const kyiv_kpt_data_1 = require("./kyiv-kpt-data");
/** `kpt-3_6-0-2`: маршрут 3_6, напрямок 0, третя точка основного набору (`/0`) */
exports.KPT_POINT_RE = /^kpt-(\d+_[0-9a-zа-яіїєґ]+)-(\d+)-(\d+)$/i;
const kptPointId = (dir, i) => {
    const [routeId, direction] = dir.id.split('/');
    return `kpt-${routeId}-${direction}-${i}`;
};
exports.kptPointId = kptPointId;
/** Точка за id: назва й координати; null — такої точки в архіві нема */
function kptPoint(id, data = kyiv_kpt_data_1.KYIV_KPT) {
    const m = exports.KPT_POINT_RE.exec(id.trim());
    if (!m)
        return null;
    const dir = data.dirs.find((d) => d.id === `${m[1]}/${m[2]}/0`);
    const p = dir?.points[Number(m[3])];
    return p ? { name: p[0], lat: p[1], lng: p[2] } : null;
}
/** Година, біля якої питаємо: рейс у будні найближчий до 10:00 (як у Коростеня), інакше вихідні — субота */
const TARGET_MIN = 10 * 60;
/** Хвилини між точками i → j за рейсами цієї години (найближча година, що є в розкладі) */
function ownMinutes(dir, i, j, hour) {
    const hours = Object.keys(dir.run).map(Number);
    if (!hours.length)
        return null;
    const h = hours.reduce((a, b) => (Math.abs(b - hour) < Math.abs(a - hour) ? b : a));
    const run = dir.run[String(h)];
    return run[i] != null && run[j] != null ? Math.max(1, Math.round(run[j] - run[i])) : null;
}
/**
 * Пари для звірки: кожен основний напрямок КПТ — перша → остання, перша → середня, середня → остання точка (точок ≥ 3),
 * кінці ближче за 400 м пропускаємо. Година — рейс у будні біля 10:00 (від першої точки + хвилини до точки посадки)
 */
function kyivCheckPairs(data = kyiv_kpt_data_1.KYIV_KPT) {
    const out = [];
    for (const dir of data.dirs) {
        if (!dir.id.endsWith('/0') || dir.points.length < 2)
            continue;
        const weekday = dir.wd.length > 0;
        const deps = weekday ? dir.wd : dir.we;
        if (!deps.length)
            continue;
        const start = deps.reduce((a, b) => (Math.abs(b - TARGET_MIN) < Math.abs(a - TARGET_MIN) ? b : a));
        const last = dir.points.length - 1;
        const mid = Math.floor(last / 2);
        const spans = dir.points.length >= 3 ? [[0, last], [0, mid], [mid, last]] : [[0, last]];
        for (const [i, j] of spans) {
            if (i === j)
                continue;
            const a = dir.points[i];
            const b = dir.points[j];
            if ((0, korosten_osm_1.distanceM)({ lat: a[1], lng: a[2] }, { lat: b[1], lng: b[2] }) < city_check_1.CHECK_MIN_M)
                continue;
            const hour = Math.min(23, Math.floor(start / 60));
            const atFrom = start + (ownMinutes(dir, 0, i, hour) ?? 0);
            const ownMin = ownMinutes(dir, i, j, Math.floor(atFrom / 60));
            if (ownMin == null)
                continue;
            out.push({
                from: (0, exports.kptPointId)(dir, i),
                to: (0, exports.kptPointId)(dir, j),
                fromName: a[0],
                toName: b[0],
                lines: [{ routeNo: dir.no, ownMin }],
                dayType: weekday ? 'weekday' : 'saturday',
                hour: Math.min(23, Math.floor(atFrom / 60) % 24),
            });
        }
    }
    return out;
}
