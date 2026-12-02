import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import {
  BOOKING_MESSAGES_DEFAULT,
  BOOKING_MESSAGES_KEY,
  bookingMessageCallback,
  CUSTOM_TEXT_PROMPT_HEAD,
  customTextBookingId,
  deliverClientMessage,
  describeDelivery,
  getBookingMessageTemplates,
  parseBookingMessageCallback,
  parseBookingMessageTemplates,
  renderBookingMessage,
  type ClientMessageDeps,
} from './booking-client-message';
import { createApp } from './create-app';
import { listenLocal } from './http-test-server';
import { adminAuthToken } from './middleware/require-admin';

const FIELDS = {
  id: 301,
  name: 'Коваль Олена',
  route: 'Малин → Київ (через Ірпінь)',
  date: '01.12.2026',
  time: '08:30',
  seats: 1,
  supportPhone: '093 192 00 08',
};

describe('шаблони', () => {
  it('типові проходять власну перевірку й заповнюють усі підстановки', () => {
    expect(parseBookingMessageTemplates(BOOKING_MESSAGES_DEFAULT)).toEqual(BOOKING_MESSAGES_DEFAULT);
    for (const t of BOOKING_MESSAGES_DEFAULT) expect(renderBookingMessage(t.text, FIELDS)).not.toMatch(/[{}]/);
  });

  it('підставляє поля броні', () => {
    expect(renderBookingMessage('{клієнт}: {маршрут} {дата} о {час}, місць {місць}, {бронь}, тел {телефон}', FIELDS)).toBe(
      'Коваль Олена: Малин → Київ (через Ірпінь) 01.12.2026 о 08:30, місць 1, #301, тел 093 192 00 08',
    );
  });

  it('незнайома підстановка — зрозуміла помилка', () => {
    expect(() => parseBookingMessageTemplates([{ title: 'A', text: 'Привіт {name}' }])).toThrow(/невідома підстановка \{name\}/);
  });

  it('видає id тим, у кого його нема або він повторюється', () => {
    const out = parseBookingMessageTemplates([
      { id: 'ok', title: 'A', text: 'a' },
      { id: 'ok', title: 'B', text: 'b' },
      { title: 'C', text: 'c' },
    ]);
    expect(out.map((t) => t.id)).toEqual(['ok', 't1', 't2']);
  });

  it('межі: порожньо, задовга назва, забагато', () => {
    expect(() => parseBookingMessageTemplates([])).toThrow(RangeError);
    expect(() => parseBookingMessageTemplates([{ title: 'x'.repeat(25), text: 'a' }])).toThrow(/назва до 24/);
    expect(() => parseBookingMessageTemplates(Array.from({ length: 7 }, (_, i) => ({ title: `${i}`, text: 'a' })))).toThrow(RangeError);
  });

  it('зіпсований запис у базі → типові', async () => {
    const prisma = { siteSetting: { findUnique: async () => ({ key: BOOKING_MESSAGES_KEY, value: { templates: 'бзд' }, updatedAt: new Date() }) } };
    const v = await getBookingMessageTemplates(prisma as unknown as PrismaClient);
    expect(v.changed).toBe(false);
    expect(v.templates).toBe(BOOKING_MESSAGES_DEFAULT);
  });
});

describe('callback_data', () => {
  it('туди й назад, у межах 64 байт', () => {
    const all = [
      bookingMessageCallback.menu(301),
      bookingMessageCallback.preview(301, 'nocall'),
      bookingMessageCallback.send(123456789, 'abcdefghijkl'),
      bookingMessageCallback.custom(301),
      bookingMessageCallback.close(),
    ];
    for (const d of all) expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
    expect(all.map(parseBookingMessageCallback)).toEqual([
      { kind: 'menu', bookingId: 301 },
      { kind: 'preview', bookingId: 301, templateId: 'nocall' },
      { kind: 'send', bookingId: 123456789, templateId: 'abcdefghijkl' },
      { kind: 'custom', bookingId: 301 },
      { kind: 'close' },
    ]);
    expect(parseBookingMessageCallback('bkm:s:301')).toBeNull();
    expect(parseBookingMessageCallback('bkm:m:301:x')).toBeNull();
  });

  it('відповідь на запит свого тексту знаходить бронь', () => {
    expect(customTextBookingId(`${CUSTOM_TEXT_PROMPT_HEAD}301 (Олена)\n\nНапишіть…`)).toBe(301);
    expect(customTextBookingId('🎫 Нове бронювання #301')).toBeNull();
    expect(customTextBookingId(undefined)).toBeNull();
  });
});

