import { test } from 'vitest';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { describeBotError, redactBotToken } from './telegram-log';

/** Вигаданий токен; складається тут, щоб у файлі не було рядка, схожого на справжній */
const FAKE_TOKEN = ['1234567890', `AA${'F'.repeat(33)}`].join(':');
const API_URL = `https://api.telegram.org/bot${FAKE_TOKEN}/setMyCommands`;

/** Мережева помилка: FatalError бібліотеки з RequestError від request-promise у `cause` */
function fatalError(): Error {
  const network = Object.assign(new Error('connect ETIMEDOUT 149.154.167.220:443'), { code: 'ETIMEDOUT', syscall: 'connect' });
  const requestError = Object.assign(new Error('Error: connect ETIMEDOUT 149.154.167.220:443'), {
    name: 'RequestError',
    cause: network,
    error: network,
    options: { method: 'POST', url: API_URL, form: { commands: '[]' }, simple: false, resolveWithFullResponse: true, forever: true },
    response: undefined,
  });
  return Object.assign(new Error('EFATAL: Error: connect ETIMEDOUT 149.154.167.220:443'), { code: 'EFATAL', cause: requestError });
}

/** Відповідь Telegram з помилкою: TelegramError з цілим http-відповіддю в `response` */
function telegramError(): Error {
  return Object.assign(new Error('ETELEGRAM: 403 Forbidden: bot was blocked by the user'), {
    code: 'ETELEGRAM',
    response: {
      statusCode: 403,
      body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' },
      req: { _header: `POST /bot${FAKE_TOKEN}/sendMessage HTTP/1.1\r\nhost: api.telegram.org\r\n\r\n`, path: `/bot${FAKE_TOKEN}/sendMessage` },
      request: { uri: { href: API_URL }, href: API_URL },
    },
  });
}

test('фікстури справді несуть токен: console.error(err) надрукував би його', () => {
  assert.ok(inspect(fatalError()).includes(FAKE_TOKEN));
  assert.ok(inspect(telegramError()).includes(FAKE_TOKEN));
});

test('describeBotError: мережева помилка з options.url — без токена й без адреси', () => {
  const text = describeBotError(fatalError());
  assert.equal(text, 'EFATAL: Error: connect ETIMEDOUT 149.154.167.220:443');
  assert.ok(!text.includes(FAKE_TOKEN));
  assert.ok(!text.includes('api.telegram.org'));
});

test('describeBotError: відповідь Telegram — повідомлення й HTTP-статус, без запиту', () => {
  const text = describeBotError(telegramError());
  assert.equal(text, 'ETELEGRAM: 403 Forbidden: bot was blocked by the user (HTTP 403)');
  assert.ok(!text.includes(FAKE_TOKEN));
});

test('describeBotError: токен у самому повідомленні замінюється', () => {
  const err = Object.assign(new Error(`Exceeded maxRedirects. Probably stuck in a redirect loop ${API_URL}`), { code: 'EFATAL' });
  const text = describeBotError(err);
  assert.equal(text, 'Exceeded maxRedirects. Probably stuck in a redirect loop https://api.telegram.org/bot<redacted>/setMyCommands (code EFATAL)');
  assert.ok(!text.includes(FAKE_TOKEN));
});

test('describeBotError: завжди один рядок, довге повідомлення обрізається', () => {
  const err = Object.assign(new Error(`EPARSE: Error parsing response:\n<html>\n${'x'.repeat(5000)}\n</html>`), {
    code: 'EPARSE',
    response: { statusCode: 502 },
  });
  const text = describeBotError(err);
  assert.ok(!/[\r\n]/.test(text));
  assert.ok(text.length < 520, `довжина ${text.length}`);
  assert.ok(text.startsWith('EPARSE: Error parsing response: <html> xxx'));
  assert.ok(text.endsWith('… (HTTP 502)'));
});

test('describeBotError: не бот — назва помилки, повідомлення й код', () => {
  assert.equal(describeBotError(new TypeError("Cannot read properties of undefined (reading 'id')")), "TypeError: Cannot read properties of undefined (reading 'id')");
  const prisma = Object.assign(new Error('Unique constraint failed on the fields: (`phone`)'), { name: 'PrismaClientKnownRequestError', code: 'P2002' });
  assert.equal(describeBotError(prisma), 'PrismaClientKnownRequestError: Unique constraint failed on the fields: (`phone`) (code P2002)');
  assert.equal(describeBotError(Object.assign(new Error('socket hang up'), { statusCode: 504 })), 'socket hang up (HTTP 504)');
});

test('describeBotError: не помилка — рядок як є, об’єкт без повідомлення не розгортається', () => {
  assert.equal(describeBotError('просто текст'), 'просто текст');
  assert.equal(describeBotError(undefined), 'undefined');
  assert.equal(describeBotError(null), 'null');
  assert.equal(describeBotError(42), '42');
  const text = describeBotError({ options: { url: API_URL }, response: { statusCode: 500 } });
  assert.equal(text, 'unknown error ([object Object]) (HTTP 500)');
});

test('describeBotError: геттер, що кидає, не ламає логування', () => {
  const err = new Error('boom');
  Object.defineProperty(err, 'code', {
    get() {
      throw new Error('getter');
    },
  });
  Object.defineProperty(err, 'response', {
    get() {
      throw new Error('getter');
    },
  });
  assert.equal(describeBotError(err), 'boom');
});

test('redactBotToken: токен в адресі зникає, решта тексту лишається', () => {
  assert.equal(redactBotToken(`POST ${API_URL} failed`), 'POST https://api.telegram.org/bot<redacted>/setMyCommands failed');
  assert.equal(redactBotToken(`/bot${FAKE_TOKEN}/sendMessage і /bot${FAKE_TOKEN}/getMe`), '/bot<redacted>/sendMessage і /bot<redacted>/getMe');
  assert.equal(redactBotToken('бот не відповідає: robot 5 з 10'), 'бот не відповідає: robot 5 з 10');
});
