import { describe, expect, it } from 'vitest';
import type { DirectWalk, Endpoint, Journey } from '@/pages/LocalTransportPage/journey';
import type { Schedule, ViberListing } from '@/types';
import { parseLocal } from '../nlu/parseLocal';
import type { KyivNow, TripIntent } from '../nlu/types';
import { KYIV_POINTS, metroTrip } from '../data/kyiv';
import { minsToClock as clockOf } from './intercity';
import { placesInNote } from '../nlu/notePlaces';
import { setStopPlaces } from '../nlu/places';
import { buildStopPlaces } from '../nlu/stopPlaces';
import { cityAsks, classify, composeStories, corridorCities, resolveDate, rideDepartures, ridesWanted } from './composeStories';
import { shareText } from './narrate';
import { cityAskKey, type CityRoute, type LocalPlanner, type Story, type StoryLeg } from './types';

/** п'ятниця 13.11.2026, 14:20 */
const NOW: KyivNow = { date: '2026-11-13', mins: 14 * 60 + 20 };
const hm = (h: number, m: number) => h * 60 + m;

const NAMES: Record<string, string> = {
  st_0079: 'ПТЛ',
  st_0049: 'м-н «Промінь»',
  st_0070: 'пл. Соборна (біля РБК)',
  st_0004: 'Автостанція',
  st_0090: 'Царське село',
  st_0019: 'Залізничний вокзал',
};
const COORDS: Record<string, [number, number]> = {
  st_0079: [50.75975, 29.28151],
  st_0049: [50.76699, 29.24245],
  st_0070: [50.76804, 29.24266],
  st_0004: [50.77398, 29.23669],
  st_0090: [50.76995, 29.26604],
  st_0019: [50.77417, 29.2951],
};

function bus(routeId: string, from: string, to: string, dep: number, arr: number): Journey {
  return {
    legs: [
      {
        kind: 'transit',
        routeId,
        tripId: `${routeId}-${dep}`,
        direction: 'back',
        variantId: null,
        boardStopId: from,
        alightStopId: to,
        depMins: dep,
        arrMins: arr,
        stopIds: [from, 'st_x', to],
        stopTimes: [dep, dep + 1, arr],
        patternIndex: 0,
        tripIndex: 0,
        boardPos: 0,
        alightPos: 2,
      },
    ],
    departMins: dep,
    arriveMins: arr,
    transfers: 0,
    walkMeters: 0,
    waitMins: 0,
  };
}

/** Автобус до зупинки, далі пішки до точки (місце без зупинки — напр., навпроти музичної школи) */
function busThenWalk(routeId: string, from: string, to: string, dep: number, arr: number, point: [number, number], meters: number, minutes: number): Journey {
  const j = bus(routeId, from, to, dep, arr);
  j.legs.push({ kind: 'walk', from: { stopId: to }, to: { lat: point[0], lng: point[1] }, depMins: arr, arrMins: arr + minutes, meters });
  return { ...j, arriveMins: arr + minutes, walkMeters: meters };
}

/** Посадка на Київ у центрі Малина: навпроти музичної школи (data/anchors.ts) */
const MUSIC_SCHOOL = '50.768095,29.241325';

function planner(table: Record<string, Journey[]>, walks: Record<string, DirectWalk> = {}): LocalPlanner {
  const key = (e: Endpoint) => (e.kind === 'stop' ? e.stopId : `${e.lat},${e.lng}`);
  return {
    plan: (from, to) => ({ journeys: table[`${key(from)}>${key(to)}`] ?? [], directWalk: walks[`${key(from)}>${key(to)}`] ?? null }),
    stopName: (id) => NAMES[id] ?? id,
    stopCoords: (id) => COORDS[id] ?? null,
  };
}

function sched(p: Partial<Schedule> & Pick<Schedule, 'id' | 'route' | 'departureTime'>): Schedule {
  return {
    maxSeats: 20,
    supportPhone: null,
    createdAt: '',
    updatedAt: '',
    activeWeekdays: [1, 2, 3, 4, 5, 6, 7],
    vehicleType: 'marshrutka',
    priceUah: 310,
    ...p,
  } as Schedule;
}

const kinds = (s: Story) => s.legs.map((l) => l.kind);
const intercity = (s: Story) => s.legs.find((l): l is Extract<StoryLeg, { kind: 'intercity' }> => l.kind === 'intercity')!;
const busLeg = (s: Story) => s.legs.find((l): l is Extract<StoryLeg, { kind: 'bus' }> => l.kind === 'bus')!;

describe('Київ (Святошин) → Малин, вокзал — пʼятниця, 14:20', () => {
  const intent = parseLocal('Як доїхати з Києва (Святошин) до Малина на вокзал', NOW).intent;
  const schedules = [
    sched({ id: 1, route: 'Kyiv-Malyn-Bucha', departureTime: '15:00', boardingPlace: 'м. Святошино' }),
    sched({ id: 2, route: 'Kyiv-Malyn', departureTime: '14:51', vehicleType: 'elektrichka', boardingPlace: 'Київ-Пас. (Приміський)', arrivalTime: '17:11', durationMinutes: 140, tripNumber: '6613', priceUah: 60, ticketPurchaseUrl: 'https://lnk.ua/x' }),
    sched({ id: 3, route: 'Kyiv-Malyn-Irpin', departureTime: '16:00', boardingPlace: 'м. Академмістечко' }),
  ];
  const p = planner({
    'st_0079>st_0019': [bus('8', 'st_0079', 'st_0019', hm(16, 24), hm(16, 26)), bus('7', 'st_0079', 'st_0019', hm(16, 28), hm(16, 33)), bus('7', 'st_0079', 'st_0019', hm(16, 41), hm(16, 46)), bus('8', 'st_0079', 'st_0019', hm(17, 24), hm(17, 26))],
    'st_0070>st_0019': [bus('8', 'st_0070', 'st_0019', hm(16, 46), hm(16, 56))],
  });
  const out = composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules, planner: p });

  it('дві історії — маршрутка й електричка — і питання «чим»', () => {
    expect(out.kind).toBe('stories');
    if (out.kind !== 'stories') return;
    expect(out.askMode).toBe(true);
    expect(out.stories.map((s) => s.mode)).toEqual(['marshrutka', 'elektrichka']);
  });

  it('маршрутка: вихід біля ПТЛ, автобус від найпізнішого прибуття (пʼятничний затор), раніший — як «якщо раніше»', () => {
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    expect(kinds(s)).toEqual(['intercity', 'wait', 'bus']);
    const ic = intercity(s);
    expect(ic.boardLabel).toBe('від метро «Святошин»');
    expect([ic.alightLabel, ic.alightMins, ic.alightApprox]).toEqual(['біля ПТЛ', hm(16, 22), true]);
    expect([ic.fromCity, ic.toCity]).toEqual(['Kyiv', 'Malyn']);
    expect(ic.later).toEqual(['16:00 від метро «Академмістечко»']);
    const b = busLeg(s);
    expect([b.routeId, b.depMins]).toEqual(['7', hm(16, 41)]);
    expect(b.note).toBe('Якщо приїдете раніше — №7 о 16:28, на місці о 16:33.');
    expect([s.arriveMins, s.arriveApprox]).toEqual([hm(16, 46), false]);
    expect(s.lead).toBe('Маршрутка о 15:00 від метро «Святошин», далі автобус №7 о 16:41. Малин · вокзал — о 16:46.');
  });

  it('електричка: сідати на Святошині (≈ +25 хв від Київ-Пас.), вокзал — без пересадки, точний час', () => {
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[1];
    expect(kinds(s)).toEqual(['intercity']);
    const ic = intercity(s);
    expect([ic.boardLabel, ic.boardMins, ic.boardApprox]).toEqual(['з платформи «Святошин»', hm(15, 16), true]);
    expect([s.arriveMins, s.arriveApprox]).toEqual([hm(17, 11), false]);
    expect(ic.ticketUrl).toBe('https://lnk.ua/x');
  });

  it('«електричкою» — лише електричка, без питання', () => {
    const only = parseLocal('електричкою з Києва (Святошин) до Малина на вокзал', NOW).intent;
    const r = composeStories({ intent: only, now: NOW, date: NOW.date, schedules, planner: p });
    expect(r.kind === 'stories' && r.stories.map((s) => s.mode)).toEqual(['elektrichka']);
    expect(r.kind === 'stories' && r.askMode).toBe(false);
  });
});

describe('Малин, Царське село → Київ — завтра зранку (субота)', () => {
  const intent = parseLocal('з Царського села до Києва завтра зранку', NOW).intent;
  const date = resolveDate(intent.when.day, NOW);
  const schedules = [
    sched({ id: 11, route: 'Malyn-Kyiv-Irpin', departureTime: '07:30', boardingPlace: 'Автостанція Малин', activeWeekdays: [1, 2, 3, 4, 5, 6] }),
    sched({ id: 12, route: 'Malyn-Kyiv-Irpin', departureTime: '08:30', boardingPlace: 'Автостанція Малин' }),
    sched({ id: 13, route: 'Malyn-Kyiv', departureTime: '09:48', vehicleType: 'elektrichka', boardingPlace: 'Малин', alightingPlace: 'Святошин', arrivalTime: '11:47', tripNumber: '6614', priceUah: 60 }),
  ];
  const point: [number, number] = [50.768095, 29.241325];
  const p = planner({
    [`st_0090>${MUSIC_SCHOOL}`]: [busThenWalk('9', 'st_0090', 'st_0070', hm(7, 9), hm(7, 15), point, 140, 2), busThenWalk('9', 'st_0090', 'st_0070', hm(8, 34), hm(8, 40), point, 140, 2)],
    'st_0090>st_0019': [bus('9', 'st_0090', 'st_0019', hm(8, 34), hm(8, 56))],
  });
  const out = composeStories({ intent, now: NOW, date, schedules, planner: p });

  it('маршрутка 07:30: №9 до центру й пішки навпроти музичної школи, посадка ≈07:35, із запасом ≥ 10 хв', () => {
    expect(date).toBe('2026-11-14');
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    expect(s.mode).toBe('marshrutka');
    expect(kinds(s)).toEqual(['bus', 'walk', 'wait', 'intercity', 'kyiv']);
    expect(busLeg(s).depMins).toBe(hm(7, 9));
    expect(s.legs[1]).toMatchObject({ kind: 'walk', meters: 140, toLabel: 'пл. Соборна, навпроти музичної школи' });
    expect(s.legs[2]).toEqual({ kind: 'wait', text: 'Чекайте у центрі, навпроти музичної школи (на боці площі): до відправлення 18 хв.' });
    const ic = intercity(s);
    expect([ic.boardLabel, ic.boardMins, ic.boardApprox, ic.usual]).toEqual(['з центру, навпроти музичної школи', hm(7, 35), true, false]);
    expect([s.leaveMins, s.arriveMins, s.arriveApprox, s.endLabel]).toEqual([hm(7, 9), hm(9, 0), true, 'Київ, метро «Академмістечко»']);
    const k = s.legs.find((l): l is Extract<StoryLeg, { kind: 'kyiv' }> => l.kind === 'kyiv')!;
    expect(k.mapsUrl).toContain('travelmode=transit');
  });

  it('електричка 6614: на вокзал №9, точний час у Святошині', () => {
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories.find((x) => x.mode === 'elektrichka')!;
    expect([s.arriveMins, s.arriveApprox, s.endLabel]).toEqual([hm(11, 47), false, 'Київ, платформа «Святошин»']);
  });
});

describe('пізно ввечері — міські автобуси вже не ходять', () => {
  it('маршрутка 20:00 до Царського села: вихід біля ПТЛ і пішки', () => {
    const intent = parseLocal('з Академмістечка до Царського села о 20:00', NOW).intent;
    const schedules = [sched({ id: 21, route: 'Kyiv-Malyn-Irpin', departureTime: '20:00', boardingPlace: 'м. Академмістечко' })];
    const out = composeStories({ intent, now: NOW, date: NOW.date, schedules, planner: planner({}) });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    const walk = s.legs.find((l): l is Extract<StoryLeg, { kind: 'walk' }> => l.kind === 'walk')!;
    expect(walk.late).toBe(true);
    expect(intercity(s).alightLabel).toBe('біля ПТЛ');
    expect(s.endNote).toBe('міські автобуси вже не ходять');
    expect(s.lead).toContain('Міські автобуси вже не ходять');
  });
});

describe('поїздка містом', () => {
  it('Царське село → вокзал: найближчий автобус після «зараз»', () => {
    const intent = parseLocal('автобусом з Царського села на вокзал', NOW).intent;
    const p = planner({ 'st_0090>st_0019': [bus('9', 'st_0090', 'st_0019', hm(8, 34), hm(8, 56)), bus('9', 'st_0090', 'st_0019', hm(15, 24), hm(15, 50))] });
    const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: [], planner: p });
    if (out.kind !== 'stories') throw new Error(out.kind);
    expect(out.stories[0].mode).toBe('city_bus');
    expect(busLeg(out.stories[0]).depMins).toBe(hm(15, 24));
  });
});

