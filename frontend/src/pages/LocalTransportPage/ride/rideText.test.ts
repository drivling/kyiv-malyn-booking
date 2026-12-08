import { describe, expect, it } from 'vitest';
import { endNote, endTitle, failureText, gpsText, lineWindow, progressText, stopsCount, summaryText } from './rideText';
import { inRideWindow } from './useRideEntry';

const stops = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, name: id.toUpperCase() }));

describe('rideText', () => {
  it('число зупинок узгоджується зі словом', () => {
    expect([0, 1, 2, 4, 5, 11, 12, 21, 22, 25].map(stopsCount)).toEqual([
      '0 зупинок', '1 зупинка', '2 зупинки', '4 зупинки', '5 зупинок', '11 зупинок', '12 зупинок', '21 зупинка', '22 зупинки', '25 зупинок',
    ]);
  });

  it('рядок про зараховані зупинки: скільки лишилось до порога і що вже зараховано', () => {
    expect(progressText({ stopsCounted: 0, minStops: 3 })).toBe('0 зупинок з 3 · ще 3, і поїздку зараховано');
    expect(progressText({ stopsCounted: 2, minStops: 3 })).toBe('2 зупинки з 3 · ще одна, і поїздку зараховано');
    expect(progressText({ stopsCounted: 3, minStops: 3 })).toBe('Проїхали: 3 зупинки — поїздку зараховано');
    expect(progressText({ stopsCounted: 4, minStops: 0 })).toBe('Проїхали: 4 зупинки');
  });

  it('підсумок на корінці: без «ще одна, і…», поріг названо', () => {
    expect(summaryText({ stopsCounted: 2, minStops: 3 })).toBe('Проїхали: 2 зупинки · зараховуємо від 3');
    expect(summaryText({ stopsCounted: 0, minStops: 3 })).toBe('Проїхали: 0 зупинок · зараховуємо від 3');
    expect(summaryText({ stopsCounted: 3, minStops: 3 })).toBe('Проїхали: 3 зупинки — поїздку зараховано');
    expect(summaryText({ stopsCounted: 1, minStops: 0 })).toBe('Проїхали: 1 зупинка');
  });

  it('шматок лінії: остання пройдена, наступна і кілька попереду', () => {
    expect(lineWindow(stops, 'b', 'c').map((s) => `${s.id}:${s.state}`)).toEqual(['b:passed', 'c:next', 'd:ahead', 'e:ahead', 'f:ahead']);
    // щойно сіли: пройденої ще немає — від зупинки перед наступною
    expect(lineWindow(stops, null, 'b').map((s) => `${s.id}:${s.state}`)).toEqual(['a:passed', 'b:next', 'c:ahead', 'd:ahead', 'e:ahead']);
    // перед кінцевою попереду лише вона
    expect(lineWindow(stops, 'f', 'g').map((s) => s.id)).toEqual(['f', 'g']);
    // сервер не назвав наступної — вважаємо нею ту, що після пройденої
    expect(lineWindow(stops, 'c', null).map((s) => `${s.id}:${s.state}`).slice(0, 2)).toEqual(['c:passed', 'd:next']);
    expect(lineWindow(stops, 'zzz', null)).toEqual([]);
    expect(lineWindow([], 'a', 'b')).toEqual([]);
  });

  it('підсумок: заголовок і пояснення за причиною кінця', () => {
    const ended = (endReason: 'alighted' | 'silent' | 'user' | 'no_boarding') => ({ view: { endReason } as never, lost: false, cancelled: false });
    expect(endTitle(ended('alighted'))).toBe('Ви вийшли — поїздку завершено');
    expect(endNote(ended('alighted'))).toBeNull();
    expect(endTitle(ended('silent'))).toBe('Поїздку завершено');
    expect(endNote(ended('silent'))).toMatch(/перестав передавати місце/);
    expect(endTitle(ended('no_boarding'))).toBe('Посадки не побачили');
    expect(endTitle({ view: null, lost: true, cancelled: false })).toBe('Поїздку втрачено');
    expect(endTitle({ view: null, lost: false, cancelled: true })).toBe('Поїздку скасовано');
    expect(endNote({ view: null, lost: false, cancelled: true })).toBeNull();
  });

  it('стан GPS і відмови старту мають текст для кожного випадку', () => {
    expect(gpsText('ok')).toEqual({ text: 'GPS: сигнал є', tone: 'ok' });
    expect(gpsText('denied').tone).toBe('bad');
    expect(gpsText('asking').tone).toBe('warn');
    expect(failureText('access')).toMatch(/недоступні/);
    expect(failureText('network')).toMatch(/Немає звʼязку/);
    expect(failureText(null)).toBe('Не вдалося почати поїздку.');
  });
});

describe('inRideWindow — на яких картках кнопка «Я їду цим»', () => {
  const now = 8 * 60 + 25;
  it('рейс до 15 хв тому і до 10 хв наперед', () => {
    expect(inRideWindow(now, now)).toBe(true);
    expect(inRideWindow(now + 10, now)).toBe(true);
    expect(inRideWindow(now + 11, now)).toBe(false);
    expect(inRideWindow(now - 15, now)).toBe(true);
    expect(inRideWindow(now - 16, now)).toBe(false);
  });
  it('через північ', () => {
    expect(inRideWindow(5, 23 * 60 + 58)).toBe(true);
    expect(inRideWindow(23 * 60 + 50, 2)).toBe(true);
    expect(inRideWindow(60, 23 * 60)).toBe(false);
  });
});
