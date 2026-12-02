/**
 * Львів: GTFS → датасет сайту (Docs/lviv-transport-2026-12.md). Маленький синтетичний фід з тими самими особливостями,
 * що в справжньому: код зупинки в дужках, тролейбус з route_type 3, календарі пн–пт / сб / нд / сб–нд, скорочений рейс,
 * інший шлях, нерівний час рейсів.
 */
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { validateTransportDataset, type TransportDataset } from './local-transport';
import { buildLvivDataset, cleanLvivName, lvivMode, lvivRouteId, lvivStopId, lvivTimepoints, timesByAnchors, type GtfsFiles } from './lviv-gtfs';
import { createLvivGtfsSync, type GtfsFetchResult, type LvivGtfsSync, type LvivGtfsSyncDeps } from './lviv-gtfs-sync';
import { computeTripTiming, parseClockMins, parseTimepoints } from './trip-timing';
import { buildZip } from './zip';
import { createTransportTestStore } from './transport-test-store';
import { createApp } from './create-app';
import { listenLocal } from './http-test-server';
import { adminAuthToken } from './middleware/require-admin';

const csv = (rows: string[][]): string => `${rows.map((r) => r.join(',')).join('\n')}\n`;
const hm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;

/** Рейс: [trip_id, route_id, service_id, direction_id, [stop_id, хвилина від півночі][]] */
type T = [string, string, string, string, Array<[string, number]>];

function feed(opts: { version?: string; startDate?: string; tripsOverride?: T[] } = {}): GtfsFiles {
  const trips: T[] = opts.tripsOverride ?? [
    // Т01: основний ланцюжок 1 → 2 → 3 → 4, назад 4 → 3 → 2 → 1
    ['t1', 'R1', 'WD', '0', [['1', 360], ['2', 363], ['3', 366], ['4', 370]]],
    ['t2', 'R1', 'WD', '0', [['1', 420], ['2', 423], ['3', 426], ['4', 430]]],
    // пікова година — довше (кінцева на 6 хв пізніше, середина на 5)
    ['t3', 'R1', 'WD', '0', [['1', 480], ['2', 486], ['3', 489], ['4', 496]]],
    // скорочений: 2 → 3 → 4
    ['t4', 'R1', 'SAT', '0', [['2', 500], ['3', 503], ['4', 507]]],
    ['t5', 'R1', 'WD', '1', [['4', 380], ['3', 384], ['2', 387], ['1', 390]]],
    // лише неділя, а в маршруту є субота — не береться
    ['t6', 'R1', 'SUN', '0', [['1', 600], ['2', 603], ['3', 606], ['4', 610]]],
    // Тр22 (route_type 3): основний 5 → 6 → 7, інший шлях 5 → 8 → 7; вихідні лише неділя → неділя стає «вихідними»
    ['p1', 'R2', 'MF', '0', [['5', 400], ['6', 405], ['7', 410]]],
    ['p2', 'R2', 'MF', '0', [['5', 430], ['6', 435], ['7', 440]]],
    ['p3', 'R2', 'SUN', '0', [['5', 460], ['8', 466], ['7', 472]]],
    ['p4', 'R2', 'WDSUN', '1', [['7', 500], ['6', 505], ['5', 510]]],
  ];
  return {
    'feed_info.txt': csv([
      ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
      ['Львівавтодор', 'https://example.org', 'uk', opts.startDate ?? '20261202', '20271201', opts.version ?? '6.510'],
    ]),
    'agency.txt': csv([['agency_id', 'agency_name', 'agency_url', 'agency_timezone'], ['A', 'ЛКП', 'https://atp.example', 'Europe/Kiev']]),
    'routes.txt': csv([
      ['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type', 'route_color'],
      ['R1', 'A', 'Т01', 'Вокзал - Центр', '0', 'FF0000'],
      ['R2', 'A', 'Тр22', 'Сихів - Площа', '3', '556b2f'],
    ]),
    'stops.txt': csv([
      ['stop_id', 'stop_code', 'stop_name', 'stop_lat', 'stop_lon'],
      ['1', '101', 'Вокзал (101)', '49.8396', '23.9945'],
      ['2', '102', '"Городоцька, 1 (102)"', '49.8400', '24.0000'],
      ['3', '103', 'Ринок (103)', '49.8410', '24.0300'],
      ['4', '104', 'Центр (104)', '49.8420', '24.0320'],
      ['5', '105', 'Сихів (105)', '49.8000', '24.0500'],
      ['6', '106', 'Стрийська (106)', '49.8100', '24.0400'],
      ['7', '107', 'Площа (107)', '49.8300', '24.0350'],
      ['8', '108', 'Науки (108)', '49.8150', '24.0450'],
      ['9', '109', 'Нікуди (109)', '49.8500', '24.0100'],
    ]),
    'calendar.txt': csv([
      ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
      ['WD', '1', '1', '1', '1', '1', '0', '0', '20261202', '20271201'],
      ['MF', '1', '1', '1', '1', '1', '0', '0', '20261202', '20271201'],
      ['SAT', '0', '0', '0', '0', '0', '1', '0', '20261202', '20271201'],
      ['SUN', '0', '0', '0', '0', '0', '0', '1', '20261202', '20271201'],
      ['WDSUN', '1', '1', '1', '1', '1', '0', '1', '20261202', '20271201'],
    ]),
    'trips.txt': csv([
      ['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign'],
      ...trips.map(([id, route, service, dir]) => [route, service, id, dir, `Кінцева (${id.length})`]),
    ]),
    'stop_times.txt': csv([
      ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
      ...trips.flatMap(([id, , , , times]) => times.map(([stop, min], i) => [id, hm(min), hm(min), stop, String(i + 1)])),
    ]),
  };
}