describe('форма поїздки', () => {
  const shape = (text: string) => classify(parseLocal(text, NOW).intent);
  it('рідне місто — Малин; невідоме — питаємо; поза зоною — кажемо чесно', () => {
    expect(shape('мені в Київ на Святошин')).toMatchObject({ kind: 'from_malyn', kyivPoint: 'kyiv.sviatoshyn' });
    expect(shape('до Малина').kind).toBe('ask_from');
    expect(shape('з Житомира в Малин')).toMatchObject({ kind: 'to_malyn', far: 'Zhytomyr', kyivPoint: null });
    expect(shape('мені в Житомир завтра')).toMatchObject({ kind: 'from_malyn', far: 'Zhytomyr' });
    expect(shape('з Києва до Житомира')).toEqual({ kind: 'outside', city: 'Kyiv' });
    expect(shape('з Коростеня в Малин')).toMatchObject({ kind: 'to_malyn', far: 'Korosten', kyivPoint: null });
    expect(shape('мені в Коростень')).toMatchObject({ kind: 'from_malyn', far: 'Korosten' });
    expect(shape('з Києва до Коростеня')).toEqual({ kind: 'kyiv_korosten', to: 'Korosten', kyivPoint: null, kyivDetail: null, korostenDetail: null });
    expect(shape('з Коростеня на Святошин')).toMatchObject({ kind: 'kyiv_korosten', to: 'Kyiv', kyivPoint: 'kyiv.sviatoshyn' });
    expect(shape('з Житомира до Коростеня')).toEqual({ kind: 'outside', city: 'Zhytomyr' });
    expect(shape('чи є попутка з Києва в Малин сьогодні')).toEqual({ kind: 'poputky', fromCity: 'Kyiv', toCity: 'Malyn' });
    expect(shape('попутка до Києва ввечері')).toEqual({ kind: 'poputky', fromCity: 'Malyn', toCity: 'Kyiv' });
    expect(shape('автобусом з Царського села на вокзал').kind).toBe('intra');
    expect(shape('з Ковалівки до Малина')).toEqual({ kind: 'unknown_place', words: ['Ковалівки'] });
    expect(shape('яка погода в Малині').kind).toBe('not_trip');
  });
});

describe('попутки, ціна, контакти', () => {
  const ask = (text: string, extra: Partial<Parameters<typeof composeStories>[0]> = {}) =>
    composeStories({ intent: parseLocal(text, NOW).intent, now: NOW, date: NOW.date, schedules: [], planner: null, ...extra });
  const listing = (over: Partial<ViberListing>): ViberListing =>
    ({ id: 1, senderName: 'Олег', listingType: 'driver', route: 'Kyiv-Malyn', date: NOW.date, departureTime: '18:00', seats: 2, notes: 'від м. Житомирська', priceUah: 250, isActive: true, createdAt: '', updatedAt: '', ...over }) as ViberListing;

  it('попутки: оголошення водіїв за часом, без телефонів; пасажирів лише рахуємо; посилання на дошку', () => {
    const out = ask('чи є попутка з Києва в Малин сьогодні', {
      listings: [
        listing({ id: 3, departureTime: '19:30', phone: '380501112233' }),
        listing({ id: 2, departureTime: '17:00', notes: null, priceUah: null, seats: null, senderName: null }),
        listing({ id: 4, listingType: 'passenger' }),
        listing({ id: 5, isActive: false }),
      ],
    });
    expect(out).toMatchObject({ kind: 'poputky', fromLabel: 'Київ', toLabel: 'Малин', more: 0, passengers: 1, boardUrl: '/mizhgorodski?type=carpool&from=Kyiv&to=Malyn&date=2026-11-13' });
    if (out.kind !== 'poputky') return;
    expect(out.rides).toEqual([
      { id: 2, time: '17:00', seats: null, priceUah: null, notes: null, name: null },
      { id: 3, time: '19:30', seats: 2, priceUah: 250, notes: 'від м. Житомирська', name: 'Олег' },
    ]);
    expect(JSON.stringify(out)).not.toContain('380501112233');
  });

  it('попуток немає — порожній список, а не вигадані рейси; понад пʼять — «ще N»', () => {
    expect(ask('попутка до Києва завтра')).toMatchObject({ kind: 'poputky', fromCity: 'Malyn', toCity: 'Kyiv', rides: [], more: 0 });
    const many = ask('попутка до Києва', { listings: Array.from({ length: 7 }, (_, i) => listing({ id: i + 1 })) });
    expect(many.kind === 'poputky' && [many.rides.length, many.more]).toEqual([5, 2]);
  });

  it('попутки на частину дня чи час: лише відповідні; якщо таких немає — усі за день з приміткою', () => {
    const listings = [listing({ id: 1, departureTime: '06:00' }), listing({ id: 2, departureTime: '08:20-08:30' }), listing({ id: 3, departureTime: '14:11' }), listing({ id: 4, departureTime: null })];
    const morning = ask('попутка до Києва завтра зранку', { listings });
    expect(morning.kind === 'poputky' && morning.rides.map((r) => r.id)).toEqual([1, 2, 4]);
    expect(morning.kind === 'poputky' && morning.notice).toBeUndefined();
    const after = ask('попутка до Києва завтра о 14:00', { listings });
    expect(after.kind === 'poputky' && after.rides.map((r) => r.id)).toEqual([3, 4]);
    const evening = ask('попутка до Києва завтра ввечері', { listings: listings.slice(0, 3) });
    expect(evening.kind === 'poputky' && [evening.rides.length, evening.notice]).toEqual([3, 'На цей час оголошень немає — ось усі за день.']);
  });

  it('ціна — лише з даних: розклад коридору й тариф міста; чого немає — так і кажемо', () => {
    const rows = [
      { vehicleType: 'marshrutka', priceUah: 310 },
      { vehicleType: 'marshrutka', priceUah: 310 },
      { vehicleType: 'elektrichka', priceUah: 60 },
      { vehicleType: 'elektrichka', priceUah: 75 },
    ] as Schedule[];
    expect(ask('скільки коштує маршрутка до Києва', { schedules: rows })).toEqual({
      kind: 'price',
      lines: [{ label: 'Маршрутка Київ ↔ Малин', price: '310 грн', note: 'за місце, в один бік' }],
    });
    const all = ask('скільки коштує проїзд', { schedules: rows, cityFare: 25 });
    expect(all.kind === 'price' && all.lines.map((l) => [l.label, l.price])).toEqual([
      ['Маршрутка Київ ↔ Малин', '310 грн'],
      ['Електричка Київ ↔ Малин', '60–75 грн'],
      ['Попутка', 'за домовленістю'],
      ['Міський автобус Малина', '25 грн'],
    ]);
    const city = ask('скільки коштує автобус з Царського села на вокзал', { schedules: rows });
    expect(city).toEqual({ kind: 'price', lines: [{ label: 'Міський автобус Малина', price: null, note: 'одна поїздка' }] });
  });

  it('«телефон зубастика» — картка контактів; ціна й контакти розклад коридору питають самі', () => {
    expect(ask('телефон зубастика')).toEqual({ kind: 'contact' });
    expect(corridorCities(classify(parseLocal('скільки коштує маршрутка до Києва', NOW).intent))).toEqual({ from: 'Malyn', to: 'Kyiv' });
    expect(corridorCities(classify(parseLocal('скільки коштує автобус з Царського села на вокзал', NOW).intent))).toBeNull();
    expect(corridorCities(classify(parseLocal('телефон зубастика', NOW).intent))).toBeNull();
  });
});

describe('попутки серед варіантів', () => {
  const ride = (s: Story) => s.legs.find((l): l is Extract<StoryLeg, { kind: 'ride' }> => l.kind === 'ride')!;
  const listing = (over: Partial<ViberListing>): ViberListing =>
    ({ id: 1, senderName: 'Олег Петренко', listingType: 'driver', route: 'Malyn-Kyiv', date: '2026-11-14', departureTime: '07:00', seats: 2, notes: null, priceUah: 250, isActive: true, createdAt: '', updatedAt: '', ...over }) as ViberListing;
  const schedules = [sched({ id: 11, route: 'Malyn-Kyiv-Irpin', departureTime: '07:30', boardingPlace: 'Автостанція Малин' })];
  const p = planner({
    'st_0090>st_0049': [bus('9', 'st_0090', 'st_0049', hm(6, 40), hm(6, 47)), bus('9', 'st_0090', 'st_0049', hm(7, 9), hm(7, 16))],
    'st_0070>st_0019': [bus('8', 'st_0070', 'st_0019', hm(20, 0), hm(20, 10))],
  });
  const notePlaces = (note: string, dir: 'from_malyn' | 'to_malyn') => placesInNote(note, [], dir);
  const ask = (text: string, listings: ViberListing[], extra: Partial<Parameters<typeof composeStories>[0]> = {}) => {
    const intent = parseLocal(text, NOW).intent;
    const out = composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules, planner: p, listings, notePlaces, ...extra });
    if (out.kind !== 'stories') throw new Error(out.kind);
    return out;
  };

  it('транспорт не названо — попутка стає варіантом поруч із маршруткою; прибуття = виїзд + 1 год 35 хв, завжди «≈»', () => {
    const out = ask('з Малина до Києва завтра зранку', [listing({ id: 7 }), listing({ id: 8, listingType: 'passenger' }), listing({ id: 9, departureTime: null })]);
    expect(out.stories.map((s) => s.mode).sort()).toEqual(['marshrutka', 'poputka']);
    expect(out.askMode).toBe(true);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(s.id).toBe('ride-7');
    expect([s.leaveMins, s.arriveMins, s.arriveApprox]).toEqual([hm(7, 0), hm(8, 35), true]);
    expect(ride(s)).toMatchObject({ depMins: hm(7, 0), arrMins: hm(8, 35), driveMinutes: 95, traffic: false, boardAssumed: true, alightAssumed: true });
    expect(ride(s).boardLabel).toBe('з центру, від «Промінь»');
    expect(s.priceUah).toBe(250);
    expect(s.lead).toBe('Попутка о 07:00 з центру, від «Промінь». Київ — приблизно о 08:35.');
    // оголошення без часу у варіанти не йде — лише в «ще N на дошці»; пасажирів не рахуємо
    expect(out.rides).toEqual({ more: 1, boardUrl: '/mizhgorodski?type=carpool&from=Malyn&to=Kyiv&date=2026-11-14', traffic: false });
  });

  it('час із заторами приходить ззовні й позначається; без нього — сталий', () => {
    const out = ask('з Малина до Києва завтра зранку', [listing({ id: 7 })], { driveMinutes: (dep) => ({ minutes: dep === hm(7, 0) ? 112 : 95, traffic: true }) });
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(s.arriveMins).toBe(hm(8, 52));
    expect(ride(s).traffic).toBe(true);
    expect(out.rides?.traffic).toBe(true);
  });

  it('до посадки в центрі — міським автобусом, бути за 5 хв до виїзду водія', () => {
    const out = ask('з Царського села до Києва завтра зранку', [listing({ id: 7 })]);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(kinds(s)).toEqual(['bus', 'wait', 'ride']);
    expect(busLeg(s)).toMatchObject({ routeId: '9', depMins: hm(6, 40), arrMins: hm(6, 47) });
    expect(s.leaveMins).toBe(hm(6, 40));
    expect(s.legs[1]).toEqual({ kind: 'wait', text: 'Будьте на місці о 06:55 — водій виїжджає о 07:00.' });
  });

  it('місця з примітки водія: посадка в Малині й точка в Києві з підказкою метро', () => {
    const out = ask('з Малина до Житомирської завтра зранку', [listing({ id: 7, notes: 'заберу з вокзалу, їду до Академмістечка' })]);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(ride(s)).toMatchObject({ boardAssumed: false, alightAssumed: false, alightLabel: 'біля метро «Академмістечко»' });
    expect(ride(s).boardLabel).toContain('вокзал');
    // просили «Житомирську» — кінець історії там: висадка 08:35 + метро (1 перегін, очікування, вхід і вихід ≈ 10 хв)
    expect(s.endLabel).toBe('Київ, метро «Житомирська»');
    expect(s.arriveMins).toBe(hm(8, 45));
    expect(s.endNote).toBeNull();
    const m = s.legs[s.legs.length - 1] as Extract<StoryLeg, { kind: 'metro' }>;
    expect(m.kind).toBe('metro');
    expect([m.segments[0].from.name, m.segments[0].to.name, m.segments[0].hops, m.depMins, m.arrMins]).toEqual(['Академмістечко', 'Житомирська', 1, hm(8, 35), hm(8, 45)]);
  });

  it('«заберу по місту» — без дороги до центру; київську точку не названо — «зазвичай Академмістечко»', () => {
    const out = ask('з Царського села до Києва завтра зранку', [listing({ id: 7, notes: 'Є місця; Заберу по місту' })]);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(kinds(s)).toEqual(['ride']);
    expect(s.leaveMins).toBe(hm(7, 0));
    expect(ride(s)).toMatchObject({ boardLabel: 'по місту — домовтесь, де сісти', boardAssumed: false, alightLabel: 'у Києві, зазвичай біля метро «Академмістечко»', alightAssumed: true });
  });

  it('«до вокзалу» в оголошенні з Малина — це київський вокзал, а посадка лишається в центрі', () => {
    const out = ask('з Малина до Києва завтра зранку', [listing({ id: 7, notes: 'до вокзалу' })]);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(ride(s)).toMatchObject({ boardAssumed: true, alightAssumed: false, alightLabel: 'біля вокзалу Київ-Пасажирський' });
  });

  it('«бути до» — лише попутки, що встигають із запасом 10 хв; найпізніша перша', () => {
    const list = [listing({ id: 1, departureTime: '06:00' }), listing({ id: 2, departureTime: '07:00' }), listing({ id: 3, departureTime: '07:30' })];
    const out = ask('з Малина до Києва завтра бути до 9:00', list);
    // 07:30 + 95 + 10 = 09:15 — не встигає
    expect(out.stories.filter((s) => s.mode === 'poputka').map((s) => s.id)).toEqual(['ride-1', 'ride-2']);
    expect(rideDepartures({ intent: parseLocal('з Малина до Києва завтра бути до 9:00', NOW).intent, now: NOW, date: '2026-11-14', listings: list })).toEqual(['07:30', '07:00', '06:00']);
  });

  it('не більше трьох варіантів, решта — «ще N»; частина дня відсікає вечірні', () => {
    const list = ['06:00', '06:30', '07:00', '08:00', '19:00'].map((t, i) => listing({ id: i + 1, departureTime: t }));
    const out = ask('з Малина до Києва завтра зранку', list);
    expect(out.stories.filter((s) => s.mode === 'poputka').map((s) => s.id)).toEqual(['ride-1', 'ride-2', 'ride-3']);
    expect(out.rides?.more).toBe(2);
  });

  it('названо лише маршрутку — попуток немає; «попутка» сама — дошка; разом — обидва без питання', () => {
    expect(ask('з Малина до Києва завтра зранку маршруткою', [listing({ id: 7 })]).stories.map((s) => s.mode)).toEqual(['marshrutka']);
    expect(ridesWanted([])).toBe(true);
    expect(ridesWanted(['poputka'])).toBe(false);
    expect(ridesWanted(['marshrutka'])).toBe(false);
    expect(ridesWanted(['marshrutka', 'poputka'])).toBe(true);
    const intent = parseLocal('попутка з Малина до Києва завтра', NOW).intent;
    expect(composeStories({ intent, now: NOW, date: '2026-11-14', schedules, planner: p, listings: [listing({ id: 7 })] }).kind).toBe('poputky');
  });

  it('з Києва в Малин: висадка в центрі, далі містом від найпізнішого прибуття; без розкладу — самі попутки', () => {
    const intent = parseLocal('з Києва до Малина на вокзал завтра ввечері', NOW).intent;
    const out = composeStories({
      intent,
      now: NOW,
      date: '2026-11-14',
      schedules: [],
      planner: p,
      notePlaces,
      listings: [listing({ id: 5, route: 'Kyiv-Malyn', departureTime: '18:00-18:30', notes: 'від м. Житомирська' })],
    });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    expect(out.askMode).toBe(false);
    expect(kinds(s)).toEqual(['ride', 'wait', 'bus']);
    expect(ride(s)).toMatchObject({ boardLabel: 'від метро «Житомирська»', boardAssumed: false, alightLabel: 'у центрі, біля РБК', alightAssumed: true, arrMins: hm(19, 35) });
    // автобус — після 19:35 + 10 хв запізнення + 3 хв на пересадку
    expect(busLeg(s).depMins).toBe(hm(20, 0));
    expect([s.arriveMins, s.arriveApprox]).toEqual([hm(20, 10), true]);
  });

  it('автобуси вже не ходять, а пішки далеко — не женемо пішки, а радимо попросити водія довезти', () => {
    const intent = parseLocal('з Києва до Малина на вокзал завтра ввечері', NOW).intent;
    const out = composeStories({ intent, now: NOW, date: '2026-11-14', schedules: [], planner: planner({}), listings: [listing({ id: 5, route: 'Kyiv-Malyn', departureTime: '21:00' })] });
    if (out.kind !== 'stories') throw new Error(out.kind);
    expect(kinds(out.stories[0])).toEqual(['ride']);
    expect(out.stories[0].arriveMins).toBe(hm(22, 35));
    expect(out.stories[0].endNote).toBe('міські автобуси вже не ходять — попросіть водія довезти до місця');
  });
});

