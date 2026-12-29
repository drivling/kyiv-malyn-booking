/**
 * Складальник історій «Доведе» (Docs/dovede-roadmap.md, «Як це працює»): намір + розклад коридору + якорі +
 * міський планувальник → кілька історій. Чистий модуль: дані й планувальник передають ззовні.
 *
 * Правила:
 *  - пересадку з маршрутки на міський автобус плануємо від найпізнішого прибуття (затор), показуємо звичайне,
 *    а раніший автобус — як «якщо приїдете раніше»;
 *  - на маршрутку / електричку в Київ — бути на зупинці щонайменше за bufferBeforeBoard хв;
 *  - після останнього автобуса — «пішки», з відстанню.
 */
import { haversineDistance } from '@/pages/LocalTransportPage/geo';
import type { Journey, Place } from '@/pages/LocalTransportPage/journey';
import type { Schedule, ViberListing } from '@/types';
import { routeNoIn } from '@/utils/routeNames';
import { KOROSTEN_STATION, anchorFor, type AnchorStop, type FarCity, type IntercityMode } from '../data/anchors';
import { KYIV_POINTS, TRAIN_POS, kyivStopText, mapsTransitUrl, metroTrip } from '../data/kyiv';
import { RING_SERVICE } from '../data/kyivRing';
import { kyivWay, type KyivWay, type KyivWayMode } from '../data/kyivTrip';
import { CITY_LABEL, placeById, placeLabel, type GazetteerPlace, type PlaceCity } from '../nlu/gazetteer';
import { resolvePlace } from '../nlu/places';
import { landmarkById } from '../nlu/landmarks';
import { streetPrecision } from '../nlu/streets';
import { addDays, partEndMins, partStartMins } from '../nlu/parseLocal';
import type { KyivNow, PlaceRef, TripIntent, TripMode } from '../nlu/types';
import { splitCityRoute } from './cityTransit';
import { intercityTrips, kyivKorostenTrains, type IntercityTrip } from './intercity';
import { clock, leadFor } from './narrate';
import { sameNo, type RouteLike } from '../nlu/routes';
import type { Endpoint } from '@/pages/LocalTransportPage/journey';
import type { NoteDir, NotePlaces } from '../nlu/notePlaces';
import { cityAskKey, type CityAsk, type CityRoute, type CityStep, type ComposeOutcome, type LocalPlanner, type PoputkaRide, type PriceLine, type RouteBoard, type RouteInfoItem, type Story, type StoryLeg } from './types';

// ─── Форма поїздки ────────────────────────────────────────────────────────────────────────────

export type TripShape =
  | { kind: 'to_malyn'; far: FarCity; kyivPoint: string | null; dest: GazetteerPlace; detail?: string | null }
  | { kind: 'from_malyn'; far: FarCity; origin: GazetteerPlace; kyivPoint: string | null; detail?: string | null }
  /** Київ ↔ Коростень напряму: електричка від вокзалу до вокзалу й попутки; Малин — лише по дорозі */
  | { kind: 'kyiv_korosten'; to: 'Kyiv' | 'Korosten'; kyivPoint: string | null; kyivDetail: string | null; korostenDetail: string | null }
  | { kind: 'intra'; origin: GazetteerPlace; dest: GazetteerPlace }
  /** У межах Києва між двома точками, які ми знаємо: метро й міська електричка */
  | { kind: 'kyiv'; from: GazetteerPlace; to: GazetteerPlace }
  /** У межах одного далекого міста, коли хоча б один кінець — місце словами («з Предславинської 28 на Севастопольську площу») */
  | { kind: 'city'; far: CityAsk['city']; from: CityEndRef; to: CityEndRef }
  | { kind: 'ask_from'; dest: GazetteerPlace }
  | { kind: 'ask_to' }
  | { kind: 'unknown_place'; words: string[] }
  | { kind: 'outside'; city: string | null }
  | { kind: 'poputky'; fromCity: PlaceCity; toCity: PlaceCity }
  /** `near: 'Kyiv'` — ціна дороги Київ ↔ Коростень; немає — другий кінець Малин */
  | { kind: 'price'; city: boolean; corridor: boolean; far: FarCity; near?: 'Kyiv' }
  | { kind: 'contact' }
  | { kind: 'route_info'; routeIds: string[]; stop: GazetteerPlace | null }
  | { kind: 'not_trip'; intent: 'schedule' | 'other' };

/** Кінець поїздки містом: точка, яку «Доведе» знає за id (метро, вокзал), або слова людини */
export type CityEndRef = { id: string } | { words: string };

const MALYN = placeById('city.Malyn')!;
const CENTRE = placeById('malyn.tsentr')!;
/** Якір попуток у Малині, коли водій місця не назвав. Висадка з Києва — та сама зупинка, що в маршруток (біля РБК) */
const RIDE_DROP = anchorFor('to_malyn', 'marshrutka').stops.find((s) => s.placeId === 'malyn.tsentr' && s.stopId) as AnchorStop & { stopId: string };
/**
 * Посадка на Київ — «Промінь». Маршрутка з 2026-11-18 бере навпроти музичної школи, де міських зупинок немає
 * (data/anchors.ts), а про попутки власник цього не казав
 */
const RIDE_PICKUP = { stopId: 'st_0049', from: 'з центру, від «Промінь»' } as const;

/** Місто без уточнення кінцем поїздки містом бути не може: null */
function cityEnd(place: GazetteerPlace, detail: string | null | undefined): CityEndRef | null {
  if (!place.isCity) return { id: place.id };
  const words = (detail ?? '').trim();
  return words ? { words } : null;
}

const sameEnd = (a: CityEndRef, b: CityEndRef): boolean =>
  'id' in a ? 'id' in b && a.id === b.id : 'words' in b && a.words.toLowerCase() === b.words.toLowerCase();

/** Обидва кінці в одному далекому місті й хоча б один названо словами — дорогу дає сервер (`/dovede/city-route`) */
function insideCity(far: CityAsk['city'], from: GazetteerPlace, to: GazetteerPlace, intent: TripIntent): TripShape | null {
  const a = cityEnd(from, intent.from?.detail);
  const b = cityEnd(to, intent.to?.detail);
  if (!a || !b || sameEnd(a, b) || ('id' in a && 'id' in b)) return null;
  return { kind: 'city', far, from: a, to: b };
}

/** Київ ↔ Коростень: місце в Києві — точка словника або слова, у Коростені — слова (`korostenLeg` шукає зупинку) */
function kyivKorosten(to: 'Kyiv' | 'Korosten', kyiv: GazetteerPlace, kyivRef: PlaceRef | null, korostenRef: PlaceRef | null): Extract<TripShape, { kind: 'kyiv_korosten' }> {
  return { kind: 'kyiv_korosten', to, kyivPoint: kyiv.isCity ? null : kyiv.id, kyivDetail: kyiv.isCity ? kyivRef?.detail ?? null : null, korostenDetail: korostenRef?.detail ?? null };
}

export function classify(intent: TripIntent): TripShape {
  // «коли їде маршрутка Малин — Київ завтра» (schedule) — та сама відповідь, що й «як доїхати»: історії з часом
  const from = intent.from ? resolvePlace(intent.from.id) ?? null : null;
  const to = intent.to ? resolvePlace(intent.to.id) ?? null : null;
  // «куди їде №5», «коли 9-ка з Царського села» — картка маршруту; з парою «звідки — куди» це звичайна поїздка
  const routeIds = intent.routes ?? [];
  if (routeIds.length && (intent.intent === 'route' || !(from && to))) {
    const stop = [from, to].find((p) => p && p.city === 'Malyn' && !p.isCity) ?? null;
    return { kind: 'route_info', routeIds, stop };
  }
  if (intent.intent === 'contact') return { kind: 'contact' };
  if (intent.intent === 'price') {
    // у межах Малина — тариф міського автобуса; між містами — маршрутка й електричка; не сказано — усе
    const inCity = intent.modes.includes('city_bus') || (from?.city === 'Malyn' && to?.city === 'Malyn');
    const between = intent.modes.some((m) => m !== 'city_bus') || (from != null && to != null && from.city !== to.city) || [from, to].some((p) => p && p.city !== 'Malyn');
    const far: FarCity = [from, to].some((p) => p?.city === 'Zhytomyr') ? 'Zhytomyr' : [from, to].some((p) => p?.city === 'Korosten') ? 'Korosten' : 'Kyiv';
    const direct = far === 'Korosten' && [from, to].some((p) => p?.city === 'Kyiv');
    return { kind: 'price', city: inCity || !between, corridor: between || !inCity, far, ...(direct ? { near: 'Kyiv' as const } : {}) };
  }
  if (intent.intent !== 'trip' && intent.intent !== 'schedule' && intent.intent !== 'route') return { kind: 'not_trip', intent: intent.intent };
  if (intent.unknown.length && (!from || !to)) return { kind: 'unknown_place', words: intent.unknown };
  if (!to) return { kind: 'ask_to' };
  if (intent.modes.length === 1 && intent.modes[0] === 'poputka') {
    // рідне місто сайту — Малин: «попутка в Київ» = з Малина, «попутка в Малин» = з Києва
    const toCity = to.city;
    const fromCity = from?.city ?? (toCity === 'Malyn' ? 'Kyiv' : 'Malyn');
    return fromCity === toCity ? { kind: 'outside', city: toCity } : { kind: 'poputky', fromCity, toCity };
  }
  if (to.city === 'Kyiv') {
    // рідне місто сайту — Малин: «мені в Київ» = з Малина
    if (!from || from.city === 'Malyn') return { kind: 'from_malyn', far: 'Kyiv', origin: from ?? MALYN, kyivPoint: to.isCity ? null : to.id, detail: to.isCity ? intent.to?.detail ?? null : null };
    if (from.city === 'Korosten') return kyivKorosten('Kyiv', to, intent.to, intent.from);
    // «з Почайни на Видубичі»: обидві точки — станції метро чи міської електрички
    if (from.city === 'Kyiv' && !from.isCity && !to.isCity && from.id !== to.id && KYIV_POINTS[from.id] && KYIV_POINTS[to.id]) return { kind: 'kyiv', from, to };
    // «Київ, з Предславинської 28 на Севастопольську площу»: місце словами — дорогу містом знає сервер
    return (from.city === 'Kyiv' ? insideCity('Kyiv', from, to, intent) : null) ?? { kind: 'outside', city: from.city };
  }
  // Коростень ↔ Малин (етап 3): між містами — електричка до вокзалу Коростеня; далі містом — наш планувальник
  // Коростеня. Місце в Коростені — `detail` (назва зупинки: korosten/korostenCity.ts `combineCorridor`)
  if (to.city === 'Korosten') {
    if (!from || from.city === 'Malyn') return { kind: 'from_malyn', far: 'Korosten', origin: from ?? MALYN, kyivPoint: null, detail: intent.to?.detail ?? null };
    if (from.city === 'Kyiv') return kyivKorosten('Korosten', from, intent.from, intent.to);
    return { kind: 'outside', city: from.city };
  }
  // Житомир ↔ Малин: між містами — до автовокзалу Житомира й з нього; далі містом — крок `city`
  if (to.city === 'Zhytomyr') {
    if (!from || from.city === 'Malyn') return { kind: 'from_malyn', far: 'Zhytomyr', origin: from ?? MALYN, kyivPoint: null, detail: intent.to?.detail ?? null };
    return (from.city === 'Zhytomyr' ? insideCity('Zhytomyr', from, to, intent) : null) ?? { kind: 'outside', city: from.city };
  }
  if (to.city === 'Malyn') {
    if (from?.city === 'Kyiv') return { kind: 'to_malyn', far: 'Kyiv', kyivPoint: from.isCity ? null : from.id, dest: to, detail: from.isCity ? intent.from?.detail ?? null : null };
    if (from?.city === 'Zhytomyr') return { kind: 'to_malyn', far: 'Zhytomyr', kyivPoint: null, dest: to, detail: intent.from?.detail ?? null };
    if (from?.city === 'Korosten') return { kind: 'to_malyn', far: 'Korosten', kyivPoint: null, dest: to, detail: intent.from?.detail ?? null };
    if (from?.city === 'Malyn') return { kind: 'intra', origin: from.isCity ? CENTRE : from, dest: to.isCity ? CENTRE : to };
    if (from) return { kind: 'outside', city: from.city };
    return { kind: 'ask_from', dest: to };
  }
  return { kind: 'outside', city: to.city };
}

/** Яку пару міст питати в /poputky/search */
export function corridorCities(shape: TripShape): { from: string; to: string } | null {
  if (shape.kind === 'to_malyn') return { from: shape.far, to: 'Malyn' };
  if (shape.kind === 'from_malyn') return { from: 'Malyn', to: shape.far };
  if (shape.kind === 'kyiv_korosten') return shape.to === 'Korosten' ? { from: 'Kyiv', to: 'Korosten' } : { from: 'Korosten', to: 'Kyiv' };
  if (shape.kind === 'poputky') return { from: shape.fromCity, to: shape.toCity };
  // ціни однакові в обидва боки — досить одного напрямку
  // на Житомир ціни в розкладі є лише в рейсів з Житомира
  if (shape.kind === 'price' && shape.corridor && shape.near) return { from: shape.near, to: shape.far };
  if (shape.kind === 'price' && shape.corridor) return shape.far === 'Zhytomyr' ? { from: 'Zhytomyr', to: 'Malyn' } : { from: 'Malyn', to: shape.far };
  return null;
}

export function resolveDate(day: string, now: KyivNow): string {
  if (day === 'today') return now.date;
  if (day === 'tomorrow') return addDays(now.date, 1);
  return day;
}

interface SearchWindow {
  kind: 'depart' | 'arrive';
  /** не раніше (хв) */
  start: number;
  /** бажаний кінець частини дня */
  end: number | null;
  /** «щоб бути до» */
  deadline: number | null;
}