/** Хвилини рейсу на зупинках так, як їх порахує сайт */
function siteMinutes(d: TransportDataset, tripId: string): Record<string, number> {
  const trip = d.trips.find((t) => t.id === tripId)!;
  const route = d.routes.find((r) => r.id === trip.routeId)!;
  const variant = trip.variantId ? route.variants!.find((v) => v.id === trip.variantId)! : null;
  const key = trip.directionId === '0' ? 'orderBack' : 'orderThere';
  const chain = variant
    ? variant.stops.map((s) => s.stopId)
    : d.routeStops.filter((rs) => rs.routeId === route.id && (rs[key] ?? -1) > 0).sort((a, b) => a[key]! - b[key]!).map((rs) => rs.stopId);
  const seg = (a: string, b: string): number => d.segments.find((s) => s.routeId === route.id && s.fromStopId === a && s.toStopId === b)?.seconds ?? 0;
  const timing = computeTripTiming(chain, seg, {
    departureMins: parseClockMins(trip.departureTime)!,
    startStopId: trip.startStopId,
    endStopId: trip.endStopId,
    timepoints: parseTimepoints(trip.timepoints),
  });
  return Object.fromEntries(Object.entries(timing!.minsByStop).map(([k, v]) => [k, Math.round(v)]));
}

describe('lviv-gtfs: назви, id, вид транспорту', () => {
  it('прибирає код зупинки в дужках, транслітерує номер, тролейбус — за «Тр»', () => {
    expect(cleanLvivName('Галицьке перехрестя (593)')).toBe('Галицьке перехрестя');
    expect(cleanLvivName('Вул. Під Дубом (7) ')).toBe('Вул. Під Дубом');
    expect(cleanLvivName('Погулянка (197-01)')).toBe('Погулянка');
    expect(cleanLvivName('Пасічна (286-1)')).toBe('Пасічна');
    expect(lvivRouteId('А08а')).toBe('a08a');
    expect(lvivRouteId('Тр22')).toBe('tr22');
    expect(lvivRouteId('Т01')).toBe('t01');
    expect(lvivMode('3', 'Тр22')).toBe('trolleybus');
    expect(lvivMode('0', 'Т01')).toBe('tram');
    expect(lvivMode('3', 'А01')).toBe('bus');
    expect(lvivStopId('4563')).toBe('st_5004563');
  });
});

