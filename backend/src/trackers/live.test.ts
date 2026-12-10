import { describe, expect, it } from 'vitest';
import { kyiv, malynDataset, planOf, pointAt } from '../rides/testkit';
import { buildRidePlan, findPlanTrip, planLines, tripTimeAt, tripTimeAtStop, type PlanTrip, type RidePlan } from '../rides/plan';
import { trackerAccuracy } from './accuracy';
import { boardDelaySec, DEFAULT_TRACKER, fadedDelaySec, routeResolver, trackerNow, trackersLive, withoutRepeats, type TrackerPoint } from './live';
import { plansAt } from './store';

const DATE = '2026-12-08';
const routeIdOf = routeResolver(malynDataset().routes);

function trip(plan: RidePlan, tripId: string): PlanTrip {
  const t = findPlanTrip(plan, tripId, DATE);
  if (!t) throw new Error(`no trip ${tripId}`);
  return t;
}

/** Місце автобуса рейсу `t` у мить `at`, якщо він їде з запізненням `delaySec`: до відправлення — на кінцевій, після — в кінці */
function sAt(plan: RidePlan, t: PlanTrip, at: number, delaySec: number): number {
  const line = planLines(plan)[t.chain].at;
  let lo = line[t.from];
  let hi = line[t.to];
  const want = at - delaySec * 1000;
  if (want <= tripTimeAt(plan, t, lo)) return lo;
  if (want >= tripTimeAt(plan, t, hi)) return hi;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (tripTimeAt(plan, t, mid) < want) lo = mid;
    else hi = mid;
  }
  return lo;
}

const ms = (v: string | number) => (typeof v === 'number' ? v : kyiv(v));

/** Точки трекера раз на `stepSec` від `from` до `to` (київський час або UTC мс) для автобуса рейсу з запізненням */
function track(plan: RidePlan, tripId: string, opts: { vehicleId?: string; routeNo?: string; delaySec: number; from: string | number; to: string | number; stepSec?: number }): TrackerPoint[] {
  const t = trip(plan, tripId);
  const line = planLines(plan)[t.chain];
  const out: TrackerPoint[] = [];
  for (let at = ms(opts.from); at <= ms(opts.to); at += (opts.stepSec ?? 300) * 1000) {
    const p = pointAt(line, sAt(plan, t, at, opts.delaySec));
    out.push({ vehicleId: opts.vehicleId ?? 'bus-1', routeNo: opts.routeNo ?? '11', at, lat: p.lat, lng: p.lng });
  }
  return out;
}

/** Те саме, але з миті `standFrom` автобус стоїть на місці (затор, зупинка, кінцева) */
function trackThenStand(plan: RidePlan, tripId: string, opts: { delaySec: number; from: string | number; standFrom: string | number; to: string | number }): TrackerPoint[] {
  const t = trip(plan, tripId);
  const line = planLines(plan)[t.chain];
  const out: TrackerPoint[] = [];
  for (let at = ms(opts.from); at <= ms(opts.to); at += 300_000) {
    const p = pointAt(line, sAt(plan, t, Math.min(at, ms(opts.standFrom)), opts.delaySec));
    out.push({ vehicleId: 'bus-1', routeNo: '11', at, lat: p.lat, lng: p.lng });
  }
  return out;
}

const live = (points: TrackerPoint[], now: string | number) => {
  const at = ms(now);
  return trackersLive({ plans: plansAt(malynDataset(), at), routeIdOf, points, now: at });
};