export function searchWindow(intent: TripIntent, date: string, now: KyivNow): SearchWindow {
  const w = intent.when;
  const time = w.time ? Number(w.time.slice(0, 2)) * 60 + Number(w.time.slice(3, 5)) : null;
  const floor = date === now.date ? now.mins : 0;
  if (w.kind === 'arrive' && time != null) return { kind: 'arrive', start: floor, end: null, deadline: time };
  const start = Math.max(time ?? partStartMins(w.part) ?? 0, floor);
  return { kind: 'depart', start, end: time == null ? partEndMins(w.part) : null, deadline: null };
}

// ─── Міські відрізки ──────────────────────────────────────────────────────────────────────────

interface LocalPick {
  legs: StoryLeg[];
  departMins: number;
  arriveMins: number;
  /** час прибуття залежить від «≈» міжміського рейсу */
  approx: boolean;
  /** найпізніше прибуття (для вибору й «щоб бути до») */
  worst: number;
  transfers: number;
}

/**
 * Кінець міської ділянки: зупинка або точка (вулиця, будинок — Docs/dovede-roadmap.md, фаза 4). Планувальник
 * уміє обидва; від точки до найближчих зупинок він сам рахує пішу ділянку.
 */
interface Spot {
  ep: Endpoint;
  label: string;
  coords: [number, number] | null;
}

function spotOf(planner: LocalPlanner | null, place: GazetteerPlace): Spot | null {
  const stopId = place.stopIds?.[0];
  if (stopId) return { ep: { kind: 'stop', stopId }, label: planner?.stopName(stopId) ?? place.label, coords: planner?.stopCoords(stopId) ?? null };
  if (place.latLng) return { ep: { kind: 'point', lat: place.latLng[0], lng: place.latLng[1] }, label: place.label, coords: place.latLng };
  return null;
}

function stopSpot(planner: LocalPlanner, stopId: string): Spot {
  return { ep: { kind: 'stop', stopId }, label: planner.stopName(stopId), coords: planner.stopCoords(stopId) };
}

/** Де маршрутка торкається Малина: зупинка або місце без міської зупинки (навпроти музичної школи) */
function anchorSpot(planner: LocalPlanner, a: AnchorStop): Spot {
  if (a.latLng) return { ep: { kind: 'point', lat: a.latLng[0], lng: a.latLng[1] }, label: a.name, coords: a.latLng };
  return stopSpot(planner, a.stopId!);
}

/** Людина вже там, де маршрутка зупиняється: те саме місце словника або та сама зупинка */
function atAnchor(place: GazetteerPlace, a: AnchorStop): boolean {
  return place.id === a.placeId || (a.stopId != null && Boolean(place.stopIds?.includes(a.stopId)));
}

/** Примітка під відповіддю, коли адреса приблизна: будинку немає в даних, точка — середина вулиці чи сусідній номер */
function approxNote(place: GazetteerPlace): string | null {
  const lm = landmarkById(place.id);
  if (lm) {
    if (!lm.twins) return null;
    const where = lm.address ? ` (${lm.address})` : '';
    return `У місті кілька місць із назвою «${lm.name}» — показую це: ${lm.label}${where}. Якщо потрібне інше, назвіть вулицю чи зупинку поруч.`;
  }
  switch (streetPrecision(place.id)) {
    case 'near':
      return 'Цей будинок я знайшов за розташуванням біля вулиці — місце може бути трохи неточним.';
    case 'neighbour':
      return 'Точного будинку в моїх даних немає — показую найближче відоме місце на цій вулиці.';
    case 'street':
      return place.id.includes(':')
        ? 'Цього будинку в моїх даних немає — показую до середини вулиці. Назвіть зупинку поруч, і буде точніше.'
        : 'Номер будинку не названо — показую до середини вулиці. Назвіть будинок або зупинку поруч, і буде точніше.';
    default:
      return null;
  }
}

/** Пішки по прямій × 1,5 (як у планувальнику), 72 м/хв */
function longWalk(from: Spot, to: Spot): { meters: number; minutes: number } | null {
  const a = from.coords;
  const b = to.coords;
  if (!a || !b) return null;
  const meters = Math.round((haversineDistance(a[0], a[1], b[0], b[1]) * 1.5) / 10) * 10;
  return { meters, minutes: Math.max(1, Math.round(meters / 72)) };
}

function placeName(planner: LocalPlanner, p: Place): string | null {
  return 'stopId' in p ? planner.stopName(p.stopId) : null;
}

/** `pointLabel` — як назвати кінець пішої ділянки, що веде до точки (адреси), а не до зупинки */
function journeyLegs(j: Journey, planner: LocalPlanner, pointLabel: string | null = null): StoryLeg[] {
  const legs: StoryLeg[] = [];
  for (const l of j.legs) {
    if (l.kind === 'walk') {
      if (l.meters < 40) continue;
      legs.push({ kind: 'walk', meters: Math.round(l.meters / 10) * 10, minutes: Math.max(1, Math.round(l.arrMins - l.depMins)), toLabel: placeName(planner, l.to) ?? pointLabel, late: false });
    } else {
      legs.push({
        kind: 'bus',
        routeId: l.routeId,
        fromStopId: l.boardStopId,
        toStopId: l.alightStopId,
        direction: l.direction,
        depMins: l.depMins,
        arrMins: l.arrMins,
        stops: l.stopIds.length - 1,
        note: null,
      });
    }
  }
  return legs;
}

function firstBus(j: Journey) {
  return j.legs.find((l) => l.kind === 'transit');
}

/** Після висадки з маршрутки / електрички (`from` — зупинка чи місце висадки) — до місця призначення */
function afterAlight(
  planner: LocalPlanner,
  from: Spot,
  dest: Spot,
  at: number,
  atMax: number,
  buffer: number,
  approx: boolean,
  city: string | null = null,
): LocalPick | null {
  const plan = planner.plan(from.ep, dest.ep);
  const destPoint = dest.ep.kind === 'point' ? dest.label : null;
  const readyMax = atMax + buffer;
  const readyTyp = at + buffer;
  const j = plan.journeys.find((x) => x.departMins >= readyMax) ?? null;
  const walk = plan.directWalk;
  if (walk && (!j || at + walk.minutes <= j.arriveMins + 2)) {
    return {
      legs: [{ kind: 'walk', meters: Math.round(walk.meters / 10) * 10, minutes: walk.minutes, toLabel: dest.label, late: false }],
      departMins: at,
      arriveMins: at + walk.minutes,
      approx,
      worst: atMax + walk.minutes,
      transfers: 0,
    };
  }
  if (j) {
    const legs = journeyLegs(j, planner, destPoint);
    const earlier = plan.journeys.find((x) => x.departMins >= readyTyp && x.departMins < readyMax && x.arriveMins < j.arriveMins);
    const eb = earlier ? firstBus(earlier) : undefined;
    const bus = legs.find((l): l is Extract<StoryLeg, { kind: 'bus' }> => l.kind === 'bus');
    if (earlier && eb && eb.kind === 'transit' && bus) {
      bus.note = `Якщо приїдете раніше — №${routeNoIn(city, eb.routeId)} о ${clock(eb.depMins)}, на місці о ${clock(earlier.arriveMins)}.`;
    }
    return { legs, departMins: j.departMins, arriveMins: j.arriveMins, approx: false, worst: j.arriveMins, transfers: j.transfers };
  }
  const lw = longWalk(from, dest);
  if (!lw) return null;
  return {
    legs: [{ kind: 'walk', meters: lw.meters, minutes: lw.minutes, toLabel: dest.label, late: true }],
    departMins: at,
    arriveMins: at + lw.minutes,
    approx,
    worst: atMax + lw.minutes,
    transfers: 0,
  };
}

/** До посадки на маршрутку / електричку (`board` — зупинка чи місце посадки): виїхати якомога пізніше, але бути там до deadline */
function beforeBoard(planner: LocalPlanner, origin: Spot, board: Spot, deadline: number): LocalPick | null {
  const plan = planner.plan(origin.ep, board.ep);
  const fit = plan.journeys.filter((x) => x.arriveMins <= deadline);
  const j = fit.reduce<Journey | null>((best, x) => (!best || x.departMins > best.departMins ? x : best), null);
  const walk = plan.directWalk;
  if (walk && (!j || deadline - walk.minutes >= j.departMins - 2)) {
    return {
      legs: [{ kind: 'walk', meters: Math.round(walk.meters / 10) * 10, minutes: walk.minutes, toLabel: board.label, late: false }],
      departMins: deadline - walk.minutes,
      arriveMins: deadline,
      approx: false,
      worst: deadline,
      transfers: 0,
    };
  }
  if (j) return { legs: journeyLegs(j, planner, board.ep.kind === 'point' ? board.label : null), departMins: j.departMins, arriveMins: j.arriveMins, approx: false, worst: j.arriveMins, transfers: j.transfers };
  const lw = longWalk(origin, board);
  if (!lw || lw.minutes > 50) return null;
  return {
    legs: [{ kind: 'walk', meters: lw.meters, minutes: lw.minutes, toLabel: board.label, late: false }],
    departMins: deadline - lw.minutes,
    arriveMins: deadline,
    approx: false,
    worst: deadline,
    transfers: 0,
  };
}

/** Частини дороги Києвом (`kyivWay`) → кроки історії: картка метро й картка електрички */
function wayLegs(way: KyivWay, mapsUrl: string): StoryLeg[] {
  return way.parts.map((p): StoryLeg =>
    p.kind === 'metro'
      ? { kind: 'metro', segments: p.trip.segments, transfers: p.trip.transfers, minutes: p.trip.minutes, depMins: p.depMins, arrMins: p.arrMins, headwayMin: p.trip.headwayMin, priceUah: p.trip.priceUah, closed: false, mapsUrl }
      : { kind: 'ring', ride: p.ride, depMins: p.ride.depMins, arrMins: p.ride.arrMins, walkBeforeMin: p.walkBeforeMin, walkAfterMin: p.walkAfterMin, later: p.later, priceUah: RING_SERVICE.fareUah, mapsUrl },
  );
}

/** Після приблизного прибуття (маршрутка, попутка) на електричку сідаємо із запасом, хв */
const RING_AFTER_APPROX = 6;

/**
 * Крок Києвом між двома точками: метро, міська електричка або обидва (`data/kyivTrip.ts`), а коли точка не на
 * них — стара підказка з Google Maps.
 * `anchor` — час, до якого привʼязаний крок: 'from' — людина в першій точці о `mins` (після висадки),
 * 'until' — має бути в другій до `mins` (перед посадкою). `minutes` — на стільки зсувається час історії
 * (0, коли о цій порі нічого не їздить). `approx` — час `mins` приблизний: на електричку потрібен запас.
 */
function kyivStep(
  fromId: string,
  toId: string,
  anchor: 'from' | 'until',
  mins: number,
  date: string,
  fallback: string,
  o: { approx?: boolean; mode?: KyivWayMode } = {},
): { legs: StoryLeg[]; minutes: number; closed: boolean; metro: boolean } {
  const mapsUrl = mapsTransitUrl(KYIV_POINTS[fromId]?.mapsQuery ?? null, KYIV_POINTS[toId]?.mapsQuery ?? null);
  const way = kyivWay(fromId, toId, anchor, mins, date, o.mode ?? 'best', o.approx ? RING_AFTER_APPROX : 0);
  if (way) return { legs: wayLegs(way, mapsUrl), minutes: anchor === 'from' ? way.arrMins - mins : mins - way.depMins, closed: false, metro: true };
  const rough = metroTrip(fromId, toId);
  if (!rough) return { legs: [{ kind: 'kyiv', text: fallback, mapsUrl }], minutes: 0, closed: false, metro: false };
  // метро між точками є, але о цій порі не працює: показуємо шлях без часу
  const enter = anchor === 'from' ? mins : mins - rough.minutes;
  const trip = metroTrip(fromId, toId, { mins: enter, date })!;
  const dep = anchor === 'from' ? mins : mins - trip.minutes;
  return {
    legs: [{ kind: 'metro', segments: trip.segments, transfers: trip.transfers, minutes: trip.minutes, depMins: dep, arrMins: dep + trip.minutes, headwayMin: trip.headwayMin, priceUah: trip.priceUah, closed: true, mapsUrl }],
    minutes: 0,
    closed: true,
    metro: true,
  };
}

/** Запас перед посадкою на міжміський рейс після дороги містом, хв */
const CITY_BOARD_BUFFER = 7;
/** Для «встигнути до» ще не знаємо, скільки їхати містом, — питаємо дорогу на цей час раніше */
const CITY_LOOKBACK = 40;

/** Точка далекого міста, куди привозить (і звідки забирає) міжміський рейс: id для сервера, назва, запит для Google Maps */
function farPoint(far: FarCity, kyivPoint: string | null): { id: string; label: string; maps: string | null } | null {
  // Коростенем веде наш планувальник (korostenLeg); сервер — лише для місця без зупинки (`KOROSTEN_POINT`)
  if (far === 'Korosten') return null;
  if (far === 'Zhytomyr') return { id: 'zhytomyr.avtovokzal', label: ZHYTOMYR_STATION.name, maps: ZHYTOMYR_STATION.maps };
  const p = kyivPoint ? KYIV_POINTS[kyivPoint] : null;
  return p && kyivPoint ? { id: kyivPoint, label: p.label, maps: p.mapsQuery ?? null } : null;
}

/** Кінець кроку містом: що спитати в сервера (id точки або слова), як назвати людині, що шукати в Google Maps */
interface CityEnd {
  ask: string;
  label: string;
  maps: string | null;
}

type CityLeg = Extract<StoryLeg, { kind: 'city' }>;

