/**
 * Правила блоку «Коли»: що таке «зараз», який час лишається після зміни дня, як день називається над видачею.
 */
import { describe, it, expect } from 'vitest';
import { DAY_START, clockMins, dayHeading, isNowPick, normalizeClock, shortDayLabel, timeForDay } from './dateTimePick';
import { isoToDateUrl, nowClock, todayDateUrl, tomorrowDateUrl } from './dateUrl';
import { kyivWallClock } from './kyivTime';

/** Четвер, 10 грудня 2026, 21:40 — настінний час (поля Date), як його дає kyivWallClock */
const NOW = new Date(2026, 11, 10, 21, 40);
const TODAY = '10.12.26';
const TOMORROW = '11.12.26';

describe('clockMins / normalizeClock', () => {
  it('reads a time of day and rejects anything else', () => {
    expect(clockMins('00:00')).toBe(0);
    expect(clockMins('08:05')).toBe(485);
    expect(clockMins('23:59')).toBe(1439);
    expect(clockMins('')).toBeNull();
    expect(clockMins('24:00')).toBeNull();
    expect(clockMins('8')).toBeNull();
    // хвилин 99 не буває, хоч у сумі це й менше доби
    expect(clockMins('10:99')).toBeNull();
  });

  it('a time from a link without the leading zero becomes the form of the time field', () => {
    expect(clockMins('9:30')).toBe(570);
    expect(normalizeClock('9:30')).toBe('09:30');
    expect(normalizeClock('21:40')).toBe('21:40');
    expect(normalizeClock('10:99')).toBe('');
    expect(normalizeClock('')).toBe('');
  });
});

describe('Kyiv clock', () => {
  it('«today» and «now» follow Kyiv, wherever the phone is', () => {
    // 22:30 UTC 10 грудня = 00:30 11 грудня в Києві (взимку UTC+2)
    const wall = kyivWallClock(new Date('2026-12-10T22:30:00Z'));
    expect(todayDateUrl(wall)).toBe('11.12.26');
    expect(tomorrowDateUrl(wall)).toBe('12.12.26');
    expect(nowClock(wall)).toBe('00:30');
    // улітку UTC+3
    expect(nowClock(kyivWallClock(new Date('2026-07-01T09:05:00Z')))).toBe('12:05');
  });

  it('the date field: only years the URL can carry (typing a year passes through 0002, 0020…)', () => {
    expect(isoToDateUrl('2026-12-13')).toBe('13.12.26');
    expect(isoToDateUrl('0002-12-13')).toBe('');
    expect(isoToDateUrl('0202-12-13')).toBe('');
    expect(isoToDateUrl('2100-01-01')).toBe('');
  });
});

describe('isNowPick', () => {
  it('today within a few minutes behind the clock is «now»; a chosen time or another day is not', () => {
    expect(isNowPick(TODAY, '21:40', NOW)).toBe(true);
    expect(isNowPick(TODAY, '21:36', NOW)).toBe(true);
    expect(isNowPick(TODAY, '21:30', NOW)).toBe(false);
    expect(isNowPick(TODAY, '21:45', NOW)).toBe(false);
    expect(isNowPick(TOMORROW, '21:40', NOW)).toBe(false);
    expect(isNowPick(TODAY, '', NOW)).toBe(false);
  });
});

describe('timeForDay', () => {
  it('another day always starts from its first trip: picking a day is not picking a time', () => {
    // увечері «завтра о 21:40» дало б той самий порожній список — саме на це скаржились
    expect(timeForDay(TOMORROW, { date: TODAY, time: '21:40' }, NOW)).toBe(DAY_START);
    // і час, виставлений руками, і майбутній — так само: на завтра час вибирають після дня
    expect(timeForDay(TOMORROW, { date: TODAY, time: '08:00' }, NOW)).toBe(DAY_START);
    expect(timeForDay(TOMORROW, { date: TODAY, time: '23:15' }, NOW)).toBe(DAY_START);
    expect(timeForDay('13.12.26', { date: TOMORROW, time: '07:00' }, NOW)).toBe(DAY_START);
  });

  it('a tab left from yesterday: «Завтра» does not carry yesterday\'s time over', () => {
    expect(timeForDay(TOMORROW, { date: '09.12.26', time: '21:40' }, NOW)).toBe(DAY_START);
    expect(timeForDay(TODAY, { date: '09.12.26', time: '23:50' }, NOW)).toBe('21:40');
  });

  it('back to today is «now»', () => {
    expect(timeForDay(TODAY, { date: TOMORROW, time: DAY_START }, NOW)).toBe('21:40');
    expect(timeForDay(TODAY, { date: TOMORROW, time: '23:15' }, NOW)).toBe('21:40');
  });

  it('the same day again keeps the time; today a past time becomes «now»', () => {
    expect(timeForDay(TOMORROW, { date: TOMORROW, time: '07:00' }, NOW)).toBe('07:00');
    expect(timeForDay(TOMORROW, { date: TOMORROW, time: '9:30' }, NOW)).toBe('09:30');
    expect(timeForDay(TODAY, { date: TODAY, time: '23:15' }, NOW)).toBe('23:15');
    expect(timeForDay(TODAY, { date: TODAY, time: '08:00' }, NOW)).toBe('21:40');
  });

  it('a broken time never survives', () => {
    expect(timeForDay(TOMORROW, { date: TOMORROW, time: '' }, NOW)).toBe(DAY_START);
    expect(timeForDay(TODAY, { date: TODAY, time: '10:99' }, NOW)).toBe('21:40');
  });
});

describe('day names', () => {
  it('today and tomorrow are named, with the weekday and date beside', () => {
    expect(dayHeading(TODAY, NOW)).toEqual({ lead: 'Сьогодні', rest: 'четвер, 10 грудня', tag: 'сьогодні' });
    expect(dayHeading(TOMORROW, NOW)).toEqual({ lead: 'Завтра', rest: 'пʼятниця, 11 грудня', tag: 'завтра' });
  });

  it('another date is its weekday and date; the card tag and the segment label are short', () => {
    expect(dayHeading('13.12.26', NOW)).toEqual({ lead: 'Неділя, 13 грудня', rest: '', tag: 'нд, 13 груд.' });
    expect(shortDayLabel('13.12.26')).toBe('нд 13.12');
    expect(shortDayLabel('')).toBe('');
    expect(dayHeading('', NOW)).toEqual({ lead: '', rest: '', tag: '' });
  });
});