describe('доставка: бот → акаунт → SMS', () => {
  const deps = (over: Partial<ClientMessageDeps> = {}): ClientMessageDeps => ({
    sendBot: vi.fn(async () => true),
    sendAccount: vi.fn(async () => true),
    sendSms: vi.fn(async () => ({ sent: true })),
    ...over,
  });

  it('клієнт у боті — лише бот', async () => {
    const d = deps();
    expect(await deliverClientMessage(d, { phone: '380671234567', telegramChatId: '42' }, 'т')).toEqual({ via: 'bot' });
    expect(d.sendAccount).not.toHaveBeenCalled();
  });

  it('бот не дійшов → особистий акаунт', async () => {
    const d = deps({ sendBot: vi.fn(async () => false) });
    expect(await deliverClientMessage(d, { phone: '380671234567', telegramChatId: '42' }, 'т')).toEqual({ via: 'account' });
    expect(d.sendSms).not.toHaveBeenCalled();
  });

  it('без бота й акаунта → SMS; не пішов — причина', async () => {
    const d = deps({ sendAccount: vi.fn(async () => false), sendSms: vi.fn(async () => ({ sent: false, reason: 'master_off' })) });
    const r = await deliverClientMessage(d, { phone: '380671234567' }, 'т');
    expect(d.sendBot).not.toHaveBeenCalled();
    expect(r).toEqual({ via: 'none', smsReason: 'master_off' });
    expect(describeDelivery(r)).toMatch(/SMS вимкнено в адмінці.*Передзвоніть/);
  });

  it('виняток каналу = не дійшло, а не падіння', async () => {
    const d = deps({ sendBot: vi.fn(async () => Promise.reject(new Error('x'))) });
    expect(await deliverClientMessage(d, { phone: '380671234567', telegramChatId: '42' }, 'т')).toEqual({ via: 'account' });
  });
});

describe('HTTP /admin/notification-settings/booking-messages', () => {
  const PASSWORD = 'booking-messages-test-pass';
  function makePrisma() {
    let row: { key: string; value: unknown; updatedAt: Date } | null = null;
    return {
      siteSetting: {
        findUnique: async () => row,
        upsert: async (a: { create: { key: string; value: unknown } }) => {
          row = { key: a.create.key, value: a.create.value, updatedAt: new Date('2026-12-01T10:00:00Z') };
          return row;
        },
      },
    } as unknown as PrismaClient;
  }

  it('401 без токена; GET — типові; PUT — зберігає; 400 на помилку; reset — типові', async () => {
    const app = await listenLocal(createApp({ prisma: makePrisma(), adminPassword: PASSWORD }));
    const auth = adminAuthToken(PASSWORD);
    await request(app).get('/admin/notification-settings/booking-messages').expect(401);

    const first = await request(app).get('/admin/notification-settings/booking-messages').set('Authorization', auth).expect(200);
    expect(first.body.changed).toBe(false);
    expect(first.body.templates.map((t: { id: string }) => t.id)).toEqual(['nocall', 'ok', 'full']);
    expect(Object.keys(first.body.placeholders)).toContain('клієнт');

    const put = await request(app)
      .put('/admin/notification-settings/booking-messages')
      .set('Authorization', auth)
      .send({ templates: [{ title: 'Передзвоню', text: '{клієнт}, передзвоню за 5 хв' }] })
      .expect(200);
    expect(put.body.changed).toBe(true);
    expect(put.body.templates).toEqual([{ id: 't1', title: 'Передзвоню', text: '{клієнт}, передзвоню за 5 хв' }]);

    const bad = await request(app)
      .put('/admin/notification-settings/booking-messages')
      .set('Authorization', auth)
      .send({ templates: [{ title: 'X', text: '{імя}' }] })
      .expect(400);
    expect(bad.body.error).toMatch(/невідома підстановка/);

    const reset = await request(app).put('/admin/notification-settings/booking-messages').set('Authorization', auth).send({ reset: true }).expect(200);
    expect(reset.body.changed).toBe(false);
    expect(reset.body.templates).toHaveLength(3);
  });
});
