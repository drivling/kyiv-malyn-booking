/**
 * Розбір треку на справжніх лініях Малина (№9 і №11, знімок 2026-12-06): синтетичні поїздки з шумом GPS.
 * Docs/transport-rides-roadmap.md, фаза 1.
 */
import { describe, expect, it } from 'vitest';
import { projectAllOnChain } from '../transport-gps-times';
import { bindLeg } from './bind';
import { accuracySamples, liveExtra } from './estimate';
import { chainStops, findPlanTrip, planLines, type RidePlan } from './plan';
import { clockOffsetMs, correctFixTimes, correctRideTimes, matchRide, silentCutAt, type FixBatch, type RideFix, type RideMatch } from './track';
import { RideSim, chainIndex, kyiv, planOf, scheduledAt, stopS } from './testkit';

const MIN = 60_000;

const counted = (m: RideMatch) => m.legs.flatMap((l) => l.passes.filter((p) => p.counted).map((p) => p.stopId));
const chains = (plan: RidePlan, m: RideMatch) => m.legs.map((l) => plan.chains[l.chain].key);
const bound = (plan: RidePlan, m: RideMatch, leg = 0) => bindLeg(plan, { chain: m.legs[leg].chain, s: m.legs[leg].ref.s, t: m.legs[leg].ref.t });
const passOf = (m: RideMatch, stopId: string) => m.legs.flatMap((l) => l.passes).find((p) => p.stopId === stopId && !p.boarding);
/** сценарій із шумом GPS перевіряється на кількох зернах: на одному зерні вада може не проявитися */
const seeds = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('вулиця туди й назад (№11, Чорновола)', () => {
  const plan = planOf('11', '2026-12-08 08:00');

  it('лінія справді проходить ту саму вулицю двічі', () => {
    const there = chainIndex(plan, 'there');
    const c = plan.chains[there];
    const k = c.ids.indexOf('st_0093');
    const places = projectAllOnChain(planLines(plan)[there], c.lat[k], c.lng[k], 25);
    expect(places.length).toBe(2);
    expect(places[1].s - places[0].s).toBeGreaterThan(300);
  });

  it('зупинки рахуються в порядку руху: туди, розворот, назад', () => {
    const start = scheduledAt(plan, '11-07', 'st_0043') - 2 * MIN;
    const sim = new RideSim(plan, { start });
    sim.at('there', 'st_0043').wait(180).ride('st_0024').wait(20).walkAway(150, 90);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0043' });
    expect(chains(plan, m)).toEqual(['there']);
    expect(m.boarding).toMatchObject({ stopId: 'st_0043', seated: false });
    expect(counted(m)).toEqual(['st_0091', 'st_0093', 'st_0007', 'st_0094', 'st_0092', 'st_0024']);
    expect(m.phase).toBe('ended');
    expect(m.endReason).toBe('alighted');
    expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '11-07' } });
  });

  it('той самий трек у довільному порядку точок і з неточними точками дає те саме', () => {
    const start = scheduledAt(plan, '11-07', 'st_0043') - 2 * MIN;
    const sim = new RideSim(plan, { start });
    sim.at('there', 'st_0043').wait(180).ride('st_0024').wait(20).walkAway(150, 90);
    const fixes = sim.fixes();
    const base = matchRide(plan, fixes, { now: sim.t + 5_000 });
    const junk: RideFix[] = fixes.filter((_, i) => i % 7 === 0).map((f) => ({ ...f, t: f.t + 1_000, lat: f.lat + 0.01, accuracy: 300 }));
    const shuffled = [...fixes, ...junk].sort((a, b) => ((a.t * 7919) % 104729) - ((b.t * 7919) % 104729));
    expect(matchRide(plan, shuffled, { now: sim.t + 5_000 })).toEqual(base);
  });
});

describe('ділянка, де обидва напрямки їдуть в один бік (№11, Наталка → Барміна)', () => {
  const ride = (plan: RidePlan, departAt: number, to = 'st_0093') => {
    const sim = new RideSim(plan, { start: departAt - MIN, seed: 3 });
    sim.at('there', 'st_0047').wait(60).ride(to).wait(15).walkAway(120, 0);
    return matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
  };

  it('геометрія не розрізняє — вирішує розклад: хвіст рейсу «назад»', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    const m = ride(plan, scheduledAt(plan, '11-08', 'st_0047') + 2 * MIN);
    expect(chains(plan, m)).toEqual(['back']);
    expect(counted(m)).toEqual(['st_0075', 'st_0078', 'st_0043', 'st_0091', 'st_0093']);
    expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '11-08' } });
  });

  it('…і початок рейсу «туди»', () => {
    const plan = planOf('11', '2026-12-08 09:00');
    const m = ride(plan, scheduledAt(plan, '11-09', 'st_0047') + 2 * MIN);
    expect(chains(plan, m)).toEqual(['there']);
    expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '11-09' } });
  });

  it('поїхав далі за кінцеву «назад» — це лінія «туди», що б не казав розклад', () => {
    const plan = planOf('11', '2026-12-08 08:00');
    const m = ride(plan, scheduledAt(plan, '11-08', 'st_0047') + 2 * MIN, 'st_0094');
    expect(chains(plan, m)).toEqual(['there']);
    expect(counted(m)).toEqual(['st_0075', 'st_0078', 'st_0043', 'st_0091', 'st_0093', 'st_0007', 'st_0094']);
  });

  it('обрана картка підказує напрямок, коли час підходить обом', () => {
    // 18 хв після рейсу «туди» (ціна 18) і за 5 хв до рейсу «назад» (ціна 15): без підказки — «назад»
    const at = '2026-12-08 08:00';
    const free = planOf('11', at);
    const departAt = scheduledAt(free, '11-08', 'st_0047') - 5 * MIN;
    expect(Math.round((departAt - scheduledAt(free, '11-07', 'st_0047')) / MIN)).toBeGreaterThan(15);
    expect(chains(free, ride(free, departAt))).toEqual(['back']);
    const picked = planOf('11', at, '11-07');
    const m = ride(picked, departAt);
    expect(chains(picked, m)).toEqual(['there']);
    expect(bound(picked, m).trip).toMatchObject({ tripId: '11-07' });
  });
});