/**
 * Крок містом між двома точками. Кроки дає сервер: складальник лише каже, що спитати (`ask`), і підставляє
 * відповідь, коли сторінка її принесла (`cityRoutes`). Без відповіді — кнопка Google Maps, час 0.
 * `anchor`: 'from' — людина в першій точці о `mins`; 'until' — має бути в другій до `mins`.
 * Відповідь сервера розбиваємо на кроки за видом транспорту (`splitCityRoute`: пішки, своє метро й кільцева, поїздки
 * з картками за видом); `leg` — сам крок сервера (що питали, посилання на карту).
 */
function cityLeg(
  input: Pick<ComposeInput, 'date' | 'cityRoutes'>,
  far: CityAsk['city'],
  a: CityEnd,
  b: CityEnd,
  anchor: 'from' | 'until',
  mins: number,
  ownCity: OwnCity | null = null,
): { leg: CityLeg; legs: StoryLeg[]; minutes: number; dep: number | null } {
  const at = Math.floor((((anchor === 'from' ? mins : mins - CITY_LOOKBACK) % 1440) + 1440) % 1440 / 10) * 10;
  const ask: CityAsk = { city: far, from: a.ask, to: b.ask, date: input.date, time: clock(at) };
  const route: CityRoute | null = input.cityRoutes?.get(cityAskKey(ask)) ?? null;
  const minutes = route ? route.minutes : 0;
  const dep = anchor === 'from' ? mins : mins - minutes;
  const leg: CityLeg = { kind: 'city', city: far, cityName: CITY_LABEL[far], ask, fromLabel: a.label, toLabel: b.label, route, depMins: route ? dep : null, arrMins: route ? dep + minutes : null, mapsUrl: mapsTransitUrl(a.maps, b.maps) };
  if (!route) return { leg, legs: [leg], minutes, dep: null };
  // місто зі своїм розкладом (Коростень): від Google — лише зупинка біля місця й хвилини пішки, автобус — наш
  const mine = ownCity ? ownCityLegs(route, ownCity, b.label, anchor, mins) : null;
  if (mine) return { leg, legs: mine.legs, minutes: mine.minutes, dep: mine.dep };
  if (ownCity && googleOffTimetable(route, ownCity, dep)) {
    const none: CityLeg = { ...leg, route: null, depMins: null, arrMins: null };
    return { leg: none, legs: [none], minutes: 0, dep: null };
  }
  // своє метро й кільцева залежать від часу (інтервал, рейс): для «бути до» уточнюємо вихід, поки хвилини не зійдуться
  let own = splitCityRoute(leg, dep, input.date);
  // кроки беремо з останнього кола: їхній час рахувався від того самого виходу, що й `dep`
  for (let round = 0; own && anchor === 'until' && round < 3; round++) {
    const again = splitCityRoute(leg, mins - own.minutes, input.date);
    if (!again) break;
    const same = again.minutes === own.minutes;
    own = again;
    if (same) break;
  }
  if (!own) return { leg, legs: [leg], minutes, dep };
  return { leg, legs: own.legs, minutes: own.minutes, dep: anchor === 'from' ? mins : mins - own.minutes };
}

/**
 * Місто зі своїм датасетом (Коростень) — Docs/dovede-learning-roadmap.md, аналіз 2026-11-23: хвилини Google близькі
 * до GPS, але рейси він бере зі свого розкладу (≈ 10 % відповідей — лінія в годину, коли її нема). Тому з відповіді
 * сервера беремо лише те, чого не знаємо самі: біля якої нашої зупинки місце словами і скільки до нього пішки; поїздку
 * між зупинками рахує планувальник цього міста за нашим розкладом.
 */
interface OwnCity {
  planner: LocalPlanner;
  /** назва зупинки з відповіді Google → наша зупинка; null — у нас такої нема */
  stop: (name: string) => string | null;
  /** кінець, який ми знаємо (зупинка датасету); null — місце словами */
  fromStop: string | null;
  toStop: string | null;
  /** місто автобуса для карток, коли воно не місто сторінки (Коростень у питанні з Малина) */
  city: string | null;
  /** запас після висадки з електрички чи попутки до автобуса, хв */
  buffer: number;
  /** маршрути міста (номер для показу → id): за ними перевіряємо лінію з відповіді Google */
  routes: RouteLike[];
}

/** Залізниця в межах міста (Google: HEAVY_RAIL, RAIL, COMMUTER_TRAIN…; не швидкісний трамвай) */
const isRailMode = (mode: string | undefined): boolean => /RAIL|TRAIN/.test(mode ?? '') && !/LIGHT_RAIL/.test(mode ?? '');

/**
 * Відповідь Google, якої людям не показуємо (пункт 3 аналізу 2026-11-23): її поїздку `ownCityLegs` не замінив нашою, а
 * в ній електричка містом або лінія, якої в нашому розкладі цієї пори нема (рейс з кінцевої за годину до виходу людини —
 * ще в дорозі, тож вікно −60…+30 хв). Такий крок стає «дороги не знаю» з кнопкою карти.
 */
function googleOffTimetable(route: CityRoute, own: OwnCity, dep: number): boolean {
  for (const x of route.steps) {
    if (x.kind !== 'transit') continue;
    if (isRailMode(x.mode)) return true;
    if (!x.line || !own.planner.routeDepartures) continue;
    const r = own.routes.find((rt) => sameNo(rt.no) === sameNo(x.line!) || sameNo(rt.id) === sameNo(x.line!));
    if (!r) return true;
    const mins = own.planner.routeDepartures(r.id, null).flatMap((g) => g.mins);
    if (!mins.some((m) => m >= dep - 60 && m <= dep + 30)) return true;
  }
  return false;
}

/** Пішки з відповіді Google: сума кроків «пішки» (метри й хвилини) */
function googleWalk(steps: CityStep[], toLabel: string | null): Extract<StoryLeg, { kind: 'walk' }> | null {
  const walks = steps.filter((x) => x.kind === 'walk');
  const minutes = walks.reduce((n, x) => n + x.minutes, 0);
  if (minutes <= 0) return null;
  const meters = Math.round(walks.reduce((n, x) => n + (x.meters ?? 0), 0) / 10) * 10;
  return { kind: 'walk', meters, minutes, toLabel, late: false };
}

/**
 * Відповідь Google → наші кроки: пішки до зупинки, де Google сідає (коли початок — слова), наша поїздка планувальником
 * до зупинки, де Google виходить (коли кінець — слова), пішки до місця. null — лишаємо відповідь Google як є: у ній
 * немає поїздки (лише пішки), її зупинки в нас нема («Агромаш») або наш планувальник між ними нічого не знайшов.
 */
function ownCityLegs(route: CityRoute, own: OwnCity, toLabel: string, anchor: 'from' | 'until', mins: number): { legs: StoryLeg[]; minutes: number; dep: number } | null {
  const steps = route.steps;
  const firstRide = steps.findIndex((x) => x.kind === 'transit');
  if (firstRide < 0) return null;
  const lastRide = steps.length - 1 - [...steps].reverse().findIndex((x) => x.kind === 'transit');
  const boardId = own.fromStop ?? own.stop(steps[firstRide].fromStop ?? '');
  const alightId = own.toStop ?? own.stop(steps[lastRide].toStop ?? '');
  if (!boardId || !alightId || boardId === alightId) return null;
  const p = own.planner;
  const head = own.fromStop ? null : googleWalk(steps.slice(0, firstRide), p.stopName(boardId));
  const tail = own.toStop ? null : googleWalk(steps.slice(lastRide + 1), toLabel);
  const board = stopSpot(p, boardId);
  const alight = stopSpot(p, alightId);
  const headMin = head?.minutes ?? 0;
  const tailMin = tail?.minutes ?? 0;
  const wrap = (legs: StoryLeg[]) => [...(head ? [head] : []), ...(own.city ? legs.map((l) => (l.kind === 'bus' ? { ...l, city: own.city!, fromName: p.stopName(l.fromStopId), toName: p.stopName(l.toStopId) } : l)) : legs), ...(tail ? [tail] : [])];
  if (anchor === 'from') {
    const start = mins + headMin;
    const pick = afterAlight(p, board, alight, start, start, own.buffer, false, own.city);
    if (!pick) return null;
    const arrive = pick.arriveMins + tailMin;
    return { legs: wrap(pick.legs), minutes: arrive - mins, dep: mins };
  }
  const pick = beforeBoard(p, board, alight, mins - tailMin);
  if (!pick) return null;
  const dep = pick.departMins - headMin;
  return { legs: wrap(pick.legs), minutes: mins - dep, dep };
}

/** Крок містом між точкою міжміського рейсу й місцем, названим словами */
function cityStep(
  input: Pick<ComposeInput, 'date' | 'cityRoutes' | 'farPlanner' | 'googleStop' | 'farRoutes'>,
  far: FarCity,
  point: { id: string; label: string; maps: string | null },
  detail: string,
  anchor: 'from' | 'until',
  mins: number,
): { legs: StoryLeg[]; minutes: number } {
  // Коростень сюди доходить лише з місцем без зупинки датасету (`korostenLeg` → `city`)
  const city = far as CityAsk['city'];
  const known: CityEnd = { ask: point.id, label: point.label, maps: point.maps };
  const words: CityEnd = { ask: detail, label: detail, maps: `${detail}, ${CITY_LABEL[far]}` };
  // Коростень: від вокзалу до місця — автобус нашим планувальником, від Google лише зупинка й хвилини пішки
  const fp = far === 'Korosten' ? input.farPlanner : null;
  const own = (to: boolean): OwnCity | null =>
    fp && input.googleStop
      ? { planner: fp, stop: input.googleStop, fromStop: to ? KOROSTEN_STATION.stopId : null, toStop: to ? null : KOROSTEN_STATION.stopId, city: 'Korosten', buffer: KOROSTEN_ALIGHT_BUFFER, routes: input.farRoutes ?? [] }
      : null;
  const step = anchor === 'from' ? cityLeg(input, city, known, words, anchor, mins, own(true)) : cityLeg(input, city, words, known, anchor, mins, own(false));
  return { legs: step.legs, minutes: step.minutes };
}

/** Запас на вокзалі Коростеня перед електричкою після дороги містом, хв */
const KOROSTEN_BOARD_BUFFER = 7;
/** Запас після висадки з електрички до міського автобуса Коростеня, хв */
const KOROSTEN_ALIGHT_BUFFER = 3;

/** Автобуси Коростеня в історії з Малина: номер, колір і назви зупинок — коростенські (картка не питає планувальник сторінки) */
function inKorosten(fp: LocalPlanner, legs: StoryLeg[]): StoryLeg[] {
  return legs.map((l) => (l.kind === 'bus' ? { ...l, city: 'Korosten', fromName: fp.stopName(l.fromStopId), toName: fp.stopName(l.toStopId) } : l));
}

/** Вокзал Коростеня для сервера: від цієї ж точки вчить кампанія «Навчити місто», тож збережені дороги збігаються */
const KOROSTEN_POINT = { id: 'korosten.vokzal', label: 'вокзал Коростеня', maps: 'Залізничний вокзал, Коростень' };

type KorostenLeg =
  | { kind: 'none' }
  /** місце названо словами, зупинки з такою назвою в датасеті нема — дорогу від / до вокзалу питаємо в сервера */
  | { kind: 'city' }
  /** місце названо, а планувальника Коростеня ще нема (датасет не завантажився) — час лише до вокзалу */
  | { kind: 'missing' }
  | { kind: 'legs'; legs: StoryLeg[]; label: string; depart: number; arrive: number; approx: boolean; worst: number };

/**
 * Коростень містом (етап 3): від вокзалу після електрички (`from`) або до вокзалу до неї (`until`) — нашим
 * планувальником Коростеня, як Малином. `detail` — назва зупинки Коростеня (`farStop` перетворює її на id); місце
 * без зупинки (адреса, заклад) — `city`: крок містом від / до вокзалу дає сервер, як у Києві й Житомирі.
 */
function korostenLeg(input: ComposeInput, detail: string | null | undefined, anchor: 'from' | 'until', mins: number, minsMax: number, approx: boolean): KorostenLeg {
  if (!detail) return { kind: 'none' };
  const fp = input.farPlanner ?? null;
  const stopId = input.farStop?.(detail) ?? null;
  // адреса з наших даних (вулиця, будинок) — точка: її теж веде планувальник Коростеня, сервер не питаємо
  const point = stopId ? null : (input.farSpot?.(detail) ?? null);
  if (!stopId && !(point && fp)) return { kind: 'city' };
  if (!fp) return { kind: 'missing' };
  const station = KOROSTEN_STATION.stopId;
  const place: Spot = stopId ? stopSpot(fp, stopId) : { ep: { kind: 'point', lat: point!.latLng![0], lng: point!.latLng![1] }, label: point!.label, coords: point!.latLng! };
  const label = place.label;
  if (stopId === station) return { kind: 'legs', legs: [], label, depart: mins, arrive: mins, approx, worst: minsMax };
  if (anchor === 'from') {
    const pick = afterAlight(fp, stopSpot(fp, station), place, mins, minsMax, KOROSTEN_ALIGHT_BUFFER, approx, 'Korosten');
    if (!pick) return { kind: 'missing' };
    const walk = pick.legs[0]?.kind === 'walk';
    const wait: StoryLeg = { kind: 'wait', text: `Вийдіть ${KOROSTEN_STATION.at} (${clock(mins, approx)}) і ${walk ? 'йдіть пішки' : 'пересядьте на міський автобус Коростеня'}.` };
    return { kind: 'legs', legs: [wait, ...inKorosten(fp, pick.legs)], label, depart: pick.departMins, arrive: pick.arriveMins, approx: pick.approx, worst: pick.worst };
  }
  const deadline = mins - KOROSTEN_BOARD_BUFFER;
  const pick = beforeBoard(fp, place, stopSpot(fp, station), deadline);
  if (!pick) return { kind: 'missing' };
  const wait: StoryLeg = { kind: 'wait', text: `Чекайте ${KOROSTEN_STATION.at}: до відправлення ${mins - pick.arriveMins} хв.` };
  return { kind: 'legs', legs: [...inKorosten(fp, pick.legs), wait], label, depart: pick.departMins, arrive: pick.arriveMins, approx: false, worst: pick.arriveMins };
}