describe('кінцева точка в Києві — та, яку просили', () => {
  const schedules = [sched({ id: 21, route: 'Malyn-Kyiv-Bucha', departureTime: '07:30', boardingPlace: 'Автостанція Малин', alightingPlace: 'м. Святошино' })];
  const story = (text: string, s = schedules) => {
    const intent = parseLocal(text, NOW).intent;
    const out = composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules: s, planner: null });
    if (out.kind !== 'stories') throw new Error(out.kind);
    return out.stories[0];
  };

  it('«до Києва вокзал» маршруткою до Святошина: кінець — вокзал, час = висадка + метро (5 перегонів + вхід і вихід)', () => {
    const s = story('з малина до вокзалу в києві завтра маршруткою');
    const ic = intercity(s);
    // рядок маршрутки лишає свою висадку
    expect([ic.alightLabel, ic.alightMins]).toEqual(['біля метро «Святошин»', hm(9, 0)]);
    const m = s.legs[s.legs.length - 1] as Extract<StoryLeg, { kind: 'metro' }>;
    expect(m).toMatchObject({ kind: 'metro', minutes: 20, depMins: hm(9, 0), arrMins: hm(9, 20), priceUah: 30, closed: false });
    expect(m.segments[0].towards.name).toBe('Лісова');
    expect([s.endLabel, s.arriveMins, s.arriveApprox]).toEqual(['Київ, вокзал Київ-Пасажирський', hm(9, 20), true]);
    expect(s.lead).toBe('Маршрутка о 07:30 з автостанції, далі метро до «Вокзальна». Київ, вокзал Київ-Пасажирський — приблизно о 09:20.');
  });

  it('будь-яка станція з пересадкою: «на Позняки» — через «Палац спорту»', () => {
    const s = story('з малина на позняки завтра маршруткою');
    const m = s.legs[s.legs.length - 1] as Extract<StoryLeg, { kind: 'metro' }>;
    expect(m.transfers.map((t) => [t.from.name, t.to.name])).toEqual([['Театральна', 'Золоті ворота']]);
    // за «Видубичами» зараз автобус замість метро
    expect(m.segments.map((x) => [x.line, x.to.name, x.bus])).toEqual([['M1', 'Театральна', null], ['M3', 'Видубичі', null], ['M3', 'Позняки', '318']]);
    expect(s.endLabel).toBe('Київ, метро «Позняки»');
    expect(s.arriveMins).toBeGreaterThan(hm(9, 30));
    // текст не видає автобус-замінник за метро
    expect(s.lead).toContain('далі метро до «Видубичі», далі автобус №318 замість метро до «Позняки».');
    expect(shareText(s, (id) => id, 'Як доїхати')).toContain('пересадка «Театральна» → «Золоті ворота», від «Видубичі» до «Позняки» — автобус №318 замість метро, ≈ ');
  });

  it('електричкою до Борщагівки й далі на Позняки: міська електричка до «Видубичів», а звідти — автобус замість метро, так і сказано', () => {
    const train = [sched({ id: 59, route: 'Malyn-Kyiv', vehicleType: 'elektrichka', departureTime: '06:58', arrivalTime: '09:06', boardingPlace: 'Малин', alightingPlace: 'Борщагівка', tripNumber: '6610', priceUah: 60 })];
    // середа 18.11.2026 — як у зверненні власника
    const now = { date: '2026-11-17', mins: hm(17, 0) };
    const intent = parseLocal('з малина на позняки електричкою завтра', now).intent;
    const out = composeStories({ intent, now, date: '2026-11-18', schedules: train, planner: null });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    expect(kinds(s)).toEqual(['intercity', 'ring', 'metro']);
    const m = s.legs[2] as Extract<StoryLeg, { kind: 'metro' }>;
    expect(m.segments.map((x) => [x.from.name, x.to.name, x.bus])).toEqual([['Видубичі', 'Позняки', '318']]);
    expect(s.lead).toBe('Електричка 6610 о 06:58 з вокзалу, далі міська електричка Б09 о 09:15 з платформи «Борщагівка», далі автобус №318 замість метро до «Позняки». Київ, метро «Позняки» — приблизно о 10:09.');
    expect(shareText(s, (id) => id, 'Як доїхати')).toContain('— автобус №318 замість метро «Видубичі» → «Позняки», ≈ 19 хв');
  });

  it('точка не на метро, але на кільці міської електрички: далі — рейс за розкладом, час точний', () => {
    const s = story('з малина до борщагівки завтра маршруткою');
    expect(s.endLabel).toBe('Київ, платформа «Борщагівка»');
    // маршрутка ≈ 09:00 біля метро «Святошин»; запас на приблизне прибуття, 4 хв до платформи, 4 хв на посадку → Б10 о 09:38
    const r = s.legs[s.legs.length - 1] as Extract<StoryLeg, { kind: 'ring' }>;
    expect(r).toMatchObject({ kind: 'ring', depMins: hm(9, 38), arrMins: hm(9, 45), walkBeforeMin: 4, walkAfterMin: 0, priceUah: 30 });
    expect([r.ride.train, r.ride.dir]).toEqual(['Б10', 'ccw']);
    expect([s.arriveMins, s.arriveApprox, s.endNote]).toEqual([hm(9, 45), false, null]);
    expect(s.lead).toBe('Маршрутка о 07:30 з автостанції, далі міська електричка Б10 о 09:38 з платформи «Святошин». Київ, платформа «Борщагівка» — о 09:45.');
  });

  it('у зворотний бік історія починається з метро: вийти раніше на час дороги до посадки', () => {
    const back = [sched({ id: 22, route: 'Kyiv-Malyn-Bucha', departureTime: '15:00', boardingPlace: 'м. Святошино' })];
    const s = story('з лівобережної в малин сьогодні маршруткою', back);
    expect(kinds(s)[0]).toBe('metro');
    const ic = intercity(s);
    expect(ic.boardMins).toBe(hm(15, 0));
    // Лівобережна → Святошин: 12 перегонів × 158 с + очікування 180 с + вхід і вихід 240 с ≈ 39 хв
    expect(s.leaveMins).toBe(hm(14, 21));
    const m = s.legs[0] as Extract<StoryLeg, { kind: 'metro' }>;
    expect([m.depMins, m.arrMins, m.segments[0].towards.name]).toEqual([hm(14, 21), hm(15, 0), 'Академмістечко']);
  });
});

describe('центр Малина: висадка біля РБК, посадка навпроти музичної школи', () => {
  it('з Києва «в Малин» — маршрутка довозить до центру: зупинка біля РБК', () => {
    const intent = parseLocal('з Києва в Малин сьогодні маршруткою', NOW).intent;
    const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: [sched({ id: 31, route: 'Kyiv-Malyn-Irpin', departureTime: '16:00', boardingPlace: 'м. Академмістечко' })], planner: null });
    if (out.kind !== 'stories') throw new Error(out.kind);
    expect(intercity(out.stories[0]).alightLabel).toBe('у центрі, біля РБК');
    expect(out.stories[0].endLabel).toBe('Малин, Центр, пл. Соборна (РБК)');
  });

  it('з Малина в Київ — у центрі маршрутка бере навпроти музичної школи (слова власника, 2026-11-18)', () => {
    const intent = parseLocal('з центру до Києва завтра зранку маршруткою', NOW).intent;
    const out = composeStories({ intent, now: NOW, date: '2026-11-14', schedules: [sched({ id: 32, route: 'Malyn-Kyiv-Irpin', departureTime: '07:30', boardingPlace: 'Автостанція Малин' })], planner: planner({}) });
    if (out.kind !== 'stories') throw new Error(out.kind);
    expect(out.stories[0].legs[0].kind).toBe('intercity');
    expect(intercity(out.stories[0]).boardLabel).toBe('з центру, навпроти музичної школи');
  });

  it('від зупинки поруч — пішки до місця навпроти музичної школи: міської зупинки там немає', () => {
    setStopPlaces(buildStopPlaces([{ id: 'st_0031', name: 'Кооперативний ринок' }]));
    const base = parseLocal('з центру до Києва завтра зранку маршруткою', NOW).intent;
    const intent: TripIntent = { ...base, from: { id: 'st_0031', text: 'з Кооперативного ринку' } };
    const p = planner({}, { [`st_0031>${MUSIC_SCHOOL}`]: { meters: 210, minutes: 3 } });
    const out = composeStories({ intent, now: NOW, date: '2026-11-14', schedules: [sched({ id: 33, route: 'Malyn-Kyiv-Irpin', departureTime: '07:30', boardingPlace: 'Автостанція Малин' })], planner: p });
    setStopPlaces([]);
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    expect(kinds(s)).toEqual(['walk', 'wait', 'intercity', 'kyiv']);
    expect(s.legs[0]).toMatchObject({ kind: 'walk', meters: 210, toLabel: 'пл. Соборна, навпроти музичної школи' });
    expect([s.leaveMins, intercity(s).boardMins]).toEqual([hm(7, 22), hm(7, 35)]);
  });

  it('попутка без місця в примітці лишається від «Промінь» — про попутки власник не казав', () => {
    const intent = parseLocal('з Царського села до Києва завтра зранку', NOW).intent;
    const listing = { id: 5, senderName: 'Олег', listingType: 'driver', route: 'Malyn-Kyiv', date: '2026-11-14', departureTime: '07:30', seats: 2, notes: null, priceUah: 250, isActive: true, createdAt: '', updatedAt: '' } as ViberListing;
    const p = planner({ 'st_0090>st_0049': [bus('9', 'st_0090', 'st_0049', hm(7, 9), hm(7, 16))] });
    const out = composeStories({ intent, now: NOW, date: '2026-11-14', schedules: [], planner: p, listings: [listing] });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    expect(s.legs.find((l) => l.kind === 'ride')).toMatchObject({ boardLabel: 'з центру, від «Промінь»', boardAssumed: true });
    expect(busLeg(s).toStopId).toBe('st_0049');
  });
});

