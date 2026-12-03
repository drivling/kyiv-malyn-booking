/**
 * «Доведе» · узагальнення вивченого (Docs/dovede-learning-roadmap.md, крок 9). Зі збережених відповідей Google
 * складаємо граф ліній міста: ділянка = вид + номер лінії + напрямок (кінцева) + зупинка посадки → зупинка висадки, з
 * хвилинами, інтервалом і числом зупинок. Ділянку беремо, лише коли її підтвердили щонайменше дві різні відповіді
 * (різні пари «звідки → куди»). Дві підтверджені ділянки однієї лінії й напрямку, що сходяться на зупинці, дають
 * довшу (A → X і X → B = A → B), до трьох ділянок.
 *
 * Нова пара A → B: «половинки» збережених доріг (`halvesOf`, як у 8б-2) — з якої зупинки сідають біля A і на якій
 * виходять біля B — плюс ділянка графа між ними. Точного часу відправлення не називаємо: очікування — пів інтервалу
 * (невідомий — 5 хв). Чиста частина; читання з бази — у `city-route.ts`.
 */
import type { CityStep } from './city-route';
import { normLineNo } from './kyiv-own-lines';
import type { TripHalf } from './kyiv-own-trip';

/** Скільки різних відповідей мають підтвердити ділянку */
export const LEARNED_MIN_CONFIRM = 2;
/** Іти до зупинки чи від неї довше — це вже не «біля місця» */
export const LEARNED_MAX_WALK_MIN = 15;
/** Скільки ділянок можна з'єднати в одну поїздку */
const MAX_CHAIN = 3;
/** Очікування, коли інтервалу не знаємо */
const DEFAULT_WAIT_MIN = 5;

export interface LearnedRow {
  fromKey: string;
  toKey: string;
  steps: unknown;
  fetchedAt: Date;
}

export interface LearnedSegment {
  mode: string;
  line: string;
  headsign: string;
  from: string;
  to: string;
  /** медіана хвилин поїздки */
  minutes: number;
  headwayMin: number | null;
  stops: number | null;
  color?: string;
  agency?: string;
  /** скільки різних пар «звідки → куди» її показали */
  confirmed: number;
  /** найстаріша з відповідей, що її підтвердили (ISO) — «перевірено N днів тому» */
  fetchedAt: string;
}