const METRO_CLOSED_NOTE = 'метро о цій порі не працює (05:30–23:00)';

// ─── Варіанти ─────────────────────────────────────────────────────────────────────────────────

interface Option {
  story: Story;
  mode: IntercityMode;
  /** коли людина вирушає (посадка в Києві або вихід з дому в Малині) */
  leave: number;
  worst: number;
  confirmed: boolean;
}

/** Де вийти в Малині (to_malyn) */
interface MalynPick {
  a: AnchorStop;
  legs: StoryLeg[];
  arrive: number;
  approx: boolean;
  worst: number;
}

/** Де сісти в Малині (from_malyn) */
interface BoardPick {
  a: AnchorStop;
  legs: StoryLeg[];
  leave: number;
  board: number;
}

function modeAllowed(mode: IntercityMode, modes: TripMode[]): boolean {
  const intercity = modes.filter((m) => m === 'marshrutka' || m === 'elektrichka');
  return intercity.length === 0 || intercity.includes(mode);
}

/** Автовокзал Житомира: звідси й сюди їдуть усі рейси на Малин у розкладі сайту */
const ZHYTOMYR_STATION = { name: 'автовокзал Житомир-1', from: 'від автовокзалу Житомир-1', at: 'на автовокзалі Житомир-1', maps: 'Автовокзал Житомир-1, вул. Київська 93, Житомир' };

/** Як назвати місце посадки / висадки в іншому місті: київські точки — з `data/kyiv`, у Житомирі — автовокзал */
function farStopText(trip: IntercityTrip, place: string | null | undefined): { name: string; from: string; at: string } {
  if (trip.far === 'Zhytomyr') return ZHYTOMYR_STATION;
  if (trip.far === 'Korosten') return KOROSTEN_STATION;
  return kyivStopText(trip.kyivPoint, trip.mode, place ?? 'Київ');
}

function intercityLeg(
  trip: IntercityTrip,
  board: { mins: number; approx: boolean; label: string },
  alight: { mins: number; approx: boolean; label: string },
  usual: boolean,
): Extract<StoryLeg, { kind: 'intercity' }> {
  const s = trip.schedule;
  return {
    kind: 'intercity',
    mode: trip.mode,
    schedule: s,
    boardLabel: board.label,
    boardMins: board.mins,
    boardApprox: board.approx,
    alightLabel: alight.label,
    alightMins: alight.mins,
    alightApprox: alight.approx,
    usual,
    via: trip.via,
    transit: trip.transit,
    routeLabel: trip.corridor === 'to_malyn' ? `${CITY_LABEL[trip.far]} — Малин` : `Малин — ${CITY_LABEL[trip.far]}`,
    priceUah: s.priceUah ?? null,
    fromCity: trip.corridor === 'to_malyn' ? trip.far : 'Malyn',
    toCity: trip.corridor === 'to_malyn' ? 'Malyn' : trip.far,
    ticketUrl: trip.mode === 'elektrichka' ? s.ticketPurchaseUrl ?? null : null,
    tripNumber: s.tripNumber ?? null,
    later: [],
  };
}

function busTransfers(legs: StoryLeg[]): number {
  return legs.filter((l) => l.kind === 'bus' || l.kind === 'intercity' || l.kind === 'ride' || l.kind === 'metro' || l.kind === 'ring' || l.kind === 'cityRide').length + legs.reduce((n, l) => n + (l.kind === 'city' && l.route ? l.route.steps.filter((x) => x.kind === 'transit').length : 0), 0) - 1;
}

function makeStory(id: string, mode: Story['mode'], date: string, fromLabel: string, toLabel: string, legs: StoryLeg[], o: {
  leave: number;
  arrive: number;
  approx: boolean;
  endLabel: string;
  endNote: string | null;
  price: number | null;
}): Story {
  const base = { legs, arriveMins: o.arrive, arriveApprox: o.approx, endLabel: o.endLabel };
  return {
    id,
    mode,
    date,
    leaveMins: o.leave,
    arriveMins: o.arrive,
    arriveApprox: o.approx,
    fromLabel,
    toLabel,
    legs,
    endLabel: o.endLabel,
    endNote: o.endNote,
    priceUah: o.price,
    transfers: Math.max(0, busTransfers(legs)),
    lead: leadFor(base),
  };
}

function toMalynOptions(input: ComposeInput, shape: Extract<TripShape, { kind: 'to_malyn' }>): Option[] {
  const { planner, date } = input;
  const out: Option[] = [];
  const dest = shape.dest;
  const destSpot = spotOf(planner, dest);
  const fromLabel = shape.detail ? `${CITY_LABEL[shape.far]}, ${shape.detail}` : shape.kyivPoint ? placeLabel(resolvePlace(shape.kyivPoint)!) : CITY_LABEL[shape.far];
  for (const trip of intercityTrips(input.schedules, 'to_malyn', date, shape.far)) {
    if (!modeAllowed(trip.mode, input.intent.modes)) continue;
    const anchor = anchorFor('to_malyn', trip.mode, shape.far);
    // Київ: де сідати людині
    const bp = trip.kyivPoint;
    const user = shape.kyivPoint;
    const boardText = farStopText(trip, trip.schedule.boardingPlace);
    let board = { mins: trip.depMins, approx: false, label: boardText.from };
    let kyivLegs: StoryLeg[] = [];
    let kyivLead = 0;
    if (user && bp && user !== bp) {
      const passes = trip.mode === 'elektrichka' && TRAIN_POS[user] != null && TRAIN_POS[bp] != null && TRAIN_POS[user] > TRAIN_POS[bp];
      if (passes) {
        board = { mins: trip.depMins + TRAIN_POS[user] - TRAIN_POS[bp], approx: true, label: kyivStopText(user, 'elektrichka', '').from };
      } else {
        // людина стартує з іншої точки Києва: історія починається з метро, а не з посадки
        const step = kyivStep(user, bp, 'until', trip.depMins, date, `Доїдьте: ${boardText.name}`);
        kyivLead = step.minutes;
        kyivLegs = step.legs;
      }
    }
    // Коростень: спершу нашим планувальником Коростеня до вокзалу
    let korostenWords = false;
    if (shape.far === 'Korosten') {
      const k = korostenLeg(input, shape.detail, 'until', trip.depMins, trip.depMins, false);
      if (k.kind === 'legs') {
        kyivLegs = k.legs;
        kyivLead = trip.depMins - k.depart;
      }
      if (k.kind === 'city') korostenWords = true;
    }
    // місце в далекому місті словами: спершу містом до посадки
    const boardPoint = !shape.detail ? null : korostenWords ? KOROSTEN_POINT : farPoint(shape.far, bp);
    if (shape.detail && boardPoint) {
      const step = cityStep(input, shape.far, boardPoint, shape.detail, 'until', trip.depMins - CITY_BOARD_BUFFER);
      kyivLegs = step.legs;
      kyivLead = step.minutes ? step.minutes + CITY_BOARD_BUFFER : 0;
    }
    // Малин: найкраща точка виходу
    let best: MalynPick | null = null;
    for (const a of anchor.stops) {
      const at = trip.arrMins + a.offsetMin;
      const atMax = trip.arrMaxMins + a.offsetMin;
      const approx = !trip.exact;
      let cand: MalynPick | null = null;
      if (!destSpot || dest.isCity) {
        if (a.offsetMin !== 0) continue; // «у Малин» — до головної зупинки
        cand = { a, legs: [], arrive: at, approx, worst: atMax };
      } else if (atAnchor(dest, a)) {
        cand = { a, legs: [], arrive: at, approx, worst: atMax };
      } else if (planner) {
        const pick = afterAlight(planner, anchorSpot(planner, a), destSpot, at, atMax, anchor.bufferAfterAlight, approx);
        if (!pick) continue;
        const wait: StoryLeg = {
          kind: 'wait',
          text: `Вийдіть ${a.label} (${clock(at, approx)}) і ${pick.legs[0]?.kind === 'walk' ? 'йдіть пішки' : 'пересядьте на міський автобус'}.`,
        };
        cand = { a, legs: [wait, ...pick.legs], arrive: pick.arriveMins, approx: pick.approx, worst: pick.worst };
      }
      if (!cand) continue;
      // За однакового часу прибуття — де менше пересадок міськими автобусами (вийти раніше й сісти одразу на
      // потрібний), далі — підтверджена зупинка, далі — менше кроків
      const rides = (m: MalynPick) => m.legs.filter((l) => l.kind === 'bus').length;
      const tie = best != null && Math.abs(cand.worst - best.worst) <= 2;
      const better =
        !best ||
        cand.worst < best.worst - 2 ||
        (tie && rides(cand) < rides(best)) ||
        (tie && rides(cand) === rides(best) && cand.a.confirmed && !best.a.confirmed) ||
        (tie && rides(cand) === rides(best) && cand.a.confirmed === best.a.confirmed && cand.legs.length < best.legs.length);
      if (better) best = cand;
    }
    if (!best) continue;
    const ic = intercityLeg(trip, board, { mins: trip.arrMins + best.a.offsetMin, approx: !trip.exact, label: best.a.label }, !best.a.confirmed);
    const legs: StoryLeg[] = [...kyivLegs, ic, ...best.legs];
    const late = best.legs.some((l) => l.kind === 'walk' && l.late);
    const endLabel = dest.isCity ? `Малин, ${best.a.name}` : placeLabel(dest);
    const story = makeStory(`to-${trip.schedule.id}`, trip.mode, date, fromLabel, placeLabel(dest), legs, {
      leave: board.mins - kyivLead,
      arrive: best.arrive,
      approx: best.approx,
      endLabel,
      endNote: late ? 'міські автобуси вже не ходять' : approxNote(dest),
      price: trip.schedule.priceUah ?? null,
    });
    out.push({ story, mode: trip.mode, leave: board.mins - kyivLead, worst: best.worst, confirmed: best.a.confirmed });
  }
  return out;
}

function fromMalynOptions(input: ComposeInput, shape: Extract<TripShape, { kind: 'from_malyn' }>): Option[] {
  const { planner, date } = input;
  const out: Option[] = [];
  const origin = shape.origin;
  const originSpot = origin.isCity ? null : spotOf(planner, origin);
  const toLabel = shape.detail ? `${CITY_LABEL[shape.far]}, ${shape.detail}` : shape.kyivPoint ? placeLabel(resolvePlace(shape.kyivPoint)!) : CITY_LABEL[shape.far];
  for (const trip of intercityTrips(input.schedules, 'from_malyn', date, shape.far)) {
    if (!modeAllowed(trip.mode, input.intent.modes)) continue;
    const anchor = anchorFor('from_malyn', trip.mode, shape.far);
    let best: BoardPick | null = null;
    for (const a of anchor.stops) {
      const boardAt = trip.depMins + a.offsetMin;
      const deadline = boardAt - anchor.bufferBeforeBoard;
      let cand: BoardPick | null = null;
      if (!originSpot) {
        if (a.offsetMin !== 0) continue;
        cand = { a, legs: [], leave: deadline, board: boardAt };
      } else if (atAnchor(origin, a)) {
        cand = { a, legs: [], leave: deadline, board: boardAt };
      } else if (planner) {
        const pick = beforeBoard(planner, originSpot, anchorSpot(planner, a), deadline);
        if (!pick) continue;
        const spare = boardAt - pick.arriveMins;
        const wait: StoryLeg = { kind: 'wait', text: `Чекайте ${a.label}: до відправлення ${spare} хв.` };
        cand = { a, legs: [...pick.legs, wait], leave: pick.departMins, board: boardAt };
      }
      if (!cand) continue;
      const better = !best || cand.leave > best.leave + 2 || (Math.abs(cand.leave - best.leave) <= 2 && cand.a.confirmed && !best.a.confirmed);
      if (better) best = cand;
    }
    if (!best) continue;
    // Київ: де виходити і як далі
    const alightText = farStopText(trip, trip.schedule.alightingPlace);
    let arrive = trip.arrMins;
    let approx = !trip.exact;
    let endLabel = alightText.name;
    let endNote: string | null = null;
    // де й коли людина виходить із маршрутки / електрички — рядок рейсу; кінець історії може бути далі, після метро
    let alight = { mins: arrive, approx };
    let kyivLegs: StoryLeg[] = [];
    const target = shape.kyivPoint;
    const ap = trip.kyivPoint;
    // Коростень: від вокзалу нашим планувальником Коростеня; без названого місця кінець — вокзал
    const k: KorostenLeg = shape.far === 'Korosten' ? korostenLeg(input, shape.detail, 'from', arrive, trip.arrMaxMins, approx) : { kind: 'none' };
    const alightPoint = !shape.detail ? null : k.kind === 'city' ? KOROSTEN_POINT : farPoint(shape.far, ap);
    if (shape.far === 'Korosten' && k.kind !== 'city') {
      if (k.kind === 'legs') {
        kyivLegs = k.legs;
        endLabel = k.label;
        arrive = k.arrive;
        approx = k.approx;
      } else if (k.kind === 'missing') {
        endLabel = shape.detail ?? endLabel;
        endNote = `час — до висадки ${alightText.at}`;
      }
    } else if (shape.detail && alightPoint) {
      // місце в далекому місті словами: кінець історії — воно; без відповіді сервера час лишається до висадки
      const step = cityStep(input, shape.far, alightPoint, shape.detail, 'from', arrive);
      kyivLegs = step.legs;
      endLabel = shape.detail;
      if (step.minutes) {
        arrive += step.minutes;
        approx = true;
      } else {
        endNote = `час — до висадки ${alightText.at}`;
      }
    } else if (target && ap && target !== ap) {
      const passes = trip.mode === 'elektrichka' && TRAIN_POS[target] != null && TRAIN_POS[ap] != null && TRAIN_POS[target] > TRAIN_POS[ap];
      if (passes) {
        arrive = trip.arrMins - (TRAIN_POS[target] - TRAIN_POS[ap]);
        approx = true;
        alight = { mins: arrive, approx };
        endLabel = kyivStopText(target, 'elektrichka', '').name;
      } else {
        // просили іншу точку Києва: кінець історії — вона, з часом на метро; без метро час лишається до висадки
        const step = kyivStep(ap, target, 'from', arrive, date, `Далі до: ${KYIV_POINTS[target]?.label ?? 'місця'}`, { approx });
        kyivLegs = step.legs;
        endLabel = KYIV_POINTS[target]?.label ?? endLabel;
        if (step.minutes) {
          arrive += step.minutes;
          // після електрички без метро час точний — за розкладом рейсу
          approx = step.legs[step.legs.length - 1].kind !== 'ring' || step.legs.some((x) => x.kind === 'ring' && x.walkAfterMin > 0);
        } else {
          endNote = step.closed ? `${METRO_CLOSED_NOTE}; час — до висадки ${alightText.at}` : `час — до висадки ${alightText.at}`;
        }
      }
    } else if (!target && ap) {
      kyivLegs = [{ kind: 'kyiv', text: 'Далі по Києву', mapsUrl: mapsTransitUrl(KYIV_POINTS[ap]?.mapsQuery ?? null, null) }];
    } else if (shape.far === 'Zhytomyr') {
      // місто Житомир ще не в наших даних — далі веде Google Maps
      kyivLegs = [{ kind: 'kyiv', city: 'Житомир', text: 'Далі по Житомиру', mapsUrl: mapsTransitUrl(ZHYTOMYR_STATION.maps, null) }];
    }
    const boardApprox = best.a.offsetMin !== 0;
    const ic = intercityLeg(
      trip,
      { mins: best.board, approx: boardApprox, label: best.a.from },
      { mins: alight.mins, approx: alight.approx, label: alightText.at },
      !best.a.confirmed,
    );
    const legs: StoryLeg[] = [...best.legs, ic, ...kyivLegs];
    const story = makeStory(`from-${trip.schedule.id}`, trip.mode, date, placeLabel(origin), toLabel, legs, {
      leave: best.leave,
      arrive,
      approx,
      endLabel: `${CITY_LABEL[shape.far]}, ${endLabel}`,
      endNote,
      price: trip.schedule.priceUah ?? null,
    });
    out.push({ story, mode: trip.mode, leave: best.leave, worst: approx ? arrive + 7 : arrive, confirmed: best.a.confirmed });
  }
  return out;
}

