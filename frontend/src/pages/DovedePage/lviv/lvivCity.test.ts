import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseLocal } from '../nlu/parseLocal';
import { setStopPlaces } from '../nlu/places';
import { findRouteMentions, type RouteLike } from '../nlu/routes';
import { buildStopPlaces } from '../nlu/stopPlaces';
import { classify } from '../compose/composeStories';
import { LVIV_EXAMPLES_DEFAULT, pageExamples } from '../data/examples';
import { applyHere } from '../geo/applyHere';
import { HERE_ID, makeHereFix, setHere, herePlace } from '../geo/here';
import { locateCity } from '../geo/zones';
import { intentToParams, paramsToIntent } from '../ui/url';
import stopsFile from '../eval/lviv-stops.json';
import routesFile from '../eval/lviv-routes.json';
import malynStopsFile from '../eval/malyn-stops.json';
import { LVIV_ALIASES } from './lvivPlaces';
import { setLvivLandmarks, setLvivStreets } from './lvivStreets';
import lvivStreetsDoc from '../data/lviv-streets.json';
import lvivLandmarksDoc from '../data/lviv-landmarks.json';
import type { Street } from '../nlu/streets';
import type { Landmark } from '../nlu/landmarks';
import { buildLvivPlaces, hasMalynOnlyPlaceForLviv, isLvivQuestion, lvivShape, lvivStopForName, mentionsLviv, mentionsOtherThanLviv, namesLvivAsEnd, remapForLviv } from './lvivCity';

const routes = routesFile.routes as RouteLike[];
const index = buildLvivPlaces(stopsFile.stops);
const now = { date: '2026-12-02', mins: 8 * 60 };
const placeOf = (label: string) => index.find((e) => e.place.label === label)!.place.id;

beforeAll(() => setStopPlaces(index));
afterAll(() => setStopPlaces([]));

function ask(q: string) {
  const intent = remapForLviv(parseLocal(q, now, index, routes).intent, q);
  return { intent, shape: lvivShape(intent) };
}

