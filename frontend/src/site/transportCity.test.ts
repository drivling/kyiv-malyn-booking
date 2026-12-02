/**
 * Міста міського транспорту (Docs/zhytomyr-transport-2026-11.md): місто з транспортом є в перемикачі адмінки й
 * у ?city=, навіть коли його домен ще не підключено (Житомир); домен для посилань лишається головним.
 */
import { describe, expect, it } from 'vitest';
import { canonicalTransportCity, transportCityOptions, transportProfile } from './transportCity';

describe('transportCity', () => {
  it('Житомир і Львів — у перемикачі міст адмінки після Малина й Коростеня', () => {
    expect(transportCityOptions().map((o) => o.cityCode)).toEqual(['Malyn', 'Korosten', 'Zhytomyr', 'Lviv']);
  });

  it('?city= приймає місто з транспортом без урахування регістру', () => {
    expect(canonicalTransportCity('zhytomyr')).toBe('Zhytomyr');
    expect(canonicalTransportCity('Kyiv')).toBeNull();
  });

  it('профіль Житомира: центр карти, джерела, домен — поки головний', () => {
    const p = transportProfile('Zhytomyr');
    expect(p.center).toEqual([50.2547, 28.6587]);
    expect(p.nameGenitive).toBe('Житомира');
    expect(p.domain).toBe('malin.kiev.ua');
    expect(p.sourceLinks.map((s) => s.label)).toContain('Розклад автобусів: zt.rozklad.in.ua');
  });

  it('профіль Львова (Docs/lviv-transport-2026-12.md): центр, назви, джерело — GTFS «Львівавтодору», домен — головний', () => {
    expect(canonicalTransportCity('lviv')).toBe('Lviv');
    const p = transportProfile('Lviv');
    expect(p.center).toEqual([49.8419, 24.0315]);
    expect([p.name, p.nameGenitive, p.nameLocative]).toEqual(['Львів', 'Львова', 'Львові']);
    expect(p.domain).toBe('malin.kiev.ua');
    expect(p.sourceLinks.map((s) => s.href)).toEqual(['https://track.ua-gis.com']);
    expect(p.hasScheme).toBe(false);
  });
});