describe('через кінцеву (№9: туди → Філатова → назад)', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const start = scheduledAt(plan, '9-03', 'st_0053') - MIN;
  const sim = new RideSim(plan, { start });
  sim.at('there', 'st_0053').wait(120).ride('st_0069').wait(240).onto('back').ride('st_0054').wait(15).walkAlong(200);
  const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });

  it('поїздка — два відрізки, кінцева рахується один раз', () => {
    expect(chains(plan, m)).toEqual(['there', 'back']);
    expect(counted(m)).toEqual(['st_0099', 'st_0009', 'st_0069', 'st_0009', 'st_0099', 'st_0053', 'st_0054']);
    expect(m.stopsCounted).toBe(7);
    expect(m.endReason).toBe('alighted');
  });

  it('кінцева має прибуття з першого відрізка й відправлення з другого', () => {
    const terminus = passOf(m, 'st_0069')!;
    expect(terminus.departedAt! - terminus.arrivedAt!).toBeGreaterThan(230_000);
    expect(terminus.departedAt! - terminus.arrivedAt!).toBeLessThan(270_000);
  });

  it('кожен відрізок привʼязується до свого рейсу', () => {
    expect(bound(plan, m, 0)).toMatchObject({ status: 'confident', trip: { tripId: '9-03' } });
    expect(bound(plan, m, 1)).toMatchObject({ status: 'confident', trip: { tripId: '9-12' } });
  });

  it('чекав на кінцевій — поїздка починається на ланцюжку, що з неї виходить', () => {
    const dep = scheduledAt(plan, '9-12', 'st_0069');
    const s2 = new RideSim(plan, { start: dep - 6 * MIN, seed: 5 });
    s2.at('there', 'st_0069').wait(6 * 60 + 30).onto('back').ride('st_0053').wait(10).walkAway(100, 0);
    const r = matchRide(plan, s2.fixes(), { now: s2.t + 5_000, boardStopId: 'st_0069' });
    expect(chains(plan, r)).toEqual(['back']);
    expect(r.boarding).toMatchObject({ stopId: 'st_0069' });
    expect(counted(r)).toEqual(['st_0009', 'st_0099', 'st_0053']);
    expect(bound(plan, r)).toMatchObject({ status: 'confident', trip: { tripId: '9-12' } });
  });

  it('стоянка на кінцевій до 20 хв — не кінець поїздки, довша — кінець', () => {
    const run = (layoverSec: number) => {
      const s2 = new RideSim(plan, { start, seed: 7 });
      s2.at('there', 'st_0053').wait(120).ride('st_0069').wait(layoverSec).onto('back').ride('st_0053').wait(10).walkAway(100, 0);
      return matchRide(plan, s2.fixes(), { now: s2.t + 5_000 });
    };
    expect(run(15 * 60).endReason).toBe('alighted');
    expect(chains(plan, run(15 * 60))).toEqual(['there', 'back']);
    const long = run(21 * 60);
    expect(long.endReason).toBe('stalled');
    expect(counted(long)).toEqual(['st_0099', 'st_0009', 'st_0069']);
  });
});

describe('укорочений рейс (№11: 11-02 від Паперової фабрики)', () => {
  const plan = planOf('11', '2026-12-08 06:00');

  it('сів на зупинці, яку рейс обслуговує', () => {
    const sim = new RideSim(plan, { start: scheduledAt(plan, '11-02', 'st_0047') - MIN });
    sim.at('back', 'st_0047').wait(90).ride('st_0043').wait(10).walkAway(100, 0);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(chains(plan, m)).toEqual(['back']);
    expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '11-02' } });
  });

  it('сів раніше за його першу зупинку — рейс не кандидат', () => {
    const sim = new RideSim(plan, { start: kyiv('2026-12-08 06:05') });
    sim.at('back', 'st_0032').wait(60).ride('st_0074').wait(10).walkAway(100, 0);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(chains(plan, m)).toEqual(['back']);
    expect(counted(m)).toEqual(['st_0026', 'st_0077', 'st_0074']);
    expect(bound(plan, m).status).toBe('unscheduled');
  });
});

