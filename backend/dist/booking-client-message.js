"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUSTOM_TEXT_PROMPT_HEAD = exports.bookingMessageCallback = exports.BOOKING_MESSAGE_CALLBACK_PREFIX = exports.BOOKING_MESSAGES_DEFAULT = exports.BOOKING_MESSAGE_PLACEHOLDERS = exports.BOOKING_MESSAGE_TEXT_MAX = exports.BOOKING_MESSAGE_TITLE_MAX = exports.BOOKING_MESSAGES_MAX = exports.BOOKING_MESSAGES_KEY = void 0;
exports.parseBookingMessageTemplates = parseBookingMessageTemplates;
exports.getBookingMessageTemplates = getBookingMessageTemplates;
exports.setBookingMessageTemplates = setBookingMessageTemplates;
exports.renderBookingMessage = renderBookingMessage;
exports.parseBookingMessageCallback = parseBookingMessageCallback;
exports.customTextBookingId = customTextBookingId;
exports.deliverClientMessage = deliverClientMessage;
exports.describeDelivery = describeDelivery;
exports.BOOKING_MESSAGES_KEY = 'booking.clientMessages';
exports.BOOKING_MESSAGES_MAX = 6;
exports.BOOKING_MESSAGE_TITLE_MAX = 24;
exports.BOOKING_MESSAGE_TEXT_MAX = 600;
/** Підстановки: назва → опис для адмінки */
exports.BOOKING_MESSAGE_PLACEHOLDERS = {
    клієнт: "ім'я клієнта",
    маршрут: 'маршрут, напр. «Малин → Київ»',
    дата: 'дата поїздки, 01.12.2026',
    час: 'час відправлення',
    місць: 'скільки місць',
    бронь: 'номер бронювання',
    телефон: 'телефон диспетчера рейсу (або перший номер «Зубастика»)',
};
exports.BOOKING_MESSAGES_DEFAULT = [
    {
        id: 'nocall',
        title: 'Не додзвонились',
        text: '{клієнт}, добрий день! Це диспетчер маршруток {маршрут}. Не змогли до вас додзвонитися щодо бронювання ' +
            'на {дата} о {час}. Передзвоніть, будь ласка: {телефон}.',
    },
    {
        id: 'ok',
        title: 'Місце є',
        text: '{клієнт}, ваше місце на {дата} о {час} ({маршрут}) підтверджено, місць: {місць}. ' +
            'Будь ласка, підходьте на посадку за 10 хвилин. Гарної дороги!',
    },
    {
        id: 'full',
        title: 'Місць немає',
        text: '{клієнт}, на жаль, на {дата} о {час} ({маршрут}) вільних місць уже немає. ' +
            'Зателефонуйте {телефон} — підберемо інший рейс.',
    },
];
const PLACEHOLDER_RE = /\{([^{}\s]{1,20})\}/g;
const ID_RE = /^[a-z0-9_-]{1,12}$/;
/**
 * Список з адмінки → шаблони. Кидає RangeError з поясненням.
 * Приймає `[{ id?, title, text }]`; id без правильного значення чи повторений отримує новий (`t1`, `t2`…).
 */