describe('lviv-gtfs: датасет', () => {
  const r = buildLvivDataset(feed());
  const d = r.dataset;

  it('проходить валідатор PUT', () => {
    expect(validateTransportDataset(JSON.parse(JSON.stringify(d))).errors).toEqual([]);
  });

  it('маршрути: id латиницею, номер як у фіді, кінцеві з основного ланцюжка «туди»', () => {
    expect(d.routes.map((x) => [x.id, x.shortName, x.fromName, x.toName])).toEqual([
      ['t01', 'Т01', 'Вокзал', 'Центр'],
      ['tr22', 'Тр22', 'Сихів', 'Площа'],
    ]);
    expect(d.stops.find((s) => s.id === 'st_5000002')!.name).toBe('Городоцька, 1');
    // зупинка без рейсів у датасет не йде
    expect(d.stops.some((s) => s.id === 'st_5000009')).toBe(false);
    expect((d.meta.routeColors as Record<string, string>).tr22).toMatch(/^#/);
  });

  it('календар: будні / вихідні; неділя — лише в маршруту без суботи', () => {
    const svc = Object.fromEntries(d.trips.map((t) => [t.id, t.serviceId]));
    expect(svc).toMatchObject({ t1: 'weekdays', t4: 'weekends', p1: 'weekdays', p3: 'weekends', p4: 'everyday' });
    expect(svc.t6).toBeUndefined();
    expect(r.stats.droppedTrips.otherWeekendDay).toBe(1);
  });

  it('скорочений рейс — startStopId, інший шлях — варіант «через …»', () => {
    const t4 = d.trips.find((t) => t.id === 't4')!;
    expect([t4.startStopId, t4.endStopId, t4.variantId]).toEqual(['st_5000002', null, null]);
    const route = d.routes.find((x) => x.id === 'tr22')!;
    expect(route.variants).toEqual([{ id: 'tr22-v1', directionId: '1', name: 'через Науки', stops: [{ stopId: 'st_5000005' }, { stopId: 'st_5000008' }, { stopId: 'st_5000007' }] }]);
    expect(d.trips.find((t) => t.id === 'p3')!.variantId).toBe('tr22-v1');
  });

  it('час на кожній зупинці на сайті = час GTFS (до хвилини)', () => {
    expect(siteMinutes(d, 't1')).toEqual({ st_5000001: 360, st_5000002: 363, st_5000003: 366, st_5000004: 370 });
    // пікова година: кінцева точно, середина — у межах 2 хв (опору ставимо лише від 2 хв)
    const t3 = siteMinutes(d, 't3');
    const gtfs3: Record<string, number> = { st_5000001: 480, st_5000002: 486, st_5000003: 489, st_5000004: 496 };
    expect(t3.st_5000004).toBe(496);
    for (const [k, v] of Object.entries(gtfs3)) expect(Math.abs(t3[k] - v)).toBeLessThan(2);
    expect(siteMinutes(d, 't5')).toEqual({ st_5000004: 380, st_5000003: 384, st_5000002: 387, st_5000001: 390 });
    expect(siteMinutes(d, 'p3')).toEqual({ st_5000005: 460, st_5000008: 466, st_5000007: 472 });
    expect(d.trips.find((t) => t.id === 't1')!.timepoints).toBeNull();
  });

  it('відбиток не залежить від версії й дат фіду, лише від розкладу', () => {
    const again = buildLvivDataset(feed({ version: '6.511', startDate: '20261203' }));
    expect(again.fingerprint).toBe(r.fingerprint);
    expect((again.dataset.meta.gtfs as { version: string }).version).toBe('6.511');
    const changed = buildLvivDataset(feed({ tripsOverride: [['t1', 'R1', 'WD', '0', [['1', 361], ['2', 364]]], ['p1', 'R2', 'MF', '0', [['5', 400], ['6', 405]]]] }));
    expect(changed.fingerprint).not.toBe(r.fingerprint);
  });

  it('звіт називає наближення', () => {
    expect(r.report).toContain('лише інший вихідний день 1');
    expect(r.report).toContain('| tr22 | Тр22 | тролейбус |');
  });
});

describe('lvivTimepoints', () => {
  it('без розходжень — лише відправлення; кінцева пізніше — опора на кінцевій; середина далеко — ще опора', () => {
    const cum = [0, 180, 360, 600];
    expect(lvivTimepoints(cum, [100, 103, 106, 110])).toEqual([{ k: 0, mins: 100 }]);
    expect(lvivTimepoints(cum, [100, 103, 106, 112]).map((a) => a.k)).toEqual([0, 3]);
    const anchors = lvivTimepoints(cum, [100, 108, 110, 112]);
    expect(anchors.map((a) => a.k)).toEqual([0, 1, 3]);
    expect(timesByAnchors(cum, anchors).map(Math.round)).toEqual([100, 108, 110, 112]);
  });
});

// ---------- синхронізація ----------

const zipOf = (files: GtfsFiles): Buffer => buildZip(Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text) })));

