/**
 * Модалка бронювання маршрутки: для «Зубастика» (Київ ↔ Малин) заявка й далі йде в POST /bookings,
 * але до і після відправлення модалка явно каже, що онлайн-бронювання не працює — лише за телефоном.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw/server';
import { TEST_API_URL } from '@/test/msw/handlers';
import { enableMetaPixel, metaEvents, resetMetaPixel } from '@/test/metaPixelProbe';
import type { Schedule } from '@/types';
import { BusBookingModal } from './BusBookingModal';

const schedule = (route: string): Schedule =>
  ({
    id: 101,
    route,
    departureTime: '08:00',
    maxSeats: 14,
    supportPhone: '+380501112233',
    priceUah: 280,
    vehicleType: 'marshrutka',
    createdAt: '',
    updatedAt: '',
  }) as unknown as Schedule;

function renderModal(route: string) {
  const posted: unknown[] = [];
  server.use(
    http.post(`${TEST_API_URL}/bookings`, async ({ request }) => {
      const body = await request.json();
      posted.push(body);
      return HttpResponse.json({ id: 1, ...(body as object), createdAt: '' }, { status: 201 });
    })
  );
  render(
    <MemoryRouter>
      <BusBookingModal
        schedule={schedule(route)}
        date="2026-12-01"
        fromCity="Kyiv"
        toCity="Malyn"
        initialAvailability={{ scheduleId: 101, maxSeats: 14, bookedSeats: 0, availableSeats: 14, isAvailable: true }}
        onClose={vi.fn()}
      />
    </MemoryRouter>
  );
  return posted;
}

async function submit() {
  const user = userEvent.setup();
  const dialog = screen.getByRole('dialog');
  await user.clear(within(dialog).getByPlaceholderText('0501234567'));
  await user.type(within(dialog).getByPlaceholderText('0501234567'), '0501234567');
  await user.type(within(dialog).getByPlaceholderText('Іван Петренко'), 'Іван Петренко');
  await user.click(within(dialog).getByRole('button', { name: 'Забронювати' }));
  await screen.findByText('Заявку прийнято');
}

describe('BusBookingModal', () => {
  it('«Зубастик»: попередження до відправлення, заявка йде в базу, після — «місце ще не заброньоване»', async () => {
    const posted = renderModal('Kyiv-Malyn-Irpin');
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('Онлайн-бронювання поки не працює');
    expect(note).toHaveTextContent('лише за телефоном');
    expect(within(note).getByRole('link', { name: '093 192 00 08' })).toHaveAttribute('href', 'tel:+380931920008');

    await submit();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ scheduleId: 101, route: 'Kyiv-Malyn-Irpin', seats: 1 });
    // номер із форми привʼязується до цього браузера (база людей), і слот акцій на табло його вже не питає
    expect((posted[0] as { clientId?: string }).clientId).toBe(localStorage.getItem('arrival-report-client'));
    expect((posted[0] as { clientId?: string }).clientId).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(localStorage.getItem('board-promo:v1')).toBe('{"phone":"left"}');
    const after = screen.getByRole('note');
    expect(after).toHaveTextContent('Місце ще не заброньоване');
    expect(after).toHaveTextContent('Зателефонуйте, щоб забронювати місце');
    expect(screen.queryByText(/Для підтвердження зручно зателефонувати/)).not.toBeInTheDocument();
  });

  it('бронювання в рекламних кабінетах: Google Analytics — `booking_submit` (рейс і місця); подію Meta шле сервер, браузер лише передає йому мітки пікселя з кук', async () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    enableMetaPixel();
    document.cookie = '_fbp=fb.1.1764750000000.1234567890';
    document.cookie = '_fbc=fb.1.1764750000000.IwAR2abc_DEF-123';
    try {
      const posted = renderModal('Malyn-Zhytomyr-Potiivka');
      expect(gtag).not.toHaveBeenCalled();
      await submit();
      expect(gtag).toHaveBeenCalledWith('event', 'booking_submit', { route: 'Malyn-Zhytomyr-Potiivka', seats: 1 });
      // з браузера в Meta бронювання не йде: сервер шле його з хешем номера, і двічі воно не рахується
      expect(metaEvents()).toEqual([]);
      expect(posted[0]).toMatchObject({ fbp: 'fb.1.1764750000000.1234567890', fbc: 'fb.1.1764750000000.IwAR2abc_DEF-123' });
      expect(JSON.stringify(gtag.mock.calls)).not.toMatch(/0501234567|Петренко/);
    } finally {
      document.cookie = '_fbp=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      document.cookie = '_fbc=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      resetMetaPixel();
      Reflect.deleteProperty(window, 'gtag');
    }
  });

  it('інші напрямки — без попередження, як раніше', async () => {
    const posted = renderModal('Malyn-Zhytomyr-Potiivka');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await submit();
    expect(posted).toHaveLength(1);
    // кук пікселя нема — міток у запиті теж
    expect(posted[0]).not.toHaveProperty('fbp');
    expect(posted[0]).not.toHaveProperty('fbc');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByText(/Для підтвердження зручно зателефонувати/)).toBeInTheDocument();
  });
});
