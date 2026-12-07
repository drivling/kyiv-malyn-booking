/** Слот акцій на табло: коли пропонувати лишити номер і як читається номер */
import { beforeEach, describe, expect, it } from 'vitest';
import { ASK_AGAIN_DAYS, dismissPhoneOffer, hasLeftPhone, markPhoneLeft, shouldOfferPhone, uaMobile } from './boardPromo';

describe('boardPromo', () => {
  beforeEach(() => localStorage.clear());

  it('пропонуємо, доки номер не лишили; закрита пропозиція повертається за 30 днів', () => {
    const now = Date.parse('2026-12-02T10:00:00Z');
    expect(shouldOfferPhone(now)).toBe(true);
    dismissPhoneOffer(now);
    expect(shouldOfferPhone(now + 86400_000)).toBe(false);
    expect(shouldOfferPhone(now + ASK_AGAIN_DAYS * 86400_000)).toBe(true);
    // закрита пропозиція — ще не «лишив номер» (за цим «Маячок» вирішує, чи питати сервер про доступ)
    expect(hasLeftPhone()).toBe(false);
    markPhoneLeft();
    expect(hasLeftPhone()).toBe(true);
    expect(shouldOfferPhone(now + 365 * 86400_000)).toBe(false);
    // сам номер у браузері не зберігається
    expect(localStorage.getItem('board-promo:v1')).toBe('{"phone":"left"}');
  });

  it('зіпсований запис у localStorage — як порожній', () => {
    localStorage.setItem('board-promo:v1', '{oops');
    expect(shouldOfferPhone()).toBe(true);
  });

  it('український мобільний у будь-якому звичному записі; інше — null', () => {
    expect(uaMobile('067 955 19 52')).toBe('380679551952');
    expect(uaMobile('+38 (067) 955-19-52')).toBe('380679551952');
    expect(uaMobile('380679551952')).toBe('380679551952');
    expect(uaMobile('679551952')).toBe('380679551952');
    expect(uaMobile('80679551952')).toBe('380679551952');
    expect(uaMobile('+48 600 100 200')).toBeNull();
    expect(uaMobile('12345')).toBeNull();
    expect(uaMobile('')).toBeNull();
  });
});
