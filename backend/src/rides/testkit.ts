/**
 * Лише для тестів `rides/` (у збірку не потрапляє — див. `exclude` у tsconfig.json): датасет маршрутів №9 і №11
 * Малина й генератор синтетичного треку пасажира вздовж справжніх ліній.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TransportDataset } from '../local-transport';
import { kyivLocalToUtc } from '../kyiv-time';
import { fromXY, type ChainLine } from '../transport-gps-times';
import { DEFAULT_RIDES_CONFIG } from './config';
import { buildRidePlan, chainStops, findPlanTrip, planLines, tripTimeAtStop, type RidePlan } from './plan';
import { computeRide, type RawFix, type RideSummary } from './session';
import type { RideFix } from './track';

let cached: TransportDataset | null = null;

/** Маршрути №9 і №11 з GET /transport/dataset (ревізія 2026-12-06) */
export function malynDataset(): TransportDataset {
  if (!cached) cached = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'rides-malyn-9-11.json'), 'utf8')) as TransportDataset;
  return cached;
}

/** «2026-12-08 08:05» або «2026-12-08 08:05:30» за Києвом → UTC мс */
export function kyiv(value: string): number {
  const at = kyivLocalToUtc(value.length === 16 ? `${value}:00` : value);
  if (!at) throw new Error(`bad Kyiv time: ${value}`);
  return at.getTime();
}

export function planOf(routeId: string, at: string, pickedTripId?: string): RidePlan {
  const plan = buildRidePlan(malynDataset(), { routeId, at: kyiv(at), pickedTripId });
  if (!plan) throw new Error(`no plan for route ${routeId}`);
  return plan;
}

export function chainIndex(plan: RidePlan, key: string): number {
  const i = plan.chains.findIndex((c) => c.key === key);
  if (i < 0) throw new Error(`no chain ${key}`);
  return i;
}

export function stopS(plan: RidePlan, chainKey: string, stopId: string): number {
  const stop = chainStops(plan, chainIndex(plan, chainKey)).find((s) => s.stopId === stopId);
  if (!stop) throw new Error(`stop ${stopId} is not on chain ${chainKey}`);
  return stop.s;
}

/** Час рейсу за розкладом на зупинці, UTC мс */
export function scheduledAt(plan: RidePlan, tripId: string, stopId: string, serviceDate?: string): number {
  const trip = serviceDate ? findPlanTrip(plan, tripId, serviceDate) : plan.trips.filter((t) => t.tripId === tripId).pop();
  const at = trip ? tripTimeAtStop(plan, trip, stopId) : null;
  if (at === null) throw new Error(`trip ${tripId} does not serve ${stopId}`);
  return at;
}

/** Точка лінії на відстані `s` від її початку (тести трекерів теж) */
export function pointAt(line: ChainLine, s: number): { lat: number; lng: number } {
  const total = line.at[line.at.length - 1];
  const x = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < line.at.length - 1 && line.at[i] < x) i++;
  const a = line.at[i - 1];
  const b = line.at[i];
  const t = b > a ? (x - a) / (b - a) : 0;
  return fromXY([line.xy[i - 1][0] + t * (line.xy[i][0] - line.xy[i - 1][0]), line.xy[i - 1][1] + t * (line.xy[i][1] - line.xy[i - 1][1])], line.lat0);
}

/** Детермінований генератор (mulberry32) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const M_PER_DEG = 111_320;

export interface SimOptions {
  /** мить першої точки, UTC мс */
  start: number;
  seed?: number;
  /** шум GPS, м (одне стандартне відхилення за кожною віссю) */
  noiseM?: number;
  /** точка раз на стільки секунд */
  everySec?: number;
}

/**
 * Рух людини: ключові кадри (час, місце) вздовж ліній плану або навпростець. `fixes()` знімає з нього точки GPS
 * із шумом; `drop()` викидає проміжок (розрив звʼязку з GPS).
 */
export class RideSim {
  private frames: Array<{ t: number; lat: number; lng: number }> = [];
  private dropped: Array<[number, number]> = [];
  private chain = 0;
  private s = 0;
  /** поточний час руху, UTC мс */
  t: number;

  constructor(private plan: RidePlan, private opts: SimOptions) {
    this.t = opts.start;
  }

  private get line(): ChainLine {
    return planLines(this.plan)[this.chain];
  }

  private push(lat: number, lng: number): void {
    this.frames.push({ t: this.t, lat, lng });
  }

  private here(): { lat: number; lng: number } {
    const last = this.frames[this.frames.length - 1];
    return last ? { lat: last.lat, lng: last.lng } : pointAt(this.line, this.s);
  }

  /** Стати на зупинку ланцюжка (або в місце `s` його лінії) */
  at(chainKey: string, where: string | number): this {
    this.chain = chainIndex(this.plan, chainKey);
    this.s = typeof where === 'number' ? where : stopS(this.plan, chainKey, where);
    const p = pointAt(this.line, this.s);
    this.push(p.lat, p.lng);
    return this;
  }