describe('варіант шляху, що розходиться з основним (№9: до вокзалу)', () => {
  it('до розвилки лінії спільні, далі лишається одна', () => {
    const plan = planOf('9', '2026-12-08 06:30');
    const sim = new RideSim(plan, { start: scheduledAt(plan, '9-01', 'st_0049') - MIN });
    sim.at('9-v1', 'st_0049').wait(75).ride('st_0019').wait(20).walkAway(100, 90);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(chains(plan, m)).toEqual(['9-v1']);
    expect(counted(m)).toEqual(['st_0081', 'st_0068', 'st_0071', 'st_0090', 'st_0019']);
    expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '9-01' } });
  });

  it('поїздка лише спільною ділянкою: лінію обирає розклад', () => {
    const early = planOf('9', '2026-12-08 06:30');
    const s1 = new RideSim(early, { start: scheduledAt(early, '9-01', 'st_0049') - MIN });
    s1.at('there', 'st_0049').wait(75).ride('st_0090').wait(10).walkAway(100, 90);
    const m1 = matchRide(early, s1.fixes(), { now: s1.t + 5_000 });
    expect(chains(early, m1)).toEqual(['9-v1']);
    expect(bound(early, m1).trip).toMatchObject({ tripId: '9-01' });

    const later = planOf('9', '2026-12-08 08:00');
    const s2 = new RideSim(later, { start: scheduledAt(later, '9-03', 'st_0049') - MIN });
    s2.at('there', 'st_0049').wait(75).ride('st_0090').wait(10).walkAway(100, 90);
    const m2 = matchRide(later, s2.fixes(), { now: s2.t + 5_000 });
    expect(chains(later, m2)).toEqual(['there']);
    expect(bound(later, m2).trip).toMatchObject({ tripId: '9-03' });
  });
});

describe('стоїть на переїзді (№9, між Огієнка 65 і Малинівкою)', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const crossing = (stopS(plan, 'there', 'st_0063') + stopS(plan, 'there', 'st_0053')) / 2;
  const run = (stallSec: number) => {
    const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0090') - MIN, seed: 11 });
    sim.at('there', 'st_0090').wait(60).ride(crossing).wait(stallSec).ride('st_0099').wait(10).walkAway(100, 0);
    return { sim, m: matchRide(plan, sim.fixes(), { now: sim.t + 5_000 }) };
  };

  it('9 хвилин — поїздка триває, зупинки після переїзду зараховано', () => {
    const { m } = run(9 * 60);
    expect(m.endReason).toBe('alighted');
    expect(counted(m)).toEqual(['st_0063', 'st_0053', 'st_0099']);
  });

  it('11 хвилин — поїздку закінчено там, де став', () => {
    const { m } = run(11 * 60);
    expect(m.endReason).toBe('stalled');
    expect(counted(m)).toEqual(['st_0063']);
    expect(Math.abs(m.last!.s - crossing)).toBeLessThan(40);
  });

  it('поки стоїть 5 хвилин — іде, а не закінчено', () => {
    const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0090') - MIN, seed: 11 });
    sim.at('there', 'st_0090').wait(60).ride(crossing).wait(5 * 60);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
    expect(m.phase).toBe('riding');
    expect(m.endReason).toBeNull();
  });
});

describe('«Схоже, ви вийшли»: мить виходу й відповідь «Ні, я ще їду»', () => {
  const plan = planOf('11', '2026-12-08 08:00');
  const start = scheduledAt(plan, '11-07', 'st_0043') - 2 * MIN;
  // автобус став на «st_0094» і 4 хв повзе в заторі зі швидкістю пішохода, потім їде далі й людина виходить на «st_0024»
  const sim = new RideSim(plan, { start, seed: 3 });
  sim.at('there', 'st_0043').wait(180).ride('st_0094').wait(15);
  const crawlFrom = sim.t;
  sim.walkAlong(260, 4);
  const crawlTo = sim.t;
  sim.ride('st_0024').wait(20).walkAway(150, 90);
  const fixes = sim.fixes();

  it('у заторі розбір бачить вихід: зупинка й мить, коли точка вже далеко від місця, де автобус став', () => {
    const m = matchRide(plan, fixes.filter((f) => f.t <= crawlTo), { now: crawlTo + 1_000 });
    expect(m.endReason).toBe('alighted');
    expect(m.alight?.stopId).toBe('st_0094');
    expect(m.alight!.at).toBeGreaterThan(crawlFrom + 40_000);
    expect(m.alight!.at).toBeLessThan(crawlTo);
  });

  it('автобус поїхав далі — виходу вже немає, поїздка до «st_0024»', () => {
    const m = matchRide(plan, fixes, { now: sim.t + 1_000 });
    expect(m.endReason).toBe('alighted');
    expect(m.alight?.stopId).toBe('st_0024');
    expect(counted(m)).toEqual(['st_0091', 'st_0093', 'st_0007', 'st_0094', 'st_0092', 'st_0024']);
  });

  it('«Ні, я ще їду» після того виходу: розбір його не бере — «їде»; новий вихід підтверджується після відповіді', () => {
    const first = matchRide(plan, fixes.filter((f) => f.t <= crawlTo), { now: crawlTo + 1_000 });
    const said = first.alight!.at + 20_000;
    const denied = matchRide(plan, fixes.filter((f) => f.t <= crawlTo), { now: crawlTo + 1_000, stillRidingAt: said });
    expect(denied).toMatchObject({ phase: 'riding', endReason: null, alight: null });
    const later = matchRide(plan, fixes, { now: sim.t + 1_000, stillRidingAt: said });
    expect(later.alight?.stopId).toBe('st_0024');
    expect(later.alight!.at).toBeGreaterThan(said);
  });

  it('відповідь, що прийшла вже після виходу на «st_0024», — і його не бере', () => {
    const m = matchRide(plan, fixes, { now: sim.t + 1_000, stillRidingAt: sim.t });
    expect(m.endReason).not.toBe('alighted');
    expect(m.alight).toBeNull();
  });
});