describe('метро поза годинами роботи', () => {
  it('пізня маршрутка: метро вже зачинене — час лишається до висадки, і про це сказано', () => {
    const intent = parseLocal('з малина до вокзалу в києві завтра маршруткою', NOW).intent;
    const out = composeStories({ intent, now: NOW, date: '2026-11-14', schedules: [sched({ id: 41, route: 'Malyn-Kyiv-Bucha', departureTime: '21:20', boardingPlace: 'Автостанція Малин', alightingPlace: 'м. Святошино' })], planner: null });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    const m = s.legs[s.legs.length - 1] as Extract<StoryLeg, { kind: 'metro' }>;
    expect(m.closed).toBe(true);
    // висадка 22:50 — до закриття о 23:00 доїхати не встигнути
    expect([s.arriveMins, s.endLabel]).toEqual([hm(22, 50), 'Київ, вокзал Київ-Пасажирський']);
    expect(s.endNote).toBe('метро о цій порі не працює (05:30–23:00); час — до висадки біля метро «Святошин»');
  });
});

describe('Житомир ↔ Малин — між містами', () => {
  const ZT = 'Автовокзал Житомир-1 (вул. Київська, 93)';
  const toMalyn = [
    sched({ id: 51, route: 'Zhytomyr-Malyn', departureTime: '15:50', arrivalTime: '17:15', boardingPlace: ZT, priceUah: 287 }),
    sched({ id: 52, route: 'Zhytomyr-Malyn', departureTime: '16:30', arrivalTime: '18:40', boardingPlace: `${ZT}; транзит з Вінниці`, priceUah: 299 }),
    sched({ id: 53, route: 'Zhytomyr-Bazar-Potiivka-Malyn', departureTime: '14:30', arrivalTime: '16:59', boardingPlace: `${ZT}; через Малин ≈ 16:15`, priceUah: null }),
  ];
  const fromMalyn = [
    sched({ id: 61, route: 'Malyn-Zhytomyr-Potiivka', departureTime: '06:50', boardingPlace: 'Автостанція Малин', priceUah: null }),
    sched({ id: 62, route: 'Malyn-Zhytomyr-Radomyshl', departureTime: '06:30', boardingPlace: 'Автостанція Малин', priceUah: null }),
    sched({ id: 63, route: 'Malyn-Khmilnyk-Zhytomyr', departureTime: '05:20', boardingPlace: 'Автостанція Малин', priceUah: null }),
  ];
  const p = planner({
    'st_0004>st_0019': [bus('8', 'st_0004', 'st_0019', hm(17, 30), hm(17, 42))],
    'st_0090>st_0004': [bus('9', 'st_0090', 'st_0004', hm(6, 20), hm(6, 32))],
  });
  const run = (text: string, schedules: Schedule[], extra: Partial<Parameters<typeof composeStories>[0]> = {}) => {
    const intent = parseLocal(text, NOW).intent;
    const out = composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules, planner: p, ...extra });
    if (out.kind !== 'stories') throw new Error(out.kind);
    return out;
  };

  describe('містом до місця, названого словами', () => {
    const cityLeg = (st: Story) => st.legs.find((l): l is Extract<StoryLeg, { kind: 'city' }> => l.kind === 'city')!;
    const route: CityRoute = {
      source: 'google',
      fromLabel: 'автовокзал Житомир-1',
      toLabel: 'Польова 12',
      minutes: 21,
      fetchedAt: '2026-11-13T10:00:00.000Z',
      steps: [
        { kind: 'walk', minutes: 3, meters: 190 },
        { kind: 'transit', minutes: 14, mode: 'BUS', line: '110', fromStop: 'Автовокзал', toStop: 'Агротехнічний коледж', stops: 6 },
        { kind: 'walk', minutes: 1, meters: 50 },
      ],
    };

    it('з Малина: відповіді сервера ще немає — крок із кнопкою Google Maps, час до висадки, і список «що спитати»', () => {
      const out = run('з Малина в Житомир на Польову 12 завтра зранку', fromMalyn.slice(0, 1));
      const st = out.stories[0];
      const leg = cityLeg(st);
      const ic = intercity(st);
      expect(kinds(st).at(-1)).toBe('city');
      expect(leg.route).toBeNull();
      expect(leg.ask).toMatchObject({ city: 'Zhytomyr', from: 'zhytomyr.avtovokzal', to: 'Польова 12', date: '2026-11-14' });
      expect(leg.ask.time).toMatch(/^\d\d:\d0$/);
      expect(leg.mapsUrl).toContain(encodeURIComponent('Польова 12, Житомир').replace(/%20/g, '+'));
      expect(st.arriveMins).toBe(ic.alightMins);
      expect(st.endLabel).toBe('Житомир, Польова 12');
      expect(st.endNote).toContain('час — до висадки');
      expect(st.toLabel).toBe('Житомир, Польова 12');
      expect(cityAsks(out)).toEqual([leg.ask]);
      // спитали, відповіді немає — удруге не питаємо
      expect(cityAsks(out, new Map([[cityAskKey(leg.ask), null]]))).toEqual([]);
    });

    it('з Малина: відповідь є — історія закінчується на місці, час прибуття з хвилинами міста, завжди «≈»', () => {
      const first = run('з Малина в Житомир на Польову 12 завтра зранку', fromMalyn.slice(0, 1));
      const ask = cityLeg(first.stories[0]).ask;
      const out = run('з Малина в Житомир на Польову 12 завтра зранку', fromMalyn.slice(0, 1), { cityRoutes: new Map([[cityAskKey(ask), route]]) });
      const st = out.stories[0];
      const ic = intercity(st);
      // відповідь сервера — кроками за видом: пішки, очікування (21 − 18 хв) окремим рядком, картка автобуса, пішки
      expect(kinds(st).slice(-4)).toEqual(['walk', 'wait', 'cityRide', 'walk']);
      expect(st.legs.find((l) => l.kind === 'wait')).toEqual({ kind: 'wait', text: 'Чекати ≈ 3 хв на зупинці «Автовокзал».' });
      const ride = st.legs.find((l): l is Extract<StoryLeg, { kind: 'cityRide' }> => l.kind === 'cityRide')!;
      expect([ride.step.line, ride.depMins, ride.arrMins, ride.checkedAt]).toEqual(['110', ic.alightMins + 6, ic.alightMins + 20, route.fetchedAt]);
      expect(st.arriveMins).toBe(ic.alightMins + 21);
      expect(st.arriveApprox).toBe(true);
      expect(st.endNote).toBeNull();
      expect(st.transfers).toBe(1);
      expect(st.lead).toContain('автобус 110');
      expect(cityAsks(out)).toEqual([]);
      expect(shareText(st, (id) => id, 'x')).toContain('автобус 110: «Автовокзал» → «Агротехнічний коледж», ≈ 14 хв');
    });

    it('з Житомира: спершу містом до автовокзалу — вийти на 7 хв раніше за дорогу містом', () => {
      const q = 'з Житомира з вулиці Покровської в Малин сьогодні';
      const first = run(q, toMalyn.slice(0, 1));
      const ask = cityLeg(first.stories[0]).ask;
      expect(kinds(first.stories[0])[0]).toBe('city');
      // 15:50 − 7 хв запасу − 40 хв «на дорогу» → питаємо на 15:00
      expect(ask).toEqual({ city: 'Zhytomyr', from: 'вулиця Покровська', to: 'zhytomyr.avtovokzal', date: '2026-11-13', time: '15:00' });
      expect(first.stories[0].leaveMins).toBe(hm(15, 50));
      const out = run(q, toMalyn.slice(0, 1), { cityRoutes: new Map([[cityAskKey(ask), route]]) });
      const st = out.stories[0];
      expect(st.leaveMins).toBe(hm(15, 50) - 7 - 21);
      expect(kinds(st).slice(0, 4)).toEqual(['walk', 'wait', 'cityRide', 'walk']);
      // вихід − 21 хв: пішки 3, очікування 3, автобус 14, пішки 1
      expect(st.legs[2]).toMatchObject({ kind: 'cityRide', depMins: hm(15, 50) - 7 - 15, arrMins: hm(15, 50) - 7 - 1 });
      expect(st.fromLabel).toBe('Житомир, вулиця Покровська');
    });

    it('Київ: місце словами — від точки висадки рейсу; назване метро лишається метро', () => {
      const kyiv = [sched({ id: 71, route: 'Malyn-Kyiv', departureTime: '15:00', arrivalTime: '17:00', alightingPlace: 'м. Академмістечко' })];
      const out = run('з Малина до Києва до Охматдиту сьогодні', kyiv);
      const leg = cityLeg(out.stories[0]);
      expect(leg.ask).toMatchObject({ city: 'Kyiv', to: 'Охматдиту' });
      expect(leg.ask.from).toMatch(/^kyiv\./);
      const metro = run('з Малина в Київ на Хрещатик сьогодні', kyiv);
      expect(kinds(metro.stories[0])).not.toContain('city');
    });
  });

  it('з Житомира в Малин: посадка на автовокзалі, прибуття з розкладу, далі містом від автостанції', () => {
    const out = run('з Житомира в Малин на вокзал сьогодні', toMalyn.slice(0, 2));
    const s = out.stories[0];
    expect(out.askMode).toBe(false);
    const ic = intercity(s);
    expect([ic.routeLabel, ic.boardLabel, ic.boardMins, ic.alightLabel, ic.alightMins, ic.alightApprox]).toEqual(['Житомир — Малин', 'від автовокзалу Житомир-1', hm(15, 50), 'на автостанції', hm(17, 15), false]);
    expect([ic.fromCity, ic.toCity]).toEqual(['Zhytomyr', 'Malyn']);
    expect(kinds(s)).toEqual(['intercity', 'wait', 'bus']);
    expect(busLeg(s)).toMatchObject({ routeId: '8', depMins: hm(17, 30) });
    expect([s.fromLabel, s.arriveMins, s.priceUah]).toEqual(['Житомир', hm(17, 42), 287]);
    // наступний рейс — у «Інші рейси»
    expect(ic.later).toEqual(['16:30 від автовокзалу Житомир-1']);
  });

  it('транзитний рейс на Базар: час у Малині — з тексту «через Малин ≈ …», завжди приблизний', () => {
    const out = run('з Житомира в Малин сьогодні', [toMalyn[2]]);
    const ic = intercity(out.stories[0]);
    expect([ic.alightMins, ic.alightApprox, ic.via, ic.transit]).toEqual([hm(16, 15), true, 'через Потіївку', 'їде далі на Базар']);
    expect(out.stories[0].endLabel).toBe('Малин, Автостанція');
  });

  it('з Малина до Житомира: часу прибуття в розкладі немає — оцінка за шляхом, «≈»; кінець — автовокзал', () => {
    const out = run('з Малина до Житомира завтра зранку', [fromMalyn[0]]);
    const s = out.stories[0];
    const ic = intercity(s);
    expect([ic.routeLabel, ic.boardLabel, ic.via, ic.alightLabel, ic.alightApprox]).toEqual(['Малин — Житомир', 'з автостанції', 'через Потіївку', 'на автовокзалі Житомир-1', true]);
    // через Потіївку ≈ 1 год 30 хв
    expect([ic.boardMins, ic.alightMins]).toEqual([hm(6, 50), hm(8, 20)]);
    expect([s.endLabel, s.arriveApprox, s.priceUah]).toEqual(['Житомир, автовокзал Житомир-1', true, null]);
    const last = s.legs[s.legs.length - 1];
    expect(last).toMatchObject({ kind: 'kyiv', city: 'Житомир', text: 'Далі по Житомиру' });
  });

  it('шлях міняє оцінку: через Радомишль довше; транзитний на Хмільник — «транзит на Хмільник»', () => {
    const radomyshl = intercity(run('з Малина до Житомира завтра зранку', [fromMalyn[1]]).stories[0]);
    expect([radomyshl.via, radomyshl.alightMins - radomyshl.boardMins]).toEqual(['через Радомишль', 135]);
    const transit = intercity(run('з Малина до Житомира завтра зранку', [fromMalyn[2]]).stories[0]);
    expect([transit.transit, transit.alightMins - transit.boardMins]).toEqual(['транзит на Хмільник', 100]);
  });

  it('вийти раніше: до місця на шляху автобуса — біля РБК чи за мостом, з поміткою «зазвичай»', () => {
    const p2 = planner({
      'st_0004>st_0019': [bus('10', 'st_0004', 'st_0019', hm(17, 50), hm(18, 5))],
      // від РБК №11/1 їде раніше, ніж від автостанції
      'st_0070>st_0019': [bus('11', 'st_0070', 'st_0019', hm(17, 20), hm(17, 34))],
    });
    const intent = parseLocal('з Житомира в Малин на вокзал сьогодні', NOW).intent;
    const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: toMalyn.slice(0, 1), planner: p2 });
    if (out.kind !== 'stories') throw new Error(out.kind);
    const s = out.stories[0];
    const ic = intercity(s);
    // на автостанцію 17:15 → біля РБК на 3 хв раніше
    expect([ic.alightLabel, ic.alightMins, ic.usual]).toEqual(['у центрі, біля РБК', hm(17, 12), true]);
    expect(busLeg(s)).toMatchObject({ routeId: '11', depMins: hm(17, 20) });
    expect(s.arriveMins).toBe(hm(17, 34));
  });

  it('з району Малина: міським автобусом до автостанції із запасом 10 хв', () => {
    const s = run('з Царського села до Житомира завтра зранку', [fromMalyn[0]]).stories[0];
    expect(kinds(s).slice(0, 3)).toEqual(['bus', 'wait', 'intercity']);
    expect([busLeg(s).depMins, s.leaveMins]).toEqual([hm(6, 20), hm(6, 20)]);
  });

  it('попутка на Житомир: сталий час авто 1 год 30 хв, місце в Житомирі — «уточніть»; київських підказок немає', () => {
    const listing = { id: 9, senderName: 'Ігор', listingType: 'driver', route: 'Malyn-Zhytomyr', date: '2026-11-14', departureTime: '07:00', seats: 2, notes: 'до Академмістечка не їду', priceUah: 200, isActive: true, createdAt: '', updatedAt: '' } as ViberListing;
    const out = run('з Малина до Житомира завтра зранку', [fromMalyn[0]], { listings: [listing], notePlaces: (note, dir) => placesInNote(note, [], dir) });
    const s = out.stories.find((x) => x.mode === 'poputka')!;
    const r = s.legs.find((l): l is Extract<StoryLeg, { kind: 'ride' }> => l.kind === 'ride')!;
    expect([r.depMins, r.arrMins, r.alightLabel, r.alightAssumed]).toEqual([hm(7, 0), hm(8, 30), 'у Житомирі', true]);
    expect(s.endLabel).toBe('Житомир');
    expect(out.rides?.boardUrl).toBe('/mizhgorodski?type=carpool&from=Malyn&to=Zhytomyr&date=2026-11-14');
  });

  it('ціна на Житомир — з розкладу рейсів з Житомира; електрички немає', () => {
    const intent = parseLocal('скільки коштує до Житомира', NOW).intent;
    const shapeOf = classify(intent);
    expect(shapeOf).toMatchObject({ kind: 'price', far: 'Zhytomyr' });
    expect(corridorCities(shapeOf)).toEqual({ from: 'Zhytomyr', to: 'Malyn' });
    const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: toMalyn, planner: null });
    if (out.kind !== 'price') throw new Error(out.kind);
    expect(out.lines.map((l) => [l.label, l.price])).toContainEqual(['Маршрутка Житомир ↔ Малин', '287–299 грн']);
    expect(out.lines.some((l) => l.label.startsWith('Електричка'))).toBe(false);
  });
});

