/**
 * «Доведе» · граф вивченого (крок 9): ділянки ліній зі збережених відповідей Google і нова пара з них.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { CityStep } from './city-route';
import type { TripHalf } from './kyiv-own-trip';
import { buildLearnedGraph, learnedTrip, type LearnedRow } from './learned-graph';

const T = new Date('2026-11-20T10:00:00.000Z');
const ride = (line: string, from: string, to: string, minutes: number, extra: Partial<CityStep> = {}): CityStep => ({
  kind: 'transit',
  minutes,
  mode: 'BUS',
  line,
  headsign: 'Кінцева',
  fromStop: from,
  toStop: to,
  ...extra,
});
const row = (fromKey: string, toKey: string, steps: CityStep[], fetchedAt = T): LearnedRow => ({ fromKey, toKey, steps, fetchedAt });
const half = (stop: string, walkMin: number): TripHalf => ({ stop, lat: 0, lng: 0, walkMin, walkM: walkMin * 80, fetchedAt: T.toISOString() });

test('ділянка підтверджена двома різними парами; одна пара (хоч і двічі) — ні; хвилини — медіана', () => {
  const g = buildLearnedGraph([
    row('a', 'x', [ride('5', 'Ринок', 'Вокзал', 10, { headwayMin: 12 })]),
    row('b', 'y', [{ kind: 'walk', minutes: 3 }, ride('5', 'Ринок', 'Вокзал', 14, { headwayMin: 8 })]),
    row('c', 'z', [ride('7', 'Ринок', 'Парк', 9)]),
    row('c', 'z', [ride('7', 'Ринок', 'Парк', 9)], new Date('2026-11-21T10:00:00.000Z')),
    row('d', 'w', [ride('5А', 'Ринок', 'Вокзал', 20)]),
  ]);
  assert.deepEqual([g.segments, g.confirmed], [3, 1]);
  const [seg] = [...g.byLine.values()][0].get('Ринок')!;
  assert.deepEqual([seg.line, seg.minutes, seg.headwayMin, seg.confirmed], ['5', 12, 10, 2]);
});

test('нова пара: пішки → вивчена лінія → пішки; очікування — пів інтервалу; задовгий підхід — ні', () => {
  const g = buildLearnedGraph([
    row('a', 'x', [ride('5', 'Ринок', 'Вокзал', 10, { headwayMin: 12, stops: 4, color: '#f00' })]),
    row('b', 'y', [ride('5', 'Ринок', 'Вокзал', 10, { headwayMin: 12, stops: 4 })]),
  ]);
  const t = learnedTrip(g, { starts: [half('Ринок', 4)], ends: [half('Вокзал', 6)] });
  assert.ok(t);
  assert.equal(t.minutes, 4 + 6 + 10 + 6);
  assert.deepEqual(
    t.steps.map((s) => [s.kind, s.minutes, s.line, s.fromStop, s.toStop, s.headwayMin, s.stops, s.color]),
    [
      ['walk', 4, undefined, undefined, undefined, undefined, undefined, undefined],
      ['transit', 10, '5', 'Ринок', 'Вокзал', 12, 4, '#f00'],
      ['walk', 6, undefined, undefined, undefined, undefined, undefined, undefined],
    ],
  );
  assert.equal(learnedTrip(g, { starts: [half('Ринок', 16)], ends: [half('Вокзал', 6)] }), null);
  // у зворотний бік ділянки немає
  assert.equal(learnedTrip(g, { starts: [half('Вокзал', 2)], ends: [half('Ринок', 2)] }), null);
});

test('дві ділянки однієї лінії й кінцевої зʼєднуються; іншої кінцевої — ні; з кількох — найшвидша', () => {
  const g = buildLearnedGraph([
    row('a', 'x', [ride('9', 'А', 'Б', 5)]),
    row('b', 'y', [ride('9', 'А', 'Б', 5)]),
    row('c', 'z', [ride('9', 'Б', 'В', 7)]),
    row('d', 'w', [ride('9', 'Б', 'В', 7)]),
    // та сама лінія, інша кінцева
    row('e', 'v', [ride('9', 'В', 'Г', 3, { headsign: 'Депо' })]),
    row('f', 'u', [ride('9', 'В', 'Г', 3, { headsign: 'Депо' })]),
    // швидша лінія А → В
    row('g', 't', [ride('12', 'А', 'В', 8)]),
    row('h', 's', [ride('12', 'А', 'В', 8)]),
  ]);
  const chain = learnedTrip(g, { starts: [half('А', 0)], ends: [half('В', 0)] });
  assert.deepEqual(chain?.steps.map((s) => [s.line, s.minutes]), [['12', 8]]);
  const slow = buildLearnedGraph(
    [row('a', 'x', [ride('9', 'А', 'Б', 5)]), row('b', 'y', [ride('9', 'А', 'Б', 5)]), row('c', 'z', [ride('9', 'Б', 'В', 7)]), row('d', 'w', [ride('9', 'Б', 'В', 7)])],
  );
  assert.deepEqual(learnedTrip(slow, { starts: [half('А', 0)], ends: [half('В', 0)] })?.steps.map((s) => [s.line, s.minutes, s.fromStop, s.toStop]), [['9', 12, 'А', 'В']]);
  assert.equal(learnedTrip(g, { starts: [half('А', 0)], ends: [half('Г', 0)] }), null);
});