describe('вийшов і пішов уздовж маршруту (№9)', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') - MIN, seed: 2 });
  sim.at('there', 'st_0049').wait(70).ride('st_0071').wait(12).walkAlong(465);

  it('поїздка закінчується на зупинці, де вийшов; наступна зупинка пішки не рахується', () => {
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(m.endReason).toBe('alighted');
    expect(counted(m)).toEqual(['st_0081', 'st_0068', 'st_0071']);
    expect(passOf(m, 'st_0090')).toBeUndefined();
    expect(Math.abs(m.endedAt! - passOf(m, 'st_0071')!.arrivedAt!)).toBeLessThan(20_000);
  });

  it('у базі лишається трек від посадки до виходу, проріджений до ~15 с', () => {
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(m.track[0].t).toBe(m.boarding!.t);
    expect(m.track[m.track.length - 1].t).toBe(m.endedAt);
    const gaps = m.track.slice(1, -1).map((p, i) => p.t - m.track[i].t);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(15_000);
    expect(Math.max(...m.track.map((p) => p.speedKmh))).toBeGreaterThan(20);
    expect(Math.max(...m.track.map((p) => p.speedKmh))).toBeLessThan(45);
  });
});

describe('розрив між точками (№11)', () => {
  const plan = planOf('11', '2026-12-08 08:00');
  const run = (gapSec: number) => {
    const start = scheduledAt(plan, '11-07', 'st_0043') - MIN;
    const sim = new RideSim(plan, { start, seed: 4 });
    sim.at('there', 'st_0043').wait(60).ride('st_0025').wait(15).walkAway(120, 90);
    if (gapSec) sim.drop(start + 90_000, start + 90_000 + gapSec * 1000);
    return matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
  };
  const all = ['st_0091', 'st_0093', 'st_0007', 'st_0094', 'st_0092', 'st_0024', 'st_0025'];

  it('150 с зі швидкістю транспорту: зупинки зараховано й позначено', () => {
    const m = run(150);
    expect(counted(m)).toEqual(all);
    const marked = m.legs[0].passes.filter((p) => p.interpolated).map((p) => p.stopId);
    expect(marked.length).toBeGreaterThanOrEqual(2);
    expect(counted(run(0))).toEqual(all);
    expect(run(0).legs[0].passes.some((p) => p.interpolated)).toBe(false);
  });

  it('довший за 3 хв: зупинки всередині не зараховано, поїздка триває', () => {
    const m = run(200);
    expect(m.endReason).toBe('alighted');
    const inside = m.legs[0].passes.filter((p) => p.interpolated);
    expect(inside.length).toBeGreaterThanOrEqual(3);
    expect(inside.every((p) => !p.counted)).toBe(true);
    expect(counted(m)).toContain('st_0025');
  });

  it('точок немає 5 хв і більше — поїздку закінчено на останній точці', () => {
    const m = run(310);
    expect(m.endReason).toBe('silent');
    expect(counted(m).length).toBeLessThan(3);
  });
});