describe('У межах одного міста: місце словами — дорогу дає сервер', () => {
  const intentOf = (from: TripIntent['from'], to: TripIntent['to'], when: TripIntent['when'] = { day: 'today', kind: 'depart' }): TripIntent => ({ intent: 'trip', from, to, when, modes: [], unknown: [], confidence: 'high' });
  const kyiv = (detail?: string) => ({ id: 'city.Kyiv', text: 'Київ', ...(detail ? { detail } : {}) });
  const cityLeg = (st: Story) => st.legs.find((l): l is Extract<StoryLeg, { kind: 'city' }> => l.kind === 'city')!;
  const compose = (intent: TripIntent, cityRoutes?: ReadonlyMap<string, CityRoute | null>) => composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules: [], planner: null, cityRoutes });
  const route: CityRoute = {
    source: 'stored',
    fromLabel: 'Предславинська 28',
    toLabel: 'Севастопольська площа',
    minutes: 49,
    fetchedAt: '2026-11-13T08:00:00.000Z',
    steps: [
      { kind: 'walk', minutes: 9, meters: 650 },
      { kind: 'transit', minutes: 10, mode: 'SUBWAY', line: '2', fromStop: 'Палац "Україна"', toStop: 'Контрактова площа', stops: 5 },
      { kind: 'transit', minutes: 16, mode: 'BUS', line: '368', fromStop: 'ст. м. Контрактова площа', toStop: 'пл. Севастопольська', stops: 16 },
      { kind: 'walk', minutes: 5, meters: 350 },
    ],
  };
  // посилання власника: f=city.Kyiv&t=city.Kyiv&fd=Предславинська 28&td=Севастопольська площа
  const asked = intentOf(kyiv('Предславинська 28'), kyiv('Севастопольська площа'));

  it('форма: обидва кінці в Києві словами — `city`; без уточнення, те саме місце, інше місто — як і було', () => {
    expect(classify(asked)).toEqual({ kind: 'city', far: 'Kyiv', from: { words: 'Предславинська 28' }, to: { words: 'Севастопольська площа' } });
    expect(classify(intentOf({ id: 'kyiv.m.khreshchatyk', text: 'Хрещатик' }, kyiv('Предславинська 28')))).toEqual({ kind: 'city', far: 'Kyiv', from: { id: 'kyiv.m.khreshchatyk' }, to: { words: 'Предславинська 28' } });
    expect(classify(intentOf({ id: 'city.Zhytomyr', text: 'Житомир', detail: 'Польова 12' }, { id: 'city.Zhytomyr', text: 'Житомир', detail: 'Житній ринок' }))).toMatchObject({ kind: 'city', far: 'Zhytomyr' });
    // «з Києва до Києва» без місця, двічі те саме, Київ ↔ Житомир — дороги немає
    expect(classify(intentOf(kyiv(), kyiv('Севастопольська площа'))).kind).toBe('outside');
    expect(classify(intentOf(kyiv('Охматдит'), kyiv('охматдит'))).kind).toBe('outside');
    expect(classify(intentOf(kyiv('Предславинська 28'), { id: 'city.Zhytomyr', text: 'Житомир', detail: 'Польова 12' })).kind).toBe('outside');
    // дві станції метро — і далі власні дані, не сервер
    expect(classify(intentOf({ id: 'kyiv.m.khreshchatyk', text: 'Хрещатик' }, { id: 'kyiv.akadem', text: 'Академмістечко' })).kind).toBe('kyiv');
  });

  it('Коростень (крок 3 навчання): зупинка йде серверу своїм id, адреса — словами; відповідь — картка містом, без неї — посилання', () => {
    const intent = intentOf({ id: 'st_1001', text: 'з вокзалу' }, { id: 'city.Korosten', text: 'Грушевського 22', detail: 'Грушевського 22' });
    const shape = { kind: 'city', far: 'Korosten', from: { id: 'st_1001' }, to: { words: 'Грушевського 22' } } as const;
    const run = (cityRoutes?: ReadonlyMap<string, CityRoute | null>) => composeStories({ intent, now: NOW, date: resolveDate(intent.when.day, NOW), schedules: [], planner: null, cityRoutes }, shape);
    const first = run();
    if (first.kind !== 'stories') throw new Error(first.kind);
    const leg = cityLeg(first.stories[0]);
    expect(leg.ask).toEqual({ city: 'Korosten', from: 'st_1001', to: 'Грушевського 22', date: '2026-11-13', time: '14:20' });
    expect(cityAsks(first)).toEqual([leg.ask]);
    expect(decodeURIComponent(leg.mapsUrl.replace(/\+/g, ' '))).toContain('destination=Грушевського 22, Коростень');
    // сервер відповів: маршрутка й пішки — картками міста, без київського метро
    const answer: CityRoute = {
      source: 'google',
      fromLabel: 'зупинка «Залізничний вокзал»',
      toLabel: 'Грушевського 22',
      minutes: 10,
      fetchedAt: '2026-11-13T08:00:00.000Z',
      steps: [
        { kind: 'transit', minutes: 2, mode: 'SHARE_TAXI', line: '7', fromStop: 'Залізничний вокзал', toStop: 'Міський Центральний ринок', stops: 1 },
        { kind: 'walk', minutes: 7, meters: 530 },
      ],
    };
    const got = run(new Map([[cityAskKey(leg.ask), answer]]));
    if (got.kind !== 'stories') throw new Error(got.kind);
    expect(kinds(got.stories[0])).toEqual(['cityRide', 'walk']);
    expect(got.stories[0].mode).toBe('city');
    // сервер дороги не знає — панель із посиланням на карту, а не «не знаю, де це»
    const none = run(new Map([[cityAskKey(leg.ask), null]]));
    expect(none).toMatchObject({ kind: 'city_link', cityName: 'Коростень', toLabel: 'Грушевського 22' });
  });

  it('відповіді ще не питали — історія з одним кроком і список «що спитати»: слова людини в обидва кінці, час «зараз»', () => {
    const out = compose(asked);
    if (out.kind !== 'stories') throw new Error(out.kind);
    const leg = cityLeg(out.stories[0]);
    expect(kinds(out.stories[0])).toEqual(['city']);
    expect(leg.ask).toEqual({ city: 'Kyiv', from: 'Предславинська 28', to: 'Севастопольська площа', date: '2026-11-13', time: '14:20' });
    expect(leg.route).toBeNull();
    expect(cityAsks(out)).toEqual([leg.ask]);
    expect(decodeURIComponent(leg.mapsUrl.replace(/\+/g, ' '))).toContain('origin=Предславинська 28, Київ&destination=Севастопольська площа, Київ');
  });

  it('відповідь є — метро своє (картка метро), решта від сервера; прибуття — завжди «≈»; текст каже, чим їхати', () => {
    const ask = cityLeg((compose(asked) as Extract<ReturnType<typeof compose>, { kind: 'stories' }>).stories[0]).ask;
    const out = compose(asked, new Map([[cityAskKey(ask), route]]));
    if (out.kind !== 'stories') throw new Error(out.kind);
    const st = out.stories[0];
    expect(out.stories).toHaveLength(1);
    // пішки до станції → наше метро «Палац «Україна»» → «Контрактова площа» → автобус 368 своєю карткою → пішки
    expect(kinds(st)).toEqual(['walk', 'metro', 'cityRide', 'walk']);
    const metro = st.legs[1] as Extract<StoryLeg, { kind: 'metro' }>;
    const own = metroTrip('kyiv.m.palats-ukraina', 'kyiv.m.kontraktova', { mins: hm(14, 29), date: NOW.date })!;
    expect([metro.depMins, metro.minutes, metro.segments[0].from.name, metro.segments.at(-1)!.to.name]).toEqual([hm(14, 29), own.minutes, 'Палац «Україна»', 'Контрактова площа']);
    const bus = st.legs[2] as Extract<StoryLeg, { kind: 'cityRide' }>;
    expect([bus.step.line, bus.depMins, bus.arrMins, bus.checkedAt]).toEqual(['368', hm(14, 29) + own.minutes, hm(14, 29) + own.minutes + 16, route.fetchedAt]);
    expect(st.legs[3]).toMatchObject({ kind: 'walk', minutes: 5, toLabel: 'Севастопольська площа' });
    expect([st.mode, st.leaveMins, st.arriveMins, st.arriveApprox]).toEqual(['city', hm(14, 20), hm(14, 29) + own.minutes + 21, true]);
    expect([st.fromLabel, st.toLabel, st.endLabel]).toEqual(['Київ, Предславинська 28', 'Київ, Севастопольська площа', 'Київ, Севастопольська площа']);
    expect(st.transfers).toBe(1);
    expect(st.lead).toBe(`Метро до «Контрактова площа», далі автобус 368. Київ, Севастопольська площа — приблизно о ${clockOf(st.arriveMins)}.`);
    expect(cityAsks(out)).toEqual([]);
    const text = shareText(st, (id) => id, 'x');
    expect(text).toContain('метро «Палац «Україна»» → «Контрактова площа»');
    expect(text).toContain(`≈${clockOf(bus.depMins)} — автобус 368: «ст. м. Контрактова площа» → «пл. Севастопольська», ≈ 16 хв`);
  });

  it('спитали, а відповіді немає — не історія з нулем хвилин, а посилання на карту', () => {
    const ask = cityLeg((compose(asked) as Extract<ReturnType<typeof compose>, { kind: 'stories' }>).stories[0]).ask;
    const out = compose(asked, new Map([[cityAskKey(ask), null]]));
    expect(out).toMatchObject({ kind: 'city_link', cityName: 'Київ', fromLabel: 'Предславинська 28', toLabel: 'Севастопольська площа' });
    expect(cityAsks(out)).toEqual([]);
  });

  it('«бути до 18:00» — питаємо на 40 хв раніше й виходимо за хвилини сервера до строку; не встигнути — «запізно»', () => {
    const by = intentOf(kyiv('Предславинська 28'), kyiv('Севастопольська площа'), { day: 'today', kind: 'arrive', time: '18:00' });
    const first = compose(by);
    if (first.kind !== 'stories') throw new Error(first.kind);
    const ask = cityLeg(first.stories[0]).ask;
    expect(ask.time).toBe('17:20');
    const out = compose(by, new Map([[cityAskKey(ask), route]]));
    if (out.kind !== 'stories') throw new Error(out.kind);
    // своє метро: вихід — за нашими хвилинами, прибуття — рівно до строку
    expect(out.stories[0].arriveMins).toBe(hm(18, 0));
    const metroLeg = out.stories[0].legs.find((l) => l.kind === 'metro') as Extract<StoryLeg, { kind: 'metro' }>;
    expect(out.stories[0].leaveMins).toBe(metroLeg.depMins - 9);
    const soon = intentOf(kyiv('Предславинська 28'), kyiv('Севастопольська площа'), { day: 'today', kind: 'arrive', time: '14:40' });
    const askSoon = cityLeg((compose(soon) as Extract<ReturnType<typeof compose>, { kind: 'stories' }>).stories[0]).ask;
    expect(compose(soon, new Map([[cityAskKey(askSoon), route]]))).toEqual({ kind: 'empty', reason: 'too_late' });
  });

  it('відома точка на одному кінці: метро й вокзал сервер знає за id, платформу електрички питаємо словами', () => {
    const fromMetro = compose(intentOf({ id: 'kyiv.m.khreshchatyk', text: 'Хрещатик' }, kyiv('Предславинська 28')));
    if (fromMetro.kind !== 'stories') throw new Error(fromMetro.kind);
    expect(cityLeg(fromMetro.stories[0])).toMatchObject({ ask: { from: 'kyiv.m.khreshchatyk', to: 'Предславинська 28' }, fromLabel: 'метро «Хрещатик»' });
    const toStation = compose(intentOf(kyiv('Предславинська 28'), { id: 'kyiv.pas', text: 'вокзал' }));
    if (toStation.kind !== 'stories') throw new Error(toStation.kind);
    expect(cityLeg(toStation.stories[0]).ask.to).toBe('kyiv.pas');
    const ring = Object.keys(KYIV_POINTS).find((id) => id.startsWith('kyiv.e.'))!;
    const fromRing = compose(intentOf({ id: ring, text: 'платформа' }, kyiv('Предславинська 28')));
    if (fromRing.kind !== 'stories') throw new Error(fromRing.kind);
    expect(cityLeg(fromRing.stories[0]).ask.from).toMatch(/^залізнична станція /);
    expect(cityLeg(fromRing.stories[0]).ask.from).not.toContain('Київ');
  });

  it('словник сторінки: «з Києва з … до Києва на …» — місця словами на обох кінцях', () => {
    const intent = parseLocal('з Києва з Предславинської 28 до Києва на Севастопольську площу', NOW).intent;
    // «площу» словник у називний не ставить (лише найчастіші закінчення) — сервер відмінки розуміє
    expect([intent.from?.id, intent.from?.detail, intent.to?.id]).toEqual(['city.Kyiv', 'Предславинська 28', 'city.Kyiv']);
    expect(intent.to?.detail).toMatch(/^Севастопольська площ/);
    expect(classify(intent).kind).toBe('city');
  });
});

