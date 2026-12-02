"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kyivHour = exports.MIN_SAMPLES = void 0;
exports.buildKptGpsReport = buildKptGpsReport;
exports.buildKptGpsRuns = buildKptGpsRuns;
exports.withGpsRuns = withGpsRuns;
const kyiv_kpt_data_1 = require("./kyiv-kpt-data");
exports.MIN_SAMPLES = 5;
const KYIV_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' });
const kyivHour = (d) => Number(KYIV_HOUR.format(d));
exports.kyivHour = kyivHour;
function median(xs) {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Наші хвилини між сусідніми точками i → i+1 о цій годині (найближча година, що є в розкладі) */
function ourSpan(dir, i, hour) {
    const hours = Object.keys(dir.run).map(Number);
    if (!hours.length)
        return null;
    const h = hours.reduce((a, b) => (Math.abs(b - hour) < Math.abs(a - hour) ? b : a));
    const run = dir.run[String(h)];
    return run[i + 1] != null && run[i] != null ? run[i + 1] - run[i] : null;
}
const round1 = (x) => Math.round(x * 10) / 10;
/** Сусідні візити однієї машини між сусідніми точками основного напрямку: хвилини за GPS і за розкладом, за годиною виїзду */
function collectSamples(passes, data) {
    const dirsByRoute = new Map();
    for (const d of data.dirs) {
        if (!d.id.endsWith('/0'))
            continue;
        const r = d.id.split('/')[0];
        dirsByRoute.set(r, [...(dirsByRoute.get(r) ?? []), d]);
    }
    const sorted = [...passes].sort((a, b) => (a.vehicleId === b.vehicleId ? a.firstAt.getTime() - b.firstAt.getTime() : a.vehicleId < b.vehicleId ? -1 : 1));
    const samples = new Map();
    for (let k = 0; k + 1 < sorted.length; k++) {
        const a = sorted[k];
        const b = sorted[k + 1];
        if (a.vehicleId !== b.vehicleId || a.routeId !== b.routeId || a.point === b.point)
            continue;
        const minutes = (b.firstAt.getTime() - a.lastAt.getTime()) / 60000;
        if (!(minutes > 0))
            continue;
        const hour = (0, exports.kyivHour)(a.lastAt);
        for (const dir of dirsByRoute.get(a.routeId) ?? []) {
            const i = dir.points.findIndex((p, j) => p[0] === a.point && dir.points[j + 1]?.[0] === b.point);
            if (i < 0)
                continue;
            const ours = ourSpan(dir, i, hour);
            // правдоподібно: не втричі швидше й не набагато довше за розклад (інакше — обідня перерва, депо, обрив стрічки)
            if (ours == null || ours <= 0 || minutes < ours * 0.3 || minutes > ours * 3 + 10)
                continue;
            const key = `${dir.id}|${i}`;
            const s = samples.get(key) ?? { gps: [], ours: [], hours: [] };
            s.gps.push(minutes);
            s.ours.push(ours);
            s.hours.push(hour);
            samples.set(key, s);
        }
    }
    return samples;
}
function buildKptGpsReport(passes, data = kyiv_kpt_data_1.KYIV_KPT) {
    const dirsByRoute = new Map();
    for (const d of data.dirs) {
        if (!d.id.endsWith('/0'))
            continue;
        const r = d.id.split('/')[0];
        dirsByRoute.set(r, [...(dirsByRoute.get(r) ?? []), d]);
    }
    const samples = collectSamples(passes, data);
    const routes = new Map();
    let measured = 0;
    let differs = 0;
    for (const [key, s] of samples) {
        if (s.gps.length < exports.MIN_SAMPLES)
            continue;
        const [dirId, iRaw] = key.split('|');
        const dir = data.dirs.find((d) => d.id === dirId);
        const i = Number(iRaw);
        const gpsMin = round1(median(s.gps));
        const ourMin = round1(median(s.ours));
        const diff = Math.abs(gpsMin - ourMin);
        const span = { dirId, from: dir.points[i][0], to: dir.points[i + 1][0], samples: s.gps.length, gpsMin, ourMin, differs: diff > 2 && diff > ourMin * 0.2 };
        measured++;
        if (span.differs)
            differs++;
        const routeId = dirId.split('/')[0];
        const route = routes.get(routeId) ?? { routeId, mode: dir.mode, no: dir.no, name: dir.name, spans: [] };
        route.spans.push(span);
        routes.set(routeId, route);
    }
    const list = [...routes.values()];
    for (const r of list)
        r.spans.sort((a, b) => Math.abs(b.gpsMin - b.ourMin) - Math.abs(a.gpsMin - a.ourMin));
    list.sort((a, b) => b.spans.filter((s) => s.differs).length - a.spans.filter((s) => s.differs).length || a.no.localeCompare(b.no, 'uk', { numeric: true }));
    return { passes: passes.length, vehicles: new Set(passes.map((p) => p.vehicleId)).size, measured, differs, routes: list };
}
function buildKptGpsRuns(passes, data = kyiv_kpt_data_1.KYIV_KPT) {
    var _a;
    const byDir = {};
    let hops = 0;
    for (const [key, s] of collectSamples(passes, data)) {
        const [dirId, iRaw] = key.split('|');
        const i = Number(iRaw);
        const dir = data.dirs.find((d) => d.id === dirId);
        const byHour = new Map();
        s.hours.forEach((h, k) => byHour.set(h, [...(byHour.get(h) ?? []), s.gps[k]]));
        for (const [h, xs] of byHour) {
            if (xs.length < exports.MIN_SAMPLES)
                continue;
            const hoursOf = (byDir[dirId] ?? (byDir[dirId] = {}));
            const row = (hoursOf[_a = String(h)] ?? (hoursOf[_a] = Array.from({ length: dir.points.length - 1 }, () => null)));
            row[i] = round1(median(xs));
            hops++;
        }
    }
    return { hops, dirs: Object.keys(byDir).length, byDir };
}
/** Хвилини GPS відрізка о цій годині: сама година, інакше сусідня (± 1) */
function gpsHop(hours, h, i) {
    if (!hours)
        return null;
    for (const at of [h, h - 1, h + 1]) {
        const v = hours[String(((at % 24) + 24) % 24)]?.[i];
        if (v != null)
            return v;
    }
    return null;
}
/**
 * Дані КПТ, де хвилини між точками — за GPS там, де їх виміряно, а решта — за розкладом. Години та відправлення
 * лишаються з розкладу; змінюється лише `run` основних напрямків. Чиста функція
 */
function withGpsRuns(data, gps) {
    if (!gps.hops)
        return data;
    return {
        ...data,
        dirs: data.dirs.map((dir) => {
            const hours = gps.byDir[dir.id];
            if (!hours)
                return dir;
            const run = {};
            for (const [hRaw, offsets] of Object.entries(dir.run)) {
                const h = Number(hRaw);
                const out = [0];
                for (let i = 0; i + 1 < offsets.length; i++) {
                    const hop = gpsHop(hours, h, i) ?? offsets[i + 1] - offsets[i];
                    out.push(Math.round((out[i] + hop) * 10) / 10);
                }
                run[hRaw] = out;
            }
            return { ...dir, run };
        }),
    };
}
