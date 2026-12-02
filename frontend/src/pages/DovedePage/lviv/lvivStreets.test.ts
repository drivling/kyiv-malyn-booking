/**
 * Вулиці, будинки й орієнтири Львова (Docs/lviv-transport-2026-12.md, фаза 2, пункт 5): слова людини → місце з точкою
 * зі своїх даних. Дані — справжні згенеровані файли; знімок OSM лежить у data/lviv-transport/dovede-streets/osm.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import streetsDoc from '../data/lviv-streets.json';
import landmarksDoc from '../data/lviv-landmarks.json';
import stopsFile from '../eval/lviv-stops.json';
import routesFile from '../eval/lviv-routes.json';
import { parseLocal } from '../nlu/parseLocal';
import { setStopPlaces } from '../nlu/places';
import { streetPrecision, type Street } from '../nlu/streets';
import { landmarkById, type Landmark } from '../nlu/landmarks';
import type { RouteLike } from '../nlu/routes';
import { buildStopPlaces } from '../nlu/stopPlaces';
import malynStopsFile from '../eval/malyn-stops.json';
import { korostenSpot, setKorostenStreets } from '../korosten/korostenStreets';
import korostenStreetsDoc from '../data/korosten-streets.json';
import { buildLvivPlaces, hasMalynOnlyPlaceForLviv, lvivShape, remapForLviv } from './lvivCity';
import { lvivSpot, setLvivLandmarks, setLvivStreets } from './lvivStreets';

const streets = (streetsDoc as unknown as { streets: Street[] }).streets;
const landmarks = (landmarksDoc as unknown as { landmarks: Landmark[] }).landmarks;
const routes = routesFile.routes as RouteLike[];
const index = buildLvivPlaces(stopsFile.stops);
const now = { date: '2026-12-02', mins: 8 * 60 };

describe('вулиці й орієнтири Львова: дані', () => {
  it('файл вулиць згенеровано зі знімка: id не повторюються, будинків з точкою — тисячі, є ліцензія', () => {
    const snapshot = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../data/lviv-transport/dovede-streets/osm/streets.json'), 'utf8')) as {
      _license: string;
      elements: unknown[];
    };
    expect(snapshot._license).toContain('OpenStreetMap');
    expect((streetsDoc as { license: string }).license).toContain('ODbL');
    expect(streets.length).toBeGreaterThan(1000);
    expect(new Set(streets.map((s) => s.id)).size).toBe(streets.length);
    expect(streets.reduce((n, s) => n + Object.keys(s.houses).length + Object.keys(s.near).length, 0)).toBeGreaterThan(15000);
  });

  it('орієнтири: id не повторюються, мережі з багатьма закладами відкинуто, театри й університети є', () => {
    expect(new Set(landmarks.map((l) => l.id)).size).toBe(landmarks.length);
    expect(landmarks.some((l) => l.name === 'АТБ' || l.name === 'АТБ-Маркет')).toBe(false);
    expect(landmarks.find((l) => l.name === 'Театр Опери та Балету')?.kind).toBe('театр');
    expect(landmarks.some((l) => l.kind === 'університет')).toBe(true);
  });
});

describe('lvivSpot: слова людини → місце з точкою', () => {
  beforeAll(() => {
    setLvivStreets(streets);
    setLvivLandmarks(landmarks);
  });
  afterAll(() => {
    setLvivStreets([]);
    setLvivLandmarks([]);
  });

  it('адреса з будинком — точка будинку, місто Львів, простір id `lstreet.`', () => {
    const p = lvivSpot('Городоцька 120');
    expect(p).toMatchObject({ city: 'Lviv' });
    expect(p?.id).toMatch(/^lstreet\.horodotska:120$/);
    expect(p?.latLng?.[0]).toBeGreaterThan(49.7);
    expect(lvivSpot('вулиця Городоцька, буд. 120')?.id).toBe(p?.id);
    expect(streetPrecision(p!.id)).toBe('exact');
  });

  it('вулиця з двома написаннями в OSM — одна, з будинками обох («Стрийська», «Стрийська вулиця»)', () => {
    expect(streets.filter((s) => s.id === 'street.stryiska')).toHaveLength(1);
    expect(lvivSpot('вул. Стрийська')?.id).toBe('lstreet.stryiska');
  });

  it('орієнтири й народні назви: Опера, Форум, Охматдит, 28 школа', () => {
    expect(lvivSpot('Оперного театру')?.label).toBe('Театр Опери та Балету');
    expect(lvivSpot('Форум')?.id).toMatch(/^llm\./);
    expect(landmarkById(lvivSpot('Охматдиту')!.id)?.kind).toBe('лікарня');
    expect(lvivSpot('28 школи')?.city).toBe('Lviv');
  });

  it('чого в даних нема, мережа («до АТБ») чи місце біля чогось — null: таке питаємо в сервера', () => {
    expect(lvivSpot('АТБ')).toBeNull();
    expect(lvivSpot('Вигадана 5')).toBeNull();
    expect(lvivSpot('магазин біля Форуму')).toBeNull();
    expect(lvivSpot('')).toBeNull();
  });

  it('у намірі місце лишається словами (`city.Lviv` + detail), а форма відповіді — поїздка містом від точки', () => {
    setStopPlaces(index);
    const q = 'з вокзалу до Оперного театру';
    const intent = remapForLviv(parseLocal(q, now, index, routes).intent, q);
    const shape = lvivShape(intent);
    setStopPlaces([]);
    expect(intent.to).toEqual(expect.objectContaining({ id: 'city.Lviv', detail: 'Оперного театру' }));
    expect(shape.kind).toBe('intra');
  });

  it('вулиці Коростеня й Львова живуть поруч: одна не витісняє другу', () => {
    setKorostenStreets((korostenStreetsDoc as unknown as { streets: Street[] }).streets);
    expect(korostenSpot('Грушевського 12')?.city).toBe('Korosten');
    expect(lvivSpot('Городоцька 120')?.city).toBe('Lviv');
    setKorostenStreets([]);
  });

  it('вулиця, що є і в Малині, і у Львові, не повертає сторінку до Малина', () => {
    const malynIndex = buildStopPlaces(malynStopsFile.stops);
    const intent = parseLocal('з вокзалу на Шевченка 5', now, malynIndex).intent;
    expect(intent.to?.id.startsWith('street.')).toBe(true);
    expect(hasMalynOnlyPlaceForLviv(intent)).toBe(true);
    expect(hasMalynOnlyPlaceForLviv(intent, (w) => lvivSpot(w) != null)).toBe(false);
  });
});