describe('годинник телефона', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') - MIN, seed: 9 });
  sim.at('there', 'st_0049').wait(70).ride('st_0090').wait(12).walkAway(120, 90);
  const truth = sim.fixes();
  const base = matchRide(plan, truth, { now: sim.t + 5_000 });

  const viaBatches = (skewMs: number, heldMs: number) => {
    const out: RideFix[] = [];
    for (let i = 0; i < truth.length; i += 5) {
      const part = truth.slice(i, i + 5);
      const sentTrue = part[part.length - 1].t + 200 + heldMs;
      out.push(...correctFixTimes({ sentAt: sentTrue + skewMs, receivedAt: sentTrue + 300, fixes: part.map((f) => ({ deviceAt: f.t + skewMs, lat: f.lat, lng: f.lng, accuracy: f.accuracy })) }));
    }
    return matchRide(plan, out, { now: sim.t + 5_000 + heldMs });
  };

  it('поспішає на 2 хв — рейс і зупинки ті самі, час зсунуто менш ніж на секунду', () => {
    const m = viaBatches(2 * MIN, 0);
    expect(counted(m)).toEqual(counted(base));
    expect(bound(plan, m).trip).toEqual(bound(plan, base).trip);
    expect(Math.abs(m.boarding!.t - base.boarding!.t)).toBeLessThan(1_000);
    expect(Math.abs(bound(plan, m).lateMin! - bound(plan, base).lateMin!)).toBeLessThan(0.02);
  });

  it('відстає на 2 хв, а пакети чекали мережі 4 хв — те саме', () => {
    const m = viaBatches(-2 * MIN, 4 * MIN);
    expect(counted(m)).toEqual(counted(base));
    expect(Math.abs(m.boarding!.t - base.boarding!.t)).toBeLessThan(1_000);
  });

  it('пакети йдуть до сервера різний час: спільна поправка годинника цю затримку знімає', () => {
    const batches = (skewMs: number): FixBatch[] => {
      const out: FixBatch[] = [];
      for (let i = 0; i < truth.length; i += 5) {
        const part = truth.slice(i, i + 5);
        const sentTrue = part[part.length - 1].t + 200;
        // затримка від 0,3 до 8 с, у кожного пакета своя
        const lag = 300 + ((i * 2654435761) % 7700);
        out.push({ sentAt: sentTrue + skewMs, receivedAt: sentTrue + lag, fixes: part.map((f) => ({ deviceAt: f.t + skewMs, lat: f.lat, lng: f.lng, accuracy: f.accuracy })) });
      }
      return out;
    };
    for (const skewMs of [0, 2 * MIN, -2 * MIN]) {
      const list = batches(skewMs);
      expect(clockOffsetMs(list)! + skewMs).toBeLessThan(1_000);
      const m = matchRide(plan, correctRideTimes(list), { now: sim.t + 30_000 });
      expect(counted(m)).toEqual(counted(base));
      expect(Math.abs(m.boarding!.t - base.boarding!.t)).toBeLessThan(1_500);
      for (const p of m.legs[0].passes) {
        const q = base.legs[0].passes.find((x) => x.stopId === p.stopId)!;
        if (p.arrivedAt !== null) expect(Math.abs(p.arrivedAt - q.arrivedAt!)).toBeLessThan(1_500);
      }
      // а кожен пакет сам по собі несе свою затримку
      const alone = matchRide(plan, list.flatMap((b) => correctFixTimes(b)), { now: sim.t + 30_000 });
      expect(Math.abs(alone.boarding!.t - base.boarding!.t)).toBeGreaterThan(1_500);
    }
  });

  it('спільна поправка зсуває час пакета не більше ніж на 30 с (годинник перевели посеред поїздки)', () => {
    const batch: FixBatch = { sentAt: 1_000_000, receivedAt: 1_120_300, fixes: [{ deviceAt: 995_000, lat: 50, lng: 29 }] };
    expect(correctFixTimes(batch)[0].t).toBe(1_115_300);
    expect(correctFixTimes(batch, 100_300)[0].t).toBe(1_095_300);
    expect(correctFixTimes(batch, 300)[0].t).toBe(1_085_300);
    // поправка більша за власну різницю пакета нічого не міняє: пізнішим за свій пакет час не стає
    expect(correctFixTimes(batch, 500_000)[0].t).toBe(1_115_300);
    expect(clockOffsetMs([batch, { receivedAt: 5, fixes: [] }, { sentAt: 2_000_000, receivedAt: 2_000_900, fixes: [{ deviceAt: 1_999_000, lat: 50, lng: 29 }] }])).toBe(900);
    expect(clockOffsetMs([{ receivedAt: 5, fixes: [] }])).toBeNull();
  });

  it('без sentAt час телефона береться як є, але не з майбутнього', () => {
    const [a, b] = correctFixTimes({ receivedAt: 1_000_000, fixes: [{ deviceAt: 990_000, lat: 50, lng: 29 }, { deviceAt: 1_200_000, lat: 50, lng: 29 }] });
    expect(a.t).toBe(990_000);
    expect(b.t).toBe(1_000_000);
  });
});

describe('початок поїздки', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const busAt = scheduledAt(plan, '9-03', 'st_0068') + 3 * MIN;

  it('натиснув за 6 хв до автобуса: чекаємо, потім посадка на цій зупинці й привʼязка за фактом руху', () => {
    const sim = new RideSim(plan, { start: busAt - 6 * MIN, seed: 6 });
    sim.at('there', 'st_0068').wait(6 * 60).ride('st_0063').wait(10).walkAway(100, 0);
    const waiting = matchRide(plan, sim.fixes(busAt - MIN), { now: busAt - MIN, boardStopId: 'st_0068' });
    expect(waiting).toMatchObject({ phase: 'waiting', endReason: null, boarding: null, stopsCounted: 0 });

    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0068' });
    expect(m.boarding).toMatchObject({ stopId: 'st_0068', seated: false });
    expect(Math.abs(m.boarding!.t - busAt)).toBeLessThan(15_000);
    expect(counted(m)).toEqual(['st_0071', 'st_0090', 'st_0063']);
    const b = bound(plan, m);
    expect(b).toMatchObject({ status: 'confident', trip: { tripId: '9-03' } });
    expect(b.lateMin!).toBeGreaterThan(2.5);
    expect(b.lateMin!).toBeLessThan(3.5);
  });

  it('прийшов на зупинку пішки вздовж маршруту — це ще не поїздка', () => {
    const sim = new RideSim(plan, { start: busAt - 8 * MIN, seed: 8 });
    sim.at('there', 'st_0081').walkAlong(300).wait(60);
    expect(matchRide(plan, sim.fixes(), { now: sim.t + 1_000 })).toMatchObject({ phase: 'waiting', endReason: null });
  });

  it('автобуса немає 30 хв — «так і не сів»', () => {
    const sim = new RideSim(plan, { start: busAt, seed: 6 });
    sim.at('there', 'st_0068').wait(31 * 60);
    expect(matchRide(plan, sim.fixes(), { now: sim.t + 1_000 })).toMatchObject({ phase: 'ended', endReason: 'no_boarding' });
    expect(matchRide(plan, sim.fixes(busAt + 20 * MIN), { now: busAt + 20 * MIN })).toMatchObject({ phase: 'waiting' });
  });

  it('почав уже сидячи в автобусі між зупинками', () => {
    const from = (stopS(plan, 'there', 'st_0068') + stopS(plan, 'there', 'st_0071')) / 2;
    const sim = new RideSim(plan, { start: busAt, seed: 12 });
    sim.at('there', from).ride('st_0063').wait(10).walkAway(100, 0);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
    expect(m.boarding).toMatchObject({ stopId: null, seated: true });
    expect(m.boarding!.t).toBe(busAt);
    expect(counted(m)).toEqual(['st_0071', 'st_0090', 'st_0063']);
    expect(bound(plan, m).trip).toMatchObject({ tripId: '9-03' });
  });
});

