/**
 * Геометрія маршруту для «Маячка»: ланцюжки з координатами (`chainLinesForRoute`) і всі місця точки на лінії
 * (`projectAllOnChain`).
 */
import { describe, expect, it } from 'vitest';
import type { TransportRouteStopInput, TransportRouteVariantInput } from './local-transport';
import { chainLinesForRoute } from './transport-chains';
import { PROJECTION_GAP_M, buildChainLine, fromXY, projectAllOnChain, projectOnChain, toXY, type ChainLine, type XY } from './transport-gps-times';

const LAT0 = 50.77;
/** площина `toXY` не має початку біля міста: y — метри від екватора */
const Y0 = ((LAT0 * Math.PI) / 180) * 6_371_000;
/** точка за (x на схід, y на північ) у метрах від умовного початку на широті LAT0 */
const at = (x: number, y: number) => fromXY([x, y + Y0], LAT0);
const point = (id: string, x: number, y: number, technical = false) => ({ id, ...at(x, y), technical });
/** лінія з вершин у метрах */
const lineOf = (...xy: XY[]): ChainLine => buildChainLine(xy.map(([x, y], i) => point(`p${i}`, x, y)));
/** місця точки (x, y) на лінії: [s, off], округлені до метра */
const places = (line: ChainLine, x: number, y: number, maxOff?: number, gapM?: number) => {
  const p = at(x, y);
  return projectAllOnChain(line, p.lat, p.lng, maxOff, gapM).map((c) => [Math.round(c.s), Math.round(c.off)]);
};

describe('toXY / fromXY', () => {
  it('обернені одна до одної', () => {
    const p = at(1234.5, -678.9);
    const [x, y] = toXY(p.lat, p.lng, LAT0);
    expect(x).toBeCloseTo(1234.5, 3);
    expect(y - Y0).toBeCloseTo(-678.9, 3);
  });
});

describe('projectAllOnChain', () => {
  it('пряма вулиця: одне місце; далі за maxOff — жодного', () => {
    const street = lineOf([0, 0], [400, 0], [1000, 0]);
    expect(places(street, 250, 12)).toEqual([[250, 12]]);
    expect(places(street, 400, 12)).toEqual([[400, 12]]);
    expect(places(street, 250, 70)).toEqual([]);
    expect(places(street, 250, 70, 80)).toEqual([[250, 70]]);
    // за кінцем лінії — її край, поки точка ближче maxOff
    expect(places(street, 1030, 0)).toEqual([[1000, 30]]);
    expect(places(street, 1100, 0)).toEqual([]);
  });

  it('вулиця «туди й назад»: обидва проходи — окремі місця', () => {
    const outAndBack = lineOf([0, 0], [1000, 0], [0, 0]);
    expect(places(outAndBack, 400, 5)).toEqual([[400, 5], [1600, 5]]);
    // біля розвороту місця ближче одне до одного, ніж gapM, — лишається одне
    expect(places(outAndBack, 975, 5)).toEqual([[975, 5], [1025, 5]]);
    expect(places(outAndBack, 990, 5).length).toBe(1);
    expect(PROJECTION_GAP_M).toBe(40);
    expect(places(outAndBack, 990, 5, 60, 10).length).toBe(2);
  });

  it('projectOnChain біля розвороту бачить одне місце — тому для «лише вперед» потрібна ця функція', () => {
    const outAndBack = lineOf([0, 0], [1000, 0], [0, 0]);
    const p = at(960, 5);
    expect(projectOnChain(outAndBack, p.lat, p.lng).length).toBe(1);
    expect(projectAllOnChain(outAndBack, p.lat, p.lng).length).toBe(2);
  });

  it('поворот: два перегони дають одне місце — найближче', () => {
    const corner = lineOf([0, 0], [500, 0], [500, 500]);
    expect(places(corner, 492, 6)).toEqual([[492, 6]]);
    expect(places(corner, 505, 20)).toEqual([[520, 5]]);
    // у самій вершині — місце вершини, без двійника з сусіднього перегону
    expect(places(corner, 510, -10)).toEqual([[500, 14]]);
  });

  it('кишеня зупинки (9 м убік і назад): поруч із нею місце одне', () => {
    const spur = lineOf([0, 0], [300, 0], [300, 9], [300, 0], [600, 0]);
    expect(places(spur, 280, 4)).toEqual([[280, 4]]);
    expect(places(spur, 300, 6).length).toBe(1);
    expect(places(spur, 318, 4)).toEqual([[336, 4]]);
    // далі за gapM лінією кишеня — уже окреме, далеке місце: перпендикуляр до неї коротший за maxOff
    const before = places(spur, 250, 4);
    expect(before.length).toBe(2);
    expect(before[0]).toEqual([250, 4]);
    expect(before[1][1]).toBe(50);
  });

  it('паралельні вулиці одного маршруту: два місця, за зростанням відстані вздовж лінії', () => {
    const loop = lineOf([0, 0], [800, 0], [800, 30], [0, 30]);
    expect(places(loop, 300, 10)).toEqual([[300, 10], [1330, 20]]);
    expect(places(loop, 300, 25)).toEqual([[300, 25], [1330, 5]]);
  });

  it('порожня лінія — нічого', () => {
    expect(projectAllOnChain(buildChainLine([]), LAT0, 29.2)).toEqual([]);
  });
});

