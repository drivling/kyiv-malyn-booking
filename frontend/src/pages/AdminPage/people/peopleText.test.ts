/** «Люди»: фільтр ↔ рядок запиту й адреса сторінки, позначки фільтрів, історія по добах, підписи подій і дрібниць */
import { describe, expect, it } from 'vitest';
import type { PeopleEventItem, PeoplePlace } from '@/types';
import {
  EMPTY_FILTER,
  agoLabel,
  detailText,
  filterChips,
  groupByKyivDay,
  hashedPhonesCount,
  isFilterEmpty,
  kindLabel,
  pageSearch,
  peopleCount,
  peopleQuery,
  personDevices,
  phoneText,
  placeLabel,
  placeOptions,
  readPageSearch,
  timelineItems,
  videoLabel,
} from './peopleText';

const ev = (id: number, occurredAt: string, kind = 'sticker_scan', extra: Partial<PeopleEventItem> = {}): PeopleEventItem => ({
  id,
  source: 'web',
  kind,
  occurredAt,
  cityCode: 'Malyn',
  placeType: 'stop',
  placeId: 'st_0015',
  placeName: null,
  detail: null,
  ...extra,
});

const PLACES: PeoplePlace[] = [
  { placeType: 'stop', placeId: 'st_0019', placeName: 'Залізничний вокзал', city: 'Malyn', people: 4 },
  { placeType: 'stop', placeId: 'st_1001', placeName: 'Залізничний вокзал', city: 'Korosten', people: 1 },
  { placeType: 'stop', placeId: 'st_0999', placeName: null, city: 'Malyn', people: 1 },
  { placeType: 'store', placeId: 'shablya', placeName: 'Шабля', city: 'Malyn', people: 2 },
];

