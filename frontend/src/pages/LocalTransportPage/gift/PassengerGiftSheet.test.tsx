/**
 * Подарунок пасажирові № 1000: браузер питає сервер лише з номером зі списку й поки номер не дали; сторінка —
 * сума, номер, «давайте зустрінемось» (за замовчуванням так); номер іде на сервер зі згодою, після нього ні сторінка,
 * ні слот акцій більше не питають; «Спершу розклад» закриває одразу й каже серверу «відклав». Сторінка сама каже
 * серверу, що зʼявилась (показ рахується звідти), бере фокус на заголовок і повертає його після закриття; сервер не
 * відповів на запитання — це не «подарунка нема»; ролик не додивився — спершу ролик.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { enableMetaPixel, metaEvents, resetMetaPixel } from '@/test/metaPixelProbe';
import type { PassengerGiftState } from '@/types';
import { shouldOfferPhone } from '../promo/boardPromo';
import PassengerGiftSheet from './PassengerGiftSheet';
import { MemoryRouter } from 'react-router-dom';
import { SiteGiftOffer } from './SiteGiftOffer';
import { AD_SEEN_KEYS } from '@/ads/stickerAd';
import { PASSPORT_KEY } from '../stickerPassport';
import { GIFT_CLAIMED_KEY, askPassengerGift, giftIntroFor, shouldAskGift, siteGiftPath } from './passengerGift';

const CLIENT = 'aa11bb22-cc33-dd44-ee55-ff6677889900';
const GIFT: PassengerGiftState = { number: 1000, offer: 'first', claimed: false, uah: 250, rides: 10 };

function mockGift() {
  const calls: Array<{ path: string; body: unknown }> = [];
  for (const path of ['/transport/passenger-gift', '/transport/passenger-gift/shown', '/transport/passenger-gift/later', '/transport/passenger-gift/phone']) {
    server.use(
      http.post(`${TEST_API_URL}${path}`, async ({ request }) => {
        calls.push({ path, body: await request.json() });
        if (path.endsWith('/phone')) return HttpResponse.json({ ok: true }, { status: 201 });
        if (path.endsWith('/later') || path.endsWith('/shown')) return HttpResponse.json({ ok: true });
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
    resetMetaPixel();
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

  it('сервер не відповів — undefined (спитати ще раз), а не «подарунка нема»', async () => {
    server.use(http.post(`${TEST_API_URL}/transport/passenger-gift`, () => HttpResponse.json({ error: 'Failed' }, { status: 500 })));
    expect(await askPassengerGift('Malyn')).toBeUndefined();
    server.use(http.post(`${TEST_API_URL}/transport/passenger-gift`, () => HttpResponse.json({ gift: null })));
    expect(await askPassengerGift('Malyn')).toBeNull();
  });

  it('ролик «Тисяча крапок» перед подарунком: тисячному, що його не додивився, — так; після ролика чи номера — ні', () => {
    const passport = (number: number | null) =>
      localStorage.setItem(PASSPORT_KEY, JSON.stringify({ v: 1, number, first: { stopId: 'st_0019', side: 'a', at: 1 }, stops: [], scans: 1, lastAt: 1 }));
    expect(giftIntroFor('Malyn')).toBeNull();
    passport(999);
    expect(giftIntroFor('Malyn')).toBeNull();
    passport(1000);
    expect(giftIntroFor('Malyn')).toEqual({ stopId: 'st_0019', video: 'thousand' });
    expect(giftIntroFor('Korosten')).toEqual({ stopId: 'st_0019', video: 'thousand' });
    expect(giftIntroFor('Zhytomyr')).toBeNull();
    localStorage.setItem(AD_SEEN_KEYS.thousand, '2026-12-04T10:00:00.000Z');
    expect(giftIntroFor('Malyn')).toBeNull();
    localStorage.removeItem(AD_SEEN_KEYS.thousand);
    localStorage.setItem(GIFT_CLAIMED_KEY, 'claimed');
    expect(giftIntroFor('Malyn')).toBeNull();
  });

  it('сторінка зʼявилась — каже серверу (показ рахується звідси), фокус на заголовку, після закриття — назад', async () => {
    const calls = mockGift();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    try {
      const { unmount } = render(<PassengerGiftSheet gift={GIFT} city="Malyn" onClose={vi.fn()} />);
      await waitFor(() => expect(calls).toEqual([{ path: '/transport/passenger-gift/shown', body: { clientId: CLIENT, watched: false } }]));
      expect(screen.getByRole('heading', { name: 'Тисячний пасажир — це ви!' })).toHaveFocus();
      unmount();
      expect(opener).toHaveFocus();

      localStorage.setItem(AD_SEEN_KEYS.thousand, '2026-12-04T10:00:00.000Z');
      render(<PassengerGiftSheet gift={GIFT} city="Malyn" onClose={vi.fn()} />);
      await waitFor(() => expect(calls[calls.length - 1]).toEqual({ path: '/transport/passenger-gift/shown', body: { clientId: CLIENT, watched: true } }));
    } finally {
      opener.remove();
    }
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

  it('у Meta з браузера — показ і «відклав»; «дав номер» шле сервер із хешем номера, браузер дає йому мітки пікселя', async () => {
    const calls = mockGift();
    document.cookie = '_fbp=fb.1.1764750000000.1234567890; path=/';
    enableMetaPixel();
    window.history.replaceState(null, '', '/transport/stop/st_0019');
    try {
      const first = render(<PassengerGiftSheet gift={GIFT} city="Malyn" onClose={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: 'Спершу розклад' }));
      first.unmount();

      render(<PassengerGiftSheet gift={{ ...GIFT, offer: 'again' }} city="Malyn" onClose={vi.fn()} />);
      // текст під полем номера погоджено з юристами — саме такий
      expect(screen.getByText(/Номер потрібен лише для подарунка/)).toHaveTextContent(
        'Номер потрібен лише для подарунка: поповнимо рахунок, а якщо погодитесь на зустріч — зателефонуємо.',
      );
      await userEvent.type(screen.getByRole('textbox', { name: 'Номер, який поповнити' }), '067 955 19 52');
      await userEvent.click(screen.getByRole('checkbox', { name: /Давайте зустрінемось/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Отримати 250 ₴' }));
      await screen.findByRole('heading', { name: 'Готово!' });

      expect(metaEvents()).toEqual([
        ['trackCustom', 'GiftOffer', { offer: 'first' }],
        ['trackCustom', 'GiftLater', { offer: 'first' }],
        ['trackCustom', 'GiftOffer', { offer: 'again' }],
      ]);
      expect(calls[calls.length - 1]).toEqual({
        path: '/transport/passenger-gift/phone',
        body: { clientId: CLIENT, phone: '380679551952', meet: false, consent: true, fbp: 'fb.1.1764750000000.1234567890' },
      });
    } finally {
      document.cookie = '_fbp=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      window.history.replaceState(null, '', '/');
    }
  });

  it('просто відкрив сайт (не табло) — одразу сторінка подарунка; сервер дізнається, що це сайт; на табло й в адмінці сайт не питає', async () => {
    expect(siteGiftPath('/')).toBe(true);
    expect(siteGiftPath('/transport')).toBe(true);
    expect(siteGiftPath('/mizhgorodski')).toBe(true);
    expect(siteGiftPath('/transport/stop/st_0019')).toBe(false);
    expect(siteGiftPath('/transport/stop')).toBe(false);
    expect(siteGiftPath('/admin/wall')).toBe(false);
    expect(siteGiftPath('/dovede')).toBe(false);

    const calls = mockGift();
    localStorage.setItem(PASSPORT_KEY, JSON.stringify({ v: 1, number: 1000, first: { stopId: 'st_0019', side: 'a', at: 1 }, stops: [], scans: 1, lastAt: 1 }));
    const board = render(
      <MemoryRouter initialEntries={['/transport/stop/st_0019']}>
        <SiteGiftOffer />
      </MemoryRouter>,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(calls).toEqual([]);
    board.unmount();

    render(
      <MemoryRouter initialEntries={['/']}>
        <SiteGiftOffer />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('dialog', { name: 'Тисячний пасажир — це ви!' })).toBeInTheDocument();
    expect(calls[0]).toEqual({ path: '/transport/passenger-gift', body: { clientId: CLIENT, where: 'site' } });
    await waitFor(() => expect(calls[1]).toEqual({ path: '/transport/passenger-gift/shown', body: { clientId: CLIENT, watched: false, where: 'site' } }));
    await userEvent.click(screen.getByRole('button', { name: 'Спершу розклад' }));
    await waitFor(() => expect(calls[calls.length - 1]).toEqual({ path: '/transport/passenger-gift/later', body: { clientId: CLIENT, where: 'site' } }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