describe('Коростень ↔ Малин — від дверей до дверей (етап 3)', () => {
  // розклад сайту: між містами лише електрички; 20:48 — без часу прибуття
  const fromMalyn = [
    sched({ id: 71, route: 'Malyn-Korosten', departureTime: '17:13', arrivalTime: '18:20', durationMinutes: 67, vehicleType: 'elektrichka', boardingPlace: 'Малин', alightingPlace: 'Коростень', tripNumber: '6613', priceUah: 35 }),
    sched({ id: 72, route: 'Malyn-Korosten', departureTime: '20:48', vehicleType: 'elektrichka', boardingPlace: 'Малин', alightingPlace: 'Коростень', tripNumber: '6621', priceUah: 35 }),
  ];
  const toMalyn = [
    sched({ id: 81, route: 'Korosten-Malyn', departureTime: '18:25', arrivalTime: '19:31', durationMinutes: 66, vehicleType: 'elektrichka', boardingPlace: 'Коростень', alightingPlace: 'Малин', tripNumber: '6626', priceUah: 35 }),
  ];
  const malynP = planner({
    'st_0064>st_0019': [bus('5', 'st_0064', 'st_0019', hm(16, 40), hm(16, 55))],
    'st_0019>st_0090': [bus('9', 'st_0019', 'st_0090', hm(19, 40), hm(19, 50))],
  });
  const K_NAMES: Record<string, string> = { st_1001: 'Залізничний вокзал', st_1079: 'Міськлікарня' };
  const kp = (table: Record<string, Journey[]>): LocalPlanner => ({ ...planner(table), stopName: (id) => K_NAMES[id] ?? id, stopCoords: () => null });
  const korostenP = kp({
    'st_1001>st_1079': [bus('2', 'st_1001', 'st_1079', hm(18, 21), hm(18, 30)), bus('2', 'st_1001', 'st_1079', hm(18, 25), hm(18, 37))],
    'st_1079>st_1001': [bus('2', 'st_1079', 'st_1001', hm(17, 50), hm(18, 2)), bus('2', 'st_1079', 'st_1001', hm(18, 5), hm(18, 17))],
  });
  const farStop = (d: string) => (d === 'Міськлікарня' ? 'st_1079' : d === 'вокзал' ? 'st_1001' : null);
  const run = (text: string, detail: { from?: string; to?: string }, schedules: Schedule[], extra: Partial<Parameters<typeof composeStories>[0]> = {}) => {
    const parsed = parseLocal(text, NOW).intent;
    const intent = {
      ...parsed,
      from: parsed.from && detail.from ? { ...parsed.from, detail: detail.from } : parsed.from,
      to: parsed.to && detail.to ? { ...parsed.to, detail: detail.to } : parsed.to,
      modes: ['elektrichka' as const],
    };
    return composeStories({ intent, now: NOW, date: NOW.date, schedules, planner: malynP, farPlanner: korostenP, farStop, ...extra });
  };
  const stories = (out: ReturnType<typeof composeStories>) => {
    if (out.kind !== 'stories') throw new Error(out.kind);
    return out.stories;
  };
  const buses = (s: Story) => s.legs.filter((l): l is Extract<StoryLeg, { kind: 'bus' }> => l.kind === 'bus');

  it('Паперова фабрика → міськлікарня: автобус Малина до вокзалу, електричка, автобус Коростеня від вокзалу', () => {
    const [s] = stories(run('з Паперової фабрики в Коростень', { to: 'Міськлікарня' }, fromMalyn));
    expect(kinds(s)).toEqual(['bus', 'wait', 'intercity', 'wait', 'bus']);
    const [m, k] = buses(s);
    expect([m.routeId, m.city, m.depMins]).toEqual(['5', undefined, hm(16, 40)]);
    // з електрички о 18:20 + 3 хв запасу — на автобус 18:25, а не 18:21
    expect([k.routeId, k.city, k.fromName, k.toName, k.depMins]).toEqual(['2', 'Korosten', 'Залізничний вокзал', 'Міськлікарня', hm(18, 25)]);
    const ic = intercity(s);
    expect([ic.routeLabel, ic.alightLabel, ic.alightMins, ic.alightApprox, ic.priceUah]).toEqual(['Малин — Коростень', 'на вокзалі Коростеня', hm(18, 20), false, 35]);
    expect(s.legs[3]).toEqual({ kind: 'wait', text: 'Вийдіть на вокзалі Коростеня (18:20) і пересядьте на міський автобус Коростеня.' });
    expect([s.arriveMins, s.arriveApprox, s.endLabel, s.toLabel]).toEqual([hm(18, 37), false, 'Коростень, Міськлікарня', 'Коростень, Міськлікарня']);
  });

  it('міськлікарня → Царське село: до вокзалу Коростеня з запасом 7 хв, електричка, автобус Малина', () => {
    const [s] = stories(run('з Коростеня до Царського села', { from: 'Міськлікарня' }, toMalyn));
    expect(kinds(s)).toEqual(['bus', 'wait', 'intercity', 'wait', 'bus']);
    const [k, m] = buses(s);
    // електричка о 18:25 — бути на вокзалі до 18:18: автобус 18:05 → 18:17, а не 17:50
    expect([k.city, k.depMins, k.arrMins]).toEqual(['Korosten', hm(18, 5), hm(18, 17)]);
    expect(s.legs[1]).toEqual({ kind: 'wait', text: 'Чекайте на вокзалі Коростеня: до відправлення 8 хв.' });
    expect(intercity(s).boardLabel).toBe('з вокзалу Коростеня');
    expect([m.routeId, m.city, m.depMins]).toEqual(['9', undefined, hm(19, 40)]);
    expect([s.leaveMins, s.arriveMins, s.fromLabel]).toEqual([hm(18, 5), hm(19, 50), 'Коростень, Міськлікарня']);
  });

  it('без місця в Коростені — до вокзалу; рейс без часу прибуття — «≈» за розкидом розкладу', () => {
    const [late] = stories(run('з Малина в Коростень о 20:30', {}, fromMalyn));
    const ic = intercity(late);
    expect(kinds(late)).toEqual(['intercity']);
    expect([ic.schedule.id, ic.alightMins, ic.alightApprox]).toEqual([72, hm(20, 48) + 67, true]);
    expect([late.endLabel, late.arriveApprox]).toEqual(['Коростень, вокзал', true]);
  });

  it('місце названо, а планувальника Коростеня нема — час до висадки на вокзалі, з приміткою', () => {
    const [s] = stories(run('з Паперової фабрики в Коростень', { to: 'Міськлікарня' }, fromMalyn, { farPlanner: null }));
    expect(kinds(s)).toEqual(['bus', 'wait', 'intercity']);
    expect([s.arriveMins, s.endLabel, s.endNote]).toEqual([hm(18, 20), 'Коростень, Міськлікарня', 'час — до висадки на вокзалі Коростеня']);
  });

  it('місце без зупинки в Коростені: дорогу від вокзалу питаємо в сервера; з відповіддю — крок містом і час «≈»', () => {
    const first = run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn);
    const [s0] = stories(first);
    expect(kinds(s0)).toEqual(['bus', 'wait', 'intercity', 'city']);
    const ask = { city: 'Korosten', from: 'korosten.vokzal', to: 'Грушевського 22', date: NOW.date, time: '18:20' };
    expect(cityAsks(first)).toEqual([ask]);
    // без відповіді — час до висадки на вокзалі
    expect([s0.arriveMins, s0.endLabel, s0.endNote]).toEqual([hm(18, 20), 'Коростень, Грушевського 22', 'час — до висадки на вокзалі Коростеня']);
    const route: CityRoute = {
      source: 'google',
      fromLabel: 'вокзал Коростеня',
      toLabel: 'Грушевського 22',
      minutes: 12,
      fetchedAt: '2026-11-13T08:00:00.000Z',
      steps: [
        { kind: 'transit', minutes: 5, mode: 'BUS', line: '7', fromStop: 'Залізничний вокзал', toStop: 'Ринок', stops: 2 },
        { kind: 'walk', minutes: 7, meters: 500 },
      ],
    };
    const out = run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn, { cityRoutes: new Map([[cityAskKey(ask), route]]) });
    const [s] = stories(out);
    expect(cityAsks(out)).toEqual([]);
    expect([s.arriveMins, s.arriveApprox, s.endLabel, s.endNote ?? null]).toEqual([hm(18, 32), true, 'Коростень, Грушевського 22', null]);
    expect(kinds(s).slice(0, 3)).toEqual(['bus', 'wait', 'intercity']);
  });

  it('з місця без зупинки в Коростені: до вокзалу — сервер, із запасом 7 хв перед електричкою', () => {
    const first = run('з Коростеня до Царського села', { from: 'Грушевського 22' }, toMalyn);
    // електричка о 18:25: бути на вокзалі до 18:18; ще не знаємо, скільки їхати, — питаємо на 40 хв раніше
    const ask = { city: 'Korosten', from: 'Грушевського 22', to: 'korosten.vokzal', date: NOW.date, time: '17:30' };
    expect(cityAsks(first)).toEqual([ask]);
    const route: CityRoute = { source: 'google', fromLabel: 'Грушевського 22', toLabel: 'вокзал Коростеня', minutes: 12, fetchedAt: '2026-11-13T08:00:00.000Z', steps: [{ kind: 'walk', minutes: 12, meters: 900 }] };
    const [s] = stories(run('з Коростеня до Царського села', { from: 'Грушевського 22' }, toMalyn, { cityRoutes: new Map([[cityAskKey(ask), route]]) }));
    expect([s.leaveMins, s.fromLabel]).toEqual([hm(18, 25) - 7 - 12, 'Коростень, Грушевського 22']);
    expect(intercity(s).boardLabel).toBe('з вокзалу Коростеня');
  });

  describe('місце без зупинки: від Google лише зупинка й пішки, автобус — наш розклад (аналіз 2026-11-23)', () => {
    // Google називає зупинки по-своєму; що з них наше — каже `korostenStopForName` (тут — заглушка)
    const googleStop = (name: string) => ({ 'Міська лікарня': 'st_1079', 'Залізничний вокзал': 'st_1001' })[name] ?? null;
    const there: CityRoute = {
      source: 'stored',
      fromLabel: 'вокзал Коростеня',
      toLabel: 'Грушевського 22',
      minutes: 14,
      fetchedAt: '2026-11-13T08:00:00.000Z',
      // лінія «7» о годині, коли за нашим розкладом туди їде лише №2, — номер і час беремо свої
      steps: [
        { kind: 'transit', minutes: 10, mode: 'SHARE_TAXI', line: '7', fromStop: 'Залізничний вокзал', toStop: 'Міська лікарня', stops: 4 },
        { kind: 'walk', minutes: 4, meters: 310 },
      ],
    };
    const askThere = { city: 'Korosten', from: 'korosten.vokzal', to: 'Грушевського 22', date: NOW.date, time: '18:20' };

    it('після електрички: наш №2 до зупинки Google (із запасом 3 хв), далі пішки, як каже Google', () => {
      const out = run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn, { googleStop, cityRoutes: new Map([[cityAskKey(askThere), there]]) });
      const [s] = stories(out);
      expect(cityAsks(out)).toEqual([]);
      expect(kinds(s)).toEqual(['bus', 'wait', 'intercity', 'bus', 'walk']);
      const k = buses(s)[1];
      // 18:20 електричка + 3 хв → №2 о 18:25 (а не «7», і не 18:21)
      expect([k.routeId, k.city, k.fromName, k.toName, k.depMins, k.arrMins]).toEqual(['2', 'Korosten', 'Залізничний вокзал', 'Міськлікарня', hm(18, 25), hm(18, 37)]);
      expect(s.legs[4]).toEqual({ kind: 'walk', meters: 310, minutes: 4, toLabel: 'Грушевського 22', late: false });
      expect([s.arriveMins, s.arriveApprox, s.endLabel]).toEqual([hm(18, 41), true, 'Коростень, Грушевського 22']);
    });

    it('до електрички: пішки до зупинки Google, наш №2 до вокзалу, запас 7 хв', () => {
      const ask = { city: 'Korosten', from: 'Грушевського 22', to: 'korosten.vokzal', date: NOW.date, time: '17:30' };
      const back: CityRoute = {
        ...there,
        steps: [
          { kind: 'walk', minutes: 3, meters: 240 },
          { kind: 'transit', minutes: 10, mode: 'SHARE_TAXI', line: '7', fromStop: 'Міська лікарня', toStop: 'Залізничний вокзал', stops: 4 },
        ],
      };
      const [s] = stories(run('з Коростеня до Царського села', { from: 'Грушевського 22' }, toMalyn, { googleStop, cityRoutes: new Map([[cityAskKey(ask), back]]) }));
      expect(kinds(s).slice(0, 3)).toEqual(['walk', 'bus', 'intercity']);
      expect(s.legs[0]).toEqual({ kind: 'walk', meters: 240, minutes: 3, toLabel: 'Міськлікарня', late: false });
      // електричка 18:25 − 7 хв = бути на вокзалі до 18:18: №2 18:05 → 18:17, вийти о 18:02
      expect([buses(s)[0].routeId, buses(s)[0].depMins]).toEqual(['2', hm(18, 5)]);
      expect(s.leaveMins).toBe(hm(18, 2));
    });

    it('зупинки Google в нас нема («Агромаш») або Google радить лише пішки — відповідь Google як є', () => {
      const agromash: CityRoute = { ...there, steps: [{ kind: 'transit', minutes: 17, mode: 'SHARE_TAXI', line: '4', fromStop: 'Залізничний вокзал', toStop: 'Агромаш', stops: 7 }] };
      const [a] = stories(run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn, { googleStop, cityRoutes: new Map([[cityAskKey(askThere), agromash]]) }));
      expect(kinds(a)).toEqual(['bus', 'wait', 'intercity', 'cityRide']);
      const walk: CityRoute = { ...there, steps: [{ kind: 'walk', minutes: 9, meters: 700 }] };
      const [w] = stories(run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn, { googleStop, cityRoutes: new Map([[cityAskKey(askThere), walk]]) }));
      expect(kinds(w)).toEqual(['bus', 'wait', 'intercity', 'walk']);
      expect(w.arriveMins).toBe(hm(18, 29));
    });

    it('зупинки нема, а лінію Google перевіряємо нашим розкладом: є рейс близько — картка Google; нема чи електричка — карта', () => {
      const agromash: CityRoute = { ...there, steps: [{ kind: 'transit', minutes: 17, mode: 'SHARE_TAXI', line: '4', fromStop: 'Залізничний вокзал', toStop: 'Агромаш', stops: 7 }] };
      // №4 від вокзалу о 18:10 і 21:40; висадка з електрички — 18:20
      const withDeps = (mins: number[]): LocalPlanner => ({ ...korostenP, routeDepartures: (id) => (id === '4' ? [{ fromStopId: 'st_1001', towardStopId: 'st_1044', mins }] : []) });
      const farRoutes = [{ id: '4', no: '4', fromName: 'Залізничний вокзал', toName: 'Вул. Київська' }];
      const go = (route: CityRoute, mins: number[]) =>
        stories(run('з Паперової фабрики в Коростень', { to: 'Грушевського 22' }, fromMalyn, { googleStop, farRoutes, farPlanner: withDeps(mins), cityRoutes: new Map([[cityAskKey(askThere), route]]) }))[0];
      expect(kinds(go(agromash, [hm(18, 10), hm(21, 40)]))).toEqual(['bus', 'wait', 'intercity', 'cityRide']);
      // о цій порі №4 не ходить — Google людям не показуємо: крок «дороги не знаю», час до вокзалу
      const off = go(agromash, [hm(7, 0), hm(21, 40)]);
      expect(kinds(off)).toEqual(['bus', 'wait', 'intercity', 'city']);
      expect([off.arriveMins, off.endNote]).toEqual([hm(18, 20), 'час — до висадки на вокзалі Коростеня']);
      // лінії в нас нема зовсім, електричка містом — так само
      expect(kinds(go({ ...agromash, steps: [{ ...agromash.steps[0], line: '14' }] }, [hm(18, 10)])).at(-1)).toBe('city');
      expect(kinds(go({ ...agromash, steps: [{ ...agromash.steps[0], mode: 'HEAVY_RAIL', line: '6617' }] }, [hm(18, 10)])).at(-1)).toBe('city');
    });

    it('режим Коростеня (`city`): від нашої зупинки — наш планувальник, від Google — лише кінець', () => {
      const intent = { ...parseLocal('з вокзалу', NOW).intent, from: { id: 'st_1001', text: 'з вокзалу' }, to: { id: 'city.Korosten', text: 'Грушевського 22', detail: 'Грушевського 22' } };
      const shape = { kind: 'city', far: 'Korosten', from: { id: 'st_1001' }, to: { words: 'Грушевського 22' } } as const;
      const ask = { city: 'Korosten', from: 'st_1001', to: 'Грушевського 22', date: NOW.date, time: '14:20' };
      const p = kp({ 'st_1001>st_1079': [bus('2', 'st_1001', 'st_1079', hm(14, 30), hm(14, 41))] });
      const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: [], planner: p, googleStop, cityRoutes: new Map([[cityAskKey(ask), there]]) }, shape);
      const [s] = stories(out);
      expect(kinds(s)).toEqual(['bus', 'walk']);
      // місто сторінки — Коростень: картці не треба чужого міста
      expect([buses(s)[0].routeId, buses(s)[0].city, buses(s)[0].depMins]).toEqual(['2', undefined, hm(14, 30)]);
      expect([s.leaveMins, s.arriveMins, s.mode]).toEqual([hm(14, 20), hm(14, 45), 'city']);
      // без `googleStop` — як і було, картка Google
      const old = composeStories({ intent, now: NOW, date: NOW.date, schedules: [], planner: p, cityRoutes: new Map([[cityAskKey(ask), there]]) }, shape);
      expect(kinds(stories(old)[0])).toEqual(['cityRide', 'walk']);
    });
  });

  it('адреса Коростеня з наших даних: від вокзалу веде планувальник Коростеня до точки, сервер не питаємо', () => {
    const spot = { id: 'kstreet.hrushevskoho:12', city: 'Korosten' as const, label: 'вул. Грушевського, 12', stems: [], latLng: [50.95, 28.64] as [number, number] };
    const farSpot = (d: string) => (d === 'Грушевського 12' ? spot : null);
    const seen: string[] = [];
    const fp: LocalPlanner = {
      ...korostenP,
      plan: (from, to) => {
        seen.push(`${from.kind}>${to.kind}`);
        return to.kind === 'point' ? korostenP.plan(from, { kind: 'stop', stopId: 'st_1079' }) : korostenP.plan(from, to);
      },
    };
    const out = run('з Паперової фабрики в Коростень', { to: 'Грушевського 12' }, fromMalyn, { farPlanner: fp, farSpot });
    const [s] = stories(out);
    expect(cityAsks(out)).toEqual([]);
    expect(seen).toContain('stop>point');
    expect(kinds(s)).toEqual(['bus', 'wait', 'intercity', 'wait', 'bus']);
    expect([s.endLabel, s.arriveMins]).toEqual(['Коростень, вул. Грушевського, 12', hm(18, 37)]);
    // місця немає і в даних — як і було: питання до сервера
    const other = run('з Паперової фабрики в Коростень', { to: 'музична школа' }, fromMalyn, { farPlanner: fp, farSpot });
    expect(cityAsks(other)).toEqual([{ city: 'Korosten', from: 'korosten.vokzal', to: 'музична школа', date: NOW.date, time: '18:20' }]);
  });

  describe('попутка Малин → Коростень з названим місцем: від вокзалу Коростеня («зазвичай»)', () => {
    const driver = { id: 31, senderName: 'Олег', listingType: 'driver', route: 'Malyn-Korosten', date: NOW.date, departureTime: '17:00', seats: 2, notes: 'є місця', priceUah: 150, isActive: true, createdAt: '', updatedAt: '' } as ViberListing;
    const rideRun = (detail: string | null, extra: Partial<Parameters<typeof composeStories>[0]> = {}) => {
      const parsed = parseLocal('з Малина в Коростень', NOW).intent;
      const intent = { ...parsed, to: parsed.to && detail ? { ...parsed.to, detail } : parsed.to };
      const out = composeStories({ intent, now: NOW, date: NOW.date, schedules: fromMalyn, planner: malynP, farPlanner: korostenP, farStop, listings: [driver], driveMinutes: () => ({ minutes: 60, traffic: false }), ...extra });
      const story = stories(out).find((x) => x.mode === 'poputka');
      if (!story) throw new Error('попутки немає');
      return { out, story };
    };
    const rideLeg = (s: Story) => s.legs.find((l): l is Extract<StoryLeg, { kind: 'ride' }> => l.kind === 'ride')!;

    it('місце без зупинки — дорогу від вокзалу питаємо в сервера на час прибуття водія; з відповіддю час «≈»', () => {
      const { out, story } = rideRun('Грушевського 22');
      const ask = { city: 'Korosten', from: 'korosten.vokzal', to: 'Грушевського 22', date: NOW.date, time: '18:00' };
      expect(cityAsks(out)).toContainEqual(ask);
      expect(rideLeg(story)).toMatchObject({ alightLabel: 'на вокзалі Коростеня', alightAssumed: true, arrMins: hm(18, 0) });
      expect([story.arriveMins, story.endLabel, story.endNote]).toEqual([hm(18, 0), 'Коростень, Грушевського 22', 'час — до висадки на вокзалі Коростеня']);
      const route: CityRoute = { source: 'google', fromLabel: 'вокзал Коростеня', toLabel: 'Грушевського 22', minutes: 12, fetchedAt: '2026-11-13T08:00:00.000Z', steps: [{ kind: 'walk', minutes: 12, meters: 900 }] };
      const answered = rideRun('Грушевського 22', { cityRoutes: new Map([[cityAskKey(ask), route]]) }).story;
      expect([answered.arriveMins, answered.arriveApprox, answered.endLabel, answered.endNote ?? null]).toEqual([hm(18, 12), true, 'Коростень, Грушевського 22', null]);
    });

    it('місце — зупинка датасету: автобус Коростеня від вокзалу, сервер не питаємо', () => {
      const { out, story } = rideRun('Міськлікарня');
      expect(cityAsks(out).filter((a) => a.from === 'korosten.vokzal' && a.to === 'Міськлікарня')).toEqual([]);
      expect(kinds(story).slice(-3)).toEqual(['ride', 'wait', 'bus']);
      const bus = buses(story).at(-1)!;
      // водій о 18:00 на вокзалі + 3 хв запасу → автобус 18:21
      expect([bus.city, bus.routeId, bus.depMins, bus.toName]).toEqual(['Korosten', '2', hm(18, 21), 'Міськлікарня']);
      expect(story.legs.at(-2)).toEqual({ kind: 'wait', text: 'Попросіть висадити на вокзалі Коростеня (≈18:00) і пересядьте на міський автобус Коростеня.' });
      expect([story.endLabel, rideLeg(story).alightLabel]).toEqual(['Коростень, Міськлікарня', 'на вокзалі Коростеня']);
    });

    it('без місця — як і було: «у Коростені», без кроку містом', () => {
      const { out, story } = rideRun(null);
      expect(cityAsks(out)).toEqual([]);
      expect(kinds(story).at(-1)).toBe('ride');
      expect([rideLeg(story).alightLabel, story.endLabel]).toEqual(['у Коростені', 'Коростень']);
    });
  });

  it('пара для дошки попуток і ціни — Малин ↔ Коростень; маршрутки в розкладі нема — і рядка про неї нема', () => {
    expect(corridorCities(classify(parseLocal('з Малина в Коростень', NOW).intent))).toEqual({ from: 'Malyn', to: 'Korosten' });
    const price = composeStories({ intent: parseLocal('скільки коштує квиток з Малина в Коростень', NOW).intent, now: NOW, date: NOW.date, schedules: fromMalyn, planner: malynP });
    if (price.kind !== 'price') throw new Error(price.kind);
    expect(price.lines.map((l) => l.label)).toEqual(['Електричка Коростень ↔ Малин', 'Попутка']);
  });
});