describe('trackers/live — автобус із трекером через розрахунок «Маячка»', () => {
  const plan = planOf('11', `${DATE} 09:00`);

  it('рейс за розкладом із запізненням: привʼязка, зсув, остання зупинка, свіжість', () => {
    // 11-09 «туди» о 09:20, автобус на 4 хв пізніше; трекер — раз на 5 хв, на кінцевій стоїть із 09:10
    const points = track(plan, '11-09', { delaySec: 240, from: `${DATE} 09:10`, to: `${DATE} 09:40` });
    const view = live(points, `${DATE} 09:42`);
    expect(view.vehicles).toHaveLength(1);
    const v = view.vehicles[0];
    expect(v).toMatchObject({ state: 'trip', routeId: '11', chainKey: 'there', tripId: '11-09', serviceDate: DATE, tripDeparture: '09:20', freshness: 'live' });
    expect(Math.abs((v.delaySec ?? 0) - 240)).toBeLessThanOrEqual(30);
    expect(view.trips).toHaveLength(1);
    const t = view.trips[0];
    expect(t).toMatchObject({ tripId: '11-09', routeId: '11', source: 'vehicle', freshness: 'live' });
    // остання зупинка позаду автобуса, мить проїзду — між двома точками, близько розкладу + 4 хв
    const sched = tripTimeAt(plan, trip(plan, '11-09'), 0);
    expect(new Date(t.lastStopAt).getTime()).toBeGreaterThan(sched);
    expect(new Date(t.lastStopAt).getTime()).toBeLessThanOrEqual(kyiv(`${DATE} 09:40`));
    // згасання вперед: час рейсу за розкладом у місці виміру (остання точка руху 09:40 − 4 хв запізнення) і стала
    expect(t.fadeSec).toBe(DEFAULT_TRACKER.fadeSec);
    const [h, m] = t.fadeFrom.split(':').map(Number);
    expect(Math.abs(h * 60 + m - (9 * 60 + 36))).toBeLessThanOrEqual(1);
    // пройдені зупинки: за порядком, остання — та сама, що `lastStop`, кожна близько розкладу + 4 хв
    expect(t.passed.length).toBeGreaterThan(2);
    expect(t.passed[t.passed.length - 1]).toEqual({ stopId: t.lastStopId, at: t.lastStopAt });
    const times = t.passed.map((p) => new Date(p.at).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const p of t.passed) {
      const at = tripTimeAtStop(plan, trip(plan, '11-09'), p.stopId)!;
      expect(Math.abs(new Date(p.at).getTime() - at - 240_000)).toBeLessThanOrEqual(120_000);
    }
  });

  it('номер маршруту з фіду — за номером для показу («11/1») так само, як за id', () => {
    const points = track(plan, '11-09', { delaySec: 120, routeNo: '11/1', from: `${DATE} 09:15`, to: `${DATE} 09:35` });
    expect(live(points, `${DATE} 09:36`).vehicles[0]).toMatchObject({ state: 'trip', routeId: '11', tripId: '11-09' });
  });

  it('свіжість: до 7 хв — наживо, до 15 — «N хв тому», далі на табло не йде', () => {
    const points = track(plan, '11-09', { delaySec: 0, from: `${DATE} 09:15`, to: `${DATE} 09:35` });
    expect(live(points, `${DATE} 09:41`).trips[0].freshness).toBe('live');
    expect(live(points, `${DATE} 09:45`).trips[0].freshness).toBe('recent');
    const stale = live(points, `${DATE} 09:52`);
    expect(stale.trips).toHaveLength(0);
    expect(stale.vehicles[0].freshness).toBe('stale');
  });

  it('напрямок вирішує рух: «назад» привʼязується до рейсу «назад»', () => {
    // 11-10 — «назад» о 09:20, у ту саму хвилину, що й 11-09 «туди»
    const points = track(plan, '11-10', { delaySec: 180, from: `${DATE} 09:15`, to: `${DATE} 09:40` });
    expect(live(points, `${DATE} 09:41`).vehicles[0]).toMatchObject({ state: 'trip', chainKey: 'back', direction: 'back', tripId: '11-10' });
  });

  it('стоїть на кінцевій — «на лінії», не рейс; далеко від лінії — «не на лінії»', () => {
    const standing = track(plan, '11-09', { delaySec: 0, from: `${DATE} 08:50`, to: `${DATE} 09:15` });
    expect(live(standing, `${DATE} 09:16`).vehicles[0].state).toBe('standing');
    const away = standing.map((p) => ({ ...p, lat: p.lat + 0.03 }));
    expect(live(away, `${DATE} 09:16`).vehicles[0].state).toBe('off_line');
  });

  it('номера маршруту з фіду немає в датасеті — unknown_route', () => {
    const points = track(plan, '11-09', { delaySec: 0, routeNo: '99', from: `${DATE} 09:15`, to: `${DATE} 09:35` });
    expect(live(points, `${DATE} 09:36`).vehicles[0]).toMatchObject({ state: 'unknown_route', routeId: null });
  });

  it('рейсу у вікні привʼязки немає — «поза графіком», лише в адмінці', () => {
    // 11-09 о 09:20 із запізненням 28 хв: це вже за вікном 11-09 (до 25 хв, не більше 60 % інтервалу) і зарано для 11-11
    const points = track(plan, '11-09', { delaySec: 28 * 60, from: `${DATE} 09:45`, to: `${DATE} 10:10` });
    const view = live(points, `${DATE} 10:11`);
    expect(view.vehicles[0].state).toBe('unscheduled');
    expect(view.trips).toHaveLength(0);
  });

  it('два автобуси на одному рейсі — лишається краще привʼязаний, другий — conflict', () => {
    const a = track(plan, '11-09', { vehicleId: 'a', delaySec: 60, from: `${DATE} 09:15`, to: `${DATE} 09:40` });
    const b = track(plan, '11-09', { vehicleId: 'b', delaySec: 9 * 60, from: `${DATE} 09:15`, to: `${DATE} 09:45` });
    const view = live([...a, ...b], `${DATE} 09:46`);
    const byId = new Map(view.vehicles.map((v) => [v.vehicleId, v]));
    expect(byId.get('a')).toMatchObject({ state: 'trip', tripId: '11-09' });
    expect(byId.get('b')).toMatchObject({ state: 'conflict', conflictWith: 'a' });
    expect(view.trips).toHaveLength(1);
  });

  it('перерва в точках довша за 15 хв рве пробіг: рейс привʼязується заново', () => {
    const points = track(plan, '11-09', { delaySec: 120, from: `${DATE} 09:15`, to: `${DATE} 09:45` }).filter((p) => p.at < kyiv(`${DATE} 09:22`) || p.at > kyiv(`${DATE} 09:39`));
    const ev = trackerNow(plan, points);
    // після перерви — лише останні дві точки, рух між ними, і привʼязка в першій з них
    expect(ev.state).toBe('trip');
    expect(ev.run?.points.map((p) => p.i)).toEqual([points.length - 2, points.length - 1]);
  });

  it('автобус став посеред рейсу: зсув росте, поки він стоїть; довше 15 хв — уже не рейс', () => {
    // 11-09 о 09:20 на 2 хв пізніше; з 09:30 стоїть (затор), трекер шле точки далі
    const points = trackThenStand(plan, '11-09', { delaySec: 120, from: `${DATE} 09:15`, standFrom: `${DATE} 09:30`, to: `${DATE} 09:40` });
    const view = live(points, `${DATE} 09:41`);
    const v = view.vehicles[0];
    // о 09:40 він досі там, де за розкладом мав бути о 09:28: запізнення вже 12 хв, а не 2
    expect(v).toMatchObject({ state: 'trip', tripId: '11-09', freshness: 'recent' });
    expect(Math.abs((v.delaySec ?? 0) - 720)).toBeLessThanOrEqual(30);
    expect(view.trips).toHaveLength(1);
    expect(view.trips[0].delaySec).toBe(v.delaySec);
    // остання точка руху й зупинки позаду — як були: стоянка їх не зсуває
    expect(new Date(v.lastSeenAt!).getTime()).toBe(kyiv(`${DATE} 09:30`));
    expect(new Date(view.trips[0].lastStopAt).getTime()).toBeLessThanOrEqual(kyiv(`${DATE} 09:30`));
    // стоїть уже 20 хв після останнього руху — «стоїть», на табло нічого
    const long = trackThenStand(plan, '11-09', { delaySec: 120, from: `${DATE} 09:15`, standFrom: `${DATE} 09:30`, to: `${DATE} 09:50` });
    const later = live(long, `${DATE} 09:51`);
    expect(later.vehicles[0]).toMatchObject({ state: 'standing', tripId: null, delaySec: null });
    expect(later.trips).toHaveLength(0);
  });

  it('автобус доїхав і стоїть на кінцевій: стоянка — не запізнення, а за 15 хв він уже не «на рейсі»', () => {
    const t = trip(plan, '11-09');
    const end = tripTimeAt(plan, t, planLines(plan)[t.chain].at[t.to]);
    const from = kyiv(`${DATE} 09:15`);
    const points = track(plan, '11-09', { delaySec: 0, from, to: end + 12 * 60_000 });
    const last = points[points.length - 1].at;
    const v = live(points, last + 60_000).vehicles[0];
    expect(v).toMatchObject({ state: 'trip', tripId: '11-09' });
    // точка після прибуття — до 5 хв після нього; далі автобус стоїть, і зсув не росте
    expect(v.delaySec!).toBeLessThanOrEqual(300);
    const long = track(plan, '11-09', { delaySec: 0, from, to: end + 25 * 60_000 });
    expect(live(long, long[long.length - 1].at + 60_000).vehicles[0]).toMatchObject({ state: 'standing', tripId: null });
  });

  it('дві точки поспіль (ближче 30 с) — повтор: пробіг не рветься', () => {
    const base = track(plan, '11-09', { delaySec: 120, from: `${DATE} 09:15`, to: `${DATE} 09:40` });
    const k = base.findIndex((p) => p.at === kyiv(`${DATE} 09:30`));
    const repeat = { ...base[k], at: base[k].at + 12_000 };
    const points = [...base.slice(0, k + 1), repeat, ...base.slice(k + 1)];
    expect(withoutRepeats(points)).toEqual(base);
    const clean = trackerNow(plan, base);
    const ev = trackerNow(plan, points);
    expect(ev.state).toBe('trip');
    expect(ev.trip?.tripId).toBe('11-09');
    expect(ev.movingPoints).toBe(clean.movingPoints);
    expect(ev.delaySec).toBe(clean.delaySec);
    // повтор останньою точкою — теж не рве: стан той самий
    expect(trackerNow(plan, [...base, { ...base[base.length - 1], at: base[base.length - 1].at + 10_000 }])).toMatchObject({ state: 'trip', delaySec: clean.delaySec });
  });

  it('точки, старші за вікно живого шару, не беруться', () => {
    const points = track(plan, '11-09', { delaySec: 0, from: `${DATE} 09:15`, to: `${DATE} 09:35` });
    expect(DEFAULT_TRACKER.windowMin).toBe(90);
    expect(live(points, `${DATE} 11:30`).vehicles).toHaveLength(0);
  });
});