  /** Перейти на інший ланцюжок у тому самому місці (кінцева) */
  onto(chainKey: string, where: string | number = 0): this {
    this.chain = chainIndex(this.plan, chainKey);
    this.s = typeof where === 'number' ? where : stopS(this.plan, chainKey, where);
    return this;
  }

  /** Стояти на місці */
  wait(sec: number): this {
    const p = this.here();
    this.t += sec * 1000;
    this.push(p.lat, p.lng);
    return this;
  }

  private moveTo(target: number, kmh: number): void {
    const line = this.line;
    const v = kmh / 3.6;
    const vertices = line.at.filter((x) => x > this.s && x < target);
    for (const x of [...vertices, target]) {
      this.t += ((x - this.s) / v) * 1000;
      this.s = x;
      const p = pointAt(line, x);
      this.push(p.lat, p.lng);
    }
  }

  /**
   * Їхати лінією поточного ланцюжка до зупинки (або місця `s`), зупиняючись на кожній проміжній зупинці на `dwell`
   * секунд; на цільовій — без стоянки (її додає `wait`).
   */
  ride(to: string | number, opts: { kmh?: number; dwell?: number } = {}): this {
    const kmh = opts.kmh ?? 30;
    const dwell = opts.dwell ?? 10;
    const target = typeof to === 'number' ? to : stopS(this.plan, this.plan.chains[this.chain].key, to);
    if (target < this.s) throw new Error('ride() goes only forward');
    for (const stop of chainStops(this.plan, this.chain)) {
      if (stop.s <= this.s + 1 || stop.s >= target - 1) continue;
      this.moveTo(stop.s, kmh);
      if (dwell > 0) this.wait(dwell);
    }
    this.moveTo(target, kmh);
    return this;
  }

  /** Іти лінією вперед (пішки вздовж маршруту) */
  walkAlong(meters: number, kmh = 4.7): this {
    this.moveTo(Math.min(this.line.at[this.line.at.length - 1], this.s + meters), kmh);
    return this;
  }

  /** Піти навпростець у бік `bearingDeg` (0 — північ, 90 — схід) */
  walkAway(meters: number, bearingDeg: number, kmh = 4.7): this {
    const from = this.here();
    const rad = (bearingDeg * Math.PI) / 180;
    this.t += (meters / (kmh / 3.6)) * 1000;
    this.push(from.lat + (meters * Math.cos(rad)) / M_PER_DEG, from.lng + (meters * Math.sin(rad)) / (M_PER_DEG * Math.cos((from.lat * Math.PI) / 180)));
    return this;
  }

  /** Точок у проміжку [from, to) не буде */
  drop(from: number, to: number): this {
    this.dropped.push([from, to]);
    return this;
  }

  /** Точки GPS: раз на `everySec`, із шумом; до миті `until` (типово — до кінця руху) */
  fixes(until: number = this.t): RideFix[] {
    const every = (this.opts.everySec ?? 3) * 1000;
    const noise = this.opts.noiseM ?? 5;
    const rand = rng(this.opts.seed ?? 1);
    const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.73;
    const out: RideFix[] = [];
    let k = 0;
    for (let t = this.opts.start; t <= Math.min(until, this.t); t += every) {
      while (k < this.frames.length - 2 && this.frames[k + 1].t < t) k++;
      const a = this.frames[k];
      const b = this.frames[Math.min(k + 1, this.frames.length - 1)];
      const share = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
      const lat = a.lat + share * (b.lat - a.lat);
      const lng = a.lng + share * (b.lng - a.lng);
      const dLat = (gauss() * noise) / M_PER_DEG;
      const dLng = (gauss() * noise) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180));
      if (this.dropped.some(([from, to]) => t >= from && t < to)) continue;
      out.push({ t, lat: lat + dLat, lng: lng + dLng, accuracy: 8 });
    }
    return out;
  }
}

/**
 * Підсумок поїздки, як його пише сервер (`computeRide`): усі точки симуляції одним пакетом, отриманим одразу.
 * `endedAt` — мить «Завершити» (null — поїздка триває).
 */
export function summaryOf(plan: RidePlan, sim: RideSim, opts: { boardStopId: string | null; startedAt: number; now?: number; endedAt?: number | null }): RideSummary {
  const now = opts.now ?? sim.t + 1000;
  const rows: RawFix[] = sim.fixes().map((f) => ({ deviceAt: new Date(f.t), lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? null, sentAt: new Date(now), receivedAt: new Date(now) }));
  return computeRide(plan, rows, { boardStopId: opts.boardStopId, now, startedAt: opts.startedAt, endedAt: opts.endedAt ?? null, flushing: true, cfg: DEFAULT_RIDES_CONFIG }).summary;
}