function parseBookingMessageTemplates(v) {
    if (!Array.isArray(v) || !v.length || v.length > exports.BOOKING_MESSAGES_MAX) {
        throw new RangeError(`від 1 до ${exports.BOOKING_MESSAGES_MAX} шаблонів`);
    }
    const out = [];
    const used = new Set();
    for (const [i, item] of v.entries()) {
        const o = (item ?? {});
        const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim() : '';
        const text = typeof o.text === 'string' ? o.text.replace(/\r\n?/g, '\n').trim() : '';
        if (!title)
            throw new RangeError(`шаблон ${i + 1}: потрібна назва кнопки`);
        if (title.length > exports.BOOKING_MESSAGE_TITLE_MAX)
            throw new RangeError(`шаблон ${i + 1}: назва до ${exports.BOOKING_MESSAGE_TITLE_MAX} знаків`);
        if (!text)
            throw new RangeError(`шаблон «${title}»: потрібен текст`);
        if (text.length > exports.BOOKING_MESSAGE_TEXT_MAX)
            throw new RangeError(`шаблон «${title}»: текст до ${exports.BOOKING_MESSAGE_TEXT_MAX} знаків`);
        for (const m of text.matchAll(PLACEHOLDER_RE)) {
            if (!(m[1] in exports.BOOKING_MESSAGE_PLACEHOLDERS)) {
                throw new RangeError(`шаблон «${title}»: невідома підстановка {${m[1]}}; є ${Object.keys(exports.BOOKING_MESSAGE_PLACEHOLDERS).map((k) => `{${k}}`).join(' ')}`);
            }
        }
        let id = typeof o.id === 'string' && ID_RE.test(o.id) && !used.has(o.id) ? o.id : '';
        if (!id) {
            let n = 1;
            while (used.has(`t${n}`))
                n++;
            id = `t${n}`;
        }
        used.add(id);
        out.push({ id, title, text });
    }
    return out;
}
/** Шаблони, що діють зараз (з бази або типові); збій читання — типові */
async function getBookingMessageTemplates(prisma) {
    const base = { defaults: exports.BOOKING_MESSAGES_DEFAULT, placeholders: exports.BOOKING_MESSAGE_PLACEHOLDERS };
    try {
        const row = await prisma.siteSetting.findUnique({ where: { key: exports.BOOKING_MESSAGES_KEY } });
        const stored = row?.value?.templates;
        if (row && stored !== undefined) {
            try {
                return { ...base, templates: parseBookingMessageTemplates(stored), changed: true, updatedAt: row.updatedAt.toISOString() };
            }
            catch {
                /* зіпсований запис — типові */
            }
        }
        return { ...base, templates: exports.BOOKING_MESSAGES_DEFAULT, changed: false, updatedAt: row?.updatedAt.toISOString() ?? null };
    }
    catch (e) {
        console.error('❌ booking-client-message: шаблони не прочитано:', e instanceof Error ? e.message : e);
        return { ...base, templates: exports.BOOKING_MESSAGES_DEFAULT, changed: false, updatedAt: null };
    }
}
/** Задати шаблони (`null` — повернути типові з коду); кидає RangeError */
async function setBookingMessageTemplates(prisma, list) {
    const templates = list === null ? null : parseBookingMessageTemplates(list);
    const value = (templates ? { templates } : {});
    await prisma.siteSetting.upsert({ where: { key: exports.BOOKING_MESSAGES_KEY }, create: { key: exports.BOOKING_MESSAGES_KEY, value }, update: { value } });
    return getBookingMessageTemplates(prisma);
}
/** Підставити поля броні в шаблон */
function renderBookingMessage(text, b) {
    const values = {
        клієнт: b.name.trim() || 'Добрий день',
        маршрут: b.route,
        дата: b.date,
        час: b.time,
        місць: String(b.seats),
        бронь: `#${b.id}`,
        телефон: b.supportPhone,
    };
    return text.replace(PLACEHOLDER_RE, (all, key) => values[key] ?? all);
}
// ---------- callback_data кнопок у боті (≤ 64 байт) ----------
exports.BOOKING_MESSAGE_CALLBACK_PREFIX = 'bkm:';
exports.bookingMessageCallback = {
    menu: (bookingId) => `bkm:m:${bookingId}`,
    preview: (bookingId, templateId) => `bkm:t:${bookingId}:${templateId}`,
    send: (bookingId, templateId) => `bkm:s:${bookingId}:${templateId}`,
    custom: (bookingId) => `bkm:c:${bookingId}`,
    close: () => 'bkm:x',
};
function parseBookingMessageCallback(data) {
    if (data === 'bkm:x')
        return { kind: 'close' };
    const m = /^bkm:([mtsc]):(\d{1,9})(?::([a-z0-9_-]{1,12}))?$/.exec(data);
    if (!m)
        return null;
    const bookingId = Number(m[2]);
    const templateId = m[3];
    if (m[1] === 'm' && !templateId)
        return { kind: 'menu', bookingId };
    if (m[1] === 'c' && !templateId)
        return { kind: 'custom', bookingId };
    if (m[1] === 't' && templateId)
        return { kind: 'preview', bookingId, templateId };
    if (m[1] === 's' && templateId)
        return { kind: 'send', bookingId, templateId };
    return null;
}
/** Перший рядок запиту «свого тексту» (force_reply); відповідь адміна на нього шле текст цій броні */
exports.CUSTOM_TEXT_PROMPT_HEAD = '✍️ Свій текст клієнту · бронювання #';
/** Відповідь адміна на запит «свого тексту» → номер броні; інакше null */
function customTextBookingId(repliedText) {
    if (!repliedText?.startsWith(exports.CUSTOM_TEXT_PROMPT_HEAD))
        return null;
    const m = /^(\d{1,9})/.exec(repliedText.slice(exports.CUSTOM_TEXT_PROMPT_HEAD.length));
    return m ? Number(m[1]) : null;
}
/** Бот → особистий акаунт → SMS: перший канал, що дійшов */
async function deliverClientMessage(deps, target, text) {
    const chatId = target.telegramChatId?.trim();
    if (chatId && (await deps.sendBot(chatId, text).catch(() => false)))
        return { via: 'bot' };
    if (await deps.sendAccount(target, text).catch(() => false))
        return { via: 'account' };
    const sms = await deps.sendSms(target.phone, text).catch((e) => ({ sent: false, reason: e instanceof Error ? e.message : 'error' }));
    return sms.sent ? { via: 'sms' } : { via: 'none', smsReason: sms.reason };
}
const SMS_REASON_UK = {
    master_off: 'SMS вимкнено в адмінці',
    no_credentials: 'немає реквізитів TurboSMS',
    daily_cap: 'вичерпано добовий ліміт SMS',
    monthly_cap: 'вичерпано місячний ліміт SMS',
    opted_out: 'клієнт відписався від SMS',
    phone_blocked: 'номер заблоковано',
    technical_phone: 'у клієнта немає справжнього номера',
    bad_phone: 'неправильний номер',
    settings_unavailable: 'не прочитано налаштування SMS',
};
/** Підсумок для адмін-чату (HTML-безпечний: без даних клієнта) */
function describeDelivery(r) {
    if (r.via === 'bot')
        return '✅ Надіслано клієнту в боті';
    if (r.via === 'account')
        return '✅ Надіслано з особистого Telegram-акаунта';
    if (r.via === 'sms')
        return '✅ Надіслано SMS (платно)';
    const why = r.smsReason ? SMS_REASON_UK[r.smsReason] ?? r.smsReason : '';
    return `❌ Не доставлено: клієнта немає в боті, особистий акаунт не дійшов${why ? `, ${why}` : ''}. Передзвоніть.`;
}
