"use strict";
/**
 * Безпечний текст помилки бібліотеки бота (node-telegram-bot-api) для логів.
 *
 * Помилка з виклику бота несе в собі весь HTTP-запит, а в його адресі — токен
 * (`https://api.telegram.org/bot<TOKEN>/sendMessage`):
 *  - мережева (EFATAL): `cause.options.url`;
 *  - відповідь Telegram (ETELEGRAM, EPARSE): `response.req._header`, `response.request.uri.href`.
 * Тож `console.error('…', err)` друкує токен у лог. Помилку, яка може прийти з виклику бота, логують лише
 * через describeBotError: один рядок — повідомлення, код, HTTP-статус; вкладені об'єкти не друкуються ніколи.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.redactBotToken = redactBotToken;
exports.describeBotError = describeBotError;
/** Токен у адресі Bot API: `bot<id>:<secret>` */
const BOT_TOKEN_RE = /bot\d+:[A-Za-z0-9_-]+/g;
/** Довше повідомлення обрізається: EPARSE кладе в нього все тіло відповіді */
const MAX_MESSAGE_LENGTH = 500;
/** Прибирає токен бота з довільного тексту */
function redactBotToken(text) {
    return text.replace(BOT_TOKEN_RE, 'bot<redacted>');
}
/** Поле об'єкта; геттер, що кидає, не має зламати логування */
function field(value, key) {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function'))
        return undefined;
    try {
        return value[key];
    }
    catch {
        return undefined;
    }
}
function httpStatus(err) {
    const response = field(err, 'response');
    for (const status of [field(response, 'statusCode'), field(err, 'statusCode'), field(response, 'status')]) {
        if (typeof status === 'number' && Number.isFinite(status))
            return status;
    }
    return undefined;
}
function messageOf(err) {
    const message = field(err, 'message');
    if (typeof message === 'string' && message) {
        const name = field(err, 'name');
        return typeof name === 'string' && name && name !== 'Error' ? `${name}: ${message}` : message;
    }
    if (typeof err === 'string')
        return err;
    if (err === null || (typeof err !== 'object' && typeof err !== 'function'))
        return String(err);
    // Об'єкт без повідомлення: лише його тип — поля можуть містити запит
    return `unknown error (${Object.prototype.toString.call(err)})`;
}
/**
 * Один безпечний рядок з будь-якої помилки: повідомлення, код (якщо його немає в повідомленні), HTTP-статус.
 * Приклади: `ETELEGRAM: 403 Forbidden: bot was blocked by the user (HTTP 403)`,
 * `EFATAL: Error: connect ETIMEDOUT 149.154.167.220:443`.
 */
function describeBotError(err) {
    try {
        let text = redactBotToken(messageOf(err).replace(/\s+/g, ' ').trim());
        if (text.length > MAX_MESSAGE_LENGTH)
            text = `${text.slice(0, MAX_MESSAGE_LENGTH)}…`;
        const details = [];
        const code = field(err, 'code');
        if ((typeof code === 'string' && code) || typeof code === 'number') {
            if (!text.includes(String(code)))
                details.push(`code ${code}`);
        }
        const status = httpStatus(err);
        if (status !== undefined)
            details.push(`HTTP ${status}`);
        return redactBotToken(details.length ? `${text} (${details.join(', ')})` : text).replace(/\s+/g, ' ');
    }
    catch {
        return 'unknown error';
    }
}
