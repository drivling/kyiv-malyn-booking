/**
 * Слот акцій на табло: один рядок → форма з номером і згодою → номер іде на сервер з id браузера й зупинкою;
 * після цього слот більше не питає. Закрита пропозиція не показується, статичний HTML її не має. Подію `Lead` у Meta
 * шле сервер (з хешем номера) — браузер її не шле, лише передає серверу мітки пікселя з кук.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { enableMetaPixel, metaEvents, resetMetaPixel } from '@/test/metaPixelProbe';
import { BoardPromoSlot } from './BoardPromoSlot';
import { markPhoneLeft, shouldOfferPhone } from './boardPromo';

const CLIENT = 'aa11bb22-cc33-dd44-ee55-ff6677889900';

function mockPhone(status = 201, body: Record<string, unknown> = { ok: true }) {
  const bodies: unknown[] = [];
  server.use(
    http.post(`${TEST_API_URL}/people/phone`, async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json(body, { status });
    }),
  );
  return bodies;
}

const renderSlot = (city = 'Malyn') =>
  render(
    <MemoryRouter>
      <ul>
        <BoardPromoSlot stopId="st_0019" city={city} />
      </ul>
    </MemoryRouter>,
  );

describe('BoardPromoSlot', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('arrival-report-client', CLIENT);
    window.gtag = vi.fn();
  });
  afterEach(() => {
    delete (window as Window & { __MALIN_PRERENDER__?: boolean }).__MALIN_PRERENDER__;
    delete window.gtag;
  });

  it('номер дали деінде (сторінка подарунка, бронювання), поки слот на екрані, — слот ховається одразу', async () => {
    renderSlot();
    await screen.findByRole('complementary', { name: 'Акції й нові функції' });
    act(() => markPhoneLeft());
    expect(screen.queryByRole('complementary', { name: 'Акції й нові функції' })).not.toBeInTheDocument();
  });

  it('рядок із кнопкою → форма → номер на сервер з id браузера, зупинкою і згодою; далі слот не питає', async () => {
    const bodies = mockPhone();
    const { unmount } = renderSlot();
    const slot = await screen.findByRole('complementary', { name: 'Акції й нові функції' });
    expect(slot).toHaveTextContent('Акції й нові функції — дізнавайтесь першими');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(window.gtag).toHaveBeenCalledWith('event', 'transport_promo_slot', { action: 'shown', stop: 'st_0019' });

    await userEvent.click(screen.getByRole('button', { name: 'Залишити номер' }));
    const input = screen.getByRole('textbox', { name: /Ваш номер/ });
    expect(input).toHaveFocus();
    expect(screen.getByText(/ви погоджуєтесь отримувати від нас повідомлення про акції й нові функції/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /у політиці конфіденційності/ })).toHaveAttribute('href', '/about#privacy-policy');

    await userEvent.type(input, '067 955 19 52');
    await userEvent.click(screen.getByRole('button', { name: 'Залишити номер' }));
    expect(await screen.findByText('Дякуємо! Номер збережено.')).toBeInTheDocument();
    expect(bodies).toEqual([{ clientId: CLIENT, phone: '380679551952', stopId: 'st_0019', consent: true }]);
    expect(window.gtag).toHaveBeenCalledWith('event', 'transport_promo_slot', { action: 'sent', stop: 'st_0019' });
    expect(shouldOfferPhone()).toBe(false);

    // наступне відкриття табло — слота вже нема
    unmount();
    renderSlot();
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
  });

  it('подію Meta про залишений номер браузер не шле: вона йде з сервера, а в запит їдуть мітки пікселя з кук', async () => {
    enableMetaPixel();
    document.cookie = '_fbp=fb.1.1764750000000.1234567890';
    try {
      const bodies = mockPhone();
      renderSlot();
      await userEvent.click(await screen.findByRole('button', { name: 'Залишити номер' }));
      await userEvent.type(screen.getByRole('textbox', { name: /Ваш номер/ }), '0679551952');
      await userEvent.click(screen.getByRole('button', { name: 'Залишити номер' }));
      expect(await screen.findByText('Дякуємо! Номер збережено.')).toBeInTheDocument();
      expect(bodies).toEqual([{ clientId: CLIENT, phone: '380679551952', stopId: 'st_0019', fbp: 'fb.1.1764750000000.1234567890', consent: true }]);
      expect(metaEvents()).toEqual([]);
    } finally {
      document.cookie = '_fbp=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      resetMetaPixel();
    }
  });

  it('не той номер — підказка без запиту; помилка сервера — її текст, форма лишається', async () => {
    const bodies = mockPhone(429, { error: 'Забагато спроб. Спробуйте пізніше.' });
    renderSlot('Korosten');
    await userEvent.click(await screen.findByRole('button', { name: 'Залишити номер' }));
    await userEvent.type(screen.getByRole('textbox'), '12345');
    await userEvent.click(screen.getByRole('button', { name: 'Залишити номер' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Перевірте номер');
    expect(bodies).toEqual([]);

    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), '0679551952');
    await userEvent.click(screen.getByRole('button', { name: 'Залишити номер' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Забагато спроб');
    // інше місто йде в запит; номер не збережено — пропозиція лишається
    expect(bodies).toEqual([{ clientId: CLIENT, phone: '380679551952', stopId: 'st_0019', city: 'Korosten', consent: true }]);
    expect(screen.getByRole('textbox')).toHaveValue('0679551952');
    expect(shouldOfferPhone()).toBe(true);
  });

  it('«×» і «Не зараз» ховають пропозицію на 30 днів', async () => {
    renderSlot();
    await userEvent.click(await screen.findByRole('button', { name: 'Закрити пропозицію' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(shouldOfferPhone()).toBe(false);
    expect(window.gtag).toHaveBeenCalledWith('event', 'transport_promo_slot', { action: 'dismiss', stop: 'st_0019' });

    localStorage.removeItem('board-promo:v1');
    renderSlot();
    await userEvent.click(await screen.findByRole('button', { name: 'Залишити номер' }));
    await userEvent.click(screen.getByRole('button', { name: 'Не зараз' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(shouldOfferPhone()).toBe(false);
  });

  it('у статичному HTML (prerender) слота нема', async () => {
    (window as Window & { __MALIN_PRERENDER__?: boolean }).__MALIN_PRERENDER__ = true;
    const { container } = renderSlot();
    await Promise.resolve();
    expect(container.querySelector('.lt-board-promo')).toBeNull();
  });
});