describe('«Доведе» у Львові: місця й форма відповіді (Docs/lviv-transport-2026-12.md, фаза 2)', () => {
  it('зупинки з однаковою назвою (обидва боки дороги, код у дужках) — одне місце з найменшим id', () => {
    const vokzal = index.find((e) => e.place.id === 'st_5004728')!.place;
    expect(vokzal.label).toBe('Залізничний вокзал');
    expect(vokzal.stopIds).toEqual(expect.arrayContaining(['st_5004728', 'st_5042799', 'st_5044985']));
    // «Автовокзал (433-01)» — те саме місце, що «Автовокзал»
    expect(index.filter((e) => e.place.label === 'Автовокзал').every((e) => e.place.id === 'st_5004714')).toBe(true);
    expect(index.some((e) => /\(/.test(e.place.label))).toBe(false);
  });

  it('кожна народна назва веде на зупинку зі знімка', () => {
    const ids = new Set(stopsFile.stops.map((s) => s.id));
    for (const a of LVIV_ALIASES) expect(ids.has(a.stopId), a.stopId).toBe(true);
  });

  it('народні назви й відмінки → зупинки Львова, поїздка містом', () => {
    const cases: Array<[string, string, string]> = [
      ['з вокзалу до Політехніки', 'st_5004728', placeOf('Львівська політехніка')],
      ['від Шувару до площі Ринок', placeOf('Шувар'), 'st_5042756'],
      ['з центру на вокзал', 'st_5042756', 'st_5004728'],
      ['з Університету до Кінг Кросс', placeOf('Університет'), placeOf('ТРЦ Кінг Кросс')],
      ['як доїхати з автовокзалу до Стрийського парку', 'st_5004714', placeOf('Стрийський парк')],
    ];
    for (const [q, from, to] of cases) {
      const { intent, shape } = ask(q);
      expect([intent.from?.id, intent.to?.id], q).toEqual([from, to]);
      expect(shape.kind, q).toBe('intra');
    }
  });

  it('приклади сторінки Львова відповідають без Claude: обидва кінці або маршрут знайдено', () => {
    expect(pageExamples('Lviv')).toEqual(LVIV_EXAMPLES_DEFAULT);
    for (const q of LVIV_EXAMPLES_DEFAULT) {
      const { shape } = ask(q);
      expect(['intra', 'route_info'], q).toContain(shape.kind);
    }
  });

  it('місце без зупинки — слова для сервера (`city.Lviv` + detail), дорогу містом дає сервер', () => {
    const { intent, shape } = ask('з вокзалу до Парку Знесіння');
    expect(intent.to).toEqual(expect.objectContaining({ id: 'city.Lviv', detail: 'Парку Знесіння' }));
    expect(intent.unknown).toEqual([]);
    expect(shape).toEqual({ kind: 'city', far: 'Lviv', from: { id: 'st_5004728' }, to: { words: 'Парку Знесіння' } });
    // адреса сторінки зберігає слова й читає їх назад
    const back = paramsToIntent(intentToParams(intent, now.date), now);
    expect(back?.to).toEqual(expect.objectContaining({ id: 'city.Lviv', detail: 'Парку Знесіння' }));
  });

  it('«у Львові» — уточнення міста, не місце поїздки', () => {
    const { intent, shape } = ask('у Львові з вокзалу до Політехніки');
    expect([intent.from?.id, intent.to?.id]).toEqual(['st_5004728', placeOf('Львівська політехніка')]);
    expect(shape.kind).toBe('intra');
  });
});

describe('маршрути Львова: номер і вид транспорту', () => {
  const ids = (q: string) => findRouteMentions(q, routes).map((m) => m.routeId);
  it('«трамвай 1», «тролейбус 22», «автобус 1», «маршрутка 8а» — кожне свого виду', () => {
    expect(ids('трамвай 1')).toEqual(['t01']);
    expect(ids('коли трамвай №1 з вокзалу')).toEqual(['t01']);
    expect(ids('автобус 1')).toEqual(['a01']);
    expect(ids('тролейбус 22')).toEqual(['tr22']);
    expect(ids('троллейбус 22')).toEqual(['tr22']);
    expect(ids('автобус 8а')).toEqual(['a08a']);
    expect(ids('1-й трамвай')).toEqual(['t01']);
  });

  it('номер без виду — автобус, коли такий є; без автобуса — єдиний з таким номером', () => {
    expect(ids('№1')).toEqual(['a01']);
    expect(ids('№38')).toEqual(['tr38']);
    // число без ознаки маршруту — час
    expect(ids('о 9 з вокзалу')).toEqual([]);
  });

  it('«коли трамвай 1 з вокзалу» — картка маршруту з зупинкою', () => {
    const { intent, shape } = ask('коли трамвай 1 з вокзалу');
    expect(intent.routes).toEqual(['t01']);
    expect(shape).toEqual(expect.objectContaining({ kind: 'route_info', routeIds: ['t01'] }));
  });

  it('номери Малина не змінились: «автобус 1» — маршрут «1», коли він є', () => {
    const malyn: RouteLike[] = [
      { id: '1', no: '1', fromName: 'А', toName: 'Б' },
      { id: '11', no: '11/1', fromName: 'А', toName: 'Б' },
    ];
    expect(findRouteMentions('автобус 1', malyn).map((m) => m.routeId)).toEqual(['1']);
    expect(findRouteMentions('маршрут 11/1', malyn).map((m) => m.routeId)).toEqual(['11']);
  });
});

describe('місто сторінки: коли питання про Львів', () => {
  it('львівські слова без іншого міста — Львів; Львів як кінець поїздки чи інше місто — ні', () => {
    expect(isLvivQuestion('з Сихова до Шувару')).toBe(true);
    expect(isLvivQuestion('у Львові з вокзалу до Політехніки')).toBe(true);
    expect(isLvivQuestion('по Львову від Ринку до Левандівки')).toBe(true);
    expect(isLvivQuestion('як доїхати до Львова')).toBe(false);
    expect(isLvivQuestion('з Малина до Львова')).toBe(false);
    expect(isLvivQuestion('з вокзалу до лікарні')).toBe(false);
    expect(namesLvivAsEnd('зі Львова в Київ')).toBe(true);
    expect(namesLvivAsEnd('у Львові до Шувару')).toBe(false);
    expect(namesLvivAsEnd('до Львівської політехніки')).toBe(false);
    expect(mentionsLviv('до Львівської політехніки')).toBe(true);
    expect(mentionsOtherThanLviv('з Коростеня')).toBe(true);
  });

  it('місце, яке є лише в Малині, повертає сторінку до Малина; вокзал і центр — ні', () => {
    const malynIndex = buildStopPlaces(malynStopsFile.stops);
    expect(hasMalynOnlyPlaceForLviv(parseLocal('з Царського села на вокзал', now, malynIndex).intent)).toBe(true);
    expect(hasMalynOnlyPlaceForLviv(parseLocal('з центру на вокзал', now, malynIndex).intent)).toBe(false);
  });

  it('на сторінці Малина «до Львова» — місто, якого дорогою з Малина «Доведе» не знає', () => {
    const malynIndex = buildStopPlaces(malynStopsFile.stops);
    setStopPlaces(malynIndex);
    const intent = parseLocal('з Малина до Львова', now, malynIndex).intent;
    setStopPlaces(index);
    expect(intent.to?.id).toBe('city.Lviv');
    expect(classify(intent)).toEqual({ kind: 'outside', city: 'Lviv' });
  });
});

describe('зупинка з відповіді Google → наша', () => {
  it('назви зупинок і народні назви Львова; чого в нас нема — null', () => {
    expect(lvivStopForName(stopsFile.stops, 'Залізничний вокзал')).toBe('st_5004728');
    expect(lvivStopForName(stopsFile.stops, 'Площа Ринок')).toBe('st_5042756');
    expect(lvivStopForName(stopsFile.stops, 'Політехніка')).toBe(placeOf('Львівська політехніка'));
    expect(lvivStopForName(stopsFile.stops, 'Оперний театр')).toBeNull();
  });
});

describe('«де я зараз» у Львові', () => {
  afterAll(() => setHere(null));
  it('точка у Львові — місто Львів; на сторінці Львова до зупинки — від точки людини; словами — ні', () => {
    expect(locateCity(49.84, 24.03).city).toBe('Lviv');
    const fix = makeHereFix(49.84, 24.03, 30, 0);
    setHere(fix);
    expect(herePlace()).toEqual(expect.objectContaining({ city: 'Lviv', latLng: [49.84, 24.03] }));
    const toStop = ask('до Політехніки').intent;
    expect(applyHere(toStop, fix, { pageCity: 'Lviv' }).intent.from?.id).toBe(HERE_ID);
    const toWords = ask('до Оперного театру').intent;
    expect(applyHere(toWords, fix, { pageCity: 'Lviv' }).outcome).toEqual({ kind: 'skip' });
    // сторінка Малина: людина у Львові — місто сторінка міняє раніше, тут нічого
    expect(applyHere(toStop, fix, { pageCity: 'Malyn' }).outcome).toEqual({ kind: 'skip' });
  });
});

describe('lvivPlaces.ts — спільний із бекендом', () => {
  it('байт-у-байт однаковий із backend/src/dovede/lvivPlaces.ts', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const here = path.resolve(__dirname, 'lvivPlaces.ts');
    const mirror = path.resolve(__dirname, '../../../../../backend/src/dovede/lvivPlaces.ts');
    expect(fs.readFileSync(here, 'utf8')).toBe(fs.readFileSync(mirror, 'utf8'));
  });
});

