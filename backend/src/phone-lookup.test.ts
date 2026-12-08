/**
 * Пошук за номером в адмінці: відмова Telegram (FLOOD_WAIT, сесія) і 403 Opendatabot видно в звіті,
 * а не «—» як «не знайдено» (08.12.2026: обидва джерела мовчали тижнями).
 */
import { EventEmitter } from 'events';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

type FakeAnswer = { stdout?: string; stderr?: string; code: number };
const answers = vi.hoisted(() => ({ telegram: { code: 0 } as FakeAnswer, opendatabot: { code: 0 } as FakeAnswer }));
const spawnCalls = vi.hoisted(() => [] as string[][]);

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  const spawn = (_cmd: string, args: string[]) => {
    spawnCalls.push(args);
    const answer = args.includes('--resolve-json') ? answers.telegram : answers.opendatabot;
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    setImmediate(() => {
      if (answer.stdout) child.stdout.emit('data', Buffer.from(answer.stdout));
      if (answer.stderr) child.stderr.emit('data', Buffer.from(answer.stderr));
      child.emit('close', answer.code);
    });
    return child;
  };
  return { ...actual, default: { ...actual, spawn }, spawn };
});
vi.mock('./telegram-session-lease', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./telegram-session-lease')>()),
  awaitTelegramSession: async () => true,
}));
vi.mock('./phonecheck', () => ({ runPhoneCheckForPhone: async () => null }));
vi.mock('./people/admin', () => ({ peopleForPhone: async () => null }));

import { lookupPhoneReport, telegramLookupErrorText } from './phone-lookup';
import {
  parseTelegramPhoneLookup,
  resetResolvePhoneFloodForTests,
  resolvePhoneFloodLeft,
  resolveTelegramByPhone,
} from './telegram';

const ENV = { TELEGRAM_USER_SESSION_PATH: '/srv/tg/session.session', TELEGRAM_API_ID: '1', TELEGRAM_API_HASH: 'h' };
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => {
  spawnCalls.length = 0;
  resetResolvePhoneFloodForTests();
});

const prisma = { person: { findUnique: async () => null } } as unknown as PrismaClient;

test('parseTelegramPhoneLookup: порожні рядки → null, сміття → null', () => {
  expect(parseTelegramPhoneLookup('{"name":"Сергій М","username":"","error":null}')).toEqual({
    name: 'Сергій М',
    username: null,
    error: null,
  });
  expect(parseTelegramPhoneLookup('{"name":"","username":"","error":"flood_wait:600"}')).toEqual({
    name: null,
    username: null,
    error: 'flood_wait:600',
  });
  expect(parseTelegramPhoneLookup('Traceback …')).toBeNull();
});

test('telegramLookupErrorText: скільки ще чекати і що з сесією', () => {
  expect(telegramLookupErrorText('flood_wait:30')).toContain('ще ≈ 1 хв');
  expect(telegramLookupErrorText('flood_wait:7300')).toContain('ще ≈ 3 год');
  expect(telegramLookupErrorText('not_authorized')).toContain('не авторизована');
  expect(telegramLookupErrorText('session_busy')).toContain('інший процес');
  expect(telegramLookupErrorText('RPCError')).toBe('Telegram не відповів (RPCError).');
});

test('resolveTelegramByPhone: один запуск --resolve-json, ім\'я й @username разом', async () => {
  answers.telegram = { code: 0, stdout: '{"name":"Сергій М","username":"serg","error":null}' };
  await expect(resolveTelegramByPhone('380739551952')).resolves.toEqual({ name: 'Сергій М', username: 'serg', error: null });
  expect(spawnCalls).toEqual([['/srv/tg/send_message.py', '--resolve-json', '380739551952']]);
});

test('resolveTelegramByPhone: падіння скрипта — код у error, а не «не знайдено»', async () => {
  answers.telegram = { code: 1, stderr: 'Traceback: boom' };
  await expect(resolveTelegramByPhone('380739551952')).resolves.toEqual({ name: null, username: null, error: 'exit_1' });
});

test('resolveTelegramByPhone: поки діє FLOOD_WAIT, Telethon не запускаємо', async () => {
  answers.telegram = { code: 0, stdout: '{"name":"","username":"","error":"flood_wait:600"}' };
  await resolveTelegramByPhone('380739551952');
  expect(resolvePhoneFloodLeft()).toMatch(/^flood_wait:(600|599)$/);

  const again = await resolveTelegramByPhone('380679551952');

  expect(again.error).toMatch(/^flood_wait:\d+$/);
  expect(spawnCalls).toHaveLength(1);
});

test('звіт: обмеження Telegram і 403 Opendatabot названо прямо', async () => {
  answers.telegram = { code: 0, stdout: '{"name":"","username":"","error":"flood_wait:5400"}' };
  answers.opendatabot = { code: 1, stderr: '403 Client Error: Forbidden for url: https://opendatabot.ua/t/380679551952' };

  const report = await lookupPhoneReport(prisma, '0679551952');

  expect(report.telegram).toEqual({ name: null, username: null, error: 'flood_wait:5400' });
  expect(report.reportText).toContain('Telegram тимчасово обмежив пошук за номером з нашого акаунта — ще ≈ 2 год');
  expect(report.reportText).toContain('Opendatabot не пускає автоматичні запити з нашого сервера (403)');
  expect(spawnCalls.filter((a) => a.includes('--resolve-json'))).toHaveLength(1);
});

test('звіт: Telegram відповів, але номера не знайшов — так і пише', async () => {
  answers.telegram = { code: 0, stdout: '{"name":"","username":"","error":null}' };
  answers.opendatabot = { code: 0, stdout: '{"result":{"found_count_declared":0,"entries":[]}}' };

  const report = await lookupPhoneReport(prisma, '0739551952');

  expect(report.reportText).toContain('Не знайдено: номера немає в Telegram або власник сховав пошук за номером.');
  expect(report.reportText).not.toContain('Opendatabot не пускає');
});