describe('trackers/accuracy — звіт точності з записаних точок', () => {
  const dataset = malynDataset();
  const planFor = (routeId: string, serviceDate: string) => buildRidePlan(dataset, { routeId, at: kyiv(`${serviceDate} 12:00`) });

  /** Автобус на рейсах 11-05…11-13 «туди» зі сталим запізненням 3 хв, точка раз на 5 хв */
  const steadyLate = () => {
    const plan = planFor('11', DATE)!;
    return ['11-05', '11-07', '11-09', '11-11', '11-13'].flatMap((id) => {
      const t = trip(plan, id);
      const end = tripTimeAt(plan, t, planLines(plan)[t.chain].at[t.to]);
      return track(plan, id, { delaySec: 180, from: t.departMs - 5 * 60_000, to: end + 180_000 });
    });
  };

  it('згасання поправки: за 30 хв розкладу вперед — e^−1, назад не росте, 0 — без згасання', () => {
    expect(DEFAULT_TRACKER.fadeSec).toBe(1800);
    expect(fadedDelaySec(300, 0, 1800)).toBe(300);
    expect(fadedDelaySec(300, 1800, 1800)).toBeCloseTo(300 / Math.E, 6);
    expect(fadedDelaySec(-120, 900, 1800)).toBeCloseTo(-120 * Math.exp(-0.5), 6);
    expect(fadedDelaySec(300, -60, 1800)).toBe(300);
    expect(fadedDelaySec(300, 3600, 0)).toBe(300);
  });

  it('табло показує цілі хвилини, а до хвилини включно — розклад: звіт міряє саме це', () => {
    expect(boardDelaySec(89)).toBe(0);
    expect(boardDelaySec(90)).toBe(120);
    expect(boardDelaySec(149)).toBe(120);
    expect(boardDelaySec(150)).toBe(180);
    expect(boardDelaySec(-89)).toBe(0);
    expect(boardDelaySec(-91)).toBe(-120);
    expect(boardDelaySec(0)).toBe(0);
    // запізнення 45 с табло не покаже — прогноз той самий, що й розклад, тож «краще» звіт не скаже
    const plan = planFor('11', DATE)!;
    const points = ['11-05', '11-07', '11-09', '11-11', '11-13'].flatMap((id) => {
      const t = trip(plan, id);
      return track(plan, id, { delaySec: 45, from: t.departMs - 5 * 60_000, to: tripTimeAt(plan, t, planLines(plan)[t.chain].at[t.to]) + 45_000 });
    });
    const { model, schedule } = trackerAccuracy({ planFor, routeIdOf, points, cfg: { ...DEFAULT_TRACKER, fadeSec: 0 } }).table.total;
    expect(model.n).toBeGreaterThan(0);
    expect(model.maeSec).toBe(schedule.maeSec);
  });

  it('табло знає точку лише відколи сервер її записав: раніші факти в пари не йдуть', () => {
    const points = steadyLate();
    const cfg = { ...DEFAULT_TRACKER, fadeSec: 0 };
    const all = trackerAccuracy({ planFor, routeIdOf, points, cfg }).table.total.model.n;
    // точка відома за 6 хв після власної миті: факт за 5 хв табло показати не встигло, за 10 — так
    const late = trackerAccuracy({ planFor, routeIdOf, points: points.map((p) => ({ ...p, knownAt: p.at + 6 * 60_000 })), cfg });
    expect(late.table.total.model.n).toBeGreaterThan(0);
    expect(late.table.total.model.n).toBeLessThan(all);
    // стан автобусів від цього не залежить — лише пари «прогноз — факт»
    expect(late.states).toEqual(trackerAccuracy({ planFor, routeIdOf, points, cfg }).states);
    const never = trackerAccuracy({ planFor, routeIdOf, points: points.map((p) => ({ ...p, knownAt: p.at + 3 * 3_600_000 })), cfg });
    expect(never.table.total.model.n).toBe(0);
    expect(never.table.better).toBeNull();
  });

  it('стале запізнення без згасання: прогноз із поправкою точний, «лише розклад» — ні; частки «раніше за показане»', () => {
    const points = steadyLate();
    const report = trackerAccuracy({ planFor, routeIdOf, points, cfg: { ...DEFAULT_TRACKER, fadeSec: 0 } });
    expect(report.vehicles).toBe(1);
    expect(report.vehicleDays).toBe(1);
    expect(report.states.trip).toBeGreaterThan(10);
    expect(report.states.unscheduled).toBe(0);
    expect(report.delay.medianSec).toBeGreaterThanOrEqual(150);
    expect(report.delay.medianSec).toBeLessThanOrEqual(210);
    expect(report.table.total.model.n).toBeGreaterThanOrEqual(20);
    expect(report.table.total.model.maeSec!).toBeLessThan(30);
    expect(report.table.total.schedule.maeSec!).toBeGreaterThan(150);
    expect(report.table.better).toBe(true);
    expect(report.earlier).toEqual({ model: 0, schedule: 0 });
    expect(report.routes.map((r) => r.routeId)).toEqual(['11']);
  });

  it('стале запізнення зі згасанням (типово): прогноз трохи раніший за факт, але все одно кращий за розклад', () => {
    const report = trackerAccuracy({ planFor, routeIdOf, points: steadyLate() });
    const { model, schedule } = report.table.total;
    // зсув згасає, а автобус так і їде на 3 хв пізніше: прогноз помиляється лише в бік «раніше» і менше, ніж розклад
    expect(model.biasSec!).toBeGreaterThan(0);
    expect(model.maeSec!).toBeLessThan(schedule.maeSec!);
    expect(model.maeSec!).toBeGreaterThan(10);
    expect(report.table.better).toBe(true);
    expect(report.earlier).toEqual({ model: 0, schedule: 0 });
  });

  it('невідомий номер маршруту — у списку, точки не рахуються', () => {
    const plan = planFor('11', DATE)!;
    const points = track(plan, '11-09', { delaySec: 0, routeNo: '42', from: `${DATE} 09:15`, to: `${DATE} 09:40` });
    const report = trackerAccuracy({ planFor, routeIdOf, points });
    expect(report.unknownRouteNos).toEqual(['42']);
    expect(report.movingPoints).toBe(0);
    expect(report.table.better).toBeNull();
  });
});
