/** «Люди»: фільтр → рядок запиту, історія по київських добах, підписи подій і дрібниць */
import { describe, expect, it } from 'vitest';
import type { PeopleEventItem } from '@/types';
import { EMPTY_FILTER, detailText, groupByKyivDay, isFilterEmpty, kindLabel, peopleQuery, phoneText, placeLabel } from './peopleText';

const ev = (id: number, occurredAt: string, kind = 'sticker_scan'): PeopleEventItem => ({
  id,
  source: 'web',
  kind,
  occurredAt,
  cityCode: 'Malyn',
  placeType: 'stop',
  placeId: 'st_0015',
  placeName: null,
  detail: null,
});

describe('peopleText', () => {
  it('рядок запиту: лише заповнене, дні тижня по порядку, усі 7 днів — без фільтра', () => {
    expect(peopleQuery(EMPTY_FILTER)).toBe('');
    expect(isFilterEmpty(EMPTY_FILTER)).toBe(true);
    expect(peopleQuery({ ...EMPTY_FILTER, active: '30', hourFrom: '22', hourTo: '3', weekdays: [7, 6], firstKind: 'ad_shown', q: ' 0679 ' }, { sort: 'events', limit: 50 })).toBe(
      'active=30&hourFrom=22&hourTo=3&wd=6%2C7&firstKind=ad_shown&q=0679&sort=events&limit=50',
    );
    expect(peopleQuery({ ...EMPTY_FILTER, weekdays: [1, 2, 3, 4, 5, 6, 7] })).toBe('');
  });

  it('історія по київських добах: 23:30 і 00:30 за Києвом — різні доби, найновіші першими', () => {
    const days = groupByKyivDay([ev(3, '2026-11-30T22:30:00Z'), ev(2, '2026-11-30T21:30:00Z'), ev(1, '2026-11-30T21:00:00Z')]);
    expect(days.map((d) => [d.key, d.events.map((e) => e.id)])).toEqual([
      ['2026-12-01', [3]],
      ['2026-11-30', [2, 1]],
    ]);
  });

  it('підписи: подія, місце, дрібниці, номер', () => {
    expect(kindLabel('ad_completed')).toBe('Реклама: досмотрів');
    expect(kindLabel('new_kind')).toBe('new_kind');
    expect(placeLabel('stop', 'st_0015', null)).toBe('зупинка st_0015');
    expect(placeLabel('store', 'shablya', 'Шабля')).toBe('Шабля');
    expect(placeLabel(null, null, null)).toBe('—');
    expect(detailText({ side: 'a', device: 'ios', video: null })).toBe('бік a · пристрій ios');
    expect(detailText(null)).toBe('');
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
});
