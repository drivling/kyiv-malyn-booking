/**
 * «✉️ Написати клієнту» під «🎫 Нове бронювання» в адмін-чаті: кнопка, шаблони, надсилання в бот, свій текст.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type TelegramBot from 'node-telegram-bot-api';
import type { PrismaClient } from '@prisma/client';
import {
  handleBookingCustomTextReply,
  handleBookingMessageCallback,
  resetTelegramBotForTests,
  resetTelegramPrismaForTests,
  sendBookingNotificationToAdmin,
  setTelegramBotForTests,
  setTelegramPrismaForTests,
} from './telegram';
import { CUSTOM_TEXT_PROMPT_HEAD } from './booking-client-message';

const ADMIN = process.env.TELEGRAM_ADMIN_CHAT_ID || '5072659044';

function fakeBot() {
  return {
    sendMessage: vi.fn(async () => ({ message_id: 900 })),
    editMessageText: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
  };
}

function fakePrisma(clientChatId: string | null) {
  return {
    booking: {
      findUnique: vi.fn(async () => ({
        id: 301,
        route: 'Malyn-Kyiv-Irpin',
        date: new Date('2026-12-01T00:00:00'),
        departureTime: '08:30',
        seats: 1,
        name: 'Коваль Олена',
        phone: '+380(67)1234567',
        personId: 7,
        telegramChatId: null,
        telegramUserId: null,
        schedule: { supportPhone: '+380(93)1701835' },
        person: { phoneNormalized: '380671234567', telegramChatId: clientChatId, telegramUserId: null, telegramUsername: null },
      })),
    },
    siteSetting: { findUnique: vi.fn(async () => null) },
    schedule: { findFirst: vi.fn(async () => null) },
  } as unknown as PrismaClient;
}

const query = (data: string, text: string): TelegramBot.CallbackQuery =>
  ({ id: 'q1', data, from: { id: 1 }, message: { message_id: 55, chat: { id: Number(ADMIN) }, text } }) as unknown as TelegramBot.CallbackQuery;

afterEach(() => {
  resetTelegramBotForTests();
  resetTelegramPrismaForTests();
});

describe('Написати клієнту', () => {
  it('сповіщення про бронювання несе кнопку', async () => {
    const bot = fakeBot();
    setTelegramBotForTests(bot as unknown as TelegramBot);
    await sendBookingNotificationToAdmin({ id: 301, route: 'Malyn-Kyiv', date: new Date(), departureTime: '08:30', seats: 1, name: 'В', phone: '380671234567' });
    const opts = bot.sendMessage.mock.calls[0]?.[2] as { reply_markup: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } };
    expect(opts.reply_markup.inline_keyboard[0][0]).toEqual({ text: '✉️ Написати клієнту', callback_data: 'bkm:m:301' });
  });

  it('з повідомлення-сповіщення — нове повідомлення з шаблонами (саме сповіщення не чіпаємо)', async () => {
    const bot = fakeBot();
    setTelegramBotForTests(bot as unknown as TelegramBot);
    setTelegramPrismaForTests(fakePrisma('42'));
    await handleBookingMessageCallback(query('bkm:m:301', '🎫 Нове бронювання #301'), ADMIN);
    expect(bot.editMessageText).not.toHaveBeenCalled();
    const [chat, html, opts] = bot.sendMessage.mock.calls[0] as unknown as [string, string, { reply_markup: { inline_keyboard: Array<Array<{ text: string }>> } }];
    expect(chat).toBe(ADMIN);
    expect(html).toContain('бронювання #301');
    expect(opts.reply_markup.inline_keyboard.flat().map((b) => b.text)).toEqual(['Не додзвонились', 'Місце є', 'Місць немає', '✍️ Свій текст', '❌ Закрити']);
  });

  it('шаблон → перегляд → надіслати: клієнт отримує текст у боті, адмін — підсумок', async () => {
    const bot = fakeBot();
    setTelegramBotForTests(bot as unknown as TelegramBot);
    setTelegramPrismaForTests(fakePrisma('42'));
    await handleBookingMessageCallback(query('bkm:t:301:nocall', '✉️ Повідомлення клієнту'), ADMIN);
    const preview = bot.editMessageText.mock.calls[0] as unknown as [string];
    expect(preview[0]).toContain('Не змогли до вас додзвонитися щодо бронювання на 01.12.2026 о 08:30');
    expect(preview[0]).toContain('+380(93)1701835');

    await handleBookingMessageCallback(query('bkm:s:301:nocall', '✉️ Повідомлення клієнту'), ADMIN);
    const toClient = bot.sendMessage.mock.calls.find((c) => (c as unknown[])[0] === '42') as unknown as [string, string] | undefined;
    expect(toClient?.[1]).toMatch(/^Коваль Олена, добрий день!/);
    const last = bot.editMessageText.mock.calls.at(-1) as unknown as [string];
    expect(last[0]).toContain('✅ Надіслано клієнту в боті');
  });

  it('чужий шаблон (змінили в адмінці) — підказка, нічого не шле', async () => {
    const bot = fakeBot();
    setTelegramBotForTests(bot as unknown as TelegramBot);
    setTelegramPrismaForTests(fakePrisma('42'));
    await handleBookingMessageCallback(query('bkm:s:301:gone', '✉️'), ADMIN);
    expect(bot.sendMessage).not.toHaveBeenCalled();
    expect(bot.answerCallbackQuery).toHaveBeenCalledWith('q1', expect.objectContaining({ show_alert: true }));
  });

  it('свій текст: відповідь на запит шле клієнту з підстановками', async () => {
    const bot = fakeBot();
    setTelegramBotForTests(bot as unknown as TelegramBot);
    setTelegramPrismaForTests(fakePrisma('42'));
    const msg = {
      message_id: 70,
      chat: { id: Number(ADMIN) },
      text: '{клієнт}, автобус затримується на 15 хв',
      reply_to_message: { message_id: 69, from: { id: 9, is_bot: true }, text: `${CUSTOM_TEXT_PROMPT_HEAD}301 (Коваль Олена)` },
    } as unknown as TelegramBot.Message;
    expect(await handleBookingCustomTextReply(msg, ADMIN, msg.text!)).toBe(true);
    expect(bot.sendMessage).toHaveBeenCalledWith('42', 'Коваль Олена, автобус затримується на 15 хв');
    // адміну — одне повідомлення: «⏳ Надсилаю…» (id 900) правиться на підсумок
    expect(bot.sendMessage.mock.calls.filter((c) => (c as unknown[])[0] === ADMIN)).toHaveLength(1);
    expect(bot.editMessageText).toHaveBeenCalledWith(expect.stringContaining('✅ Надіслано клієнту в боті'), expect.objectContaining({ message_id: 900 }));
  });

  it('звичайна відповідь адміна — не наша', async () => {
    setTelegramBotForTests(fakeBot() as unknown as TelegramBot);
    const msg = { chat: { id: 1 }, text: 'x', reply_to_message: { from: { is_bot: true }, text: '🎫 Нове бронювання #301' } } as unknown as TelegramBot.Message;
    expect(await handleBookingCustomTextReply(msg, ADMIN, 'x')).toBe(false);
  });
});
