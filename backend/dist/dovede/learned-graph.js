"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEARNED_MAX_WALK_MIN = exports.LEARNED_MIN_CONFIRM = void 0;
exports.buildLearnedGraph = buildLearnedGraph;
exports.learnedTrip = learnedTrip;
const kyiv_own_lines_1 = require("./kyiv-own-lines");
/** Скільки різних відповідей мають підтвердити ділянку */
exports.LEARNED_MIN_CONFIRM = 2;
/** Іти до зупинки чи від неї довше — це вже не «біля місця» */
exports.LEARNED_MAX_WALK_MIN = 15;
/** Скільки ділянок можна з'єднати в одну поїздку */
const MAX_CHAIN = 3;
/** Очікування, коли інтервалу не знаємо */
const DEFAULT_WAIT_MIN = 5;
function median(xs) {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const lineKey = (mode, line, headsign) => `${mode.toUpperCase()}|${(0, kyiv_own_lines_1.normLineNo)(line)}|${headsign.trim().toLowerCase()}`;
/** Граф ділянок зі збережених відповідей міста */
function buildLearnedGraph(rows) {
    const acc = new Map();
    for (const r of rows) {
        const steps = Array.isArray(r.steps) ? r.steps : [];
        for (const s of steps) {
            if (s?.kind !== 'transit' || !s.line || !s.fromStop || !s.toStop || !(s.minutes > 0))
                continue;
            const mode = String(s.mode ?? 'BUS').toUpperCase();
            const headsign = (s.headsign ?? '').trim();
            const key = `${lineKey(mode, s.line, headsign)}|${s.fromStop.trim()}|${s.toStop.trim()}`;
            let a = acc.get(key);
            if (!a) {
                a = {
                    seg: { mode, line: s.line.trim(), headsign, from: s.fromStop.trim(), to: s.toStop.trim(), ...(s.color ? { color: s.color } : {}), ...(s.agency ? { agency: s.agency } : {}) },
                    minutes: [],
                    headways: [],
                    stops: [],
                    pairs: new Set(),
                    oldest: r.fetchedAt,
                };
                acc.set(key, a);
            }
            a.minutes.push(s.minutes);
            if (s.headwayMin)
                a.headways.push(s.headwayMin);
            if (s.stops)
                a.stops.push(s.stops);
            a.pairs.add(`${r.fromKey}|${r.toKey}`);
            if (r.fetchedAt < a.oldest)
                a.oldest = r.fetchedAt;
        }
    }
    const byLine = new Map();
    let confirmed = 0;
    for (const a of acc.values()) {
        if (a.pairs.size < exports.LEARNED_MIN_CONFIRM)
            continue;
        confirmed++;
        const seg = {
            ...a.seg,
            minutes: Math.round(median(a.minutes)),
            headwayMin: a.headways.length ? Math.round(median(a.headways)) : null,
            stops: a.stops.length ? Math.round(median(a.stops)) : null,
            confirmed: a.pairs.size,
            fetchedAt: a.oldest.toISOString(),
        };
        const lk = lineKey(seg.mode, seg.line, seg.headsign);
        const from = byLine.get(lk) ?? new Map();
        from.set(seg.from, [...(from.get(seg.from) ?? []), seg]);
        byLine.set(lk, from);
    }
    return { segments: acc.size, confirmed, byLine };
}
/** Усі поїздки однією лінією від зупинки (до MAX_CHAIN ділянок підряд, без повернень) */
function ridesFrom(graph, stop) {
    const out = [];
    for (const from of graph.byLine.values()) {
        const walk = (at, path) => {
            for (const seg of from.get(at) ?? []) {
                if (path.some((p) => p.from === seg.to) || seg.to === stop)
                    continue;
                const next = [...path, seg];
                const hw = next.map((s) => s.headwayMin).filter((x) => x != null);
                const st = next.map((s) => s.stops);
                out.push({
                    first: next[0],
                    from: stop,
                    to: seg.to,
                    minutes: next.reduce((n, s) => n + s.minutes, 0),
                    headwayMin: hw.length ? Math.max(...hw) : null,
                    stops: st.every((x) => x != null) ? st.reduce((n, x) => n + x, 0) : null,
                    fetchedAt: next.map((s) => s.fetchedAt).sort()[0],
                });
                if (next.length < MAX_CHAIN)
                    walk(seg.to, next);
            }
        };
        walk(stop, []);
    }
    return out;
}
/** Найшвидша поїздка однією вивченою лінією між зупинкою біля A і зупинкою біля B; null — граф не знає */
function learnedTrip(graph, q) {
    const starts = q.starts.filter((h) => h.walkMin <= exports.LEARNED_MAX_WALK_MIN);
    const ends = new Map(q.ends.filter((h) => h.walkMin <= exports.LEARNED_MAX_WALK_MIN).map((h) => [h.stop.trim(), h]));
    if (!starts.length || !ends.size || !graph.confirmed)
        return null;
    let best = null;
    for (const a of starts) {
        for (const r of ridesFrom(graph, a.stop.trim())) {
            const b = ends.get(r.to);
            if (!b)
                continue;
            const wait = r.headwayMin ? Math.round(r.headwayMin / 2) : DEFAULT_WAIT_MIN;
            const walkA = Math.round(a.walkMin);
            const walkB = Math.round(b.walkMin);
            const total = walkA + wait + r.minutes + walkB;
            if (best && best.total <= total)
                continue;
            const steps = [];
            if (walkA >= 1)
                steps.push({ kind: 'walk', minutes: walkA, meters: Math.round((a.walkM || walkA * 75) / 10) * 10 });
            steps.push({
                kind: 'transit',
                minutes: r.minutes,
                mode: r.first.mode,
                line: r.first.line,
                ...(r.first.headsign ? { headsign: r.first.headsign } : {}),
                ...(r.first.color ? { color: r.first.color } : {}),
                ...(r.first.agency ? { agency: r.first.agency } : {}),
                fromStop: a.stop,
                toStop: b.stop,
                ...(r.stops ? { stops: r.stops } : {}),
                ...(r.headwayMin ? { headwayMin: r.headwayMin } : {}),
            });
            if (walkB >= 1)
                steps.push({ kind: 'walk', minutes: walkB, meters: Math.round((b.walkM || walkB * 75) / 10) * 10 });
            const oldest = [r.fetchedAt, a.fetchedAt, b.fetchedAt].sort()[0];
            best = { total, minutes: total, steps, fetchedAt: oldest };
        }
    }
    return best ? { steps: best.steps, minutes: best.minutes, fetchedAt: best.fetchedAt } : null;
}