describe('peopleText', () => {
  it('рядок запиту: лише заповнене, дні тижня по порядку, усі 7 днів — без фільтра', () => {
    expect(peopleQuery(EMPTY_FILTER)).toBe('');
    expect(isFilterEmpty(EMPTY_FILTER)).toBe(true);
    expect(peopleQuery({ ...EMPTY_FILTER, active: '30', hourFrom: '22', hourTo: '3', weekdays: [7, 6], firstKind: 'ad_shown', q: ' 0679 ' }, { sort: 'events', limit: 50 })).toBe(
      'active=30&hourFrom=22&hourTo=3&wd=6%2C7&firstKind=ad_shown&q=0679&sort=events&limit=50',
    );
    expect(peopleQuery({ ...EMPTY_FILTER, weekdays: [1, 2, 3, 4, 5, 6, 7] })).toBe('');
  });

  it('адреса сторінки: місто — misto (city зайнятий транспортними вкладками), типове сортування не пишеться, сміття не фільтрує', () => {
    const f = { ...EMPTY_FILTER, city: 'Korosten', place: 'st_1001', weekdays: [6, 7], phone: 'yes' as const };
    expect(pageSearch(f, { sort: 'last' })).toBe('wd=6%2C7&place=st_1001&phone=yes&misto=Korosten');
    expect(pageSearch(f, { sort: 'events', person: 7 })).toBe('wd=6%2C7&place=st_1001&phone=yes&misto=Korosten&sort=events&person=7');
    const back = readPageSearch(new URLSearchParams(pageSearch(f, { sort: 'events', person: 7 })));
    expect(back).toEqual({ filter: f, sort: 'events', person: 7 });
    // ?city= тут — не фільтр людей
    expect(readPageSearch(new URLSearchParams('city=Korosten')).filter).toEqual(EMPTY_FILTER);
    expect(readPageSearch(new URLSearchParams('active=5&hourFrom=24&wd=0,9&phone=maybe&sort=drop&person=x&firstFrom=2026-13'))).toEqual({ filter: EMPTY_FILTER, sort: 'last', person: null });
  });

  it('позначки вибраних фільтрів: людськими словами, місце — назвою, кожна знає, що скинути', () => {
    expect(filterChips(EMPTY_FILTER)).toEqual([]);
    // пошук, «Активні за» й «Номер» видно в рядку — позначок не мають
    expect(filterChips({ ...EMPTY_FILTER, q: 'Олена', active: '7', phone: 'yes' })).toEqual([]);
    const chips = filterChips(
      { ...EMPTY_FILTER, firstFrom: '2026-11-17', firstTo: '2026-11-30', hourFrom: '8', hourTo: '11', weekdays: [7, 6], firstKind: 'sticker_scan', kind: 'ad_completed', source: 'web', city: 'Malyn', place: 'st_0019', minEvents: '5', minDays: '2' },
      PLACES,
    );
    expect(chips.map((c) => c.label)).toEqual([
      'Перший візит: 17.11.26 – 30.11.26',
      'Година першого візиту: 08:00–11:59',
      'День першого візиту: Сб, Нд',
      'Прийшли вперше: Скан наклейки',
      'Була подія: Реклама: додивився',
      'Сервіс: Сайт транспорту',
      'Місто: Малин',
      'Місце: Залізничний вокзал',
      'Подій від 5',
      'Діб від 2',
    ]);
    expect(chips[0]!.clear).toEqual({ firstFrom: '', firstTo: '' });
    expect(chips[7]!.clear).toEqual({ place: '' });
    expect(filterChips({ ...EMPTY_FILTER, firstFrom: '2026-11-17', firstTo: '2026-11-17', hourTo: '9', place: 'ghost' })[0]!.label).toBe('Перший візит: 17.11.26');
    expect(filterChips({ ...EMPTY_FILTER, hourTo: '9', place: 'ghost' }).map((c) => c.label)).toEqual(['Година першого візиту: до 09:59', 'Місце: ghost']);
  });

  it('місця для фільтра: зупинки й заклади окремо, за назвою, інше місто — у дужках, з кількістю людей', () => {
    expect(placeOptions(PLACES)).toEqual([
      {
        group: 'Зупинки',
        options: [
          { value: 'st_0019', label: 'Залізничний вокзал — 4' },
          { value: 'st_1001', label: 'Залізничний вокзал (Коростень) — 1' },
          { value: 'st_0999', label: 'зупинка st_0999 — 1' },
        ],
      },
      { group: 'Заклади', options: [{ value: 'shablya', label: 'Шабля — 2' }] },
    ]);
    expect(placeOptions([])).toEqual([]);
  });

  it('історія по київських добах: 23:30 і 00:30 за Києвом — різні доби, найновіші першими', () => {
    const days = groupByKyivDay([ev(3, '2026-11-30T22:30:00Z'), ev(2, '2026-11-30T21:30:00Z'), ev(1, '2026-11-30T21:00:00Z')]);
    expect(days.map((d) => [d.key, d.events.map((e) => e.id)])).toEqual([
      ['2026-12-01', [3]],
      ['2026-11-30', [2, 1]],
    ]);
  });

  it('один показ реклами — один рядок із кроками за часом; сторінка «Доведе» й інші події — окремо', () => {
    const view = { placement: 'dovede', viewId: 'dcd79b1c-baf3-48c5-aa6f-0f64aeb2fb81', video: 'intro-357003dc', device: 'ios' };
    const items = timelineItems([
      ev(6, '2026-12-02T07:57:02Z', 'ad_page', { placeType: null, placeId: null, detail: { placement: 'dovede', viewId: '180e2a8d-4a25-4a1d-9204-14c2e9ca907a', access: 'admin', device: 'ios' } }),
      ev(5, '2026-12-02T07:57:01Z', 'ad_punched', { placeType: null, placeId: null, detail: { ...view, access: 'admin' } }),
      ev(4, '2026-12-02T07:56:59Z', 'ad_completed', { placeType: null, placeId: null, detail: view }),
      ev(3, '2026-12-02T07:56:02Z', 'ad_started', { placeType: null, placeId: null, detail: view }),
      ev(2, '2026-12-02T07:56:00Z', 'ad_shown', { placeType: null, placeId: null, detail: view }),
      ev(1, '2026-12-02T07:55:32Z', 'sticker_return', { placeId: 'st_0019', placeName: 'Залізничний вокзал', detail: { side: 's', via: 'direct', page: 'mizhgorodski' } }),
    ]);
    expect(items.map((i) => i.title)).toEqual(['Відкрив «Доведе»', 'Реклама: інтро «Доведе»', 'Повернувся з наклейки']);
    expect(items[1]).toMatchObject({
      at: '2026-12-02T07:56:00Z',
      meta: 'на сторінці «Доведе» · iPhone / iPad · доступ: адмін',
      steps: [
        { at: '2026-12-02T07:56:00Z', label: 'показ' },
        { at: '2026-12-02T07:56:02Z', label: 'почав дивитись' },
        { at: '2026-12-02T07:56:59Z', label: 'додивився' },
        { at: '2026-12-02T07:57:01Z', label: 'прокомпостував талон' },
      ],
    });
    expect(items[0]!.steps).toBeNull();
    expect(items[2]).toMatchObject({ placeName: 'Залізничний вокзал', meta: 'відкрив сайт сам · сторінка: міжміські · обидва боки' });
    // тизер перед табло зупинки тримає зупинку
    const sticker = timelineItems([ev(8, '2026-11-21T08:26:33Z', 'ad_started', { placeId: 'st_0019', detail: { placement: 'sticker', viewId: 'v2', video: 'welcome-1d8fc14e' } }), ev(7, '2026-11-21T08:26:32Z', 'ad_shown', { placeId: 'st_0019', detail: { placement: 'sticker', viewId: 'v2', video: 'welcome-1d8fc14e' } })]);
    expect(sticker).toHaveLength(1);
    expect(sticker[0]).toMatchObject({ title: 'Реклама: «Вітаємо в Малині»', placeId: 'st_0019', meta: 'перед табло зупинки' });
  });

  it('підписи: подія, місце, ролик, дрібниці словами (id показу не показуємо), номер', () => {
    expect(kindLabel('ad_completed')).toBe('Реклама: додивився');
    expect(kindLabel('new_kind')).toBe('new_kind');
    expect(placeLabel('stop', 'st_0015', null)).toBe('зупинка st_0015');
    expect(placeLabel('stop', 'st_0015', 'з-д "Прожектор"')).toBe('з-д "Прожектор"');
    expect(placeLabel('store', 'shablya', 'Шабля')).toBe('Шабля');
    expect(placeLabel(null, null, null)).toBe('—');
    expect(videoLabel('hint-8a1f20c3')).toBe('тизер «Доведе»');
    expect(videoLabel('welcome-korosten-11aa')).toBe('«Вітаємо в Коростені»');
    expect(videoLabel('thousand-22bb')).toBe('«Тисяча крапок»');
    expect(detailText({ side: 'a', device: 'ios', video: null, viewId: 'dcd79b1c' })).toBe('бік А · iPhone / iPad');
    expect(detailText({ device: 'android', access: 'guest', placement: 'sticker', video: 'hint-8a1f20c3' })).toBe('ролик тизер «Доведе» · перед табло зупинки · Android · доступ: гість із паролем');
    expect(detailText({ from: 'board', delayMin: 3, scheduledTime: '08:10', direction: 'there', routeId: '5', report: 'arrived' })).toBe('автобус приїхав · маршрут 5 · туди · за розкладом 08:10 · запізнення 3 хв · з табло зупинки');
    expect(detailText({ report: 'missed', delayMin: null })).toBe('автобуса не було');
    expect(detailText({ delayMin: 0 })).toBe('вчасно');
    // «Маячок»: поїздка — маршрут, зупинки, бали, чим скінчилась
    expect(detailText({ end: 'alighted', reward: 'credited', points: 2, stops: 6, route: '11/1' }, 'ride')).toBe('№ 11/1 · зупинок 6 · балів 2 · зараховано · вийшов');
    expect(detailText({ route: '9', stops: 1, points: 0, reward: 'short', end: 'user' }, 'ride')).toBe('№ 9 · зупинок 1 · замало зупинок для балу · завершив сам');
    expect(kindLabel('ride')).toBe('Поїздка з Маячком');
    expect(detailText({ delayMin: -2 })).toBe('раніше на 2 хв');
    expect(detailText({ table: 5, total_cents: 42500 })).toBe('стіл 5 · сума 425 грн');
    // номер із сайту: слот акцій на табло й бронювання маршрутки
    expect(kindLabel('phone_left')).toBe('Залишив номер на табло');
    expect(detailText({ consent: 'promo-2026-12', from: 'board' })).toBe('з табло зупинки · згода на акції й новини');
    expect(kindLabel('booking')).toBe('Забронював маршрутку');
    expect(detailText({ seats: 2, time: '08:00', date: '2026-12-05', trip: 'Kyiv-Malyn' })).toBe('рейс Kyiv → Malyn · на 05.12.26 · о 08:00 · місць 2');
    expect(detailText({ somethingNew: 'x' })).toBe('somethingNew x');
    expect(detailText(null)).toBe('');
    // номер, який гість набрав у меню стола, а офіціант привʼязав до картки (LiveShop, `guest_phone`)
    expect(kindLabel('guest_phone')).toBe('Залишив номер у меню закладу');
    expect(detailText({ table: 'Стіл 5' }, 'guest_phone')).toBe('стіл Стіл 5');
    // вітрина магазину LiveShop: відкриття магазину й перегляд товару (назва товару — «товар …»)
    expect(kindLabel('store_open')).toBe('Відкрив магазин');
    expect(kindLabel('product_open')).toBe('Відкрив товар у магазині');
    expect(detailText({ product: 'Плаття «Ромашка»' }, 'product_open')).toBe('товар Плаття «Ромашка»');
    expect(kindLabel('review')).toBe('Відгук закладу');
    expect(
      detailText(
        { score: 2, tags: ['Довго чекали'], comment: 'Чекали піцу 40 хвилин', dishes: ['Борщ 👍'], table: '5', from: 'bill' },
        'review',
      ),
    ).toBe('оцінка 2 з 5 · Довго чекали · «Чекали піцу 40 хвилин» · страви Борщ 👍 · стіл 5 · з рахунку');
    expect(detailText({ score: 5 }, 'review')).toBe('оцінка 5 з 5');
    expect(phoneText('380679551952')).toBe('+380 67 955 19 52');
  });

  it('пристрої людини без повторів, давність за київськими добами, число людей словами', () => {
    expect(personDevices([ev(1, '2026-12-01T10:00:00Z', 'ad_shown', { detail: { device: 'ios' } }), ev(2, '2026-12-01T10:00:00Z', 'ad_page', { detail: { device: 'ios' } }), ev(3, '2026-12-01T10:00:00Z', 'ad_page', { detail: { device: 'desktop' } }), ev(4, '2026-12-01T10:00:00Z')])).toEqual([
      'iPhone / iPad',
      'компʼютер',
    ]);
    const now = new Date('2026-12-02T22:30:00Z'); // 3 грудня 00:30 за Києвом
    expect(agoLabel('2026-12-02T22:10:00Z', now)).toBe('сьогодні');
    expect(agoLabel('2026-12-02T21:30:00Z', now)).toBe('вчора');
    expect(agoLabel('2026-11-28T10:00:00Z', now)).toBe('5 дн. тому');
    expect([1, 2, 5, 11, 21, 22, 112].map(peopleCount)).toEqual(['1 людина', '2 людини', '5 людей', '11 людей', '21 людина', '22 людини', '112 людей']);
    expect([1, 3, 12].map(hashedPhonesCount)).toEqual(['1 хешований номер', '3 хешовані номери', '12 хешованих номерів']);
  });
});

describe('сотий пасажир і номер пасажира транспорту', () => {
  it('подія «Сотий пасажир» словами, номер пасажира — з містом, коли треба', async () => {
    const { detailText, kindLabel, passengerNoText } = await import('./peopleText');
    expect(kindLabel('passenger_hundredth')).toBe('Сотий пасажир');
    expect(detailText({ passenger: 1300, team: '1100–2000', teamPlace: 3 }, 'passenger_hundredth')).toBe('пасажир № 1300 · команда вечірки 1100–2000 · 3-й з 10');
    expect(passengerNoText([{ city: 'Malyn', number: 1100 }])).toBe('№ 1100');
    expect(passengerNoText([{ city: 'Malyn', number: 1100 }], true)).toBe('№ 1100 Малин');
    expect(passengerNoText([{ city: 'Korosten', number: 40 }, { city: 'Malyn', number: 1100 }])).toBe('№ 40 Коростень · № 1100 Малин');
    expect(passengerNoText([])).toBe('');
  });
});