function syncWith(responses: Array<GtfsFetchResult | Error>) {
  const store = createTransportTestStore();
  const notes: string[] = [];
  const asked: Array<{ etag?: string | null }> = [];
  const deps: LvivGtfsSyncDeps = {
    fetchZip: async (_url, conditional) => {
      asked.push(conditional);
      const next = responses.shift();
      if (!next) throw new Error('no more responses');
      if (next instanceof Error) throw next;
      return next;
    },
    notify: async (html) => {
      notes.push(html);
      return true;
    },
    now: () => new Date('2026-12-02T10:00:00Z'),
    url: 'https://example.org/static.zip',
    minRoutes: 1,
  };
  return { store, notes, asked, run: createLvivGtfsSync(store.prisma, deps) };
}

describe('lviv-gtfs-sync', () => {
  it('новий розклад → у базу Львова + журнал + адмін-чат; той самий розклад — без запису; 304 — нічого', async () => {
    const ok = (version: string, etag: string): GtfsFetchResult => ({ status: 200, body: zipOf(feed({ version })), etag, lastModified: null });
    const { store, notes, asked, run } = syncWith([ok('1', '"a"'), ok('2', '"b"'), { status: 304 }]);

    const first = await run();
    expect(first.status).toBe('updated');
    expect(store.tables.transportRoute.filter((x) => x.cityCode === 'Lviv').map((x) => x.id)).toEqual(['t01', 'tr22']);
    expect(store.tables.transportRoute.some((x) => x.cityCode !== 'Lviv')).toBe(false);
    expect(store.tables.transportRevision.map((x) => [x.cityCode, x.source])).toEqual([['Lviv', 'gtfs']]);
    const meta = store.tables.transportMeta[0].payload as { gtfs: { etag: string; fingerprint: string } };
    expect(meta.gtfs.etag).toBe('"a"');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Львів');

    const second = await run();
    expect(second.status).toBe('unchanged');
    expect(asked[1]).toEqual({ etag: '"a"', lastModified: null });
    expect(store.tables.transportRevision).toHaveLength(1);

    expect((await run()).status).toBe('not-modified');
    expect(asked[2]).toEqual({ etag: '"b"', lastModified: null });
    expect(notes).toHaveLength(1);
  });

  it('зламаний архів — у базу нічого, адмін-чат один раз', async () => {
    const bad: GtfsFetchResult = { status: 200, body: Buffer.from('not a zip'), etag: null, lastModified: null };
    const { store, notes, run } = syncWith([bad, bad]);
    expect((await run()).status).toBe('invalid');
    expect((await run()).status).toBe('invalid');
    expect(store.tables.transportRoute ?? []).toEqual([]);
    expect(notes).toHaveLength(1);
  });

  it('dryRun не пише; мережа впала — error', async () => {
    const { store, run } = syncWith([{ status: 200, body: zipOf(feed()), etag: null, lastModified: null }, new Error('ECONNRESET')]);
    expect((await run({ dryRun: true })).status).toBe('dry-run');
    expect(store.tables.transportRoute ?? []).toEqual([]);
    expect(await run()).toMatchObject({ status: 'error', error: 'ECONNRESET' });
  });
});

describe('POST /admin/transport/gtfs-sync', () => {
  it('лише для адміна й лише для Львова; передає dryRun / force', async () => {
    const calls: Array<{ dryRun?: boolean; force?: boolean }> = [];
    const lvivGtfsSync: LvivGtfsSync = async (opts = {}) => {
      calls.push(opts);
      return { status: 'dry-run', feedVersion: '6.510' };
    };
    const store = createTransportTestStore();
    const app = await listenLocal(createApp({ prisma: store.prisma, adminPassword: 'pw', lvivGtfsSync }));
    try {
      const auth = { Authorization: adminAuthToken('pw') };
      await request(app).post('/admin/transport/gtfs-sync').send({ city: 'Lviv' }).expect(401);
      await request(app).post('/admin/transport/gtfs-sync').set(auth).send({ city: 'Korosten' }).expect(400);
      const res = await request(app).post('/admin/transport/gtfs-sync').set(auth).send({ city: 'lviv', dryRun: true }).expect(200);
      expect(res.body).toEqual({ status: 'dry-run', feedVersion: '6.510' });
      expect(calls).toEqual([{ dryRun: true, force: false }]);
    } finally {
      await app.close();
    }
  });
});
