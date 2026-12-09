import { describe, expect, it } from 'vitest';
import { DEFAULT_SESSION, checkRidesSetting } from '../../../../../backend/src/rides/config';
import { ALIGHT_HOLD_MAX_SEC, alightHoldHint, alightHoldSaved, alightHoldValue, alightNote, durationText, kyivClock, kyivStamp, legBindingText, parseTesters, ridePart, ridePasses, rideStatus, showPhone, testerPhone } from './ridesText';

const name = (id: string) => ({ st_a: 'Базар', st_b: 'Вокзал' })[id] ?? id;

describe('ridesText', () => {
  it('час — за Києвом', () => {
    expect(kyivStamp('2026-12-07T06:15:00.000Z')).toBe('07.12 08:15');
    expect(kyivClock('2026-12-07T06:15:00.000Z')).toBe('08:15');
    expect(kyivClock(Date.UTC(2026, 11, 7, 6, 15))).toBe('08:15');
    expect(kyivStamp(null)).toBe('—');
    expect(kyivClock(null)).toBe('—');
    expect(durationText('2026-12-07T06:15:00.000Z', '2026-12-07T06:27:20.000Z')).toBe('12 хв');
    expect(durationText('2026-12-07T06:15:00.000Z', null)).toBe('');
  });

  it('строк «Схоже, ви вийшли» з поля: ціле 0…900; що сказати після збереження', () => {
    expect(alightHoldValue(' 30 ')).toEqual({ sec: 30 });
    expect(alightHoldValue('0')).toEqual({ sec: 0 });
    expect(alightHoldValue('900')).toEqual({ sec: 900 });
    for (const bad of ['', '901', '-5', '12.5', 'пів хвилини']) expect(alightHoldValue(bad)).toEqual({ error: 'Строк — ціле число секунд від 0 до 900' });
    expect(alightHoldSaved(45)).toBe('Питання «Схоже, ви вийшли»: 45 с');
    expect(alightHoldSaved(0)).toBe('Без питання: вихід завершує поїздку одразу');
    // межі поля — ті самі, що приймає сервер
    expect(checkRidesSetting({ session: { alightHoldSec: ALIGHT_HOLD_MAX_SEC } })).toEqual([]);
    expect(checkRidesSetting({ session: { alightHoldSec: ALIGHT_HOLD_MAX_SEC + 1 } })).not.toEqual([]);
    expect(checkRidesSetting({ session: { alightHoldSec: 0 } })).toEqual([]);
    expect(alightHoldValue(String(DEFAULT_SESSION.alightHoldSec))).toEqual({ sec: 30 });
  });

  it('підказка під строком: перевірка з пакетом точок; типове значення — від сервера', () => {
    expect(alightHoldHint({ sendEverySec: 15 }, { alightHoldSec: 45 })).toBe(
      'Поїздка закінчується з першим пакетом точок після строку — телефон шле їх раз на 15 с, тож менший строк діє як ≈ 15 с; якщо вкладку закрили — до хвилини. Типово 45 с.',
    );
    expect(alightHoldHint(undefined, undefined)).toBe('Поїздка закінчується з першим пакетом точок після строку; якщо вкладку закрили — до хвилини.');
  });

  it('«схоже, вийшов» і відповідь «Ні, я ще їду» — у картці поїздки, за Києвом', () => {
    const name = (id: string) => (id === 'st_1' ? 'Перемоги' : id);
    expect(alightNote({ alighting: { stopId: 'st_1', at: '2026-12-09T06:19:00Z' }, stillRidingAt: null }, name)).toBe('схоже, вийшов на «Перемоги» о 08:19 — чекаємо відповіді чи строку');
    expect(alightNote({ alighting: null, stillRidingAt: '2026-12-09T06:17:30Z' }, name)).toBe('відповідав «Ні, я ще їду» о 08:17');
    expect(alightNote({}, name)).toBeNull();
  });

  it('стан поїздки: що триває, чим скінчилась і яким тоном', () => {
    expect(rideStatus({ status: 'active', phase: 'waiting', endReason: null })).toEqual({ tone: 'busy', label: 'чекає автобус' });
    expect(rideStatus({ status: 'active', phase: 'riding', endReason: null })).toEqual({ tone: 'busy', label: 'їде' });
    expect(rideStatus({ status: 'active', phase: 'riding', endReason: null, alighting: { stopId: 'st_1', at: '2026-12-09T06:19:00Z' } })).toEqual({ tone: 'busy', label: 'схоже, вийшов' });
    expect(rideStatus({ status: 'finalizing', phase: 'ended', endReason: 'alighted' })).toEqual({ tone: 'warn', label: 'завершується' });
    expect(rideStatus({ status: 'ended', phase: 'ended', endReason: 'alighted' })).toEqual({ tone: 'ok', label: 'вийшов' });
    expect(rideStatus({ status: 'ended', phase: 'ended', endReason: 'silent' })).toEqual({ tone: 'warn', label: 'телефон замовк' });
    expect(rideStatus({ status: 'ended', phase: 'ended', endReason: 'no_boarding' })).toEqual({ tone: 'off', label: 'не сів' });
    expect(rideStatus({ status: 'ended', phase: 'ended', endReason: null })).toEqual({ tone: 'off', label: 'завершено' });
  });

  it('«частина маршруту A → B» — від посадки до останньої зупинки; без руху її немає', () => {
    expect(ridePart({ fromStopId: 'st_a', toStopId: 'st_b' }, name)).toBe('Базар → Вокзал');
    expect(ridePart({ fromStopId: 'st_a', toStopId: 'st_x' }, name)).toBe('Базар → st_x');
    expect(ridePart({ fromStopId: 'st_a', toStopId: 'st_a' }, name)).toBeNull();
    expect(ridePart({ fromStopId: null, toStopId: 'st_b' }, name)).toBeNull();
  });

  it('привʼязка відрізка до рейсу розкладу', () => {
    expect(legBindingText({ binding: 'confident', tripId: 't-9-07', lateMin: 3.4 })).toBe('рейс t-9-07 · +3 хв');
    expect(legBindingText({ binding: 'confident', tripId: 't-9-07', lateMin: -2 })).toBe('рейс t-9-07 · −2 хв');
    expect(legBindingText({ binding: 'ambiguous', tripId: 't-9-07', lateMin: 0 })).toBe('рейс (непевно) t-9-07 · вчасно');
    expect(legBindingText({ binding: 'unscheduled', tripId: null, lateMin: null })).toBe('поза графіком');
    // менше пів хвилини — це «вчасно», а не «+0 хв» чи «−0 хв»
    expect(legBindingText({ binding: 'confident', tripId: 't-9-07', lateMin: 0.4 })).toBe('рейс t-9-07 · вчасно');
    expect(legBindingText({ binding: 'confident', tripId: 't-9-07', lateMin: -0.3 })).toBe('рейс t-9-07 · вчасно');
  });

  it('зупинки з підсумку розбору; чужий формат — порожньо', () => {
    const summary = {
      legs: [
        { passes: [{ stopId: 'st_a', arrivedAt: null, departedAt: 1000, boarding: true, counted: false, interpolated: false }, { stopId: 'st_b', arrivedAt: 5000, departedAt: 6000, boarding: false, counted: true, interpolated: true }] },
        { passes: [{ stopId: 'st_c', arrivedAt: 9000, departedAt: null, boarding: false, counted: false }, { nope: 1 }] },
      ],
    };
    expect(ridePasses(summary)).toEqual([
      { stopId: 'st_a', at: 1000, boarding: true, counted: false, interpolated: false },
      { stopId: 'st_b', at: 5000, boarding: false, counted: true, interpolated: true },
      { stopId: 'st_c', at: 9000, boarding: false, counted: false, interpolated: false },
    ]);
    expect(ridePasses(null)).toEqual([]);
    expect(ridePasses({ legs: 'x' })).toEqual([]);
  });

  it('тестові номери: будь-який запис → 380XXXXXXXXX, повтори й порожні рядки геть, не номери — окремо', () => {
    expect(testerPhone('093 123 45 67')).toBe('380931234567');
    expect(testerPhone('+38 (093) 123-45-67')).toBe('380931234567');
    expect(testerPhone('12345')).toBeNull();
    expect(parseTesters('093 123 45 67\n\n+380931234567, 0671112233\nабв; 123')).toEqual({ phones: ['380931234567', '380671112233'], bad: ['абв', '123'] });
    expect(showPhone('380931234567')).toBe('093 123 45 67');
    expect(showPhone('дивне')).toBe('дивне');
  });
});