export interface LearnedGraph {
  /** усі ділянки (і непідтверджені — для звіту) */
  segments: number;
  /** підтверджені ≥ LEARNED_MIN_CONFIRM */
  confirmed: number;
  /** лінія|напрямок → зупинка посадки → ділянки звідти (лише підтверджені) */
  byLine: Map<string, Map<string, LearnedSegment[]>>;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const lineKey = (mode: string, line: string, headsign: string) => `${mode.toUpperCase()}|${normLineNo(line)}|${headsign.trim().toLowerCase()}`;

/** Граф ділянок зі збережених відповідей міста */
export function buildLearnedGraph(rows: LearnedRow[]): LearnedGraph {
  interface Acc {
    seg: Omit<LearnedSegment, 'minutes' | 'headwayMin' | 'stops' | 'confirmed' | 'fetchedAt'>;
    minutes: number[];
    headways: number[];
    stops: number[];
    pairs: Set<string>;
    oldest: Date;
  }
  const acc = new Map<string, Acc>();
  for (const r of rows) {
    const steps = Array.isArray(r.steps) ? (r.steps as CityStep[]) : [];
    for (const s of steps) {
      if (s?.kind !== 'transit' || !s.line || !s.fromStop || !s.toStop || !(s.minutes > 0)) continue;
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
      if (s.headwayMin) a.headways.push(s.headwayMin);
      if (s.stops) a.stops.push(s.stops);
      a.pairs.add(`${r.fromKey}|${r.toKey}`);
      if (r.fetchedAt < a.oldest) a.oldest = r.fetchedAt;
    }
  }
  const byLine: LearnedGraph['byLine'] = new Map();
  let confirmed = 0;
  for (const a of acc.values()) {
    if (a.pairs.size < LEARNED_MIN_CONFIRM) continue;
    confirmed++;
    const seg: LearnedSegment = {
      ...a.seg,
      minutes: Math.round(median(a.minutes)),
      headwayMin: a.headways.length ? Math.round(median(a.headways)) : null,
      stops: a.stops.length ? Math.round(median(a.stops)) : null,
      confirmed: a.pairs.size,
      fetchedAt: a.oldest.toISOString(),
    };
    const lk = lineKey(seg.mode, seg.line, seg.headsign);
    const from = byLine.get(lk) ?? new Map<string, LearnedSegment[]>();
    from.set(seg.from, [...(from.get(seg.from) ?? []), seg]);
    byLine.set(lk, from);
  }
  return { segments: acc.size, confirmed, byLine };
}

interface Ride {
  first: LearnedSegment;
  from: string;
  to: string;
  minutes: number;
  headwayMin: number | null;
  stops: number | null;
  fetchedAt: string;
}

/** Усі поїздки однією лінією від зупинки (до MAX_CHAIN ділянок підряд, без повернень) */
function ridesFrom(graph: LearnedGraph, stop: string): Ride[] {
  const out: Ride[] = [];
  for (const from of graph.byLine.values()) {
    const walk = (at: string, path: LearnedSegment[]) => {
      for (const seg of from.get(at) ?? []) {
        if (path.some((p) => p.from === seg.to) || seg.to === stop) continue;
        const next = [...path, seg];
        const hw = next.map((s) => s.headwayMin).filter((x): x is number => x != null);
        const st = next.map((s) => s.stops);
        out.push({
          first: next[0],
          from: stop,
          to: seg.to,
          minutes: next.reduce((n, s) => n + s.minutes, 0),
          headwayMin: hw.length ? Math.max(...hw) : null,
          stops: st.every((x) => x != null) ? st.reduce((n, x) => n + (x as number), 0) : null,
          fetchedAt: next.map((s) => s.fetchedAt).sort()[0],
        });
        if (next.length < MAX_CHAIN) walk(seg.to, next);
      }
    };
    walk(stop, []);
  }
  return out;
}

export interface LearnedTrip {
  steps: CityStep[];
  minutes: number;
  fetchedAt: string;
}

/** Найшвидша поїздка однією вивченою лінією між зупинкою біля A і зупинкою біля B; null — граф не знає */
export function learnedTrip(graph: LearnedGraph, q: { starts: TripHalf[]; ends: TripHalf[] }): LearnedTrip | null {
  const starts = q.starts.filter((h) => h.walkMin <= LEARNED_MAX_WALK_MIN);
  const ends = new Map(q.ends.filter((h) => h.walkMin <= LEARNED_MAX_WALK_MIN).map((h) => [h.stop.trim(), h]));
  if (!starts.length || !ends.size || !graph.confirmed) return null;
  let best: (LearnedTrip & { total: number }) | null = null;
  for (const a of starts) {
    for (const r of ridesFrom(graph, a.stop.trim())) {
      const b = ends.get(r.to);
      if (!b) continue;
      const wait = r.headwayMin ? Math.round(r.headwayMin / 2) : DEFAULT_WAIT_MIN;
      const walkA = Math.round(a.walkMin);
      const walkB = Math.round(b.walkMin);
      const total = walkA + wait + r.minutes + walkB;
      if (best && best.total <= total) continue;
      const steps: CityStep[] = [];
      if (walkA >= 1) steps.push({ kind: 'walk', minutes: walkA, meters: Math.round((a.walkM || walkA * 75) / 10) * 10 });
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
      if (walkB >= 1) steps.push({ kind: 'walk', minutes: walkB, meters: Math.round((b.walkM || walkB * 75) / 10) * 10 });
      const oldest = [r.fetchedAt, a.fetchedAt, b.fetchedAt].sort()[0];
      best = { total, minutes: total, steps, fetchedAt: oldest };
    }
  }
  return best ? { steps: best.steps, minutes: best.minutes, fetchedAt: best.fetchedAt } : null;
}
