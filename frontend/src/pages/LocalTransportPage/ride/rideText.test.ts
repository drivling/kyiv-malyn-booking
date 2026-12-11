import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_REWARD } from '../../../../../backend/src/rides/config';
import { RIDE_CONSENT_VERSION } from './rideSession';
import {
  DEFAULT_RIDE_RULES,
  alightAskText,
  dailyUsedText,
  endNote,
  endTitle,
  failureText,
  gpsText,
  lineWindow,
  pointsCount,
  progressText,
  rewardLines,
  rulesText,
  stopsCount,
  summaryText,
} from './rideText';
import { inRideWindow, rideOtherSlotIndex } from './useRideEntry';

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

describe('«Схоже, ви вийшли» — строк словами', () => {
  const ask = (sec: number) => alightAskText({ at: '2026-12-09T06:19:00.000Z', until: new Date(Date.parse('2026-12-09T06:19:00.000Z') + sec * 1000).toISOString() });
  it('типові 30 с — «за пів хвилини»; коротший, довший і зіпсований строк', () => {
    expect(ask(30)).toBe('Якщо автобус просто повільно їде чи стоїть у заторі — натисніть «Ні, я ще їду». Інакше поїздка завершиться сама за пів хвилини.');
    expect(ask(10)).toMatch(/сама за 10 с\.$/);
    expect(ask(60)).toMatch(/сама за хвилину\.$/);
    expect(ask(120)).toMatch(/сама за 2 хв\.$/);
    expect(alightAskText({ at: 'x', until: 'y' })).toMatch(/сама невдовзі\.$/);
    // пакет із точкою виходу прийшов через хвилину: строк — від `since` (коли сервер побачив вихід), а не від точки
    expect(alightAskText({ at: '2026-12-09T06:19:00.000Z', since: '2026-12-09T06:20:00.000Z', until: '2026-12-09T06:20:30.000Z' })).toMatch(/сама за пів хвилини\.$/);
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

describe('rideOtherSlotIndex — де стоїть «Сідаєте в автобус?»', () => {
  const slot = (patch: Partial<Parameters<typeof rideOtherSlotIndex>[0]>) => rideOtherSlotIndex({ anyInWindow: false, count: 12, firstUpcoming: 0, after: 3, ...patch });
  it('кнопки «Я їду цим» ще нема на жодній картці — під найближчими рейсами, де слот акцій', () => {
    expect(slot({})).toBe(2);
    expect(slot({ count: 2 })).toBe(1);
    expect(slot({ count: 1 })).toBe(0);
  });
  it('кнопка вже є на картці — під усіма картками, як завжди', () => {
    expect(slot({ anyInWindow: true })).toBeNull();
  });
  it('«весь день»: рахуємо від найближчого рейсу, а не від ранкових', () => {
    expect(slot({ firstUpcoming: 7 })).toBe(9);
    expect(slot({ firstUpcoming: 11 })).toBe(11);
    // рейсів попереду вже нема — під картками
    expect(slot({ firstUpcoming: -1 })).toBeNull();
    expect(slot({ count: 0 })).toBeNull();
  });
});

describe('бали (фаза 4б)', () => {
  const reward = (patch: Record<string, unknown>) => ({ status: 'credited' as const, points: 1, balance: 3, payoutPoints: 10, payoutUah: 100, ...patch });
  const view = { stopsCounted: 4, minStops: 3 };

  it('версія згоди й типові правила — ті самі, що на сервері', () => {
    const session = fs.readFileSync(path.resolve(__dirname, '../../../../../backend/src/rides/session.ts'), 'utf8');
    expect(session).toContain(`export const RIDE_CONSENT_VERSION = '${RIDE_CONSENT_VERSION}';`);
    const { tiers, dailyLimit, payoutPoints, payoutUah } = DEFAULT_REWARD;
    expect(DEFAULT_RIDE_RULES).toEqual({ tiers, dailyLimit, payoutPoints, payoutUah });
  });

  it('бали узгоджуються зі словом', () => {
    expect([1, 2, 4, 5, 10, 11, 21, 22].map(pointsCount)).toEqual(['1 бал', '2 бали', '4 бали', '5 балів', '10 балів', '11 балів', '21 бал', '22 бали']);
  });

  it('правила одним абзацом: рівні, денний ліміт, поповнення', () => {
    expect(rulesText(DEFAULT_RIDE_RULES)).toBe('Від 3 зупинок — 1 бал, від 6 — 2. Зараховуємо до 2 поїздок на добу. 10 балів — поповнення мобільного на 100 ₴ на ваш номер.');
    expect(rulesText({ tiers: [{ minStops: 1, points: 2 }], dailyLimit: 1, payoutPoints: 21, payoutUah: 50 })).toBe(
      'Від 1 зупинки — 2 бали. Зараховуємо до 1 поїздки на добу. 21 бал — поповнення мобільного на 50 ₴ на ваш номер.',
    );
  });

  it('підсумок: +бали й баланс; поїздка, що створила виплату, — поповнення', () => {
    expect(rewardLines(reward({}), view)).toEqual({ head: '+1 бал', note: 'Дякуємо! Тепер у вас 3 бали з 10. За 10 балів поповнимо мобільний на 100 ₴.' });
    // 9 + 2 = 11: 10 пішли на поповнення, 1 лишився
    const due = { points: 10, uah: 100, status: 'due' as const };
    expect(rewardLines(reward({ points: 2, balance: 1, payout: due }), view)?.note).toBe('Набрали 10 балів — поповнимо мобільний на 100 ₴ на ваш номер, зазвичай протягом 14 робочих днів. Ще 1 бал лишилось на наступне.');
    expect(rewardLines(reward({ balance: 0, payout: due }), view)?.note).toMatch(/^Набрали 10 балів — поповнимо мобільний на 100 ₴ на ваш номер, зазвичай протягом 14 робочих днів\.$/);
    expect(rewardLines(reward({ balance: 0, payout: { ...due, status: 'paid' } }), view)?.note).toBe('Набрали 10 балів — мобільний уже поповнено на 100 ₴ на ваш номер.');
  });

  it('баланс сам по собі поповнення не обіцяє: від’ємний після анулювання, порогу досягнуто без виплати', () => {
    // анулювали бали, що вже пішли у виплату: −1 + 1 = 0 — це не «набрали 10»
    expect(rewardLines(reward({ balance: 0, payout: null }), view)).toEqual({ head: '+1 бал', note: 'Дякуємо! Тепер у вас 0 балів з 10. За 10 балів поповнимо мобільний на 100 ₴.' });
    expect(rewardLines(reward({ balance: -2, payout: null }), view)?.note).toMatch(/^Дякуємо! Тепер у вас 0 балів з 10\./);
    expect(rewardLines(reward({ status: 'daily', balance: -3 }), view)?.note).toMatch(/Балів у вас: 0 з 10\.$/);
    expect(rewardLines(reward({ balance: 11, payout: null }), view)?.note).toBe('Дякуємо! Тепер у вас 11 балів.');
  });

  it('підсумок без балів каже чому; поїздка без номера — що бали йдуть на номер', () => {
    expect(rewardLines(reward({ status: 'short', points: 0 }), { stopsCounted: 2, minStops: 3 })?.note).toBe('Дякуємо! Бали — від 3 зупинок, ця поїздка була коротшою.');
    expect(rewardLines(reward({ status: 'short', points: 0 }), { stopsCounted: 0, minStops: 3 })).toBeNull();
    expect(rewardLines(reward({ status: 'daily' }), view)?.note).toMatch(/^Дякуємо! Сьогодні вже зараховано найбільше поїздок/);
    expect(rewardLines(reward({ status: 'trip' }), view)?.note).toMatch(/Цей рейс уже провезли інші пасажири/);
    expect(rewardLines(reward({ status: 'budget' }), view)?.note).toMatch(/нові з 1-го числа/);
    expect(rewardLines(reward({ status: 'blocked' }), view)?.note).toBe('Бали за поїздки для цього номера призупинено.');
    for (const r of ['short', 'daily', 'trip', 'budget', 'blocked', 'void']) expect(rewardLines(reward({ status: r }), view)?.head ?? null).toBeNull();
    expect(rewardLines(null, view)?.note).toMatch(/цей браузер із ним не повʼязаний/);
    expect(rewardLines(null, { stopsCounted: 0, minStops: 3 })).toBeNull();
  });

  it('денний ліміт вичерпано — сказати до «Почати»', () => {
    expect(dailyUsedText(1, 2)).toBeNull();
    expect(dailyUsedText(2, 2)).toMatch(/^Сьогодні вже зараховано 2 поїздки — за нові балів до кінця доби не буде/);
    expect(failureText('consent')).toBe('Умови поїздок оновились. Оновіть сторінку й почніть ще раз.');
  });
});
