import { describe, expect, it } from 'vitest';
import korostenStops from '../eval/korosten-stops.json';
import { saidPlaces } from '../korosten/korostenCity';
import { prepareHeard } from '../voice/heardFixes';
import { findDates, maskDates, nextDate } from './dates';
import { localIsSure } from './merge';
import { parseLocal } from './parseLocal';
import { buildStopPlaces } from './stopPlaces';

/** вівторок 29.12.2026, 16:00 */
const NOW = { date: '2026-12-29', mins: 16 * 60 };
const when = (q: string, now = NOW) => parseLocal(q, now).intent.when;
const day = (q: string, now = NOW) => when(q, now).day;

describe('дата словами', () => {
  it.each([
    ['з Києва до Малина 31 грудня', '2026-12-31'],
    ['на 31 грудня з Києва в Малин', '2026-12-31'],
    ['з Києва в Малин 31-го грудня', '2026-12-31'],
    ['з Києва в Малин 31грудня', '2026-12-31'],
    ['з Києва в Малин 31 груд.', '2026-12-31'],
    ['з Києва в Малин тридцять першого грудня', '2026-12-31'],
    ['з Києва в Малин у четвер 31 грудня', '2026-12-31'],
    ['маршрутка Малин Київ 31.12.2026', '2026-12-31'],
    ['з Києва в Малин 31 числа', '2026-12-31'],
    ['поїхати 31-го з Києва в Малин', '2026-12-31'],
    ['з Малина до Києва на перше січня', '2027-01-01'],
    ['з Малина до Києва 1-го січня 2027 року', '2027-01-01'],
    ['з Малина до Києва 6 або 7 січня', '2027-01-06'],
    ['из Киева в Малин 31 декабря', '2026-12-31'],
    ['тридцать первого декабря из Киева в Малин', '2026-12-31'],
    ['из Малина в Киев седьмого января', '2027-01-07'],
  ])('%s → %s', (q, iso) => {
    const p = parseLocal(q, NOW);
    expect(p.intent.when.day).toBe(iso);
    expect([p.dayGiven, p.dateMissed ?? false, localIsSure(p)]).toEqual([true, false, true]);
    expect([p.intent.from?.id, p.intent.to?.id].sort()).toEqual(['city.Kyiv', 'city.Malyn']);
  });

  it('перехід року: «1 січня» в грудні — наступний рік, у сам день — сьогодні', () => {
    expect(day('з Малина до Києва 1 січня')).toBe('2027-01-01');
    expect(day('з Малина до Києва 1 січня', { date: '2027-01-01', mins: 0 })).toBe('today');
    expect(day('з Малина до Києва 30 грудня')).toBe('tomorrow');
    expect(nextDate('2026-12-29', 2, 29)).toBeNull();
    expect(nextDate('2027-03-01', 2, 29)).toBe('2028-02-29');
  });

  it('число дати не стає годиною, будинком чи номером маршруту', () => {
    expect(when('з Малина до Києва на 5 січня')).toEqual({ day: '2027-01-05', kind: 'depart' });
    expect(when('з Коростеня до Малина 6 січня о 5 ранку')).toEqual({ day: '2027-01-06', time: '05:00', kind: 'depart' });
    const house = parseLocal('з Малина до Києва на Лісову 31 грудня', NOW).intent;
    expect([house.to?.detail, house.when.day]).toEqual(['Лісова', '2026-12-31']);
    const city = parseLocal('з Малина до Житомира на Польову 12 31 грудня', NOW).intent;
    expect([city.to?.detail, city.when.day]).toEqual(['Польова 12', '2026-12-31']);
    expect(saidPlaces('з ринку до Вигаданої 22 31 грудня').map((p) => p.raw)).toEqual(['ринку', 'Вигаданої 22']);
  });

  it('вулиця з назвою-датою лишається вулицею, поки до цього дня далеко', () => {
    expect(findDates('з вокзалу на 1 Травня', NOW.date)).toEqual([]);
    expect(findDates('з вокзалу на вул. 25 Жовтня 10', '2026-10-20')).toEqual([]);
    expect(findDates('до 9 травня з вокзалу', '2027-05-01')).toEqual([]);
    expect(findDates('з Малина до Києва на 9 травня', '2027-05-01')[0].iso).toBe('2027-05-09');
    const index = buildStopPlaces(korostenStops.stops);
    expect(parseLocal('з вокзалу до 1-го травня', NOW, index).dayGiven).toBe(false);
  });

  it('підсвічуємо дату разом із прийменником, позиції решти слів ті самі', () => {
    const q = 'з Малина до Києва на 1 січня';
    const span = parseLocal(q, NOW).spans.find((s) => s.kind === 'when')!;
    expect(q.slice(span.start, span.end)).toBe('на 1 січня');
    expect(maskDates(q)).toHaveLength(q.length);
  });

  it.each(['з Малина до Києва на Новий рік', 'з Малина до Києва у вихідні', 'з Малина до Києва через 3 дні', 'з Малина до Києва 31 листопада', 'з Малина до Києва 30.02'])(
    'не прочитали день — не вдаємо, що питали про сьогодні: %s',
    (q) => {
      const p = parseLocal(q, NOW);
      expect([p.dateMissed, localIsSure(p), p.intent.to?.detail ?? null]).toEqual([true, false, null]);
    },
  );

  it('звичайне питання без дати — як і було', () => {
    for (const q of ['з Малина до Києва', 'з Малина до Києва на Святошин', 'з лікарні на вокзал крім 5-го', 'з Малина до Києва завтра']) {
      expect(parseLocal(q, NOW).dateMissed).toBeUndefined();
    }
  });
});