describe('кінець поїздки', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const start = scheduledAt(plan, '9-03', 'st_0049') - MIN;
  const middle = (stopS(plan, 'there', 'st_0090') + stopS(plan, 'there', 'st_0063')) / 2;

  it('автобус звернув із маршруту', () => {
    const sim = new RideSim(plan, { start, seed: 13 });
    sim.at('there', 'st_0049').wait(70).ride(middle, { kmh: 35 }).walkAway(600, 110, 35);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
    expect(m.endReason).toBe('off_route');
    expect(counted(m)).toEqual(['st_0081', 'st_0068', 'st_0071', 'st_0090']);
    expect(Math.abs(m.last!.s - middle)).toBeLessThan(120);
  });

  it('сам натиснув «Завершити» посеред перегону', () => {
    const sim = new RideSim(plan, { start, seed: 14 });
    sim.at('there', 'st_0049').wait(70).ride(middle);
    const pressed = Math.round(sim.t) - 20_000;
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000, endedAt: pressed });
    expect(m).toMatchObject({ phase: 'ended', endReason: 'user', endedAt: pressed });
    expect(m.last!.t).toBeLessThanOrEqual(pressed);
  });

  it('«Завершити» лишається причиною кінця, коли б не перерахували поїздку', () => {
    const sim = new RideSim(plan, { start, seed: 14 });
    sim.at('there', 'st_0049').wait(70).ride(middle);
    const pressed = Math.round(sim.t) - 20_000;
    for (const later of [2_000, 4 * MIN, 6 * MIN, 60 * MIN]) {
      expect(matchRide(plan, sim.fixes(), { now: sim.t + later, endedAt: pressed })).toMatchObject({ phase: 'ended', endReason: 'user', endedAt: pressed });
    }
  });

  it('точки перестали приходити — «немає точок» за часом останньої', () => {
    const sim = new RideSim(plan, { start, seed: 15 });
    sim.at('there', 'st_0049').wait(70).ride(middle);
    expect(matchRide(plan, sim.fixes(), { now: sim.t + 4 * MIN })).toMatchObject({ phase: 'riding' });
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 6 * MIN });
    expect(m).toMatchObject({ phase: 'ended', endReason: 'silent' });
    expect(Math.abs(m.endedAt! - sim.t)).toBeLessThan(10_000);
  });

  it('вийшов на зупинці й пішов убік', () => {
    const sim = new RideSim(plan, { start, seed: 16 });
    sim.at('there', 'st_0049').wait(70).ride('st_0068').wait(8).walkAway(90, 160);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
    expect(m.endReason).toBe('alighted');
    expect(counted(m)).toEqual(['st_0081', 'st_0068']);
  });

  it('жодної точки: чекаємо, а за 30 хв від старту — «так і не сів»', () => {
    expect(matchRide(plan, [], { now: start + MIN, startedAt: start })).toMatchObject({ phase: 'waiting' });
    expect(matchRide(plan, [], { now: start + 31 * MIN, startedAt: start })).toMatchObject({ phase: 'ended', endReason: 'no_boarding' });
  });
});

describe('ті самі сценарії на різних зернах шуму (№11, вулиця туди-назад)', () => {
  const plan = planOf('11', '2026-12-08 08:00');
  const at93 = stopS(plan, 'there', 'st_0093');
  const start = scheduledAt(plan, '11-07', 'st_0043') - MIN;

  it('туди, розворот, назад: вихід і всі шість зупинок на кожному зерні', () => {
    for (const seed of seeds(20)) {
      const sim = new RideSim(plan, { start: start - MIN, seed });
      sim.at('there', 'st_0043').wait(180).ride('st_0024').wait(20).walkAway(150, 90);
      const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0043' });
      expect({ seed, reason: m.endReason, stops: counted(m) }).toEqual({ seed, reason: 'alighted', stops: ['st_0091', 'st_0093', 'st_0007', 'st_0094', 'st_0092', 'st_0024'] });
    }
  });

  it('автобус стоїть на зупинці: місце не перескакує на зустрічний прохід лінії', () => {
    for (const dwell of [20, 40, 90]) {
      for (const seed of seeds(12)) {
        const sim = new RideSim(plan, { start, seed });
        sim.at('there', 'st_0043').wait(60).ride('st_0093').wait(dwell);
        const m = matchRide(plan, sim.fixes(), { now: sim.t + 1_000 });
        const near = (s: number) => Math.abs(s - at93) < 60;
        expect({ dwell, seed, phase: m.phase, last: near(m.last!.s), moving: near(m.legs[0].lastMoving!.s), stops: counted(m) }).toEqual({
          dwell,
          seed,
          phase: 'riding',
          last: true,
          moving: true,
          stops: ['st_0091', 'st_0093'],
        });
      }
    }
  });

  it('вийшов на цій зупинці й пішов у будь-який бік — «вийшов», і не далі за неї', () => {
    for (const bearing of [0, 90, 180, 270]) {
      for (const seed of seeds(6)) {
        const sim = new RideSim(plan, { start, seed });
        sim.at('there', 'st_0043').wait(60).ride('st_0093').wait(15).walkAway(150, bearing);
        const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000 });
        expect({ bearing, seed, reason: m.endReason, last: Math.abs(m.last!.s - at93) < 60, stops: counted(m) }).toEqual({
          bearing,
          seed,
          reason: 'alighted',
          last: true,
          stops: ['st_0091', 'st_0093'],
        });
      }
    }
  });
});

