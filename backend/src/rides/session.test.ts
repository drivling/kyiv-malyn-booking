/**
 * «Маячок», фаза 2а: розбір тіл запитів, сирі точки → пакети, причина завершення й те, що бачить браузер.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_RIDES_CONFIG } from './config';
import {
  RIDE_BATCH_MAX,
  RIDE_CONSENT_VERSION,
  compactTrack,
  computeRide,
  consentIsCurrent,
  finalReason,
  fixBatches,
  isServerEndCause,
  parseRideBatch,
  parseRideKey,
  parseRideStart,
  pressedAtMs,
  rideView,
  type RawFix,
} from './session';
import { RideSim, kyiv, planOf, scheduledAt } from './testkit';

const NOW = Date.UTC(2026, 11, 8, 6, 0, 0);

describe('parseRideStart', () => {
  const ok = { clientId: 'abcd-1234-efgh', clientRideId: 'ride-0001-aaaa', routeId: '11', consent: true, age14: true };

  it('потрібні id браузера, id поїздки, маршрут, згода й «Мені вже є 14 років» саме true', () => {
    expect(parseRideStart(ok)).toEqual({ clientId: 'abcd-1234-efgh', clientRideId: 'ride-0001-aaaa', routeId: '11', tripId: null, stopId: null });
    expect(parseRideStart({ ...ok, clientId: '  abcd-1234-efgh ' })?.clientId).toBe('abcd-1234-efgh');
    for (const bad of [null, undefined, 'x', {}, { ...ok, consent: 'true' }, { ...ok, consent: 1 }, { ...ok, age14: false }, { ...ok, age14: 'true' }, { ...ok, age14: undefined }, { ...ok, clientId: 'short' }, { ...ok, clientId: 'a b c d e f g h' }, { ...ok, clientRideId: 7 }, { ...ok, clientRideId: 'x'.repeat(65) }, { ...ok, routeId: '' }, { ...ok, routeId: '1 1' }, { ...ok, routeId: 11 }]) {
      expect(parseRideStart(bad)).toBeNull();
    }
  });

  it('рейс і зупинка — необовʼязкові; криві стають null, а не помилкою', () => {
    expect(parseRideStart({ ...ok, tripId: '11-07', stopId: 'st_0043' })).toMatchObject({ tripId: '11-07', stopId: 'st_0043' });
    expect(parseRideStart({ ...ok, tripId: 'DROP TABLE', stopId: 43 })).toMatchObject({ tripId: null, stopId: null });
  });

  it('версія згоди: лише та, що зараз на екрані', () => {
    expect(consentIsCurrent({ ...ok, consentVersion: RIDE_CONSENT_VERSION })).toBe(true);
    for (const v of [undefined, null, 'rides-2026-12', 7]) expect(consentIsCurrent({ ...ok, consentVersion: v })).toBe(false);
    expect(consentIsCurrent(null)).toBe(false);
  });
});

describe('parseRideKey', () => {
  it('номер поїздки й секрет із шістнадцяткових цифр', () => {
    expect(parseRideKey({ rideId: 12, secret: 'a'.repeat(32) })).toEqual({ rideId: 12, secret: 'a'.repeat(32) });
    expect(parseRideKey({ rideId: '12', secret: '0f'.repeat(32) })).toEqual({ rideId: 12, secret: '0f'.repeat(32) });
    for (const bad of [null, {}, { rideId: 0, secret: 'a'.repeat(32) }, { rideId: 1.5, secret: 'a'.repeat(32) }, { rideId: 3e9, secret: 'a'.repeat(32) }, { rideId: 1, secret: 'A'.repeat(32) }, { rideId: 1, secret: 'a'.repeat(31) }, { rideId: 1, secret: 'a'.repeat(65) }, { rideId: 1 }]) {
      expect(parseRideKey(bad)).toBeNull();
    }
  });
});

describe('parseRideBatch', () => {
  it('точки з часом телефона (мс або ISO), точність — до десятих; без `fixes` — порожній пакет', () => {
    expect(parseRideBatch({ sentAt: NOW, fixes: [{ t: NOW - 1000, lat: 50.77, lng: 29.24, acc: 7.26 }, { t: new Date(NOW).toISOString(), lat: 50.771, lng: 29.241 }] })).toEqual({
      sentAt: NOW,
      fixes: [
        { deviceAt: NOW - 1000, lat: 50.77, lng: 29.24, accuracy: 7.3 },
        { deviceAt: NOW, lat: 50.771, lng: 29.241, accuracy: null },
      ],
    });
    expect(parseRideBatch({})).toEqual({ sentAt: null, fixes: [] });
    expect(parseRideBatch(null)).toEqual({ sentAt: null, fixes: [] });
  });

  it('«Ні, я ще їду» — `stillRidingAt` годинника телефона; нечитаний час — як без нього', () => {
    expect(parseRideBatch({ sentAt: NOW, stillRidingAt: NOW - 2000 })).toEqual({ sentAt: NOW, fixes: [], stillRidingAt: NOW - 2000 });
    expect(parseRideBatch({ sentAt: NOW, stillRidingAt: 'так' })).toEqual({ sentAt: NOW, fixes: [] });
    expect(parseRideBatch({ sentAt: NOW, stillRidingAt: 12345 })).toEqual({ sentAt: NOW, fixes: [] });
  });

  it('сміття пропускається: без часу, неможливі координати, 0,0, рядки замість чисел, повтор часу, дата не з цього століття', () => {
    const fix = { t: NOW, lat: 50.77, lng: 29.24 };
    const parsed = parseRideBatch({
      sentAt: 'учора',
      fixes: [fix, { ...fix }, null, 'x', { lat: 50, lng: 29 }, { ...fix, t: NOW + 1, lat: 91 }, { ...fix, t: NOW + 2, lng: -181 }, { ...fix, t: NOW + 3, lat: 0, lng: 0 }, { ...fix, t: NOW + 4, lat: '50.77' }, { ...fix, t: 12345 }, { ...fix, t: NOW + 5, acc: -1 }, { ...fix, t: NOW + 6, acc: 'добра' }],
    });
    expect(parsed?.sentAt).toBeNull();
    expect(parsed?.fixes.map((f) => [f.deviceAt - NOW, f.accuracy])).toEqual([[0, null], [5, null], [6, null]]);
  });

  it('`fixes` не масив або довший за ліміт — null', () => {
    expect(parseRideBatch({ fixes: 'none' })).toBeNull();
    expect(parseRideBatch({ fixes: { 0: {} } })).toBeNull();
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ t: NOW + i, lat: 50.77, lng: 29.24 }));
    expect(parseRideBatch({ fixes: many(RIDE_BATCH_MAX) })?.fixes).toHaveLength(RIDE_BATCH_MAX);
    expect(parseRideBatch({ fixes: many(RIDE_BATCH_MAX + 1) })).toBeNull();
  });
});

describe('pressedAtMs', () => {
  it('мить натискання — за годинником сервера: скільки запит чекав мережі, не залежить від годинника телефона', () => {
    const phone = NOW + 7 * 60_000; // телефон поспішає на 7 хв
    expect(pressedAtMs({ pressedAt: phone - 40_000, sentAt: phone }, NOW)).toBe(NOW - 40_000);
    expect(pressedAtMs({ pressedAt: new Date(phone - 5000).toISOString(), sentAt: new Date(phone).toISOString() }, NOW)).toBe(NOW - 5000);
  });

  it('без полів, з натисканням «у майбутньому» чи з очікуванням довшим за добу — мить отримання', () => {
    expect(pressedAtMs({}, NOW)).toBe(NOW);
    expect(pressedAtMs({ pressedAt: NOW }, NOW)).toBe(NOW);
    expect(pressedAtMs({ pressedAt: NOW + 1000, sentAt: NOW }, NOW)).toBe(NOW);
    expect(pressedAtMs({ pressedAt: NOW - 3 * 86_400_000, sentAt: NOW }, NOW)).toBe(NOW);
  });
});

describe('fixBatches', () => {
  it('сирі точки збираються в пакети, якими прийшли', () => {
    const raw = (deviceAt: number, sentAt: number | null, receivedAt: number): RawFix => ({ deviceAt: new Date(deviceAt), lat: 50.77, lng: 29.24, accuracy: 5, sentAt: sentAt === null ? null : new Date(sentAt), receivedAt: new Date(receivedAt) });
    const batches = fixBatches([raw(NOW, NOW + 2000, NOW + 2500), raw(NOW + 1000, NOW + 2000, NOW + 2500), raw(NOW + 3000, null, NOW + 9000), raw(NOW + 15_000, NOW + 17_000, NOW + 17_400)]);
    expect(batches.map((b) => [b.sentAt, b.receivedAt, b.fixes.map((f) => f.deviceAt - NOW)])).toEqual([
      [NOW + 2000, NOW + 2500, [0, 1000]],
      [null, NOW + 9000, [3000]],
      [NOW + 17_000, NOW + 17_400, [15_000]],
    ]);
    expect(fixBatches([])).toEqual([]);
  });
});

describe('причина завершення', () => {
  it('природну причину розбору рішення сервера не перекриває; «сам завершив» — стає рішенням сервера', () => {
    expect(finalReason('alighted', 'expired')).toBe('alighted');
    expect(finalReason('silent', 'replaced')).toBe('silent');
    expect(finalReason('user', 'expired')).toBe('expired');
    expect(finalReason('user', 'replaced')).toBe('replaced');
    expect(finalReason('user', null)).toBe('user');
    expect(finalReason('user', 'щось')).toBe('user');
    expect(finalReason(null, null)).toBe('user');
    expect(isServerEndCause('expired')).toBe(true);
    expect(isServerEndCause('alighted')).toBe(false);
  });
});

describe('computeRide: `flushing`', () => {
  const plan = planOf('11', '2026-12-08 08:00');
  const startAt = scheduledAt(plan, '11-07', 'st_0043') - 2 * 60_000;
  const sim = new RideSim(plan, { start: startAt, seed: 1 });
  sim.at('there', 'st_0043').wait(180).ride('st_0007').wait(20);
  // усе одним пакетом, отриманим через 8 хв після останньої точки
  const lastT = sim.t;
  const receivedAt = lastT + 8 * 60_000;
  const rows: RawFix[] = sim.fixes().map((f) => ({ deviceAt: new Date(f.t), lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? null, sentAt: new Date(receivedAt), receivedAt: new Date(receivedAt) }));
  const opts = { boardStopId: 'st_0043', now: receivedAt, startedAt: startAt, endedAt: null, cfg: DEFAULT_RIDES_CONFIG };

  it('пакет щойно приніс точки — трек оцінюється станом на останню з них: поїздка триває', () => {
    const { match, summary } = computeRide(plan, rows, { ...opts, flushing: true });
    expect(match).toMatchObject({ phase: 'riding', endReason: null, stopsCounted: 3 });
    expect(summary).toMatchObject({ v: 1, phase: 'riding', stopsCounted: 3, lastStopId: 'st_0007', nextStopId: 'st_0094', line: { key: 'there' }, fixes: rows.length });
    expect(summary.legs[0]).toMatchObject({ key: 'there', direction: 'there', variantId: null, binding: { status: 'confident', trip: { tripId: '11-07' } } });
  });

  it('без нього (сторож) — та сама поїздка замовкла', () => {
    const { match } = computeRide(plan, rows, opts);
    expect(match).toMatchObject({ phase: 'ended', endReason: 'silent', stopsCounted: 3 });
    expect(compactTrack(match.track).every((p) => p.length === 5 && p[0] <= lastT)).toBe(true);
  });

  it('пакет із самих повторів: нової точки сервер не чув довше за `silentSec` — «на звʼязку» вже не рахується', () => {
    expect(computeRide(plan, rows, { ...opts, now: receivedAt + 60_000, flushing: true }).match.phase).toBe('riding');
    expect(computeRide(plan, rows, { ...opts, now: receivedAt + 6 * 60_000, flushing: true }).match).toMatchObject({ phase: 'ended', endReason: 'silent', stopsCounted: 3 });
  });

  it('точок немає — «зараз» лишається «зараз»', () => {
    expect(computeRide(plan, [], { ...opts, now: kyiv('2026-12-08 08:02'), startedAt: kyiv('2026-12-08 08:00'), flushing: true }).match.phase).toBe('waiting');
    expect(computeRide(plan, [], { ...opts, now: kyiv('2026-12-08 08:06'), startedAt: kyiv('2026-12-08 08:00'), flushing: true }).match).toMatchObject({ phase: 'ended', endReason: 'silent' });
  });
});

describe('rideView', () => {
  const row = { id: 5, status: 'active', phase: 'waiting', endReason: null, startedAt: new Date(NOW), endedAt: null, stopsCounted: 0, routeId: '11', summary: null };

  it('активна поїздка без підсумку: чекає, до першого балу — три зупинки', () => {
    expect(rideView(row, DEFAULT_RIDES_CONFIG)).toEqual({
      rideId: 5,
      status: 'active',
      phase: 'waiting',
      endReason: null,
      routeId: '11',
      startedAt: new Date(NOW).toISOString(),
      endedAt: null,
      stopsCounted: 0,
      minStops: 3,
      board: null,
      line: null,
      lastStopId: null,
      nextStopId: null,
      trip: null,
      alighting: null,
      sendEverySec: 15,
      reward: null,
    });
  });

  it('«схоже, ви вийшли»: активна поїздка, підсумок із виходом — зупинка, мить і строк `alightHoldSec`; завершена — без нього', () => {
    const summary = { v: 1, phase: 'ended', endReason: 'alighted', legs: [], alight: { stopId: 'st_0024', at: NOW } };
    const active = rideView({ ...row, phase: 'riding', summary }, DEFAULT_RIDES_CONFIG);
    expect(active.alighting).toEqual({ stopId: 'st_0024', at: new Date(NOW).toISOString(), since: new Date(NOW).toISOString(), until: new Date(NOW + 30_000).toISOString() });
    expect(active.phase).toBe('riding');
    // пакет із точкою виходу прийшов через 50 с: строк — від миті, коли сервер уперше побачив вихід
    const late = rideView({ ...row, phase: 'riding', summary: { ...summary, alight: { stopId: 'st_0024', at: NOW, seenAt: NOW + 50_000 } } }, DEFAULT_RIDES_CONFIG);
    expect(late.alighting).toEqual({ stopId: 'st_0024', at: new Date(NOW).toISOString(), since: new Date(NOW + 50_000).toISOString(), until: new Date(NOW + 80_000).toISOString() });
    expect(rideView({ ...row, status: 'ended', phase: 'ended', endReason: 'alighted', summary }, DEFAULT_RIDES_CONFIG).alighting).toBeNull();
    // інша причина в підсумку — питання немає
    expect(rideView({ ...row, phase: 'riding', summary: { ...summary, endReason: null } }, DEFAULT_RIDES_CONFIG).alighting).toBeNull();
  });

  it('`finalizing` для браузера вже «завершено»; причина сервера, якої немає в рядку, — «сам завершив»', () => {
    const ended = rideView({ ...row, status: 'finalizing', phase: 'ended', endReason: 'expired', endedAt: new Date(NOW + 60_000), stopsCounted: 4 }, DEFAULT_RIDES_CONFIG);
    expect(ended).toMatchObject({ status: 'ended', phase: 'ended', endReason: 'expired', endedAt: new Date(NOW + 60_000).toISOString(), stopsCounted: 4, nextStopId: null });
    expect(rideView({ ...row, status: 'ended', endReason: null }, DEFAULT_RIDES_CONFIG).endReason).toBe('user');
    // у рядку активної поїздки може лежати рішення сервера, яке ще не виконано, — браузеру його рано бачити
    expect(rideView({ ...row, endReason: 'replaced' }, DEFAULT_RIDES_CONFIG)).toMatchObject({ status: 'active', endReason: null });
  });
});

describe('computeRide: дірка в треку', () => {
  const plan = planOf('11', '2026-12-08 08:00');
  const startAt = scheduledAt(plan, '11-07', 'st_0043') - 8 * 60_000;
  const sim = new RideSim(plan, { start: startAt, seed: 1 });
  sim.at('there', 'st_0043').wait(480).ride('st_0007').wait(20);
  const all = sim.fixes();
  const early = all.filter((f) => f.t < startAt + 60_000);
  const middle = all.filter((f) => f.t >= startAt + 60_000 && f.t < startAt + 7 * 60_000);
  const late = all.filter((f) => f.t >= startAt + 7 * 60_000);
  const heardEarly = startAt + 61_000;
  const heardLate = Math.round(sim.t) + 1000;
  const raw = (fixes: typeof all, receivedAt: number): RawFix[] => fixes.map((f) => ({ deviceAt: new Date(f.t), lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? null, sentAt: new Date(receivedAt), receivedAt: new Date(receivedAt) }));
  const opts = { boardStopId: 'st_0043', now: heardLate, startedAt: startAt, endedAt: null, flushing: true, cfg: DEFAULT_RIDES_CONFIG };

  it('новіший пакет прийшов раніше за старший: розбір бачить кінець, але каже, де дірка й коли сервер почув точки за нею', () => {
    const { match, hole } = computeRide(plan, [...raw(early, heardEarly), ...raw(late, heardLate)], opts);
    expect(match).toMatchObject({ phase: 'ended', endReason: 'silent', stopsCounted: 0 });
    expect(hole).toEqual({ at: early[early.length - 1].t, heardAt: heardLate });
  });

  it('старший пакет дірку закрив — її немає, поїздка триває', () => {
    const { match, hole } = computeRide(plan, [...raw(early, heardEarly), ...raw(late, heardLate), ...raw(middle, heardLate + 400)], { ...opts, now: heardLate + 400 });
    expect(match).toMatchObject({ phase: 'riding', stopsCounted: 3 });
    expect(hole).toBeNull();
  });

  it('після «Завершити» дірку вже не чекають; тиша наприкінці треку — не дірка', () => {
    expect(computeRide(plan, [...raw(early, heardEarly), ...raw(late, heardLate)], { ...opts, endedAt: heardLate }).hole).toBeNull();
    const silent = computeRide(plan, raw(early, heardEarly), { ...opts, now: heardEarly + 6 * 60_000, flushing: false });
    expect(silent.match).toMatchObject({ phase: 'ended', endReason: 'silent' });
    expect(silent.hole).toBeNull();
  });
});