describe('chainLinesForRoute', () => {
  const stops = new Map(
    [point('A', 0, 0), point('B', 1000, 0), point('t1', 1250, 40), point('C', 1500, 0), point('D', 3000, 0), point('X', 1500, 600)].map((p) => [p.id, { lat: p.lat, lng: p.lng }])
  );
  const order = ['A', 'B', 't1', 'C', 'D'];
  const routeStops = order.map((stopId, i) => ({ routeId: '7', stopId, orderThere: i + 1, orderBack: order.length - i, mapOnly: stopId === 't1' })) as TransportRouteStopInput[];
  const variants = [{ id: '7-v1', directionId: '0', name: 'через x', stops: [{ stopId: 'D' }, { stopId: 'X', mapOnly: true }, { stopId: 'A' }] }] as TransportRouteVariantInput[];

  it('туди й назад із технічними точками, далі варіанти', () => {
    const chains = chainLinesForRoute(routeStops, variants, stops);
    expect(chains.map((c) => [c.key, c.direction, c.variantId, c.points.map((p) => p.id).join(' ')])).toEqual([
      ['there', 'there', null, 'A B t1 C D'],
      ['back', 'back', null, 'D C t1 B A'],
      ['7-v1', 'back', '7-v1', 'D X A'],
    ]);
    expect(chains[0].points.map((p) => p.technical)).toEqual([false, false, true, false, false]);
    expect(chains[2].points.map((p) => p.technical)).toEqual([false, true, false]);
    const line = buildChainLine(chains[0].points);
    expect(Math.round(line.at[line.at.length - 1])).toBe(1000 + 2 * Math.round(Math.hypot(250, 40)) + 1500);
  });

  it('без варіантів — лише основні ланцюжки', () => {
    expect(chainLinesForRoute(routeStops, null, stops).map((c) => c.key)).toEqual(['there', 'back']);
    expect(chainLinesForRoute(routeStops, [], stops).map((c) => c.key)).toEqual(['there', 'back']);
  });

  it('точка без координат пропускається; ланцюжок із однією точкою — теж', () => {
    const partial = new Map([...stops].filter(([id]) => id !== 'C' && id !== 'X'));
    const chains = chainLinesForRoute(routeStops, variants, partial);
    expect(chains.map((c) => c.points.map((p) => p.id).join(' '))).toEqual(['A B t1 D', 'D t1 B A', 'D A']);
    const single = new Map([...stops].filter(([id]) => id === 'A'));
    expect(chainLinesForRoute(routeStops, variants, single)).toEqual([]);
  });
});