// ─── Київ ↔ Коростень ─────────────────────────────────────────────────────────────────────────

type DirectShape = Extract<TripShape, { kind: 'kyiv_korosten' }>;

/** Кінець дороги після висадки: кроки містом, коли людина на місці і як це місце назвати */
interface AfterAlight {
  legs: StoryLeg[];
  arrive: number;
  approx: boolean;
  endLabel: string;
  endNote: string | null;
}

/** Києвом після висадки в точці `at` (`null` — водій її не назвав): до названого місця або «Далі по Києву» */
function kyivAfter(input: ComposeInput, shape: DirectShape, at: string | null, atText: { name: string; at: string }, mins: number, approx: boolean): AfterAlight {
  const out: AfterAlight = { legs: [], arrive: mins, approx, endLabel: atText.name, endNote: null };
  if (!at) return out;
  const { kyivPoint: target, kyivDetail: detail } = shape;
  const point = farPoint('Kyiv', at);
  if (detail && point) {
    const step = cityStep(input, 'Kyiv', point, detail, 'from', mins);
    const note = step.minutes ? null : `час — до висадки ${atText.at}`;
    return { legs: step.legs, arrive: mins + step.minutes, approx: approx || step.minutes > 0, endLabel: detail, endNote: note };
  }
  if (target && target !== at) {
    const step = kyivStep(at, target, 'from', mins, input.date, `Далі до: ${KYIV_POINTS[target]?.label ?? 'місця'}`, { approx });
    const ring = step.legs[step.legs.length - 1].kind === 'ring' && !step.legs.some((x) => x.kind === 'ring' && x.walkAfterMin > 0);
    const until = `час — до висадки ${atText.at}`;
    return {
      legs: step.legs,
      arrive: mins + step.minutes,
      // після міської електрички без метро час точний — за розкладом рейсу
      approx: step.minutes ? !ring : approx,
      endLabel: KYIV_POINTS[target]?.label ?? atText.name,
      endNote: step.minutes ? null : step.closed ? `${METRO_CLOSED_NOTE}; ${until}` : until,
    };
  }
  if (!target) out.legs = [{ kind: 'kyiv', text: 'Далі по Києву', mapsUrl: mapsTransitUrl(KYIV_POINTS[at]?.mapsQuery ?? null, null) }];
  return out;
}

/** Коростенем після висадки на вокзалі: до зупинки чи адреси — наш планувальник, до решти місць — дорога із сервера */
function korostenAfter(input: ComposeInput, detail: string | null, mins: number, minsMax: number, approx: boolean): AfterAlight {
  const until = `час — до висадки ${KOROSTEN_STATION.at}`;
  const k = korostenLeg(input, detail, 'from', mins, minsMax, approx);
  if (k.kind === 'legs') return { legs: k.legs, arrive: k.arrive, approx: k.approx, endLabel: k.label, endNote: null };
  if (k.kind === 'city') {
    const step = cityStep(input, 'Korosten', KOROSTEN_POINT, detail!, 'from', mins);
    return { legs: step.legs, arrive: mins + step.minutes, approx: approx || step.minutes > 0, endLabel: detail!, endNote: step.minutes ? null : until };
  }
  return { legs: [], arrive: mins, approx, endLabel: detail ?? KOROSTEN_STATION.name, endNote: k.kind === 'missing' ? until : null };
}

/** «Київ · Святошин», «Коростень, Міськлікарня» — кінець дороги для заголовка історії */
function directEndLabel(shape: DirectShape, city: 'Kyiv' | 'Korosten'): string {
  const detail = city === 'Kyiv' ? shape.kyivDetail : shape.korostenDetail;
  if (detail) return `${CITY_LABEL[city]}, ${detail}`;
  return city === 'Kyiv' && shape.kyivPoint ? placeLabel(resolvePlace(shape.kyivPoint)!) : CITY_LABEL[city];
}

/** Електрички Київ ↔ Коростень: у Києві — від / до точки людини, у Коростені — від / до вокзалу й далі містом */
function kyivKorostenOptions(input: ComposeInput, shape: DirectShape): Option[] {
  const { date } = input;
  const toKorosten = shape.to === 'Korosten';
  const fromCity = toKorosten ? 'Kyiv' : 'Korosten';
  const user = shape.kyivPoint;
  return kyivKorostenTrains(input.schedules, shape.to, date).map((trip) => {
    const s = trip.schedule;
    const kp = trip.kyivPoint;
    const kyivText = kyivStopText(kp, 'elektrichka', (toKorosten ? s.boardingPlace : s.alightingPlace) ?? 'Київ');
    // Святошин, Борщагівка: електричка там теж стає — сісти чи вийти можна одразу
    const passes = user != null && kp != null && user !== kp && TRAIN_POS[user] != null && TRAIN_POS[kp] != null && TRAIN_POS[user] > TRAIN_POS[kp];
    const shift = passes ? TRAIN_POS[user] - TRAIN_POS[kp] : 0;
    const userText = passes ? kyivStopText(user, 'elektrichka', '') : kyivText;

    const board = { mins: trip.depMins, approx: false, label: toKorosten ? userText.from : KOROSTEN_STATION.from };
    let before: StoryLeg[] = [];
    let lead = 0;
    if (toKorosten) {
      const point = shape.kyivDetail ? farPoint('Kyiv', kp) : null;
      if (passes) {
        board.mins += shift;
        board.approx = true;
      } else if (point) {
        const step = cityStep(input, 'Kyiv', point, shape.kyivDetail!, 'until', trip.depMins - CITY_BOARD_BUFFER);
        before = step.legs;
        lead = step.minutes ? step.minutes + CITY_BOARD_BUFFER : 0;
      } else if (user && kp && user !== kp) {
        const step = kyivStep(user, kp, 'until', trip.depMins, date, `Доїдьте: ${kyivText.name}`);
        before = step.legs;
        lead = step.minutes;
      }
    } else {
      const k = korostenLeg(input, shape.korostenDetail, 'until', trip.depMins, trip.depMins, false);
      if (k.kind === 'legs') {
        before = k.legs;
        lead = trip.depMins - k.depart;
      } else if (k.kind === 'city') {
        const step = cityStep(input, 'Korosten', KOROSTEN_POINT, shape.korostenDetail!, 'until', trip.depMins - CITY_BOARD_BUFFER);
        before = step.legs;
        lead = step.minutes ? step.minutes + CITY_BOARD_BUFFER : 0;
      }
    }

    const alight = { mins: trip.arrMins, approx: !trip.exact, label: toKorosten ? KOROSTEN_STATION.at : userText.at };
    if (!toKorosten && passes) {
      alight.mins -= shift;
      alight.approx = true;
    }
    const after: AfterAlight = toKorosten
      ? korostenAfter(input, shape.korostenDetail, trip.arrMins, trip.arrMaxMins, !trip.exact)
      : passes
        ? { legs: [], arrive: alight.mins, approx: true, endLabel: userText.name, endNote: null }
        : kyivAfter(input, shape, kp, kyivText, trip.arrMins, !trip.exact);

    const ic: StoryLeg = {
      kind: 'intercity',
      mode: 'elektrichka',
      schedule: s,
      boardLabel: board.label,
      boardMins: board.mins,
      boardApprox: board.approx,
      alightLabel: alight.label,
      alightMins: alight.mins,
      alightApprox: alight.approx,
      usual: false,
      via: null,
      transit: null,
      routeLabel: `${CITY_LABEL[fromCity]} — ${CITY_LABEL[shape.to]}`,
      priceUah: s.priceUah ?? null,
      fromCity,
      toCity: shape.to,
      ticketUrl: s.ticketPurchaseUrl ?? null,
      tripNumber: s.tripNumber ?? null,
      later: [],
    };
    const leave = board.mins - lead;
    const story = makeStory(`direct-${s.id}`, 'elektrichka', date, directEndLabel(shape, fromCity), directEndLabel(shape, shape.to), [...before, ic, ...after.legs], {
      leave,
      arrive: after.arrive,
      approx: after.approx,
      endLabel: `${CITY_LABEL[shape.to]}, ${after.endLabel}`,
      endNote: after.endNote,
      price: s.priceUah ?? null,
    });
    return { story, mode: 'elektrichka' as const, leave, worst: after.approx ? after.arrive + 7 : after.arrive, confirmed: true };
  });
}

/** Питали маршрутку чи автобус, а в розкладі сайту Київ ↔ Коростень — лише електрички: чесно кажемо й показуємо їх */
function noDirectBus(modes: TripMode[]): string | null {
  return modes.length > 0 && !modes.includes('elektrichka') && !modes.includes('poputka') ? 'Автобусів між Києвом і Коростенем у моєму розкладі немає — показую електрички.' : null;
}


/** Найкращий варіант на кожен вид транспорту + «інші рейси» */
function pickPerMode(options: Option[], win: SearchWindow): { stories: Story[]; notice: string | null } {
  let notice: string | null = null;
  const stories: Story[] = [];
  for (const mode of ['marshrutka', 'elektrichka'] as const) {
    const list = options.filter((o) => o.mode === mode && o.leave >= win.start);
    if (!list.length) continue;
    let pick: Option | undefined;
    if (win.kind === 'arrive' && win.deadline != null) {
      pick = [...list].filter((o) => o.worst <= win.deadline!).sort((a, b) => b.leave - a.leave)[0];
      if (!pick) {
        notice = `До ${clock(win.deadline)} не встигнути — найближчі варіанти пізніше.`;
        pick = [...list].sort((a, b) => a.worst - b.worst)[0];
      }
    } else {
      const inPart = win.end != null ? list.filter((o) => o.leave <= win.end!) : list;
      pick = [...(inPart.length ? inPart : list)].sort((a, b) => a.worst - b.worst || a.leave - b.leave)[0];
    }
    if (!pick) continue;
    const ic = pick.story.legs.find((l): l is Extract<StoryLeg, { kind: 'intercity' }> => l.kind === 'intercity');
    if (ic) {
      ic.later = list
        .filter((o) => o.leave > pick!.leave)
        .sort((a, b) => a.leave - b.leave)
        .slice(0, 3)
        .map((o) => {
          const l = o.story.legs.find((x): x is Extract<StoryLeg, { kind: 'intercity' }> => x.kind === 'intercity');
          return l ? `${clock(l.boardMins, l.boardApprox)} ${l.boardLabel}` : clock(o.leave);
        });
    }
    stories.push(pick.story);
  }
  stories.sort((a, b) => a.arriveMins - b.arriveMins);
  return { stories, notice };
}

function intraOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'intra' }>, win: SearchWindow): ComposeOutcome {
  const { planner } = input;
  const a = spotOf(planner, shape.origin);
  const b = spotOf(planner, shape.dest);
  if (!planner || !a || !b) return { kind: 'empty', reason: 'no_trips' };
  const fromLabel = placeLabel(shape.origin);
  const toLabel = placeLabel(shape.dest);
  const plan = planner.plan(a.ep, b.ep);
  const destPoint = b.ep.kind === 'point' ? shape.dest.label : null;
  const endNote = approxNote(shape.dest) ?? approxNote(shape.origin)?.replace('показую до середини', 'рахую від середини').replace('показую найближче відоме місце', 'рахую від найближчого відомого місця') ?? null;
  // Людина назвала маршрут («пʼятіркою до вокзалу») — спершу поїздки ним; якщо ним не доїхати, чесно кажемо й показуємо інші
  const wanted = input.intent.routes ?? [];
  const usesWanted = (j: Journey) => j.legs.some((l) => l.kind === 'transit' && wanted.includes(l.routeId));
  // «крім сімки» — поїздки без цього автобуса; якщо без нього ніяк, чесно кажемо й показуємо з ним
  const avoided = input.intent.avoidRoutes ?? [];
  const usesAvoided = (j: Journey) => j.legs.some((l) => l.kind === 'transit' && avoided.includes(l.routeId));
  const allowed = avoided.length ? plan.journeys.filter((j) => !usesAvoided(j)) : plan.journeys;
  const byRoute = wanted.length ? allowed.filter(usesWanted) : allowed;
  const inWindow = (pool: Journey[]): Journey[] =>
    win.kind === 'arrive' && win.deadline != null
      ? pool.filter((j) => j.arriveMins <= win.deadline! && j.departMins >= win.start).slice(-2).reverse()
      : pool.filter((j) => j.departMins >= win.start).slice(0, 2);
  let picks = inWindow(byRoute);
  // названим маршрутом не доїхати взагалі або вже не сьогодні — показуємо інші, а не «нічого не їде»
  const routeMissed = wanted.length > 0 && picks.length === 0;
  if (routeMissed) picks = inWindow(allowed);
  const avoidMissed = avoided.length > 0 && picks.length === 0;
  if (avoidMissed) picks = inWindow(plan.journeys);
  const stories = picks.map((j, i) =>
    makeStory(`city-${i}-${j.departMins}`, 'city_bus', input.date, fromLabel, toLabel, journeyLegs(j, planner, destPoint), {
      leave: j.departMins,
      arrive: j.arriveMins,
      approx: false,
      endLabel: toLabel,
      endNote,
      price: null,
    }),
  );
  if (!stories.length && plan.directWalk) {
    const w = plan.directWalk;
    const leave = win.start;
    stories.push(
      makeStory('city-walk', 'city_bus', input.date, fromLabel, toLabel, [{ kind: 'walk', meters: Math.round(w.meters / 10) * 10, minutes: w.minutes, toLabel, late: false }], {
        leave,
        arrive: leave + w.minutes,
        approx: false,
        endLabel: toLabel,
        endNote,
        price: null,
      }),
    );
  }
  if (!stories.length) return { kind: 'empty', reason: 'no_trips' };
  const no = (id: string) => input.routes?.find((r) => r.id === id)?.no ?? id;
  const notice = avoidMissed
    ? `Без автобуса №${avoided.map(no).join(', №')} ${allowed.length ? 'у цей час уже не доїхати' : 'туди не доїхати'} — показую варіанти з ним.`
    : routeMissed
      ? `Автобусом №${wanted.map(no).join(', №')} ${byRoute.length ? 'у цей час уже не доїхати' : 'туди не доїхати'} — ось інші варіанти.`
      : null;
  return { kind: 'stories', stories, askMode: false, notice };
}

/** Рейси електрички в дорозі: за ними відрізняємо варіанти («А18 о 17:10» і «Д10 о 16:59») */
const ringKey = (w: KyivWay) => w.parts.map((p) => (p.kind === 'ring' ? `${p.ride.train}@${p.ride.depMins}` : 'm')).join('+');

/**
 * Метро перед електричкою не поспішає: людина виходить так, щоб прийти на платформу до рейсу, а не чекати там.
 * Повертає час виходу з першої точки.
 */
function tightenWay(w: KyivWay): number {
  const first = w.parts[0];
  const next = w.parts[1];
  if (first.kind === 'ring') return first.ride.depMins - first.walkBeforeMin - RING_SERVICE.boardBufferMin;
  if (next?.kind === 'ring') {
    const delta = next.ride.depMins - next.walkBeforeMin - RING_SERVICE.boardBufferMin - first.arrMins;
    if (delta > 0) {
      first.depMins += delta;
      first.arrMins += delta;
    }
  }
  return first.depMins;
}

/**
 * У межах Києва між двома відомими точками: метро (якщо обидві на метро) і до двох рейсів міської електрички —
 * найближчий і наступний; для «бути до» — останній, що встигає, і попередній. «Електричкою» в питанні — лише вона.
 */
function kyivOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'kyiv' }>, win: SearchWindow): ComposeOutcome {
  const { date } = input;
  const a = shape.from.id;
  const b = shape.to.id;
  const modes = input.intent.modes;
  const ringOnly = modes.length > 0 && modes.every((m) => m === 'elektrichka');
  const arriveBy = win.kind === 'arrive' && win.deadline != null;
  const anchor = arriveBy ? 'until' : 'from';
  const at = arriveBy ? win.deadline! : win.start;
  const ways: KyivWay[] = [];
  const metro = ringOnly ? null : kyivWay(a, b, anchor, at, date, 'metro');
  if (metro) ways.push(metro);
  // між двома станціями кільця — прямі рейси; поєднання з метро лише тоді, коли прямого немає
  const ringMode: KyivWayMode = kyivWay(a, b, anchor, at, date, 'direct') ? 'direct' : 'ring';
  const seen = new Set<string>();
  for (let t = at, tries = 0; tries < 48 && seen.size < 2; tries++, t += arriveBy ? -5 : 5) {
    const w = kyivWay(a, b, anchor, t, date, ringMode);
    if (!w) break;
    if (seen.has(ringKey(w))) continue;
    seen.add(ringKey(w));
    ways.push(w);
  }
  const mapsUrl = mapsTransitUrl(KYIV_POINTS[a].mapsQuery, KYIV_POINTS[b].mapsQuery);
  const fromLabel = placeLabel(shape.from);
  const toLabel = placeLabel(shape.to);
  const stories = ways
    .map((w) => {
      const leave = arriveBy ? w.depMins : tightenWay(w);
      const last = w.parts[w.parts.length - 1];
      const exact = last.kind === 'ring' && last.walkAfterMin === 0;
      return makeStory(`kyiv-${ringKey(w)}`, 'kyiv', date, fromLabel, toLabel, wayLegs(w, mapsUrl), {
        leave,
        arrive: w.arrMins,
        approx: !exact,
        endLabel: `Київ, ${KYIV_POINTS[b].label}`,
        endNote: null,
        // жетон метро рахуємо лише там, де їде поїзд: сам автобус-замінник — не поїздка метро
        price: w.parts.reduce((n, p) => n + (p.kind === 'ring' ? RING_SERVICE.fareUah : p.trip.segments.some((sg) => !sg.bus) ? p.trip.priceUah : 0), 0),
      });
    })
    .filter((st) => st.leaveMins >= win.start)
    .sort((x, y) => (arriveBy ? y.leaveMins - x.leaveMins : x.arriveMins - y.arriveMins));
  if (!stories.length) return { kind: 'empty', reason: date === input.now.date ? 'too_late' : 'no_trips' };
  return { kind: 'stories', stories, askMode: false, notice: null };
}

/**
 * Кінець поїздки містом для сервера. Точку за id сервер знає лише тоді, коли це станція метро, вокзал чи
 * «Борщагівка»; решту (платформа міської електрички, цирк) питаємо словами — так, як шукали б на карті.
 */
function cityEndOf(far: CityAsk['city'], ref: CityEndRef): CityEnd {
  const cityName = CITY_LABEL[far];
  if ('words' in ref) return { ask: ref.words, label: ref.words, maps: `${ref.words}, ${cityName}` };
  const point = far === 'Kyiv' ? KYIV_POINTS[ref.id] : undefined;
  const place = resolvePlace(ref.id);
  const label = point?.label ?? (place ? placeLabel(place) : ref.id);
  const maps = point?.mapsQuery ?? `${label}, ${cityName}`;
  // місто зі своїм датасетом (Коростень, Львів): зупинку датасету сервер знає за її id (з координатами)
  const serverKnows = Boolean(point?.metro) || ref.id === 'kyiv.borshch' || (OWN_DATASET_CITIES.has(far) && /^st_\d+$/.test(ref.id));
  return { ask: serverKnows ? ref.id : maps.replace(new RegExp(`,\\s*${cityName}$`), ''), label, maps };
}

/**
 * Міста зі своїм датасетом міського транспорту: дорогу містом веде наш планувальник, а від Google — лише «яка наша
 * зупинка біля місця словами і скільки йти» (`ownCityLegs`)
 */
export const OWN_DATASET_CITIES: ReadonlySet<CityAsk['city']> = new Set(['Korosten', 'Lviv']);

/** Питання містом зі своїм датасетом (сторінка в режимі Коростеня чи Львова): зупинку кінця знаємо за id, місце словами — від Google */
function ownCityOf(input: ComposeInput, shape: Extract<TripShape, { kind: 'city' }>): OwnCity | null {
  if (!OWN_DATASET_CITIES.has(shape.far) || !input.planner || !input.googleStop) return null;
  const end = (ref: CityEndRef): string | null | undefined => ('words' in ref ? null : /^st_\d+$/.test(ref.id) ? ref.id : undefined);
  const fromStop = end(shape.from);
  const toStop = end(shape.to);
  // інша відома точка (не зупинка датасету) — лишаємо відповідь сервера як є
  if (fromStop === undefined || toStop === undefined) return null;
  return { planner: input.planner, stop: input.googleStop, fromStop, toStop, city: null, buffer: 0, routes: input.routes ?? [] };
}

/**
 * У межах одного далекого міста (Київ, Житомир), коли хоча б один кінець названо словами: одна історія з одного
 * кроку `city`, який дає сервер. Відповіді ще не питали — історія з `route: null` (сторінка спитає й складе ще
 * раз); спитали, а її немає — `city_link`: лише посилання на карту. Час завжди «≈».
 */
function cityOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'city' }>, win: SearchWindow): ComposeOutcome {
  const cityName = CITY_LABEL[shape.far];
  const a = cityEndOf(shape.far, shape.from);
  const b = cityEndOf(shape.far, shape.to);
  const arriveBy = win.kind === 'arrive' && win.deadline != null;
  const at = arriveBy ? win.deadline! : win.start;
  const { leg, legs, minutes, dep } = cityLeg(input, shape.far, a, b, arriveBy ? 'until' : 'from', at, ownCityOf(input, shape));
  if (!leg.route && input.cityRoutes?.has(cityAskKey(leg.ask))) return { kind: 'city_link', cityName, fromLabel: a.label, toLabel: b.label, mapsUrl: leg.mapsUrl };
  const leave = dep ?? at;
  // «бути до 9:00», а виходити треба було раніше, ніж зараз
  if (leg.route && leave < win.start) return { kind: 'empty', reason: input.date === input.now.date ? 'too_late' : 'no_trips' };
  const toLabel = `${cityName}, ${b.label}`;
  const story = makeStory(`city-${shape.far}`, 'city', input.date, `${cityName}, ${a.label}`, toLabel, legs, { leave, arrive: dep != null ? dep + minutes : at, approx: true, endLabel: toLabel, endNote: null, price: null });
  return { kind: 'stories', stories: [story], askMode: false, notice: null };
}

/** Картка маршруту: кінцеві й найближчі відправлення — з названої зупинки або з обох кінцевих */
function routeInfoOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'route_info' }>): ComposeOutcome {
  const { planner } = input;
  if (!planner?.routeDepartures) return { kind: 'empty', reason: 'no_trips' };
  const stopIds = shape.stop?.stopIds ?? [];
  // кілька маршрутів («коли їдуть 5 і 7 з лікарні») — одна картка; першим той, що їде раніше
  const items = shape.routeIds.map((id) => routeInfoItem(input, id, stopIds));
  if (items.length > 1) items.sort((a, b) => (a.boards[0]?.next[0] ?? Infinity) - (b.boards[0]?.next[0] ?? Infinity));
  return {
    kind: 'route_info',
    // зупинку назвали, але маршрут через неї не ходить — картка скаже про це
    atStopId: shape.stop ? stopIds[0] ?? null : null,
    atStopLabel: shape.stop ? placeLabel(shape.stop) : null,
    items,
  };
}

function routeInfoItem(input: ComposeInput, routeId: string, stopIds: string[]): RouteInfoItem {
  const { now, date } = input;
  const planner = input.planner!;
  const route = input.routes?.find((r) => r.id === routeId);
  // місце може мати кілька зупинок (обидва боки дороги) — беремо ті, через які маршрут справді ходить
  const groups = stopIds.length ? stopIds.flatMap((id) => planner.routeDepartures!(routeId, id)) : planner.routeDepartures!(routeId, null);
  const from = date === now.date ? now.mins : 0;
  const boards: RouteBoard[] = groups
    .filter((g) => g.mins.length)
    .map((g) => ({ fromStopId: g.fromStopId, towardStopId: g.towardStopId, next: g.mins.filter((m) => m >= from).slice(0, 6), first: g.mins[0], last: g.mins[g.mins.length - 1] }))
    .sort((a, b) => (a.next[0] ?? Infinity) - (b.next[0] ?? Infinity));
  // поодинокі рейси іншим шляхом, які сьогодні вже пройшли, лише засмічують картку, якщо є що показати
  const upcoming = boards.filter((b) => b.next.length);
  const shown = (upcoming.length ? upcoming : boards).slice(0, 4);
  return { routeId, no: route?.no ?? routeId, fromName: route?.fromName ?? '', toName: route?.toName ?? '', boards: shown };
}

// ─── Попутки серед варіантів ──────────────────────────────────────────────────────────────────