describe('«19.05» — час чи дата', () => {
  const trip = (q: string) => when(`з Малина до Києва ${q}`);

  it.each([
    ['о 19.05', 'today', '19:05'],
    ['О 7.10', 'tomorrow', '07:10'],
    ['в 8.05', 'tomorrow', '08:05'],
    ['19.30', 'today', '19:30'],
    ['7.05 вечора', 'today', '19:05'],
    ['завтра 8.05', 'tomorrow', '08:05'],
    ['завтра на 9.05', 'tomorrow', '09:05'],
    ['у суботу 10.10', '2027-01-02', '10:10'],
    ['31 грудня, 10.05', '2026-12-31', '10:05'],
    ['31.12 о 10.05', '2026-12-31', '10:05'],
    ['31.12 10.05', '2026-12-31', '10:05'],
  ])('час: %s', (q, d, time) => {
    expect(trip(q)).toEqual({ day: d, time, kind: 'depart' });
  });

  it('з крапкою — та сама відповідь, що й з двокрапкою', () => {
    for (const q of ['о 19.05', 'завтра до 9.05', 'на Лісову 12 о 19.05', 'після 18.30']) {
      expect(trip(q)).toEqual(trip(q.replace('.', ':')));
    }
  });

  it.each([
    ['31.12', '2026-12-31'],
    ['на 31.12', '2026-12-31'],
    ['19.05', '2027-05-19'],
    ['на 9.05', '2027-05-09'],
    ['у суботу 2.01', '2027-01-02'],
    ['31.12 або 2.01', '2026-12-31'],
    ['31.12–2.01', '2026-12-31'],
    ['31 грудня або 2.01', '2026-12-31'],
  ])('дата: %s', (q, d) => {
    expect(trip(q)).toEqual({ day: d, kind: 'depart' });
  });
});

describe('дата голосом', () => {
  it.each([
    ['з Києва до Малина тридцять першого грудня о сьомій ранку', 'з Києва до Малина 31 грудня о 7:00 ранку'],
    ['двадцять шосте грудня з Малина', '26 грудня з Малина'],
    ['від лікарні до вокзалу крім другого маршруту першого січня', 'від лікарні до вокзалу крім 2 маршруту 1 січня'],
  ])('%s', (said, text) => {
    expect(prepareHeard(said)).toBe(text);
  });
});
