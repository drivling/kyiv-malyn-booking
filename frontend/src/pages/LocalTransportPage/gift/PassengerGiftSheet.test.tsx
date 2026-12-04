/**
 * Подарунок пасажирові № 1000: браузер питає сервер лише з номером зі списку й поки номер не дали; сторінка —
 * сума, номер, «давайте зустрінемось» (за замовчуванням так); номер іде на сервер зі згодою, після нього ні сторінка,
 * ні слот акцій більше не питають; «Спершу розклад» закриває одразу й каже серверу «відклав».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import type { PassengerGiftState } from '@/types';
import { shouldOfferPhone } from '../promo/boardPromo';
import PassengerGiftSheet from './PassengerGiftSheet';
import { GIFT_CLAIMED_KEY, askPassengerGift, shouldAskGift } from './passengerGift';

const CLIENT = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
const GIFT: PassengerGiftState = { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 };

function mockGift() {
  const calls: Array<{ path: string; body: unknown }> = [];
  for (const path of ['/transport/passenger-gift', '/transport/passenger-gift/later', '/transport/passenger-gift/phone']) {
    server.use(
      http.post(`${TEST_API_URL}${path}`, async ({ request }) => {
        calls.push({ path, body: await request.json() });
        if (path.endsWith('/phone')) return HttpResponse.json({ ok: true }, { status: 201 });
        if (path.endsWith('/later')) return HttpResponse.json({ ok: true });
        return HttpResponse.json({ gift: GIFT });
      }),
    );
  }
  return calls;
}

describe('подарунок пасажирові № 1000', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('arrival-report-client', CLIENT);
    window.gtag = vi.fn();
  });
  afterEach(() => {
    delete window.gtag;
  });

  it('питати сервер — лише з номером зі списку міста й поки номер не дали', async () => {
    expect(shouldAskGift(1000, 'Malyn')).toBe(true);
    expect(shouldAskGift(999, 'Malyn')).toBe(false);
    expect(shouldAskGift(null, 'Malyn')).toBe(false);
    expect(shouldAskGift(1000, 'Korosten')).toBe(true);
    expect(shouldAskGift(1000, 'Zhytomyr')).toBe(false);
    const calls = mockGift();
    expect(await askPassengerGift('Malyn')).toEqual(GIFT);
    expect(calls[0]).toEqual({ path: '/transport/passenger-gift', body: { clientId: CLIENT } });
    localStorage.setItem(GIFT_CLAIMED_KEY, 'claimed');
    expect(shouldAskGift(1000, 'Malyn')).toBe(false);
  });

  it('номер і зустріч → сервер зі згодою; «Готово» → до розкладу; слот акцій більше не питає', async () => {
    const calls = mockGift();
    const onClose = vi.fn();
    render(<PassengerGiftSheet gift={GIFT} city="Malyn" onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Тисячний пасажир — це ви!' });
    expect(dialog).toHaveTextContent('250 ₴');
    expect(dialog).toHaveTextContent('10 поїздок');

    await userEvent.click(screen.getByRole('button', { name: 'Отримати 250 ₴' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Перевірте номер');

    await userEvent.type(screen.getByRole('textbox', { name: 'Номер, який поповнити' }), '067 955 19 52');
    expect(screen.getByRole('checkbox', { name: /Давайте зустрінемось/ })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Отримати 250 ₴' }));

    await screen.findByRole('heading', { name: 'Готово!' });
    expect(calls[calls.length - 1]).toEqual({ path: '/transport/passenger-gift/phone', body: { clientId: CLIENT, phone: '380679551952', meet: true, consent: true } });
    expect(localStorage.getItem(GIFT_CLAIMED_KEY)).toBe('claimed');
    expect(shouldOfferPhone()).toBe(false);
    expect(window.gtag).toHaveBeenCalledWith('event', 'transport_gift', { action: 'sent', offer: 'first', meet: true });
    await userEvent.click(screen.getByRole('button', { name: 'До розкладу' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('«Спершу розклад» закриває одразу й каже серверу «відклав»; повторна пропозиція — «Не зараз»', async () => {
    const calls = mockGift();
    const onClose = vi.fn();
    const { unmount } = render(<PassengerGiftSheet gift={GIFT} city="Malyn" onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Спершу розклад' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(calls[calls.length - 1]).toEqual({ path: '/transport/passenger-gift/later', body: { clientId: CLIENT } }));
    unmount();

    render(<PassengerGiftSheet gift={{ ...GIFT, offer: 'again' }} city="Malyn" onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Ваш подарунок досі чекає' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Не зараз' })).toBeInTheDocument();
  });
});