/** Сталий час авто Київ ↔ Малин, коли сервер не сказав свого (TripRoute.carDurationMinutes) */
export const DEFAULT_CAR_MINUTES = 95;
/** Те саме за парою міст: Житомир ↔ Малин авто їде ≈ 1,5 год (Google Routes, 2026-11-17: 88 хв) */
export function defaultCarMinutes(far: FarCity): number {
  // Коростень ↔ Малин ≈ 55 км трасою
  return far === 'Zhytomyr' ? 90 : far === 'Korosten' ? 50 : DEFAULT_CAR_MINUTES;
}
/** Київ ↔ Коростень авто: ≈ 95 хв до Малина й ≈ 50 далі, без заїзду в Малин трохи менше */
const KYIV_KOROSTEN_CAR_MINUTES = 135;
/** Сталий час авто для дороги, про яку питають (сервер свого не сказав) */
export function carMinutesFor(shape: TripShape): number {
  if (shape.kind === 'kyiv_korosten') return KYIV_KOROSTEN_CAR_MINUTES;
  return defaultCarMinutes(shape.kind === 'to_malyn' || shape.kind === 'from_malyn' ? shape.far : 'Kyiv');
}
/**
 * Водій київської точки не назвав: за архівом приміток (2026-11-16) серед названих 73 % — «Академмістечко».
 * Це підказка, а не факт: поруч завжди «уточніть у водія», підказку метро на ній не будуємо.
 */
const USUAL_KYIV = { from: 'з Києва, зазвичай від метро «Академмістечко»', at: 'у Києві, зазвичай біля метро «Академмістечко»' };
/** Скільки попуток стає варіантами; решта — рядком «ще N на дошці» */
const RIDES_SHOWN = 3;
/** За скільки хвилин до виїзду водія бути на місці посадки */
const RIDE_BOARD_BUFFER = 5;
/** Запас на запізнення водія: для пересадки на міський автобус і для «щоб бути до» */
const RIDE_LATE = 10;
/** Скільки годин виїзду питаємо в сервісу заторів за раз (стільки ж приймає сервер) */
const RIDE_TIMES_ASKED = 6;

export interface DriveEstimate {
  minutes: number;
  /** із заторами (Google) чи сталий час з адмінки */
  traffic: boolean;
}

/**
 * Попутки йдуть у загальну відповідь, коли транспорт не названо або «попутку» названо разом з іншим.
 * Сама «попутка» — це дошка оголошень (poputkyOutcome).
 */
export function ridesWanted(modes: TripMode[]): boolean {
  return modes.length === 0 || (modes.includes('poputka') && modes.length > 1);
}