describe('зупинка посадки', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const busAt = scheduledAt(plan, '9-03', 'st_0068');
  const at68 = stopS(plan, 'there', 'st_0068');

  it('рух почався за десятки метрів до її позначки — вона все одно посадка, а не проїхана зупинка', () => {
    for (const ahead of [40, 55, 85]) {
      for (const seed of seeds(6)) {
        const sim = new RideSim(plan, { start: busAt - MIN, seed });
        sim.at('there', at68 - ahead).wait(60).ride('st_0063').wait(10).walkAway(100, 0);
        const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0068' });
        const own = m.legs[0].passes.filter((p) => p.stopId === 'st_0068');
        expect({ ahead, seed, board: m.boarding!.stopId, own: own.map((p) => [p.boarding, p.counted]), stops: counted(m) }).toEqual({
          ahead,
          seed,
          board: 'st_0068',
          own: [[true, false]],
          stops: ['st_0071', 'st_0090', 'st_0063'],
        });
      }
    }
  });

  it('до названої зупинки підвезли вздовж лінії: поїздка — рух від неї, а не той, що був раніше', () => {
    for (const waitMin of [4, 12]) {
      const sim = new RideSim(plan, { start: busAt - waitMin * MIN - MIN, seed: 3 });
      sim.at('there', 'st_0049').ride('st_0068');
      const arrived = sim.t;
      sim.wait(waitMin * 60).ride('st_0063').wait(10).walkAway(100, 0);
      // чекає на зупинці: поїздки ще немає
      const waiting = matchRide(plan, sim.fixes(arrived + 3 * MIN), { now: arrived + 3 * MIN, boardStopId: 'st_0068' });
      expect(waiting).toMatchObject({ phase: 'waiting', endReason: null });
      const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0068' });
      expect(m.boarding).toMatchObject({ stopId: 'st_0068' });
      expect(m.endReason).toBe('alighted');
      expect(counted(m)).toEqual(['st_0071', 'st_0090', 'st_0063']);
      expect(bound(plan, m)).toMatchObject({ status: 'confident', trip: { tripId: '9-03' } });
    }
  });

  it('приїхав до неї зустрічним напрямком і поїхав назад', () => {
    const dep = scheduledAt(plan, '9-12', 'st_0009');
    const sim = new RideSim(plan, { start: dep - 5 * MIN, seed: 5 });
    sim.at('there', 'st_0053').ride('st_0009').wait(200).onto('back', 'st_0009').ride('st_0054').wait(10).walkAway(100, 0);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0009' });
    expect(chains(plan, m)).toEqual(['back']);
    expect(m.boarding).toMatchObject({ stopId: 'st_0009' });
    expect(m.endReason).toBe('alighted');
    expect(counted(m)).toEqual(['st_0099', 'st_0053', 'st_0054']);
  });
});