describe('стартові місця навчання Львова (backend/src/dovede/learn-places.ts, LVIV_LEARN_PLACES)', () => {
  beforeAll(() => {
    setLvivStreets((lvivStreetsDoc as unknown as { streets: Street[] }).streets);
    setLvivLandmarks((lvivLandmarksDoc as unknown as { landmarks: Landmark[] }).landmarks);
  });
  afterAll(() => {
    setLvivStreets([]);
    setLvivLandmarks([]);
  });
  it('кожне сторінка справді питає в сервера (не зупинка, не вулиця й не орієнтир зі знімка OSM) і шле його слова як є', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const file = fs.readFileSync(path.resolve(__dirname, '../../../../../backend/src/dovede/learn-places.ts'), 'utf8');
    const block = file.slice(file.indexOf('LVIV_LEARN_PLACES'), file.indexOf('];', file.indexOf('LVIV_LEARN_PLACES')));
    const places = [...block.matchAll(/^ {2}'([^']+)',$/gm)].map((m) => m[1]);
    expect(places.length).toBeGreaterThan(1);
    for (const p of places) {
      const { shape } = ask(`з вокзалу до ${p}`);
      expect(shape, p).toEqual({ kind: 'city', far: 'Lviv', from: { id: 'st_5004728' }, to: { words: p } });
    }
  });
});