function listingStart(l: ViberListing): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(l.departureTime ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function rideOf(l: ViberListing): PoputkaRide {
  return { id: l.id, time: l.departureTime, seats: l.seats, priceUah: l.priceUah ?? null, notes: l.notes, name: l.senderName };
}

function activeDrivers(listings: ViberListing[] | undefined): ViberListing[] {
  return (listings ?? []).filter((l) => l.isActive !== false && l.listingType === 'driver');
}

/** Оголошення з часом у вікні пошуку, у порядку, в якому їх варто показувати */
function ridesInWindow(listings: ViberListing[] | undefined, win: SearchWindow): Array<{ l: ViberListing; dep: number }> {
  const timed = activeDrivers(listings)
    .map((l) => ({ l, dep: listingStart(l) }))
    .filter((x): x is { l: ViberListing; dep: number } => x.dep != null && x.dep >= win.start);
  if (win.kind === 'arrive' && win.deadline != null) {
    // «бути до»: найпізніші з тих, що ще можуть встигнути
    return timed.filter((x) => x.dep < win.deadline!).sort((a, b) => b.dep - a.dep || a.l.id - b.l.id);
  }
  return timed.filter((x) => win.end == null || x.dep <= win.end).sort((a, b) => a.dep - b.dep || a.l.id - b.l.id);
}

/** Години виїзду («HH:MM»), для яких сторінка питає час у дорозі перед складанням відповіді */
export function rideDepartures(input: Pick<ComposeInput, 'intent' | 'now' | 'date' | 'listings'>, shape: TripShape = classify(input.intent)): string[] {
  if ((shape.kind !== 'to_malyn' && shape.kind !== 'from_malyn' && shape.kind !== 'kyiv_korosten') || !ridesWanted(input.intent.modes)) return [];
  const win = searchWindow(input.intent, input.date, input.now);
  const times = ridesInWindow(input.listings, win).map((x) => clock(x.dep));
  return [...new Set(times)].slice(0, RIDE_TIMES_ASKED);
}

/** Місце посадки / висадки в Малині: з примітки водія, а не названо — центр («зазвичай») */
function malynRidePoint(note: NotePlaces | null, dir: 'to_malyn' | 'from_malyn'): { place: GazetteerPlace | null; stopId: string; assumed: boolean } {
  const named = note?.malyn ? resolvePlace(note.malyn) ?? null : null;
  const stopId = named?.stopIds?.[0];
  if (named && stopId) return { place: named, stopId, assumed: false };
  return { place: CENTRE, stopId: (dir === 'to_malyn' ? RIDE_DROP : RIDE_PICKUP).stopId, assumed: true };
}

function rideStory(input: ComposeInput, shape: Extract<TripShape, { kind: 'to_malyn' | 'from_malyn' }>, l: ViberListing, dep: number): { story: Story; worst: number; traffic: boolean } {
  const { planner, date } = input;
  const drive = input.driveMinutes?.(dep) ?? { minutes: defaultCarMinutes(shape.far), traffic: false };
  const arr = dep + drive.minutes;
  const note = l.notes ? input.notePlaces?.(l.notes, shape.kind) ?? null : null;
  const malyn = malynRidePoint(note, shape.kind);
  const far = shape.far;
  // київські точки з примітки — лише для київського коридору
  const kyiv = far === 'Kyiv' && note?.kyiv && KYIV_POINTS[note.kyiv] ? note.kyiv : null;
  const farUsual = far === 'Kyiv' ? USUAL_KYIV : far === 'Korosten' ? { from: 'з Коростеня', at: 'у Коростені' } : { from: 'з Житомира', at: 'у Житомирі' };
  const kyivText = kyiv ? kyivStopText(kyiv, 'marshrutka', KYIV_POINTS[kyiv].label) : null;
  const sameMalyn = (p: GazetteerPlace) => p.id === malyn.place?.id || Boolean(p.stopIds?.includes(malyn.stopId));
  const leg = (boardLabel: string, boardAssumed: boolean, alightLabel: string, alightAssumed: boolean): Extract<StoryLeg, { kind: 'ride' }> => ({
    kind: 'ride',
    ride: rideOf(l),
    depMins: dep,
    arrMins: arr,
    driveMinutes: drive.minutes,
    traffic: drive.traffic,
    boardLabel,
    boardAssumed,
    alightLabel,
    alightAssumed,
  });

  if (shape.kind === 'from_malyn') {
    const origin = shape.origin;
    const originSpot = origin.isCity ? null : spotOf(planner, origin);
    // «заберу по місту»: водій підʼїде сам — до центру їхати не треба
    const door = Boolean(note?.door) && malyn.assumed;
    const from = door ? 'по місту — домовтесь, де сісти' : malyn.assumed ? RIDE_PICKUP.from : `від «${placeLabel(malyn.place!)}»`;
    let before: StoryLeg[] = [];
    let leave = dep;
    if (originSpot && !door && !sameMalyn(origin)) {
      const pick = planner ? beforeBoard(planner, originSpot, stopSpot(planner, malyn.stopId), dep - RIDE_BOARD_BUFFER) : null;
      if (pick) {
        before = [...pick.legs, { kind: 'wait', text: `Будьте на місці о ${clock(dep - RIDE_BOARD_BUFFER)} — водій виїжджає о ${clock(dep)}.` }];
        leave = pick.departMins;
      } else {
        before = [{ kind: 'wait', text: 'Міським автобусом до місця посадки в цей час не доїхати — домовтесь із водієм, де сісти.' }];
      }
    }
    const target = shape.kyivPoint;
    let kyivLegs: StoryLeg[] = [];
    let end = arr;
    let endLabel = kyivText ? `Київ, ${kyivText.name}` : CITY_LABEL[far];
    let endNote: string | null = null;
    // Коростень: де висадить водій, примітки не кажуть — рахуємо від вокзалу («зазвичай»), далі як після електрички:
    // зупинка датасету — нашим планувальником, місце без зупинки — дорогою із сервера
    const k: KorostenLeg = far === 'Korosten' && shape.detail ? korostenLeg(input, shape.detail, 'from', arr, arr + RIDE_LATE, true) : { kind: 'none' };
    const dropAt = k.kind === 'legs' || k.kind === 'city' ? KOROSTEN_STATION.at : (kyivText?.at ?? farUsual.at);
    const dropPoint = !shape.detail ? null : k.kind === 'city' ? KOROSTEN_POINT : farPoint(far, kyiv ?? null);
    if (k.kind === 'legs') {
      const walk = k.legs[1]?.kind === 'walk';
      const ask: StoryLeg = { kind: 'wait', text: `Попросіть висадити ${KOROSTEN_STATION.at} (${clock(arr, true)}) і ${walk ? 'йдіть пішки' : 'пересядьте на міський автобус Коростеня'}.` };
      kyivLegs = k.legs.length ? [ask, ...k.legs.slice(1)] : [];
      endLabel = `${CITY_LABEL[far]}, ${k.label}`;
      end = k.arrive;
    } else if (shape.detail && dropPoint) {
      const step = cityStep(input, far, dropPoint, shape.detail, 'from', arr);
      kyivLegs = step.legs;
      endLabel = `${CITY_LABEL[far]}, ${shape.detail}`;
      if (step.minutes) end = arr + step.minutes;
      else endNote = `час — до висадки ${dropAt}`;
    } else if (kyiv && target && target !== kyiv) {
      const step = kyivStep(kyiv, target, 'from', arr, date, `Далі до: ${KYIV_POINTS[target]?.label ?? 'місця'}`, { approx: true });
      kyivLegs = step.legs;
      endLabel = `Київ, ${KYIV_POINTS[target]?.label ?? kyivText!.name}`;
      if (step.minutes) end = arr + step.minutes;
      else endNote = step.closed ? `${METRO_CLOSED_NOTE}; час — до висадки ${kyivText!.at}` : `час — до висадки ${kyivText!.at}`;
    } else if (kyiv && !target) {
      kyivLegs = [{ kind: 'kyiv', text: 'Далі по Києву', mapsUrl: mapsTransitUrl(KYIV_POINTS[kyiv].mapsQuery, null) }];
    }
    const legs: StoryLeg[] = [...before, leg(from, malyn.assumed && !door, dropAt, !kyiv), ...kyivLegs];
    const story = makeStory(`ride-${l.id}`, 'poputka', date, placeLabel(origin), shape.detail ? `${CITY_LABEL[far]}, ${shape.detail}` : shape.kyivPoint ? placeLabel(resolvePlace(shape.kyivPoint)!) : CITY_LABEL[far], legs, {
      leave,
      arrive: end,
      approx: true,
      endLabel,
      // де висадить у Києві — каже картка попутки («Висадка… уточніть у водія»)
      endNote,
      price: l.priceUah ?? null,
    });
    return { story, worst: end + RIDE_LATE, traffic: drive.traffic };
  }

  // to_malyn: сідаємо в Києві, у Малині — до місця призначення
  const dest = shape.dest;
  const destSpot = spotOf(planner, dest);
  const user = shape.kyivPoint;
  const toRide = kyiv && user && user !== kyiv ? kyivStep(user, kyiv, 'until', dep, date, `Доїдьте: ${kyivText!.name}`) : null;
  const kyivLegs: StoryLeg[] = toRide?.legs ?? [];
  const at = malyn.assumed ? RIDE_DROP.label : `біля «${placeLabel(malyn.place!)}»`;
  let after: StoryLeg[] = [];
  let arrive = arr;
  let worst = arr + RIDE_LATE;
  let endNote: string | null = null;
  if (destSpot && !dest.isCity && !sameMalyn(dest)) {
    const pick = planner ? afterAlight(planner, stopSpot(planner, malyn.stopId), destSpot, arr, arr + RIDE_LATE, 3, true) : null;
    const lateWalk = pick?.legs.find((x) => x.kind === 'walk' && x.late);
    if (lateWalk && lateWalk.kind === 'walk' && lateWalk.minutes > 25) {
      // автобуси вже не ходять, а пішки далеко: на відміну від маршрутки, водія можна попросити довезти
      endNote = 'міські автобуси вже не ходять — попросіть водія довезти до місця';
    } else if (pick) {
      const walk = pick.legs[0]?.kind === 'walk';
      after = [{ kind: 'wait', text: `Попросіть висадити ${at} (${clock(arr, true)}) і ${walk ? 'йдіть пішки' : 'пересядьте на міський автобус'}.` }, ...pick.legs];
      arrive = pick.arriveMins;
      worst = pick.worst;
      if (pick.legs.some((x) => x.kind === 'walk' && x.late)) endNote = 'міські автобуси вже не ходять';
    } else {
      endNote = 'до самого місця домовтесь із водієм';
    }
  }
  const legs: StoryLeg[] = [...kyivLegs, leg(kyivText?.from ?? farUsual.from, !kyiv, at, malyn.assumed), ...after];
  const story = makeStory(`ride-${l.id}`, 'poputka', date, user ? placeLabel(resolvePlace(user)!) : CITY_LABEL[far], placeLabel(dest), legs, {
    leave: dep - (toRide?.minutes ?? 0),
    arrive,
    approx: true,
    endLabel: dest.isCity ? `Малин, ${malyn.assumed ? RIDE_DROP.name : placeLabel(malyn.place!)}` : placeLabel(dest),
    endNote: endNote ?? approxNote(dest),
    price: l.priceUah ?? null,
  });
  return { story, worst, traffic: drive.traffic };
}

/** Попутка Київ ↔ Коростень: точка в Києві — з примітки водія, у Коростені місце домовляють (рахуємо від вокзалу) */
function directRideStory(input: ComposeInput, shape: DirectShape, l: ViberListing, dep: number): { story: Story; worst: number; traffic: boolean } {
  const { date } = input;
  const toKorosten = shape.to === 'Korosten';
  const fromCity = toKorosten ? 'Kyiv' : 'Korosten';
  const drive = input.driveMinutes?.(dep) ?? { minutes: KYIV_KOROSTEN_CAR_MINUTES, traffic: false };
  const arr = dep + drive.minutes;
  // з примітки потрібна лише київська точка; напрямок — той самий, що в оголошень Київ ↔ Малин
  const named = l.notes ? input.notePlaces?.(l.notes, toKorosten ? 'to_malyn' : 'from_malyn')?.kyiv ?? null : null;
  const kyiv = named && KYIV_POINTS[named] ? named : null;
  const kyivText = kyiv ? kyivStopText(kyiv, 'marshrutka', KYIV_POINTS[kyiv].label) : null;

  const user = shape.kyivPoint;
  const toRide = toKorosten && kyiv && user && user !== kyiv ? kyivStep(user, kyiv, 'until', dep, date, `Доїдьте: ${kyivText!.name}`) : null;

  const place = toKorosten ? korostenAfter(input, shape.korostenDetail, arr, arr + RIDE_LATE, true) : kyivAfter(input, shape, kyiv, kyivText ?? { name: '', at: USUAL_KYIV.at }, arr, true);
  let after = place.legs;
  // після авто сідаємо не з електрички: просимо водія висадити біля вокзалу
  if (toKorosten && after[0]?.kind === 'wait') {
    const next = after[1]?.kind === 'walk' ? 'йдіть пішки' : 'пересядьте на міський автобус Коростеня';
    after = [{ kind: 'wait', text: `Попросіть висадити ${KOROSTEN_STATION.at} (${clock(arr, true)}) і ${next}.` }, ...after.slice(1)];
  }
  const dropAt = toKorosten ? (shape.korostenDetail ? KOROSTEN_STATION.at : 'у Коростені') : (kyivText?.at ?? USUAL_KYIV.at);
  const placeKnown = toKorosten ? shape.korostenDetail : kyiv;
  const ride: StoryLeg = {
    kind: 'ride',
    ride: rideOf(l),
    depMins: dep,
    arrMins: arr,
    driveMinutes: drive.minutes,
    traffic: drive.traffic,
    boardLabel: toKorosten ? (kyivText?.from ?? USUAL_KYIV.from) : 'з Коростеня',
    boardAssumed: !toKorosten || !kyiv,
    alightLabel: dropAt,
    alightAssumed: toKorosten || !kyiv,
  };
  const story = makeStory(`ride-${l.id}`, 'poputka', date, directEndLabel(shape, fromCity), directEndLabel(shape, shape.to), [...(toRide?.legs ?? []), ride, ...after], {
    leave: dep - (toRide?.minutes ?? 0),
    arrive: place.arrive,
    approx: true,
    // де саме висадить водій, каже картка попутки («Висадка… уточніть у водія»)
    endLabel: placeKnown ? `${CITY_LABEL[shape.to]}, ${place.endLabel}` : CITY_LABEL[shape.to],
    endNote: place.endNote,
    price: l.priceUah ?? null,
  });
  return { story, worst: place.arrive + RIDE_LATE, traffic: drive.traffic };
}

/** До трьох попуток як варіанти поруч із маршруткою й електричкою */
function rideStories(input: ComposeInput, shape: Extract<TripShape, { kind: 'to_malyn' | 'from_malyn' | 'kyiv_korosten' }>, win: SearchWindow): { stories: Story[]; total: number; traffic: boolean } {
  const total = activeDrivers(input.listings).length;
  const stories: Story[] = [];
  let traffic = false;
  for (const { l, dep } of ridesInWindow(input.listings, win)) {
    if (stories.length >= RIDES_SHOWN) break;
    const made = shape.kind === 'kyiv_korosten' ? directRideStory(input, shape, l, dep) : rideStory(input, shape, l, dep);
    // вийти з дому треба було б раніше, ніж «зараз», або до названої години не встигнути — не варіант
    if (made.story.leaveMins < win.start) continue;
    if (win.kind === 'arrive' && win.deadline != null && made.worst > win.deadline) continue;
    stories.push(made.story);
    traffic = traffic || made.traffic;
  }
  return { stories, total, traffic };
}

const POPUTKY_SHOWN = 5;

/** Попутки: оголошення водіїв на цей день, за часом; телефонів тут немає — контакт відкривають на дошці сайту */
function poputkyOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'poputky' }>): ComposeOutcome {
  const all = (input.listings ?? []).filter((l) => l.isActive !== false);
  const sorted = all
    .filter((l) => l.listingType === 'driver')
    .sort((a, b) => (a.departureTime ?? '99').localeCompare(b.departureTime ?? '99') || a.id - b.id);
  // «зранку», «після 18» — лише оголошення на цей час; якщо таких немає, показуємо всі за день і кажемо про це
  const { when } = input.intent;
  const startOf = (l: ViberListing) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(l.departureTime ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const [th, tm] = (when.time ?? '').split(':').map(Number);
  const lo = when.time ? (when.kind === 'arrive' ? 0 : th * 60 + tm - 30) : when.part ? partStartMins(when.part) : null;
  const hi = when.time ? (when.kind === 'arrive' ? th * 60 + tm : 24 * 60) : when.part ? partEndMins(when.part) : null;
  const inWindow = lo == null || hi == null ? sorted : sorted.filter((l) => {
    const at = startOf(l);
    return at == null || (at >= lo && at <= hi);
  });
  const drivers = inWindow.length ? inWindow : sorted;
  const offWindow = lo != null && inWindow.length === 0 && sorted.length > 0;
  const q = new URLSearchParams({ type: 'carpool', from: shape.fromCity, to: shape.toCity, date: input.date });
  return {
    kind: 'poputky',
    fromCity: shape.fromCity,
    toCity: shape.toCity,
    fromLabel: CITY_LABEL[shape.fromCity],
    toLabel: CITY_LABEL[shape.toCity],
    rides: drivers.slice(0, POPUTKY_SHOWN).map(rideOf),
    more: Math.max(0, drivers.length - POPUTKY_SHOWN),
    passengers: all.filter((l) => l.listingType === 'passenger').length,
    boardUrl: `/mizhgorodski?${q.toString()}`,
    ...(offWindow ? { notice: 'На цей час оголошень немає — ось усі за день.' } : {}),
  };
}

function priceText(prices: number[]): string | null {
  if (!prices.length) return null;
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? `${min} грн` : `${min}–${max} грн`;
}

/** «Скільки коштує»: ціни з розкладу (Schedule.priceUah) і тариф міста з датасету — ШІ цифр не називає */
function priceOutcome(input: ComposeInput, shape: Extract<TripShape, { kind: 'price' }>): ComposeOutcome {
  const lines: PriceLine[] = [];
  if (shape.corridor) {
    const of = (type: string) => input.schedules.filter((s) => s.vehicleType === type).map((s) => s.priceUah).filter((p): p is number => typeof p === 'number' && p > 0);
    const wants = (mode: TripMode) => !input.intent.modes.some((m) => m !== 'city_bus') || input.intent.modes.includes(mode);
    const pair = shape.near ? `${CITY_LABEL[shape.near]} ↔ ${CITY_LABEL[shape.far]}` : `${CITY_LABEL[shape.far]} ↔ Малин`;
    const bus = priceText(of('marshrutka'));
    // маршруток Коростень — Малин у розкладі сайту ще нема — і рядка про них теж
    if (wants('marshrutka') && (bus || shape.far !== 'Korosten')) lines.push({ label: `Маршрутка ${pair}`, price: bus, note: bus ? 'за місце, в один бік' : 'ціну уточнюйте на автостанції' });
    // електрички між Малином і Житомиром немає
    if (wants('elektrichka') && shape.far !== 'Zhytomyr') lines.push({ label: `Електричка ${pair}`, price: priceText(of('elektrichka')), note: 'квиток в один бік' });
    if (wants('poputka')) lines.push({ label: 'Попутка', price: 'за домовленістю', note: 'ціну називає водій в оголошенні' });
  }
  if (shape.city) lines.push({ label: 'Міський автобус Малина', price: input.cityFare ? `${input.cityFare} грн` : null, note: 'одна поїздка' });
  return { kind: 'price', lines };
}

// ─── Вхід ─────────────────────────────────────────────────────────────────────────────────────

export interface ComposeInput {
  intent: TripIntent;
  now: KyivNow;
  /** 'YYYY-MM-DD' — дата пошуку */
  date: string;
  /** розклад коридору на цю дату (GET /poputky/search); [] для поїздок містом */
  schedules: Schedule[];
  planner: LocalPlanner | null;
  /** маршрути міста (номер для показу, кінцеві) — для картки маршруту */
  routes?: RouteLike[];
  /** оголошення попуток на цю дату з того самого GET /poputky/search */
  listings?: ViberListing[];
  /** ціна проїзду в міському автобусі, грн; null — у даних немає */
  cityFare?: number | null;
  /** скільки авто їде коридором при виїзді о `depMins` (GET /dovede/drive-time); немає — сталі 1 год 35 хв */
  driveMinutes?: (depMins: number) => DriveEstimate;
  /** місця в примітці водія (nlu/notePlaces з індексом зупинок сторінки) */
  notePlaces?: (note: string, dir: NoteDir) => NotePlaces;
  /** дороги містом, які сторінка вже спитала в сервера (ключ — `cityAskKey`); null — спитали, відповіді немає */
  cityRoutes?: ReadonlyMap<string, CityRoute | null>;
  /** Планувальник далекого міста на цю дату, коли це наше місто (Коростень, етап 3); немає — час лише до вокзалу */
  farPlanner?: LocalPlanner | null;
  /** Місце далекого міста словами (`detail`) → id зупинки його датасету; null — не знаємо */
  farStop?: (detail: string) => string | null;
  /** адреса Коростеня з наших даних (вулиця, будинок) → місце з точкою; null — такої немає (`korosten/korostenStreets.ts`) */
  farSpot?: (detail: string) => GazetteerPlace | null;
  /**
   * Коростень: назва зупинки з відповіді сервера (Google) → наша зупинка (`korostenStopForName`). Є — автобус до місця
   * словами рахує наш планувальник, а від Google лишається зупинка й хвилини пішки (`ownCityLegs`)
   */
  googleStop?: (name: string) => string | null;
  /** маршрути міста `farPlanner` (Коростень у коридорі з Малина): номер лінії з відповіді Google → id */
  farRoutes?: RouteLike[];
}

/** Дороги містом, яких бракує показаним історіям: сторінка питає їх у сервера і складає відповідь ще раз */
export function cityAsks(outcome: ComposeOutcome, known?: ReadonlyMap<string, CityRoute | null>): CityAsk[] {
  if (outcome.kind !== 'stories') return [];
  const out = new Map<string, CityAsk>();
  for (const s of outcome.stories) {
    for (const l of s.legs) {
      if (l.kind === 'city' && !l.route && !known?.has(cityAskKey(l.ask))) out.set(cityAskKey(l.ask), l.ask);
    }
  }
  return [...out.values()];
}

export function composeStories(input: ComposeInput, shape: TripShape = classify(input.intent)): ComposeOutcome {
  switch (shape.kind) {
    case 'ask_from':
      return { kind: 'ask_from', destId: shape.dest.id };
    case 'ask_to':
      return { kind: 'ask_to' };
    case 'unknown_place':
      return { kind: 'unknown_place', words: shape.words };
    case 'outside':
      return { kind: 'outside', city: shape.city };
    case 'poputky':
      return poputkyOutcome(input, shape);
    case 'price':
      return priceOutcome(input, shape);
    case 'contact':
      return { kind: 'contact' };
    case 'not_trip':
      return { kind: 'not_trip', intent: shape.intent };
    case 'route_info':
      return routeInfoOutcome(input, shape);
    default:
      break;
  }
  const win = searchWindow(input.intent, input.date, input.now);
  if (shape.kind === 'intra') return intraOutcome(input, shape, win);
  if (shape.kind === 'kyiv') return kyivOutcome(input, shape, win);
  if (shape.kind === 'city') return cityOutcome(input, shape, win);
  const options = shape.kind === 'to_malyn' ? toMalynOptions(input, shape) : shape.kind === 'from_malyn' ? fromMalynOptions(input, shape) : kyivKorostenOptions(input, shape);
  const picked = pickPerMode(options, win);
  const rides = ridesWanted(input.intent.modes) ? rideStories(input, shape, win) : null;
  const stories = [...picked.stories, ...(rides?.stories ?? [])].sort((a, b) => a.arriveMins - b.arriveMins);
  if (!stories.length) return { kind: 'empty', reason: input.date === input.now.date ? 'too_late' : 'no_trips' };
  const askMode = input.intent.modes.length === 0 && new Set(stories.map((s) => s.mode)).size > 1;
  const cities = corridorCities(shape)!;
  const board = new URLSearchParams({ type: 'carpool', from: cities.from, to: cities.to, date: input.date });
  return {
    kind: 'stories',
    stories,
    askMode,
    notice: shape.kind === 'kyiv_korosten' ? picked.notice ?? noDirectBus(input.intent.modes) : picked.notice,
    ...(rides && rides.total > 0 ? { rides: { more: rides.total - rides.stories.length, boardUrl: `/mizhgorodski?${board.toString()}`, traffic: rides.traffic } } : {}),
  };
}
