/**
 * «Доведе» · звірка розкладу «Київпастрансу» з Google (kyiv-check.ts, крок 8в-2): id контрольних точок і пари для звірки.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { KptData } from './kyiv-kpt';
import { KPT_POINT_RE, kptPoint, kptPointId, kyivCheckPairs } from './kyiv-check';
import { KYIV_KPT } from './kyiv-kpt-data';

const KPT: KptData = {
  version: '20261123',
  validFrom: '20261123',
  validTo: '20271123',
  dirs: [
    // 0 → 10 → 25 хв, рейси о 06:00 і 09:50 (біля 10:00)
    { id: '2_7/0/0', mode: 'TROLLEYBUS', no: '7', name: 'Оболонь - Деміївка', points: [['Оболонь', 50.5, 30.5], ['Центр', 50.45, 30.5], ['Деміївка', 50.4, 30.5]], wd: [360, 590], we: [], run: { '6': [0, 8, 20], '9': [0, 10, 25] } },
    // лише вихідні, дві точки
    { id: '3_9/1/0', mode: 'BUS', no: '9', name: 'Х - У', points: [['Х', 50.6, 30.7], ['У', 50.62, 30.7]], wd: [], we: [600], run: { '10': [0, 6] } },
    // короткий рейс і кінці ближче за 400 м — не беремо
    { id: '3_9/1/1', mode: 'BUS', no: '9', name: 'Х - У', points: [['Х', 50.6, 30.7], ['У', 50.62, 30.7]], wd: [600], we: [], run: { '10': [0, 6] } },
    { id: '3_5/0/0', mode: 'BUS', no: '5', name: 'Близько', points: [['А', 50.6, 30.7], ['Б', 50.601, 30.7]], wd: [600], we: [], run: { '10': [0, 2] } },
  ],
};

test('id контрольної точки: туди й назад, лише основний набір, сміття — null', () => {
  const id = kptPointId(KPT.dirs[0], 1);
  assert.equal(id, 'kpt-2_7-0-1');
  assert.ok(KPT_POINT_RE.test(id));
  assert.deepEqual(kptPoint(id, KPT), { name: 'Центр', lat: 50.45, lng: 30.5 });
  assert.equal(kptPoint('kpt-2_7-0-9', KPT), null);
  assert.equal(kptPoint('st_1001', KPT), null);
});

test('пари: перша → остання, перша → середня, середня → остання; хвилини й година за рейсом біля 10:00; вихідні — субота', () => {
  const pairs = kyivCheckPairs(KPT);
  assert.deepEqual(
    pairs.map((p) => [p.from, p.to, p.lines[0].routeNo, p.lines[0].ownMin, p.dayType, p.hour]),
    [
      ['kpt-2_7-0-0', 'kpt-2_7-0-2', '7', 25, 'weekday', 9],
      ['kpt-2_7-0-0', 'kpt-2_7-0-1', '7', 10, 'weekday', 9],
      ['kpt-2_7-0-1', 'kpt-2_7-0-2', '7', 15, 'weekday', 10],
      ['kpt-3_9-1-0', 'kpt-3_9-1-1', '9', 6, 'saturday', 10],
    ],
  );
  assert.deepEqual([pairs[0].fromName, pairs[0].toName], ['Оболонь', 'Деміївка']);
});

test('справжній архів: сотні пар, кожен кінець — точка, що читається назад', () => {
  const pairs = kyivCheckPairs();
  assert.ok(pairs.length > 300, String(pairs.length));
  for (const p of pairs.slice(0, 200)) {
    assert.ok(kptPoint(p.from) && kptPoint(p.to), `${p.from} → ${p.to}`);
    assert.ok(p.lines[0].ownMin >= 1);
  }
  // кожен основний напрямок з ≥ 2 точками дає хоча б одну пару, але не більше трьох
  const dirs = KYIV_KPT.dirs.filter((d) => d.id.endsWith('/0')).length;
  assert.ok(pairs.length <= dirs * 3);
});