describe('Київ ↔ Коростень напряму', () => {
  const HOLIDAYS = ['2026-12-31', '2027-01-01', '2027-01-06', '2027-01-07'];
  const DAY: KyivNow = { date: '2026-12-29', mins: hm(13, 0) };
  const KP = 'Київ-Пас. (Приміський)';
  const train = (id: number, route: string, tripNumber: string, departureTime: string, arrivalTime: string | undefined, over: Partial<Schedule> = {}): Schedule =>
    sched({
      id,
      route,
      tripNumber,
      departureTime,
      arrivalTime,
      vehicleType: 'elektrichka',
      priceUah: null,
      boardingPlace: route === 'Kyiv-Korosten' ? KP : 'Коростень',
      alightingPlace: route === 'Kyiv-Korosten' ? 'Коростень' : KP,
      ...over,
    });
  // розклад сайту 2026-12-29: щоденні рейси й святкові (runDates)
  const there = [
    train(95, 'Kyiv-Korosten', '6601', '05:35', '09:11'),
    train(190, 'Kyiv-Korosten', '855', '09:20', '12:20', { activeWeekdays: [3, 4, 5], runDates: HOLIDAYS }),
    train(97, 'Kyiv-Korosten', '6609', '14:51', '18:18'),
    train(189, 'Kyiv-Korosten', '859', '17:33', '20:21', { activeWeekdays: [3, 4, 5], runDates: HOLIDAYS }),
    train(99, 'Kyiv-Korosten', '6615', '18:05', '21:42', { boardingPlace: 'з.п. Київ-Пас. (Північна)' }),
  ];
  const back = [
    train(188, 'Korosten-Kyiv', '856', '04:55', '07:44', { activeWeekdays: [3, 4, 5], runDates: HOLIDAYS }),
    train(103, 'Korosten-Kyiv', '6610', '05:50', '09:06', { activeWeekdays: [1, 2, 3, 4, 5, 6], alightingPlace: 'з.п. Борщагівка' }),
    train(132, 'Korosten-Kyiv', '6614', '08:15', '11:52'),
    train(187, 'Korosten-Kyiv', '860', '13:30', '16:25', { activeWeekdays: [3, 4, 5], runDates: HOLIDAYS }),
    train(180, 'Korosten-Kyiv', '6622', '18:22', '22:12'),
  ];
  const korostenP: LocalPlanner = {
    ...planner({
      'st_1001>st_1079': [bus('2', 'st_1001', 'st_1079', hm(18, 25), hm(18, 37))],
      'st_1079>st_1001': [bus('2', 'st_1079', 'st_1001', hm(8, 0), hm(8, 5))],
    }),
    stopName: (id) => ({ st_1001: 'Залізничний вокзал', st_1079: 'Міськлікарня' })[id] ?? id,
    stopCoords: () => null,
  };
  const farStop = (d: string) => (d === 'Міськлікарня' ? 'st_1079' : null);
  const run = (text: string, date: string, extra: Partial<Parameters<typeof composeStories>[0]> = {}, detail: { from?: string; to?: string } = {}) => {
    const parsed = parseLocal(text, DAY).intent;
    const intent: TripIntent = {
      ...parsed,
      from: parsed.from && detail.from ? { ...parsed.from, detail: detail.from } : parsed.from,
      to: parsed.to && detail.to ? { ...parsed.to, detail: detail.to } : parsed.to,
    };
    const shape = classify(intent);
    const schedules = corridorCities(shape)?.to === 'Korosten' ? there : back;
    return composeStories({ intent, now: DAY, date, schedules, planner: null, farPlanner: korostenP, farStop, notePlaces: (n, dir) => placesInNote(n, [], dir), ...extra }, shape);
  };
  const stories = (out: ReturnType<typeof composeStories>) => {
    if (out.kind !== 'stories') throw new Error(out.kind);
    return out.stories;
  };
  const departures = (text: string, date: string) => {
    const ic = intercity(stories(run(text, date))[0]);
    return [clockOf(ic.boardMins), ...ic.later.map((l) => l.slice(0, 5))];
  };

  it('пара міст для розкладу, попуток і ціни — Київ і Коростень', () => {
    const cities = (text: string) => corridorCities(classify(parseLocal(text, DAY).intent));
    expect(cities('з Києва до Коростеня')).toEqual({ from: 'Kyiv', to: 'Korosten' });
    expect(cities('з Коростеня до Києва')).toEqual({ from: 'Korosten', to: 'Kyiv' });
    expect(cities('скільки коштує електричка з Києва до Коростеня')).toEqual({ from: 'Kyiv', to: 'Korosten' });
    expect(run('скільки коштує електричка з Києва до Коростеня', DAY.date)).toEqual({ kind: 'price', lines: [{ label: 'Електричка Київ ↔ Коростень', price: null, note: 'квиток в один бік' }] });
  });

  it('щоденна електричка від вокзалу до вокзалу: точний час, без пересадок', () => {
    const [s] = stories(run('з Києва до Коростеня', DAY.date));
    const ic = intercity(s);
    expect(kinds(s)).toEqual(['intercity']);
    expect([ic.tripNumber, ic.boardLabel, ic.alightLabel, ic.routeLabel]).toEqual(['6609', 'з Київ-Пасажирського', 'на вокзалі Коростеня', 'Київ — Коростень']);
    expect([ic.fromCity, ic.toCity]).toEqual(['Kyiv', 'Korosten']);
    expect([s.arriveMins, s.arriveApprox]).toEqual([hm(18, 18), false]);
    expect(s.lead).toBe('Електричка 6609 о 14:51 з Київ-Пасажирського. Коростень, вокзал — о 18:18.');
  });

  it('святкові рейси — лише в свої дати, в обидва боки', () => {
    for (const d of HOLIDAYS) {
      expect(departures('з Києва до Коростеня о 09:00', d)).toEqual(['09:20', '14:51', '17:33', '18:05']);
      expect(departures('з Коростеня до Києва о 04:30', d)).toEqual(['04:55', '05:50', '08:15', '13:30']);
    }
    for (const d of ['2026-12-30', '2027-01-08', '2027-01-13']) {
      expect(departures('з Києва до Коростеня о 09:00', d)).toEqual(['14:51', '18:05']);
      expect(departures('з Коростеня до Києва о 04:30', d)).toEqual(['05:50', '08:15', '18:22']);
    }
  });

  it('Святошин: сісти й вийти можна там, час — «≈»', () => {
    const on = intercity(stories(run('зі Святошина в Коростень', DAY.date))[0]);
    expect([on.boardLabel, on.boardMins, on.boardApprox]).toEqual(['з платформи «Святошин»', hm(15, 16), true]);
    const off = stories(run('з Коростеня на Святошин о 08:00', '2026-12-30'))[0];
    expect([intercity(off).alightLabel, off.arriveMins, off.arriveApprox]).toEqual(['на платформі «Святошин»', hm(11, 27), true]);
    expect(kinds(off)).toEqual(['intercity']);
  });

  it('інша точка Києва: після вокзалу — дорога Києвом', () => {
    const [s] = stories(run('з Коростеня до Києва на Позняки о 08:00', '2026-12-30'));
    expect(kinds(s)[0]).toBe('intercity');
    expect(s.legs.length).toBeGreaterThan(1);
    expect([s.arriveMins > hm(11, 52), s.arriveApprox]).toEqual([true, true]);
  });

  it('Коростень містом: автобус від вокзалу до міськлікарні й навпаки', () => {
    const [to] = stories(run('з Києва в Коростень', DAY.date, {}, { to: 'Міськлікарня' }));
    expect(kinds(to)).toEqual(['intercity', 'wait', 'bus']);
    expect([busLeg(to).city, busLeg(to).depMins, to.arriveMins, to.endLabel]).toEqual(['Korosten', hm(18, 25), hm(18, 37), 'Коростень, Міськлікарня']);
    const [from] = stories(run('з Коростеня до Києва о 07:50', '2026-12-30', {}, { from: 'Міськлікарня' }));
    expect(kinds(from)).toEqual(['bus', 'wait', 'intercity', 'kyiv']);
    expect([from.leaveMins, intercity(from).tripNumber, from.fromLabel]).toEqual([hm(8, 0), '6614', 'Коростень, Міськлікарня']);
  });

  it('місце без зупинки в Коростені й слова в Києві — дорогу містом питаємо в сервера', () => {
    const out = run('з Києва в Коростень', DAY.date, {}, { from: 'Охматдит', to: 'Грушевського 22' });
    expect(cityAsks(out)).toEqual([
      { city: 'Kyiv', from: 'Охматдит', to: 'kyiv.pas', date: DAY.date, time: '14:00' },
      { city: 'Korosten', from: 'korosten.vokzal', to: 'Грушевського 22', date: DAY.date, time: '18:10' },
    ]);
  });

  it('«бути до» — останній рейс, що встигає; рейс без часу прибуття — «≈»', () => {
    expect(intercity(stories(run('з Коростеня до Києва щоб бути до 12:00', '2026-12-30'))[0]).tripNumber).toBe('6614');
    const [s] = stories(run('з Києва до Коростеня', DAY.date, { schedules: [train(1, 'Kyiv-Korosten', '6609', '14:51', undefined)] }));
    expect([s.arriveMins, s.arriveApprox]).toEqual([hm(14, 51) + 215, true]);
  });

  it('питали маршрутку — її в розкладі нема: електричка з приміткою', () => {
    const out = run('маршруткою з Києва до Коростеня', DAY.date);
    expect(stories(out).map((s) => s.mode)).toEqual(['elektrichka']);
    expect(out.kind === 'stories' && out.notice).toBe('Автобусів між Києвом і Коростенем у моєму розкладі немає — показую електрички.');
  });

  it('попутка поруч з електричкою: київська точка — з примітки водія, без часу сервера — 2 год 15 хв', () => {
    const driver = (route: string, departureTime: string) => [{ id: 7, senderName: 'Олег', listingType: 'driver', route, date: '2026-12-31', departureTime, seats: 3, notes: 'Академмістечко', priceUah: null, isActive: true, createdAt: '', updatedAt: '' }] as ViberListing[];
    const rideLeg = (s: Story) => s.legs.find((l): l is Extract<StoryLeg, { kind: 'ride' }> => l.kind === 'ride')!;
    const to = run('з Києва до Коростеня о 09:00', '2026-12-31', { listings: driver('Kyiv-Korosten', '09:40') });
    const a = stories(to).find((s) => s.mode === 'poputka')!;
    expect(rideLeg(a)).toMatchObject({ boardLabel: 'від метро «Академмістечко»', boardAssumed: false, alightLabel: 'у Коростені', arrMins: hm(11, 55) });
    expect([a.endLabel, a.arriveApprox]).toEqual(['Коростень', true]);
    expect(to.kind === 'stories' && to.rides?.boardUrl).toBe('/mizhgorodski?type=carpool&from=Kyiv&to=Korosten&date=2026-12-31');
    const from = run('з Коростеня до Києва о 05:00', '2026-12-31', { listings: driver('Korosten-Kyiv', '05:10'), driveMinutes: () => ({ minutes: 120, traffic: true }) });
    const b = stories(from).find((s) => s.mode === 'poputka')!;
    expect(rideLeg(b)).toMatchObject({ boardLabel: 'з Коростеня', boardAssumed: true, alightLabel: 'біля метро «Академмістечко»', alightAssumed: false, arrMins: hm(7, 10), traffic: true });
    expect(b.endLabel).toBe('Київ, метро «Академмістечко»');
    const shape = classify(parseLocal('з Києва до Коростеня о 09:00', DAY).intent);
    expect(rideDepartures({ intent: parseLocal('з Києва до Коростеня о 09:00', DAY).intent, now: DAY, date: '2026-12-31', listings: driver('Kyiv-Korosten', '09:40') }, shape)).toEqual(['09:40']);
  });
});