describe('вийшов між зупинками й пішов уздовж дороги', () => {
  it('зупинка, до якої дійшов пішки, не рахується й у розрахунок рейсу не йде (поза графіком, №11)', () => {
    const plan = planOf('11', '2026-12-08 06:00');
    const stops = chainStops(plan, chainIndex(plan, 'back'));
    const i = stops.findIndex((s) => s.stopId === 'st_0074');
    const next = stops[i + 1];
    const mid = (stops[i].s + next.s) / 2;
    for (const seed of seeds(6)) {
      const sim = new RideSim(plan, { start: kyiv('2026-12-08 06:05'), seed });
      sim.at('back', 'st_0032').wait(60).ride(mid, { dwell: 20 });
      const rodeUntil = sim.t;
      sim.wait(10).walkAlong(next.s - mid + 60);
      const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
      const leg = m.legs[0];
      expect({ seed, stops: counted(m), walked: leg.passes.some((p) => p.stopId === next.stopId) }).toEqual({ seed, stops: ['st_0026', 'st_0077', 'st_0074'], walked: false });
      expect(Math.abs(leg.lastMoving!.t - rodeUntil)).toBeLessThan(15_000);
      const extra = liveExtra(plan, leg, sim.t + 2_000)!;
      expect(extra.lastStopId).toBe('st_0074');
      expect(extra.lastStopAt).toBeLessThan(rodeUntil);
      // три з лишком хвилини пішки: дані вже не «наживо»
      expect(extra.freshness).toBe('recent');
    }
  });

  it('у вибірки точності така зупинка не потрапляє (рейс із розкладу, №9)', () => {
    const plan = planOf('9', '2026-12-08 08:00');
    const trip = findPlanTrip(plan, '9-03', '2026-12-08')!;
    const stops = chainStops(plan, chainIndex(plan, 'there'));
    const i = stops.findIndex((s) => s.stopId === 'st_0071');
    const next = stops[i + 1];
    const mid = (stops[i].s + next.s) / 2;
    const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') - MIN, seed: 2 });
    sim.at('there', 'st_0049').wait(70).ride(mid).wait(10).walkAlong(next.s - mid + 60);
    const m = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
    expect(counted(m)).toEqual(['st_0081', 'st_0068', 'st_0071']);
    expect(accuracySamples(plan, trip, m.legs[0]).some((x) => x.toStopId === next.stopId)).toBe(false);
  });

  it('у збереженому треку шляху пішки немає — ні коли звернув з дороги, ні коли натиснув «Завершити»', () => {
    const plan = planOf('9', '2026-12-08 08:00');
    const stops = chainStops(plan, chainIndex(plan, 'there'));
    const i = stops.findIndex((s) => s.stopId === 'st_0071');
    const mid = (stops[i].s + stops[i + 1].s) / 2;
    for (const seed of seeds(6)) {
      const sim = new RideSim(plan, { start: scheduledAt(plan, '9-03', 'st_0049') - MIN, seed });
      sim.at('there', 'st_0049').wait(70).ride(mid);
      const rodeUntil = sim.t;
      sim.wait(10).walkAlong(180).walkAway(200, 90);
      const off = matchRide(plan, sim.fixes(), { now: sim.t + 2_000 });
      const user = matchRide(plan, sim.fixes(), { now: sim.t + 2_000, endedAt: rodeUntil + 150_000 });
      expect([seed, off.endReason, user.endReason]).toEqual([seed, 'off_route', 'user']);
      for (const m of [off, user]) {
        const tail = m.track[m.track.length - 1];
        expect(tail.t).toBeLessThan(rodeUntil + 15_000);
        expect(Math.abs(tail.s - mid)).toBeLessThan(40);
        expect(m.track[0].t).toBe(m.boarding!.t);
      }
    }
  });
});

describe('неточні точки — не тиша', () => {
  const plan = planOf('9', '2026-12-08 08:00');
  const busAt = scheduledAt(plan, '9-03', 'st_0068') + 3 * MIN;

  it('чекав автобус шість хвилин із точністю 80 м: поїздку розпізнано', () => {
    const sim = new RideSim(plan, { start: busAt - 7 * MIN, seed: 6 });
    sim.at('there', 'st_0068').wait(7 * 60).ride('st_0063').wait(10).walkAway(100, 0);
    const fixes: RideFix[] = sim.fixes().map((f) => (f.t > busAt - 6.5 * MIN && f.t < busAt - 30_000 ? { ...f, accuracy: 80 } : f));
    const waiting = matchRide(plan, fixes.filter((f) => f.t < busAt - MIN), { now: busAt - MIN, boardStopId: 'st_0068' });
    expect(waiting).toMatchObject({ phase: 'waiting', endReason: null });
    const m = matchRide(plan, fixes, { now: sim.t + 5_000, boardStopId: 'st_0068' });
    expect(m.endReason).toBe('alighted');
    expect(counted(m)).toEqual(['st_0071', 'st_0090', 'st_0063']);
  });

  it('а коли не приходить жодна точка — тиша, як і раніше', () => {
    const sim = new RideSim(plan, { start: busAt - 7 * MIN, seed: 6 });
    sim.at('there', 'st_0068').wait(7 * 60).ride('st_0063').wait(10).walkAway(100, 0);
    sim.drop(busAt - 6.5 * MIN, busAt - 30_000);
    expect(matchRide(plan, sim.fixes(), { now: sim.t + 5_000, boardStopId: 'st_0068' })).toMatchObject({ phase: 'ended', endReason: 'silent' });
  });
});

describe('silentCutAt: де розбір перестає слухати точки', () => {
  const at = (...secs: number[]): RideFix[] => secs.map((s) => ({ t: 1_000_000 + s * 1000, lat: 50.77, lng: 29.24 }));

  it('розрив, не коротший за `silentSec`, — мить останньої точки перед ним; порядок точок не важить', () => {
    expect(silentCutAt(at(0, 10, 20, 320, 330), 300)).toBe(1_020_000);
    expect(silentCutAt(at(330, 20, 0, 320, 10), 300)).toBe(1_020_000);
    // перший розрив, а не останній
    expect(silentCutAt(at(0, 400, 410, 900), 300)).toBe(1_000_000);
  });

  it('розриву немає, точок немає або розрив пізніший за `until` — null', () => {
    expect(silentCutAt(at(0, 10, 20, 319), 300)).toBeNull();
    expect(silentCutAt([], 300)).toBeNull();
    expect(silentCutAt(at(5), 300)).toBeNull();
    expect(silentCutAt(at(0, 10, 20, 320), 300, 1_030_000)).toBeNull();
  });
});
