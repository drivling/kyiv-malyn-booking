/**
 * Правила блоку «Коли»: що таке «зараз», який час лишається після зміни дня, як день називається над видачею.
 */
import { describe, it, expect } from 'vitest';
import { DAY_START, clockMins, dayHeading, isNowPick, shortDayLabel, timeForDay } from './dateTimePick';

/** Четвер, 10 грудня 2026, 21:40 за годинником пристрою */
const NOW = new Date(2026, 11, 10, 21, 40);
const TODAY = '10.12.26';
const TOMORROW = '11.12.26';

describe('clockMins', () => {
  it('reads HH:MM and rejects anything else', () => {
    expect(clockMins('00:00')).toBe(0);
    expect(clockMins('08:05')).toBe(485);
    expect(clockMins('23:59')).toBe(1439);
    expect(clockMins('')).toBeNull();
    expect(clockMins('24:00')).toBeNull();
    expect(clockMins('8')).toBeNull();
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
  it('today → tomorrow with a time nobody chose starts from the first trip of the day', () => {
    // увечері «завтра о 21:40» дало б той самий порожній список — саме на це скаржились
    expect(timeForDay(TOMORROW, { date: TODAY, time: '21:40' }, false, NOW)).toBe(DAY_START);
    expect(timeForDay(TOMORROW, { date: TODAY, time: '20:10' }, false, NOW)).toBe(DAY_START);
  });

  it('a time the person set (edited, or still ahead today) moves to the new day', () => {
    expect(timeForDay(TOMORROW, { date: TODAY, time: '08:00' }, true, NOW)).toBe('08:00');
    expect(timeForDay(TOMORROW, { date: TODAY, time: '23:15' }, false, NOW)).toBe('23:15');
  });

  it('between two other days the time stays', () => {
    expect(timeForDay('13.12.26', { date: TOMORROW, time: DAY_START }, false, NOW)).toBe(DAY_START);
    expect(timeForDay('13.12.26', { date: TOMORROW, time: '07:00' }, false, NOW)).toBe('07:00');
  });

  it('back to today: a past time becomes «now», a future one stays', () => {
    expect(timeForDay(TODAY, { date: TOMORROW, time: DAY_START }, false, NOW)).toBe('21:40');
    expect(timeForDay(TODAY, { date: TOMORROW, time: '08:00' }, true, NOW)).toBe('21:40');
    expect(timeForDay(TODAY, { date: TOMORROW, time: '23:15' }, true, NOW)).toBe('23:15');
  });

  it('a broken time never survives a day change', () => {
    expect(timeForDay(TOMORROW, { date: TODAY, time: '' }, true, NOW)).toBe(DAY_START);
    expect(timeForDay(TODAY, { date: TOMORROW, time: '' }, false, NOW)).toBe('21:40');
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
