"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getChatIdByPhone = exports.DELETE_ME_CANCEL_CALLBACK = exports.DELETE_ME_CONFIRM_CALLBACK = exports.isTelegramEnabled = exports.sendReferralInvitePromo = exports.sendInactivityReminder = exports.sendTripReminderToday = exports.sendTripReminder = exports.sendTripReminderVia = exports.sendBookingConfirmationToCustomer = exports.sendRideShareRequestToDriver = exports.sendViberListingConfirmationToUser = exports.sendViberListingNotificationToAdmin = exports.sendBookingNotificationToAdmin = exports.getTelegramRouteName = exports.formatTelegramDate = exports.getPhoneByTelegramUser = exports.getNameByPhone = exports.findOrCreatePersonByTelegramUserId = exports.findOrCreatePersonByTelegramUsername = exports.getPersonByTelegramUsername = exports.findOrCreatePersonByPhone = exports.getDriverFutureBookingsForMybookings = exports.getPersonByTelegram = exports.getPersonByPhone = exports.normalizePhone = exports.BEHAVIOR_PROMO_SCENARIO_PROFILES = exports.BEHAVIOR_PROMO_SCENARIO_LABELS = void 0;
exports.setSpawnForTests = setSpawnForTests;
exports.resetSpawnForTests = resetSpawnForTests;
exports.setTelegramPrismaForTests = setTelegramPrismaForTests;
exports.resetTelegramPrismaForTests = resetTelegramPrismaForTests;
exports.createOrMergeViberListing = createOrMergeViberListing;
exports.setAnnounceDraft = setAnnounceDraft;
exports.getAnnounceDraft = getAnnounceDraft;
exports.sendAdminAlertHtml = sendAdminAlertHtml;
exports.getTelegramScenarioLinks = getTelegramScenarioLinks;
exports.buildBehaviorPromoMessage = buildBehaviorPromoMessage;
exports.sendBehaviorPromoMessage = sendBehaviorPromoMessage;
exports.setSendMatchMessageToPersonForTests = setSendMatchMessageToPersonForTests;
exports.buildMatchSms = buildMatchSms;
exports.notifyPassengerAboutDriverPair = notifyPassengerAboutDriverPair;
exports.notifyDriverAboutPassengerPair = notifyDriverAboutPassengerPair;
exports.notifyMatchingPassengersForNewDriver = notifyMatchingPassengersForNewDriver;
exports.notifyMatchingDriversForNewPassenger = notifyMatchingDriversForNewPassenger;
exports.getNextTechnicalPhoneNumber = getNextTechnicalPhoneNumber;
exports.phoneTailForLookup = phoneTailForLookup;
exports.parseBookOdDateCallback = parseBookOdDateCallback;
exports.buildElektrichkaPurchaseMessage = buildElektrichkaPurchaseMessage;
exports.buildElektrichkaPurchaseKeyboard = buildElektrichkaPurchaseKeyboard;
exports.handleBookingMessageCallback = handleBookingMessageCallback;
exports.handleBookingCustomTextReply = handleBookingCustomTextReply;
exports.buildViberListingConfirmationMessage = buildViberListingConfirmationMessage;
exports.buildAuthorConfirmationSms = buildAuthorConfirmationSms;
exports.resolvePhoneFloodLeft = resolvePhoneFloodLeft;
exports.resetResolvePhoneFloodForTests = resetResolvePhoneFloodForTests;
exports.resolveNameByPhoneFromTelegram = resolveNameByPhoneFromTelegram;
exports.resolveUsernameByPhoneFromTelegram = resolveUsernameByPhoneFromTelegram;
exports.resolveTelegramByPhone = resolveTelegramByPhone;
exports.parseTelegramPhoneLookup = parseTelegramPhoneLookup;
exports.fetchTelegramGroupMessages = fetchTelegramGroupMessages;
exports.describeTelegramUserSessionError = describeTelegramUserSessionError;
exports.fetchAndImportTelegramGroupMessages = fetchAndImportTelegramGroupMessages;
exports.resolveNameByPhoneFromOpendatabot = resolveNameByPhoneFromOpendatabot;
exports.sendMessageViaUserAccount = sendMessageViaUserAccount;
exports.buildTripReminderSms = buildTripReminderSms;
exports.sendTripReminderSmsOnly = sendTripReminderSmsOnly;
exports.buildInactivityReminderSms = buildInactivityReminderSms;
exports.buildInactivityReminderMessage = buildInactivityReminderMessage;
exports.sendTelegramHtmlToChat = sendTelegramHtmlToChat;
exports.fetchTelegramFileById = fetchTelegramFileById;
exports.handleMyDataCommand = handleMyDataCommand;
exports.handleDeleteMeCommand = handleDeleteMeCommand;
exports.handleDeleteMeCallback = handleDeleteMeCallback;
exports.setTelegramBotForTests = setTelegramBotForTests;
exports.resetTelegramBotForTests = resetTelegramBotForTests;
exports.executeBookViberRideShare = executeBookViberRideShare;
exports.getTelegramNameByChatId = getTelegramNameByChatId;
exports.hasCyrillic = hasCyrillic;
exports.getResolvedNameForPerson = getResolvedNameForPerson;
exports.pickBestNameFromCandidates = pickBestNameFromCandidates;
const telegram_source_link_1 = require("./telegram-source-link");
const telegram_user_dm_guard_1 = require("./telegram-user-dm-guard");
const notification_settings_1 = require("./notification-settings");
const telegram_dzhura_source_1 = require("./telegram-dzhura-source");
const node_telegram_bot_api_1 = __importDefault(require("node-telegram-bot-api"));
const child_process_1 = require("child_process");
const path_1 = __importDefault(require("path"));
const lunch_listener_1 = require("./lunch-listener");
const telegram_session_lease_1 = require("./telegram-session-lease");
let spawnChild = child_process_1.spawn;
/** Юніт-тести: підміна spawn (Python Telethon) без реальних процесів. */
function setSpawnForTests(fn) {
    spawnChild = fn ?? child_process_1.spawn;
}
function resetSpawnForTests() {
    spawnChild = child_process_1.spawn;
}
/** Черга: один Telethon-скрипт одночасно + пауза lunch.listener на час сесії. */
let telegramUserSessionTail = Promise.resolve();
/**
 * `unavailable` — результат, коли сесію тримає інший екземпляр бекенду (перекриття деплою):
 * запуск Telethon тоді анулював би ключ (AuthKeyDuplicatedError), тож краще пропустити цей раз.
 */
async function withTelegramUserSessionExclusive(fn, unavailable) {
    let release;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    const prev = telegramUserSessionTail;
    telegramUserSessionTail = prev.then(() => gate).catch(() => gate);
    await prev.catch(() => undefined);
    try {
        if (!(await (0, telegram_session_lease_1.awaitTelegramSession)())) {
            console.warn('[telegram-session] skipped a Telethon script: ' + telegram_session_lease_1.TELEGRAM_SESSION_BUSY_ERROR);
            return unavailable();
        }
        await (0, lunch_listener_1.pauseLunchListenerForExclusiveSession)();
        try {
            return await fn();
        }
        finally {
            (0, lunch_listener_1.resumeLunchListenerAfterExclusiveSession)();
        }
    }
    finally {
        release();
    }
}
const client_1 = require("@prisma/client");
const viber_parser_1 = require("./viber-parser");
const telegram_parser_1 = require("./telegram-parser");
const viber_listing_merge_1 = require("./viber-listing-merge");
const poputky_od_1 = require("./poputky-od");
const poputky_match_1 = require("./poputky-match");
const catalog_cache_1 = require("./catalog-cache");
const trip_day_1 = require("./trip-day");
const notification_queue_1 = require("./notification-queue");
const match_notify_format_1 = require("./match-notify-format");
const phone_block_1 = require("./phone-block");
const revoke_telegram_bot_1 = require("./revoke-telegram-bot");
const telegram_bot_blocked_1 = require("./telegram-bot-blocked");
const sms_fallback_1 = require("./sms-fallback");
const booking_client_message_1 = require("./booking-client-message");
const support_phone_route_1 = require("./support-phone-route");
const person_name_1 = require("./person-name");
const person_data_export_1 = require("./person-data-export");
const person_erase_1 = require("./person-erase");
const site_domains_1 = require("./site-domains");
const index_helpers_1 = require("./index-helpers");
const telegram_contact_1 = require("./telegram-contact");
const telegram_referral_1 = require("./telegram-referral");
const referral_1 = require("./referral");
const telegram_inline_1 = require("./telegram-inline");
const schedule_trip_1 = require("./schedule-trip");
const phone_booking_1 = require("./phone-booking");
const telegram_log_1 = require("./telegram-log");
const defaultTgPrisma = new client_1.PrismaClient();
let tgPrisma = defaultTgPrisma;
/** Для юніт-тестів: підставити мок Prisma замість реального клієнта. */
function setTelegramPrismaForTests(client) {
    tgPrisma = client;
}
/** Повернути дефолтний Prisma після тестів (той самий інстанс, що при старті). */
function resetTelegramPrismaForTests() {
    tgPrisma = defaultTgPrisma;
}
async function createOrMergeViberListing(data) {
    return (0, viber_listing_merge_1.createOrMergeViberListing)(tgPrisma, data);
}
const driverRideStateMap = new Map();
const DRIVER_RIDE_STATE_TTL_MS = 15 * 60 * 1000; // 15 хв
const passengerRideStateMap = new Map();
const PASSENGER_RIDE_STATE_TTL_MS = 15 * 60 * 1000; // 15 хв
/** Очікування тексту оголошення з Вайберу після /addviber (тільки адмін-чат) */
const addViberAwaitingMap = new Map(); // chatId -> since
const ADDVIBER_STATE_TTL_MS = 10 * 60 * 1000; // 10 хв
/** Очікування тексту оголошення з Telegram (PoDoroguem) після /addtelegram (тільки адмін-чат) */
const addTelegramAwaitingMap = new Map(); // chatId -> since
const ADDTELEGRAM_STATE_TTL_MS = 10 * 60 * 1000; // 10 хв
/** Очікування вводу дати для фільтра /allrides */
const allridesAwaitingDateInputMap = new Map(); // chatId -> since
const ALLRIDES_FILTER_INPUT_TTL_MS = 10 * 60 * 1000; // 10 хв
const announceDraftsMap = new Map();
const ANNOUNCE_DRAFT_TTL_MS = 15 * 60 * 1000; // 15 хв
function setAnnounceDraft(token, data) {
    announceDraftsMap.set(token, { ...data, since: Date.now() });
}
function getAnnounceDraft(token) {
    const draft = announceDraftsMap.get(token);
    if (!draft)
        return null;
    if (Date.now() - draft.since > ANNOUNCE_DRAFT_TTL_MS) {
        announceDraftsMap.delete(token);
        return null;
    }
    return draft;
}
// Ініціалізація бота
const token = process.env.TELEGRAM_BOT_TOKEN;
const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID || '5072659044';
/** Єдиний допуск до адмін-команд бота: приватний чат з TELEGRAM_ADMIN_CHAT_ID. */
function isTelegramAdminChat(chatId) {
    return !!adminChatId && chatId === adminChatId;
}
/** Службове повідомлення власнику в адмін-чат бота (HTML). Без бота — лише лог. */
async function sendAdminAlertHtml(html) {
    if (!bot) {
        console.warn('[telegram] admin alert skipped (bot is not configured):', html.replace(/<[^>]+>/g, ''));
        return false;
    }
    try {
        await bot.sendMessage(adminChatId, html, { parse_mode: 'HTML' });
        return true;
    }
    catch (e) {
        console.error('[telegram] admin alert failed', (0, telegram_log_1.describeBotError)(e));
        return false;
    }
}
const telegramBotUsername = process.env.TELEGRAM_BOT_USERNAME || 'malin_kiev_ua_bot';
let bot = null;
/**
 * Посилання для сценаріїв бота. `route` (слаг поїздки) підкидає домен «свого» міста:
 * для коростенських маршрутів — korosten.kiev.ua, інакше головний сайт.
 */
function getTelegramScenarioLinks(route) {
    return {
        driver: `https://t.me/${telegramBotUsername}?start=driver`,
        passenger: `https://t.me/${telegramBotUsername}?start=passenger`,
        view: `https://t.me/${telegramBotUsername}?start=view`,
        poputkyWeb: (0, site_domains_1.siteUrlForRoute)(route, '/mizhgorodski'),
    };
}
exports.BEHAVIOR_PROMO_SCENARIO_LABELS = {
    driver_passengers: 'Пасажири на маршрутах',
    driver_autocreate: 'Автопідказка оголошень',
    passenger_notify: 'Сповіщення про водіїв',
    passenger_quick: 'Швидке бронювання',
    mixed_unified: 'Блок водій+пасажир',
    mixed_both: 'Водії й пасажири',
};
/** Для якого профілю показувати кнопку: driver | passenger | mixed (обидва типи кнопок для mixed). */
exports.BEHAVIOR_PROMO_SCENARIO_PROFILES = {
    driver_passengers: ['driver', 'mixed'],
    driver_autocreate: ['driver', 'mixed'],
    passenger_notify: ['passenger', 'mixed'],
    passenger_quick: ['passenger', 'mixed'],
    mixed_unified: ['mixed'],
    mixed_both: ['mixed'],
};
/**
 * Збирає HTML-повідомлення для поведінкової реклами (аналітика ViberRide).
 * Використовується і в боті, і (після спрощення) при відправці від особистого акаунта.
 */
function buildBehaviorPromoMessage(scenarioKey, context) {
    const links = getTelegramScenarioLinks(context?.mainRoute);
    const name = (0, person_name_1.firstNameOnly)(context?.fullName) ?? 'Друже';
    const routeHint = context?.mainRoute ? ` (наприклад ${context.mainRoute})` : '';
    const templates = {
        driver_passengers: `
📢 <b>Для вас як водія</b>

Ми бачимо, що ви часто їздите одними маршрутами. На платформі є пасажири, які шукають саме такі поїздки — перегляньте їх і додайте своє оголошення:

🚗 Додати поїздку як водій: ${links.driver}
🌐 Всі попутки: ${links.poputkyWeb}

<i>Один клік — і пасажири побачать ваше оголошення.</i>
    `.trim(),
        driver_autocreate: `
📢 <b>Швидке повторне оголошення</b>

Ви часто публікуєте поїздки — збережемо ваш час. Створіть оголошення з тим самим маршрутом і часом у кілька кліків:

🚗 Додати поїздку як водій: ${links.driver}
🌐 Сайт попуток: ${links.poputkyWeb}

<i>Дякуємо, що користуєтесь нашою платформою! 🚐</i>
    `.trim(),
        passenger_notify: `
📢 <b>Нові водії на ваших маршрутах</b>

Ми пам’ятаємо ваші поїздки${routeHint}. Підпишіться в боті — тоді ви зможете отримувати сповіщення про нових водіїв на цих напрямках:

👤 Шукаю поїздку (пасажир): ${links.passenger}
🌐 Вільний перегляд: ${links.poputkyWeb}

<i>Не пропустіть зручну попутку.</i>
    `.trim(),
        passenger_quick: `
📢 <b>Швидке бронювання</b>

На ваших частых напрямках з’являються нові поїздки. Забронюйте місце за 1–2 кліки:

👤 Запит на поїздку: ${links.passenger}
🌐 Всі попутки: ${links.poputkyWeb}

<i>Київ, Житомир, Коростень ↔️ Малин — одна платформа.</i>
    `.trim(),
        mixed_unified: `
📢 <b>Один блок: водій і пасажир</b>

Ви їздите і як водій, і як пасажир — ми підлаштували підказки під вас. Один блок з двома сценаріями:

🚗 Додати поїздку як водій: ${links.driver}
👤 Шукаю поїздку як пасажир: ${links.passenger}
🌐 Всі попутки: ${links.poputkyWeb}

<i>Обирайте роль — ми покажемо відповідні кроки.</i>
    `.trim(),
        mixed_both: `
📢 <b>Водії й пасажири на ваших маршрутах</b>

На ваших основних напрямках є і водії, і ті, хто шукає попутку. Перегляньте всі оголошення та оберіть зручний варіант:

🌐 Вільний перегляд: ${links.poputkyWeb}
🚗 Я водій: ${links.driver} | 👤 Я пасажир: ${links.passenger}

<i>Дякуємо, що користуєтесь нашим сервісом! 🚐</i>
    `.trim(),
    };
    let text = templates[scenarioKey];
    if (name && name !== 'Друже') {
        text = `Привіт, ${name}!\n\n` + text;
    }
    return text;
}
/** Відправляє поведінкове рекламне повідомлення в Telegram боті (за chatId). */
async function sendBehaviorPromoMessage(chatId, scenarioKey, context) {
    if (!bot) {
        throw new Error('Telegram bot не налаштовано');
    }
    const message = buildBehaviorPromoMessage(scenarioKey, context);
    try {
        await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
    }
    catch (e) {
        await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, e, { chatId });
        throw e;
    }
}
/**
 * Нормалізація номера телефону
 * Перетворює всі формати в 380XXXXXXXXX
 */
const normalizePhone = (phone) => {
    // Видаляємо всі символи крім цифр
    let cleaned = phone.replace(/\D/g, '');
    // Якщо починається з 0 (наприклад 0679551952) -> додаємо 38
    if (cleaned.startsWith('0')) {
        cleaned = '38' + cleaned;
    }
    // Якщо починається з 380 - залишаємо як є
    // Якщо інший формат - повертаємо як є
    return cleaned;
};
exports.normalizePhone = normalizePhone;
/** Допоміжна: створити ViberListing зі стану потоку водія та опційних приміток */
async function createDriverListingFromState(chatId, state, notes, senderName) {
    const phone = state.phone;
    if (!phone || !state.route || !state.date) {
        await bot?.sendMessage(chatId, '❌ Не вистачає даних. Почніть знову: /adddriverride');
        return;
    }
    const nameFromDb = await (0, exports.getNameByPhone)(phone);
    const resolvedSenderName = nameFromDb ?? senderName;
    const person = await (0, exports.findOrCreatePersonByPhone)(phone, { fullName: resolvedSenderName ?? undefined });
    const date = new Date(state.date);
    const { listing } = await createOrMergeViberListing({
        rawMessage: `[Бот] ${state.route} ${state.date} ${state.departureTime ?? ''} ${state.seats ?? ''} місць`,
        senderName: resolvedSenderName,
        listingType: 'driver',
        route: state.route,
        fromPointId: state.fromPointId ?? null,
        toPointId: state.toPointId ?? null,
        date,
        departureTime: state.departureTime ?? null,
        seats: state.seats ?? null,
        phone,
        notes,
        priceUah: state.priceUah ?? null,
        isActive: true,
        personId: person.id,
    });
    await (0, exports.sendViberListingNotificationToAdmin)({
        id: listing.id,
        listingType: 'driver',
        route: listing.route,
        date: listing.date,
        departureTime: listing.departureTime,
        seats: listing.seats,
        phone: listing.phone,
        senderName: listing.senderName,
        notes: listing.notes,
        priceUah: listing.priceUah ?? undefined,
        source: listing.source,
    }).catch((err) => console.error('Telegram Viber notify:', (0, telegram_log_1.describeBotError)(err)));
    await bot?.sendMessage(chatId, '✅ <b>Поїздку додано!</b>\n\n' +
        `🛣 ${getRouteName(state.route)}\n` +
        `📅 ${formatDate(date)}\n` +
        (state.departureTime ? `🕐 ${state.departureTime}\n` : '') +
        (state.seats != null ? `🎫 ${state.seats} місць\n` : '') +
        (state.priceUah != null ? `💰 ${state.priceUah} грн\n` : '') +
        (notes ? `📝 ${notes}\n` : '') +
        '\nОголошення опубліковано. Адмін отримав сповіщення.', {
        parse_mode: 'HTML',
        reply_markup: {
            inline_keyboard: [
                [
                    {
                        text: '📤 Поділитися оголошенням',
                        switch_inline_query_current_chat: `${telegram_inline_1.INLINE_QUERY_PREFIX.SHARE_LISTING}${listing.id}`,
                    },
                ],
            ],
        },
    });
    // Перетини — через чергу (notification-queue.ts): автор отримає список збігів за кілька секунд
    await (0, notification_queue_1.enqueueListingMatch)(tgPrisma, listing.id, chatId);
    // Реферал водія: 40 грн нарахуються лише коли запрошений ним пасажир підтвердить поїздку фото
    if (person.id) {
        const fullPerson = await tgPrisma.person.findUnique({
            where: { id: person.id },
            select: { referredByPersonId: true },
        });
        if (fullPerson?.referredByPersonId) {
            await bot?.sendMessage(chatId, '🎁 <b>Акція «Приведи друга»</b>\n\n' +
                'Щоб ваш запрошувач отримав бонус за водія: запросіть пасажирів (/invite). ' +
                'Коли хоча б один з них підтвердить поїздку фото (/confirmride) — нарахується винагорода.', { parse_mode: 'HTML' });
        }
    }
}
/** Допоміжна: створити ViberListing (пасажир) зі стану потоку. Кількість місць не збираємо. */
async function createPassengerListingFromState(chatId, state, notes, senderName) {
    const phone = state.phone;
    if (!phone || !state.route || !state.date) {
        await bot?.sendMessage(chatId, '❌ Не вистачає даних. Почніть знову: /addpassengerride');
        return;
    }
    const nameFromDb = await (0, exports.getNameByPhone)(phone);
    const resolvedSenderName = nameFromDb ?? senderName;
    const person = await (0, exports.findOrCreatePersonByPhone)(phone, { fullName: resolvedSenderName ?? undefined });
    const date = new Date(state.date);
    const { listing } = await createOrMergeViberListing({
        rawMessage: `[Бот-пасажир] ${state.route} ${state.date} ${state.departureTime ?? ''}`,
        senderName: resolvedSenderName,
        listingType: 'passenger',
        route: state.route,
        fromPointId: state.fromPointId ?? null,
        toPointId: state.toPointId ?? null,
        date,
        departureTime: state.departureTime ?? null,
        seats: null,
        phone,
        notes,
        isActive: true,
        personId: person.id,
    });
    await (0, exports.sendViberListingNotificationToAdmin)({
        id: listing.id,
        listingType: 'passenger',
        route: listing.route,
        date: listing.date,
        departureTime: listing.departureTime,
        seats: listing.seats,
        phone: listing.phone,
        senderName: listing.senderName,
        notes: listing.notes,
        source: listing.source,
    }).catch((err) => console.error('Telegram Viber notify:', (0, telegram_log_1.describeBotError)(err)));
    await bot?.sendMessage(chatId, '✅ <b>Запит на поїздку додано!</b>\n\n' +
        `🛣 ${getRouteName(state.route)}\n` +
        `📅 ${formatDate(date)}\n` +
        (state.departureTime ? `🕐 ${state.departureTime}\n` : '') +
        (notes ? `📝 ${notes}\n` : '') +
        '\nЯкщо з\'явиться відповідний водій, ми сповістимо вас.', { parse_mode: 'HTML' });
    await (0, notification_queue_1.enqueueListingMatch)(tgPrisma, listing.id, chatId);
}
/** Парсить "HH:MM" у хвилини від початку доби; якщо невалідно — null. */
function parseClockToMinutes(hoursRaw, minutesRaw) {
    const h = Number(hoursRaw);
    const m = Number(minutesRaw);
    if (!Number.isInteger(h) || !Number.isInteger(m))
        return null;
    if (h < 0 || h > 23 || m < 0 || m > 59)
        return null;
    return h * 60 + m;
}
/** Нормалізує час у інтервал [start, end] хвилин; "17:40" => [17:40,17:40], "17:05-18:00" => [17:05,18:00]. */
function parseTimeRangeForMatch(t) {
    if (!t || !t.trim())
        return null;
    const normalized = t.trim().replace(/[–—]/g, '-');
    const rangeMatch = normalized.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (rangeMatch) {
        const start = parseClockToMinutes(rangeMatch[1], rangeMatch[2]);
        const end = parseClockToMinutes(rangeMatch[3], rangeMatch[4]);
        if (start == null || end == null)
            return null;
        return start <= end ? { start, end } : { start: end, end: start };
    }
    const pointMatch = normalized.match(/(\d{1,2}):(\d{2})/);
    if (!pointMatch)
        return null;
    const point = parseClockToMinutes(pointMatch[1], pointMatch[2]);
    if (point == null)
        return null;
    return { start: point, end: point };
}
const EXACT_MATCH_TOLERANCE_MINUTES = 45;
const APPROX_MATCH_TOLERANCE_MINUTES = 120;
function rangesOverlapWithTolerance(a, b, toleranceMinutes) {
    const aStart = a.start - toleranceMinutes;
    const aEnd = a.end + toleranceMinutes;
    const bStart = b.start - toleranceMinutes;
    const bEnd = b.end + toleranceMinutes;
    return aStart <= bEnd && bStart <= aEnd;
}
function isExactTimeMatch(timeA, timeB) {
    const a = parseTimeRangeForMatch(timeA);
    const b = parseTimeRangeForMatch(timeB);
    if (!a || !b)
        return false;
    return rangesOverlapWithTolerance(a, b, EXACT_MATCH_TOLERANCE_MINUTES);
}
/** Чи є приблизний збіг часу (перетин з допуском ±2 години). */
function isApproximateTimeMatch(timeA, timeB) {
    const a = parseTimeRangeForMatch(timeA);
    const b = parseTimeRangeForMatch(timeB);
    if (!a || !b)
        return false;
    return rangesOverlapWithTolerance(a, b, APPROX_MATCH_TOLERANCE_MINUTES);
}
/** Класифікація збігу часу: точний (±45 хв), приблизний (±2 год), або лише той самий день. */
function resolveMatchType(timeA, timeB) {
    if (isExactTimeMatch(timeA, timeB))
        return 'exact';
    if (isApproximateTimeMatch(timeA, timeB))
        return 'approximate';
    return 'same_day';
}
/** Діапазон хвилин від початку доби для фільтра /allrides по часу. */
const ALLRIDES_TIME_SLOTS = {
    morning: { start: 0, end: 12 * 60 }, // до 12:00
    afternoon: { start: 12 * 60, end: 18 * 60 }, // 12:00–18:00
    evening: { start: 18 * 60, end: 24 * 60 }, // після 18:00
};
function allridesListingMatchesTimeSlot(departureTime, slot) {
    const range = parseTimeRangeForMatch(departureTime);
    if (!range)
        return false; // без часу не показуємо в слоті
    const { start: s, end: e } = ALLRIDES_TIME_SLOTS[slot];
    return range.start < e && range.end > s;
}
/** Одна дата (YYYY-MM-DD) для порівняння — локальна доба процесу, як і в мержі/пошуку (trip-day.ts). */
function toDateKey(d) {
    return (0, trip_day_1.tripDayKey)(d);
}
async function loadItineraryPointIds(tripRouteId) {
    if (tripRouteId == null)
        return null;
    // Спершу кеш каталогу (без запиту), потім БД — для стабів без tripRoute у тестах
    const cached = (await (0, catalog_cache_1.getCatalog)(tgPrisma)).itineraryByRouteId.get(tripRouteId);
    if (cached && cached.length)
        return cached;
    if (!tgPrisma.tripRouteStop)
        return null;
    const stops = await tgPrisma.tripRouteStop.findMany({
        where: { tripRouteId },
        select: { pointId: true, position: true },
        orderBy: { position: 'asc' },
    });
    if (!stops.length)
        return null;
    return (0, poputky_od_1.orderedPointIdsFromStops)(stops);
}
/** Знайти активні оголошення пасажирів: exact OD або along driver's itinerary; дата збігається. */
async function findMatchingPassengersForDriver(driverListing) {
    const itineraryPointIds = await loadItineraryPointIds(driverListing.tripRouteId);
    // Кандидати звужені в SQL (OD-пари підвідрізків маршруту водія + legacy route), доба — локальна
    const passengers = await (0, poputky_match_1.findMatchCandidates)(tgPrisma, { ...driverListing, listingType: 'driver' });
    const driverTime = driverListing.departureTime;
    const out = [];
    for (const p of passengers) {
        const routeMatchKind = (0, poputky_od_1.classifyPoputkyRouteMatch)({
            driver: {
                route: driverListing.route,
                fromPointId: driverListing.fromPointId,
                toPointId: driverListing.toPointId,
                itineraryPointIds,
            },
            passenger: {
                route: p.route,
                fromPointId: p.fromPointId,
                toPointId: p.toPointId,
            },
        });
        if (!routeMatchKind)
            continue;
        out.push({
            listing: p,
            matchType: resolveMatchType(driverTime, p.departureTime),
            routeMatchKind,
        });
    }
    return out;
}
/** Знайти активні оголошення водіїв: exact OD або passenger OD along driver's itinerary. */
async function findMatchingDriversForPassenger(passengerListing) {
    // Кандидати звужені в SQL (точна OD-пара, маршрути з цим відрізком, legacy route), доба — локальна
    const drivers = await (0, poputky_match_1.findMatchCandidates)(tgPrisma, { ...passengerListing, listingType: 'passenger' });
    const passengerTime = passengerListing.departureTime;
    const itineraryCache = new Map();
    const out = [];
    for (const d of drivers) {
        let itineraryPointIds = null;
        if (d.tripRouteId != null) {
            if (itineraryCache.has(d.tripRouteId)) {
                itineraryPointIds = itineraryCache.get(d.tripRouteId) ?? null;
            }
            else {
                itineraryPointIds = await loadItineraryPointIds(d.tripRouteId);
                itineraryCache.set(d.tripRouteId, itineraryPointIds);
            }
        }
        const routeMatchKind = (0, poputky_od_1.classifyPoputkyRouteMatch)({
            driver: {
                route: d.route,
                fromPointId: d.fromPointId,
                toPointId: d.toPointId,
                itineraryPointIds,
            },
            passenger: {
                route: passengerListing.route,
                fromPointId: passengerListing.fromPointId,
                toPointId: passengerListing.toPointId,
            },
        });
        if (!routeMatchKind)
            continue;
        out.push({
            listing: d,
            matchType: resolveMatchType(passengerTime, d.departureTime),
            routeMatchKind,
        });
    }
    return out;
}
let sendMatchMessageToPersonTestStub = null;
/** Юніт-тести: підміна доставки match-повідомлень (інакше без бота завжди failed). */
function setSendMatchMessageToPersonForTests(stub) {
    sendMatchMessageToPersonTestStub = stub;
}
async function sendMatchMessageToPerson(phone, messageHtml, botOptions) {
    if (sendMatchMessageToPersonTestStub) {
        return sendMatchMessageToPersonTestStub(phone, messageHtml, botOptions);
    }
    const normalizedPhone = (0, exports.normalizePhone)(phone);
    const chatId = await (0, exports.getChatIdByPhone)(phone);
    if (chatId && bot) {
        let botSendErr = null;
        const sent = await bot
            .sendMessage(chatId, messageHtml, {
            parse_mode: 'HTML',
            ...(botOptions?.replyMarkup ? { reply_markup: botOptions.replyMarkup } : {}),
        })
            .then(() => true)
            .catch((e) => {
            botSendErr = e;
            return false;
        });
        if (!sent && botSendErr) {
            await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, botSendErr, {
                chatId,
                normalizedPhone,
            });
        }
        if (sent)
            return { sent: true, via: 'bot' };
    }
    if (botOptions?.forceBotOnly)
        return { sent: false, via: 'none' };
    // Безкоштовний канал: особистий акаунт (Telethon) — по @username або номеру. Вимикач — адмінка «Сповіщення».
    const userSettings = isTelegramUserSenderEnabled() ? await (0, notification_settings_1.getNotificationSettings)(tgPrisma).catch(() => null) : null;
    if (isTelegramUserSenderEnabled() && userSettings?.tgUserMatchEnabled !== false) {
        const person = await (0, exports.getPersonByPhone)(phone).catch(() => null);
        const ok = await sendMessageViaUserAccount(phone, messageHtml, {
            telegramUsername: person?.telegramUsername ?? null,
            telegramUserId: person?.telegramUserId ?? null,
            purpose: 'match',
        }).catch(() => false);
        if (ok)
            return { sent: true, via: 'user' };
    }
    // Платний фолбек: SMS через TurboSMS (усі запобіжники всередині sendPaidFallbackSms).
    if (botOptions?.smsFallbackText) {
        const r = await (0, sms_fallback_1.sendPaidFallbackSms)(tgPrisma, {
            phone,
            text: botOptions.smsFallbackText,
            useCase: 'match',
            matchType: botOptions.matchType,
            context: botOptions.smsContext,
        });
        if (r.sent)
            return { sent: true, via: 'sms' };
    }
    return { sent: false, via: 'none' };
}
/** Короткий plain-text для платного SMS про збіг (без HTML, «голий» номер, лише ім'я). */
function buildMatchSms(counterpart, kind) {
    const who = kind === 'driver' ? 'водій' : 'пасажир';
    const name = (0, person_name_1.firstNameOnly)(counterpart.senderName) ?? (kind === 'driver' ? 'Водій' : 'Пасажир');
    const time = counterpart.departureTime ? ` ${counterpart.departureTime}` : '';
    const tel = '+' + (0, exports.normalizePhone)(counterpart.phone);
    return (`Попутка ${getRouteName(counterpart.route)} ${formatDate(counterpart.date)}${time}: ` +
        `є ${who} ${name}, тел ${tel}. ` +
        `${(0, site_domains_1.siteUrlForRoute)(counterpart.route)}`);
}
async function sleepTelethonBatchDelay() {
    if (isTelegramUserSenderEnabled()) {
        await new Promise((r) => setTimeout(r, 1500));
    }
}
/** Пасажир отримує повідомлення про водія для пари (дедуп у БД). */
async function notifyPassengerAboutDriverPair(driverListing, passengerListing, matchType, routeMatchKind = 'exact') {
    const row = await tgPrisma.viberMatchPairNotification.findUnique({
        where: {
            passengerListingId_driverListingId: {
                passengerListingId: passengerListing.id,
                driverListingId: driverListing.id,
            },
        },
    });
    if (row?.passengerNotifiedAt)
        return { kind: 'skipped' };
    const timeLabel = matchType === 'exact'
        ? '🎯 Пряме співпадіння (час близький, ±45 хв)'
        : matchType === 'approximate'
            ? '📌 Приблизне співпадіння (час близький, ±2 год)'
            : '🗓️ Поїздки цього дня';
    const alongNote = routeMatchKind === 'along_route' ? ' · по дорозі (підмаршрут)' : '';
    const label = `${timeLabel}${alongNote}`;
    const msg = `${label}: з\'явився водій на ваш маршрут і дату.\n\n` +
        `🛣 ${getRouteName(driverListing.route)}\n` +
        `📅 ${formatDate(driverListing.date)}\n` +
        (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
        (driverListing.seats != null ? `🎫 ${driverListing.seats} місць\n` : '') +
        `👤 ${(0, person_name_1.displayName)(driverListing.senderName, 'Водій')}\n` +
        `📞 ${formatPhoneTelLink(driverListing.phone)}` +
        (driverListing.notes ? `\n📝 ${driverListing.notes}` : '') +
        (matchType === 'exact'
            ? '\n\n_Натисніть кнопку нижче — водій отримає запит і матиме 1 годину на підтвердження._'
            : '');
    const replyMarkup = matchType === 'exact'
        ? {
            inline_keyboard: [
                [
                    {
                        text: `🎫 Забронювати у ${(0, person_name_1.displayName)(driverListing.senderName, 'водія')}`,
                        callback_data: `vibermatch_book_${passengerListing.id}_${driverListing.id}`,
                    },
                ],
            ],
        }
        : undefined;
    const smsFallbackText = buildMatchSms(driverListing, 'driver');
    const result = await sendMatchMessageToPerson(passengerListing.phone, msg, matchType === 'same_day'
        ? { ...(replyMarkup ? { replyMarkup } : {}), forceBotOnly: true }
        : {
            ...(replyMarkup ? { replyMarkup } : {}),
            matchType,
            smsFallbackText,
            smsContext: { type: 'viberListing', id: passengerListing.id },
        });
    if (!result.sent)
        return { kind: 'failed' };
    await tgPrisma.viberMatchPairNotification.upsert({
        where: {
            passengerListingId_driverListingId: {
                passengerListingId: passengerListing.id,
                driverListingId: driverListing.id,
            },
        },
        create: {
            passengerListingId: passengerListing.id,
            driverListingId: driverListing.id,
            passengerNotifiedAt: new Date(),
        },
        update: { passengerNotifiedAt: new Date() },
    });
    return { kind: 'sent', via: result.via === 'none' ? 'bot' : result.via };
}
/** Водій отримує повідомлення про пасажира для пари (дедуп у БД). */
async function notifyDriverAboutPassengerPair(driverListing, passengerListing, matchType, routeMatchKind = 'exact') {
    const row = await tgPrisma.viberMatchPairNotification.findUnique({
        where: {
            passengerListingId_driverListingId: {
                passengerListingId: passengerListing.id,
                driverListingId: driverListing.id,
            },
        },
    });
    if (row?.driverNotifiedAt)
        return { kind: 'skipped' };
    const timeLabel = matchType === 'exact'
        ? '🎯 Пряме співпадіння (час близький, ±45 хв)'
        : matchType === 'approximate'
            ? '📌 Приблизне співпадіння (час близький, ±2 год)'
            : '🗓️ Поїздки цього дня';
    const alongNote = routeMatchKind === 'along_route' ? ' · по дорозі (підмаршрут)' : '';
    const label = `${timeLabel}${alongNote}`;
    const msg = `${label}: новий запит пасажира на ваш маршрут і дату.\n\n` +
        `🛣 ${getRouteName(passengerListing.route)}\n` +
        `📅 ${formatDate(passengerListing.date)}\n` +
        (passengerListing.departureTime ? `🕐 ${passengerListing.departureTime}\n` : '') +
        `👤 ${(0, person_name_1.displayName)(passengerListing.senderName, 'Пасажир')}\n` +
        `📞 ${formatPhoneTelLink(passengerListing.phone)}` +
        (passengerListing.notes ? `\n📝 ${passengerListing.notes}` : '');
    const replyMarkup = matchType === 'exact'
        ? {
            inline_keyboard: [
                [
                    {
                        text: `🤝 Запропонувати ${(0, person_name_1.displayName)(passengerListing.senderName, 'пасажиру')}`,
                        callback_data: `vibermatch_book_driver_${driverListing.id}_${passengerListing.id}`,
                    },
                ],
            ],
        }
        : undefined;
    const smsFallbackText = buildMatchSms(passengerListing, 'passenger');
    const result = await sendMatchMessageToPerson(driverListing.phone, msg, matchType === 'same_day'
        ? { ...(replyMarkup ? { replyMarkup } : {}), forceBotOnly: true }
        : {
            ...(replyMarkup ? { replyMarkup } : {}),
            matchType,
            smsFallbackText,
            smsContext: { type: 'viberListing', id: driverListing.id },
        });
    if (!result.sent)
        return { kind: 'failed' };
    await tgPrisma.viberMatchPairNotification.upsert({
        where: {
            passengerListingId_driverListingId: {
                passengerListingId: passengerListing.id,
                driverListingId: driverListing.id,
            },
        },
        create: {
            passengerListingId: passengerListing.id,
            driverListingId: driverListing.id,
            driverNotifiedAt: new Date(),
        },
        update: { driverNotifiedAt: new Date() },
    });
    return { kind: 'sent', via: result.via === 'none' ? 'bot' : result.via };
}
async function sendAdminNewListingMatchReport(listingId, listingType, pairCount, stats) {
    if (pairCount === 0 || !bot || !adminChatId)
        return;
    // Після merge усі пари часто лише «skipped» — не засмічуємо адмін-чат
    if (stats.sent === 0 && stats.failed === 0)
        return;
    const typeUa = listingType === 'driver' ? 'водій' : 'пасажир';
    const targetUa = listingType === 'driver' ? 'пасажирів' : 'водіїв';
    const smsLine = stats.smsSent ? `\n• З них через платний SMS: ${stats.smsSent}` : '';
    await bot
        .sendMessage(adminChatId, `🔔 <b>Збіги після збереження оголошення</b> #${listingId} (${typeUa})\n\n` +
        `• Пар по маршруту/даті: ${pairCount}\n` +
        `• Сповіщено ${targetUa} (бот або ваш акаунт): надіслано ${stats.sent}, уже отримували цю пару: ${stats.skipped}, не доставлено: ${stats.failed}` +
        smsLine, { parse_mode: 'HTML' })
        .catch(() => { });
}
/** Після додавання поїздки водія: сповістити водія та всіх пасажирів, що збігаються. */
/** Викликати після створення оголошення водія (бот або адмінка). driverChatId — якщо є (з бота), сповістимо водія про збіги. */
async function notifyMatchingPassengersForNewDriver(driverListing, driverChatId) {
    const matches = await findMatchingPassengersForDriver(driverListing);
    if (matches.length === 0)
        return;
    const { exact: exactList, approximate: approxList, same_day: sameDayList } = (0, match_notify_format_1.groupListingsByMatchType)(matches);
    const passengerLine = (p) => (0, match_notify_format_1.formatCounterpartLine)('passenger', {
        name: (0, person_name_1.displayName)(p.senderName, 'Пасажир'),
        phoneHtml: formatPhoneTelLink(p.phone),
        departureTime: p.departureTime,
        notes: p.notes,
    });
    if (driverChatId && exactList.length > 0) {
        const lines = exactList.map(passengerLine).join('\n');
        const confirmButtons = exactList.map((p) => ([
            { text: `🤝 Запропонувати ${(0, person_name_1.displayName)(p.senderName, 'пасажиру')}`, callback_data: `vibermatch_book_driver_${driverListing.id}_${p.id}` }
        ]));
        await bot?.sendMessage(driverChatId, '🎯 <b>Пряме співпадіння: знайшли пасажирів на вашу дату та маршрут (перетин з допуском ±45 хв)</b>\n\n' +
            lines +
            '\n\n_Натисніть кнопку, щоб надіслати пасажиру запит на підтвердження (1 година)._', { parse_mode: 'HTML', reply_markup: { inline_keyboard: confirmButtons } }).catch(() => { });
    }
    if (driverChatId && approxList.length > 0) {
        const lines = approxList.map(passengerLine).join('\n');
        await bot?.sendMessage(driverChatId, '📌 <b>Приблизне співпадіння (перетин з допуском ±2 год)</b>\n\n' + lines, { parse_mode: 'HTML' }).catch(() => { });
    }
    if (driverChatId && sameDayList.length > 0) {
        const lines = sameDayList.map(passengerLine).join('\n');
        await bot?.sendMessage(driverChatId, '🗓️ <b>Поїздки цього дня (маршрут і дата збігаються, але час не перетинається навіть з допуском ±2 год)</b>\n\n' + lines, { parse_mode: 'HTML' }).catch(() => { });
    }
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    let smsSent = 0;
    for (const { listing: p, matchType, routeMatchKind } of matches) {
        const out = await notifyPassengerAboutDriverPair(driverListing, { id: p.id, phone: p.phone }, matchType, routeMatchKind);
        if (out.kind === 'sent') {
            sent++;
            if (out.via === 'sms')
                smsSent++;
        }
        else if (out.kind === 'skipped')
            skipped++;
        else
            failed++;
        await sleepTelethonBatchDelay();
    }
    await sendAdminNewListingMatchReport(driverListing.id, 'driver', matches.length, { sent, skipped, failed, smsSent });
}
/** Викликати після створення запиту пасажира (бот або адмінка). passengerChatId — якщо є (з бота), сповістимо пасажира про збіги. */
async function notifyMatchingDriversForNewPassenger(passengerListing, passengerChatId) {
    const matches = await findMatchingDriversForPassenger(passengerListing);
    if (matches.length === 0)
        return;
    const { exact: exactList, approximate: approxList, same_day: sameDayList } = (0, match_notify_format_1.groupListingsByMatchType)(matches);
    const driverLine = (d) => (0, match_notify_format_1.formatCounterpartLine)('driver', {
        name: (0, person_name_1.displayName)(d.senderName, 'Водій'),
        phoneHtml: formatPhoneTelLink(d.phone),
        departureTime: d.departureTime,
        notes: d.notes,
        seatsLabel: d.seats != null ? `${d.seats} місць` : '—',
    });
    if (passengerChatId && exactList.length > 0) {
        const lines = exactList.map(driverLine).join('\n');
        const bookButtons = exactList.map((d) => [
            { text: `🎫 Забронювати у ${(0, person_name_1.displayName)(d.senderName, 'водія')}`, callback_data: `vibermatch_book_${passengerListing.id}_${d.id}` }
        ]);
        await bot?.sendMessage(passengerChatId, '🎯 <b>Пряме співпадіння: знайшли водіїв на вашу дату та маршрут (перетин з допуском ±45 хв)</b>\n\n' + lines + '\n\n_Натисніть кнопку нижче — водій отримає запит і матиме 1 год на підтвердження._', { parse_mode: 'HTML', reply_markup: { inline_keyboard: bookButtons } }).catch(() => { });
    }
    if (passengerChatId && approxList.length > 0) {
        const lines = approxList.map(driverLine).join('\n');
        await bot?.sendMessage(passengerChatId, '📌 <b>Приблизне співпадіння (перетин з допуском ±2 год)</b>\n\n' + lines, { parse_mode: 'HTML' }).catch(() => { });
    }
    if (passengerChatId && sameDayList.length > 0) {
        const lines = sameDayList.map(driverLine).join('\n');
        await bot?.sendMessage(passengerChatId, '🗓️ <b>Поїздки цього дня (маршрут і дата збігаються, але час не перетинається навіть з допуском ±2 год)</b>\n\n' + lines, { parse_mode: 'HTML' }).catch(() => { });
    }
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    let smsSent = 0;
    for (const { listing: d, matchType, routeMatchKind } of matches) {
        const out = await notifyDriverAboutPassengerPair({ id: d.id, phone: d.phone }, passengerListing, matchType, routeMatchKind);
        if (out.kind === 'sent') {
            sent++;
            if (out.via === 'sms')
                smsSent++;
        }
        else if (out.kind === 'skipped')
            skipped++;
        else
            failed++;
        await sleepTelethonBatchDelay();
    }
    await sendAdminNewListingMatchReport(passengerListing.id, 'passenger', matches.length, { sent, skipped, failed, smsSent });
}
// --- Робота з Person (єдина база людей) ---
/** Знайти людину за нормалізованим номером телефону */
const getPersonByPhone = async (phone) => {
    const normalized = (0, exports.normalizePhone)(phone);
    return tgPrisma.person.findUnique({
        where: { phoneNormalized: normalized }
    });
};
exports.getPersonByPhone = getPersonByPhone;
/** Знайти людину за Telegram userId або chatId */
const getPersonByTelegram = async (userId, chatId) => {
    const or = [];
    if (userId && userId !== '0' && userId.trim() !== '')
        or.push({ telegramUserId: userId });
    if (chatId && chatId !== '0' && chatId.trim() !== '')
        or.push({ telegramChatId: chatId });
    if (or.length === 0)
        return null;
    return tgPrisma.person.findFirst({ where: { OR: or } });
};
exports.getPersonByTelegram = getPersonByTelegram;
/**
 * Майбутні бронювання, де у користувача забронювали як у водія (для /mybookings).
 * Повертає бронювання з source viber_match по оголошеннях водія цього користувача.
 */
const getDriverFutureBookingsForMybookings = async (userId, chatId, sinceDate) => {
    const person = await (0, exports.getPersonByTelegram)(userId, chatId);
    if (!person)
        return [];
    const myDriverListingIds = (await tgPrisma.viberListing.findMany({
        where: { personId: person.id, listingType: 'driver' },
        select: { id: true }
    })).map((l) => l.id);
    if (myDriverListingIds.length === 0)
        return [];
    return tgPrisma.booking.findMany({
        where: {
            viberListingId: { in: myDriverListingIds },
            date: { gte: sinceDate }
        },
        orderBy: { date: 'asc' },
        take: 10
    });
};
exports.getDriverFutureBookingsForMybookings = getDriverFutureBookingsForMybookings;
/**
 * Знайти або створити Person за номером; опційно оновити fullName та Telegram.
 * Повертає Person (phoneNormalized для відображення можна форматувати окремо).
 */
const findOrCreatePersonByPhone = async (phone, options) => {
    const normalized = (0, exports.normalizePhone)(phone);
    const fullName = options?.fullName != null && String(options.fullName).trim() !== ''
        ? String(options.fullName).trim()
        : null;
    const existing = await tgPrisma.person.findUnique({
        where: { phoneNormalized: normalized },
        select: { id: true, phoneBlockedAt: true },
    });
    const created = !existing;
    // Заблокованій людині не перепідв'язуємо Telegram — інакше сповіщення за chatId ожили б.
    // Увага: phoneBlockedAt НЕ скидається разом із telegramBotBlockedAt нижче — це різні речі.
    const isBlocked = existing?.phoneBlockedAt != null;
    const person = await tgPrisma.person.upsert({
        where: { phoneNormalized: normalized },
        create: {
            phoneNormalized: normalized,
            fullName,
            telegramChatId: options?.telegramChatId ?? null,
            telegramUserId: options?.telegramUserId ?? null,
            telegramUsername: options?.telegramUsername ?? null,
        },
        update: {
            ...(fullName != null && { fullName }),
            ...(!isBlocked && options?.telegramChatId != null && {
                telegramChatId: options.telegramChatId,
                // Знову підписався на бота — скидаємо мітку блоку (наступний блок знову «перший»)
                ...(options.telegramChatId.trim() !== '' && options.telegramChatId !== '0'
                    ? { telegramBotBlockedAt: null }
                    : {}),
            }),
            ...(!isBlocked && options?.telegramUserId != null && { telegramUserId: options.telegramUserId }),
            ...(!isBlocked && options?.telegramUsername != null && { telegramUsername: options.telegramUsername }),
        },
    });
    return { id: person.id, phoneNormalized: person.phoneNormalized, fullName: person.fullName, created };
};
exports.findOrCreatePersonByPhone = findOrCreatePersonByPhone;
/** Знайти людину за Telegram @username (з @ або без). */
const getPersonByTelegramUsername = async (username) => {
    const normalized = (0, telegram_contact_1.normalizeTelegramUsername)(username);
    if (!normalized)
        return null;
    return tgPrisma.person.findFirst({
        where: {
            OR: [{ telegramUsername: normalized }, { telegramUsername: `@${normalized}` }],
        },
    });
};
exports.getPersonByTelegramUsername = getPersonByTelegramUsername;
/** Наступний технічний номер 380010000000, 380010000001, … для username-only контактів. */
async function getNextTechnicalPhoneNumber() {
    const latest = await tgPrisma.person.findFirst({
        where: { phoneNormalized: { startsWith: '3800100' } },
        orderBy: { phoneNormalized: 'desc' },
        select: { phoneNormalized: true },
    });
    if (!latest)
        return telegram_contact_1.TECHNICAL_PHONE_PREFIX;
    return (BigInt(latest.phoneNormalized) + 1n).toString();
}
/**
 * Знайти або створити Person за Telegram @username.
 * Якщо не знайдено — новий Person з технічним номером (380010000000+).
 */
const findOrCreatePersonByTelegramUsername = async (username, options) => {
    const normalizedUsername = (0, telegram_contact_1.normalizeTelegramUsername)(username);
    if (!normalizedUsername) {
        throw new Error('Empty telegram username');
    }
    const fullName = options?.fullName != null && String(options.fullName).trim() !== '' ? String(options.fullName).trim() : null;
    const existing = await (0, exports.getPersonByTelegramUsername)(normalizedUsername);
    if (existing) {
        const updates = {};
        if (fullName && !existing.fullName?.trim())
            updates.fullName = fullName;
        if (!existing.telegramUsername?.trim())
            updates.telegramUsername = normalizedUsername;
        if (Object.keys(updates).length > 0) {
            await tgPrisma.person.update({ where: { id: existing.id }, data: updates });
        }
        return {
            id: existing.id,
            phoneNormalized: existing.phoneNormalized,
            fullName: updates.fullName ?? existing.fullName,
            telegramUsername: existing.telegramUsername ?? normalizedUsername,
        };
    }
    const phoneNormalized = await getNextTechnicalPhoneNumber();
    const person = await tgPrisma.person.create({
        data: {
            phoneNormalized,
            fullName,
            telegramUsername: normalizedUsername,
        },
    });
    return {
        id: person.id,
        phoneNormalized: person.phoneNormalized,
        fullName: person.fullName,
        telegramUsername: person.telegramUsername,
    };
};
exports.findOrCreatePersonByTelegramUsername = findOrCreatePersonByTelegramUsername;
/**
 * Знайти або створити Person за числовим Telegram-id (автор групи без username і номера).
 * Новий Person отримує технічний номер (380010000000+). Коли людина потім натисне /start у боті,
 * `getPersonByTelegram(userId, …)` знайде саме цей Person і допише telegramChatId — далі все йде через бота.
 */
const findOrCreatePersonByTelegramUserId = async (telegramUserId, options) => {
    const userId = telegramUserId.trim();
    if (!/^\d{3,20}$/.test(userId) || userId === '0')
        throw new Error('Invalid telegram user id');
    const fullName = options?.fullName != null && String(options.fullName).trim() !== '' ? String(options.fullName).trim() : null;
    const existing = await tgPrisma.person.findFirst({ where: { telegramUserId: userId }, orderBy: { id: 'asc' } });
    if (existing) {
        if (fullName && !existing.fullName?.trim()) {
            await tgPrisma.person.update({ where: { id: existing.id }, data: { fullName } });
        }
        return { id: existing.id, phoneNormalized: existing.phoneNormalized, fullName: existing.fullName ?? fullName };
    }
    const phoneNormalized = await getNextTechnicalPhoneNumber();
    const person = await tgPrisma.person.create({ data: { phoneNormalized, fullName, telegramUserId: userId } });
    return { id: person.id, phoneNormalized: person.phoneNormalized, fullName: person.fullName };
};
exports.findOrCreatePersonByTelegramUserId = findOrCreatePersonByTelegramUserId;
/** Оновити Telegram у Person та у всіх бронюваннях з тим же номером (і привʼязати їх до Person). */
async function updatePersonAndBookingsTelegram(personId, chatId, userId) {
    await tgPrisma.person.update({
        where: { id: personId },
        data: {
            telegramChatId: chatId,
            telegramUserId: userId,
            telegramBotBlockedAt: null,
        },
    });
    const person = await tgPrisma.person.findUnique({ where: { id: personId }, select: { phoneNormalized: true } });
    if (!person)
        return;
    const allBookings = await tgPrisma.booking.findMany({ select: { id: true, phone: true, personId: true } });
    const samePhone = allBookings.filter((b) => (0, exports.normalizePhone)(b.phone) === person.phoneNormalized);
    for (const b of samePhone) {
        await tgPrisma.booking.update({
            where: { id: b.id },
            data: { telegramChatId: chatId, telegramUserId: userId, personId },
        });
    }
}
/**
 * Останні 9 цифр номера (без коду країни) для SQL-фільтра `contains` по Booking.phone,
 * де номер лежить у довільному форматі («+380 50 111 22 33», «0501112233»…).
 */
function phoneTailForLookup(phone) {
    const digits = (0, exports.normalizePhone)(phone).replace(/\D/g, '');
    return digits.length >= 9 ? digits.slice(-9) : '';
}
/**
 * Отримати ім'я (ім'я + прізвище): спочатку з Person, інакше з Booking.
 */
const getNameByPhone = async (phone) => {
    const person = await (0, exports.getPersonByPhone)(phone);
    if (person?.fullName?.trim())
        return person.fullName.trim();
    // Booking.phone зберігається як ввів користувач — звужуємо по «хвосту» номера в SQL,
    // а точне порівняння робимо після нормалізації (раніше — 500 останніх рядків у пам'ять).
    const tail = phoneTailForLookup(phone);
    if (!tail)
        return null;
    const bookings = await tgPrisma.booking.findMany({
        where: { phone: { contains: tail } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { phone: true, name: true },
    });
    const match = bookings.find((b) => (0, exports.normalizePhone)(b.phone) === (0, exports.normalizePhone)(phone));
    return match?.name?.trim() ?? null;
};
exports.getNameByPhone = getNameByPhone;
/**
 * Отримати номер телефону користувача: спочатку з Person за Telegram, інакше з Booking.
 */
const getPhoneByTelegramUser = async (userId, chatId) => {
    const person = await (0, exports.getPersonByTelegram)(userId, chatId);
    if (person)
        return person.phoneNormalized;
    const booking = await tgPrisma.booking.findFirst({
        where: {
            OR: [{ telegramUserId: userId }, { telegramChatId: chatId }],
        },
        orderBy: { createdAt: 'desc' },
        select: { phone: true },
    });
    return booking?.phone ?? null;
};
exports.getPhoneByTelegramUser = getPhoneByTelegramUser;
/**
 * Форматування дати для українського формату
 */
const formatDate = (date) => {
    return new Intl.DateTimeFormat('uk-UA', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).format(date);
};
/** Для inline-модуля та зовнішніх викликів */
exports.formatTelegramDate = formatDate;
/**
 * Формат номера для відображення в Telegram: +380(67)4476844 (без пропусків, оператор у дужках).
 * Український формат 380XXXXXXXXX: 38 + 0 (трак) + XX (оператор 2 цифри) + 7 цифр.
 */
function formatPhoneDisplay(phone) {
    const normalized = (0, exports.normalizePhone)(phone ?? '');
    if (normalized.length === 12 && normalized.startsWith('38')) {
        return `+380(${normalized.slice(3, 5)})${normalized.slice(5)}`;
    }
    if (normalized.length >= 10)
        return '+' + normalized;
    return (phone ?? '').trim() || '—';
}
/** Короткий номер для кнопки: 097…5645 (0XX + останні 4 цифри) */
function formatShortPhoneForButton(phone) {
    const normalized = (0, exports.normalizePhone)(phone ?? '');
    if (normalized.length >= 7) {
        const prefix = normalized.startsWith('38') ? '0' + normalized.slice(2, 5) : normalized.slice(0, 3);
        const last4 = normalized.slice(-4);
        return `${prefix}…${last4}`;
    }
    return normalized ? normalized.slice(-4) || '—' : '—';
}
/** Обрізати текст для кнопки Telegram (ліміт ~64 байти) */
function truncateForButton(name, maxLen = 18) {
    const t = (name || '').trim();
    if (t.length <= maxLen)
        return t;
    return t.slice(0, maxLen - 1) + '…';
}
/**
 * Клікабельний номер телефону для Telegram (HTML): <a href="tel:+38...">+380(XX)YYYYYYY</a>
 */
function formatPhoneTelLink(phone) {
    const p = (phone ?? '').trim();
    if (!p)
        return '—';
    if ((0, telegram_contact_1.isTelegramUsernameContact)(p)) {
        return (0, telegram_contact_1.formatTelegramContactHtmlLink)(p);
    }
    if ((0, telegram_contact_1.isTechnicalPlaceholderPhone)(p))
        return '—';
    const digits = '+' + (0, exports.normalizePhone)(p);
    const display = formatPhoneDisplay(p);
    const displayEscaped = display.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<a href="tel:${digits}">${displayEscaped}</a>`;
}
/**
 * Отримання назви маршруту з OD slug (будь-які міста з каталогу).
 */
const getRouteName = (route) => (0, poputky_od_1.formatOdRouteLabel)(route, poputky_od_1.DEFAULT_POINT_LABELS_UK);
exports.getTelegramRouteName = getRouteName;
async function loadPoputkyPoints() {
    return tgPrisma.tripPoint.findMany({
        where: { appearInPoputky: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, code: true, nameUk: true },
    });
}
function buildPoputkyFromKeyboard(prefix, points) {
    const rows = points.map((p) => [{ text: `📍 ${p.nameUk}`, callback_data: `${prefix}_from_${p.code}` }]);
    rows.push([{ text: '❌ Скасувати', callback_data: `${prefix}_cancel` }]);
    return { inline_keyboard: rows };
}
function buildPoputkyToKeyboard(prefix, points, fromCode) {
    const rows = points
        .filter((p) => p.code !== fromCode)
        .map((p) => [{ text: `📍 ${p.nameUk}`, callback_data: `${prefix}_to_${p.code}` }]);
    rows.push([{ text: '❌ Скасувати', callback_data: `${prefix}_cancel` }]);
    return { inline_keyboard: rows };
}
/** Напрямки для електрички — fallback; primary = listOdPairs(). */
const BOOK_DIRECTION_OPTIONS_FALLBACK = [
    { route: 'Kyiv-Malyn', label: 'Київ → Малин' },
    { route: 'Malyn-Kyiv', label: 'Малин → Київ' },
    { route: 'Malyn-Zhytomyr', label: 'Малин → Житомир' },
    { route: 'Zhytomyr-Malyn', label: 'Житомир → Малин' },
    { route: 'Korosten-Malyn', label: 'Коростень → Малин' },
    { route: 'Malyn-Korosten', label: 'Малин → Коростень' },
];
async function loadBookDirectionOptions() {
    try {
        const pairs = await (0, poputky_od_1.listOdPairs)(tgPrisma);
        if (pairs.length) {
            return pairs.map((p) => ({
                route: `${p.fromCode}-${p.toCode}`,
                label: p.labelUk,
            }));
        }
    }
    catch (err) {
        console.error('loadBookDirectionOptions failed', err);
    }
    return BOOK_DIRECTION_OPTIONS_FALLBACK;
}
async function buildBookDirectionKeyboard(prefix, emoji) {
    const options = await loadBookDirectionOptions();
    return {
        inline_keyboard: [
            ...options.map((d) => [
                { text: `${emoji} ${d.label}`, callback_data: `${prefix}_${d.route}` },
            ]),
            [
                { text: '⬅️ Назад', callback_data: 'book_type_back' },
                { text: '❌ Скасувати', callback_data: 'book_cancel' },
            ],
        ],
    };
}
function buildBookTypeKeyboard() {
    return {
        inline_keyboard: [
            [{ text: '🚌 Маршрутка', callback_data: 'book_type_marshrutka' }],
            [{ text: '🚆 Електричка', callback_data: 'book_type_elektrichka' }],
            [{ text: '❌ Скасувати', callback_data: 'book_cancel' }],
        ],
    };
}
async function loadMarshrutkaOdPoints() {
    return tgPrisma.tripPoint.findMany({
        where: { appearInFromTo: true },
        select: { id: true, code: true, nameUk: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
}
function buildBookOdFromKeyboard(points) {
    const rows = points.map((p) => [{ text: `📍 ${p.nameUk}`, callback_data: `book_m_from_${p.code}` }]);
    rows.push([
        { text: '⬅️ Назад', callback_data: 'book_type_back' },
        { text: '❌ Скасувати', callback_data: 'book_cancel' },
    ]);
    return { inline_keyboard: rows };
}
function buildBookOdToKeyboard(points, fromCode) {
    const rows = points
        .filter((p) => p.code !== fromCode)
        .map((p) => [{ text: `📍 ${p.nameUk}`, callback_data: `book_m_to_${fromCode}_${p.code}` }]);
    rows.push([
        { text: '⬅️ Назад', callback_data: 'book_type_marshrutka' },
        { text: '❌ Скасувати', callback_data: 'book_cancel' },
    ]);
    return { inline_keyboard: rows };
}
function odPairLabel(fromName, toName) {
    return `${fromName} → ${toName}`;
}
function parseBookOdDateCallback(data, prefix) {
    if (!data.startsWith(prefix))
        return null;
    const parts = data.slice(prefix.length).split('_');
    if (parts.length < 5)
        return null;
    const dateYmd = parts.slice(-3).join('-');
    const fromCode = parts[0];
    const toCode = parts.slice(1, -3).join('_');
    if (!fromCode || !toCode || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd))
        return null;
    return { fromCode, toCode, dateYmd };
}
function buildPassengerTimeKeyboard() {
    return {
        inline_keyboard: [
            [
                { text: '08:00', callback_data: 'addpassenger_time_08:00' },
                { text: '09:00', callback_data: 'addpassenger_time_09:00' },
                { text: '10:00', callback_data: 'addpassenger_time_10:00' },
            ],
            [
                { text: '11:00', callback_data: 'addpassenger_time_11:00' },
                { text: '12:00', callback_data: 'addpassenger_time_12:00' },
                { text: '13:00', callback_data: 'addpassenger_time_13:00' },
            ],
            [
                { text: '14:00', callback_data: 'addpassenger_time_14:00' },
                { text: '15:00', callback_data: 'addpassenger_time_15:00' },
                { text: '16:00', callback_data: 'addpassenger_time_16:00' },
            ],
            [
                { text: '17:00', callback_data: 'addpassenger_time_17:00' },
                { text: '18:00', callback_data: 'addpassenger_time_18:00' },
                { text: '19:00', callback_data: 'addpassenger_time_19:00' },
            ],
            [
                { text: '✏️ Свій час', callback_data: 'addpassenger_time_custom' },
                { text: 'Пропустити', callback_data: 'addpassenger_time_skip' },
            ],
            [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }],
        ],
    };
}
function passengerRideHasOdAndDate(state) {
    return Boolean(state.route && state.date && state.fromPointId && state.toPointId);
}
/** Текст покупки квитка на електричку (без booking.create). */
function buildElektrichkaPurchaseMessage(schedule, options) {
    const routeName = options?.routeDisplayName ?? getRouteName(schedule.route);
    const dateLine = options?.dateLabel ? `\n📅 <b>Дата:</b> ${options.dateLabel}` : '';
    const tripLine = schedule.tripNumber
        ? `\n🔢 <b>Номер рейсу:</b> ${escapeHtml(String(schedule.tripNumber))}`
        : '';
    return ('🚆 <b>Електричка</b>\n\n' +
        `📍 <b>Маршрут:</b> ${routeName}\n` +
        `🕐 <b>Час:</b> ${escapeHtml(schedule.departureTime)}` +
        dateLine +
        tripLine +
        '\n\n' +
        'Квитки на електричку купуються в застосунку перевізника. Натисніть кнопку нижче — відкриється сторінка покупки.');
}
/** Inline-клавіатура з URL покупки (якщо є) + скасування. */
function buildElektrichkaPurchaseKeyboard(schedule) {
    const rows = [];
    const url = schedule.ticketPurchaseUrl?.trim();
    if (url) {
        rows.push([{ text: '🎫 Купити квиток', url }]);
    }
    rows.push([{ text: '❌ Закрити', callback_data: 'book_cancel' }]);
    return { inline_keyboard: rows };
}
function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
/**
 * Відправка повідомлення про нове бронювання адміністратору.
 * Тільки для маршруток (schedule). Для попуток (viber_match) адміну шле окреме повідомлення в обробнику.
 */
const sendBookingNotificationToAdmin = async (booking) => {
    if (!bot || !adminChatId) {
        console.log('⚠️ Telegram bot або admin chat ID не налаштовано');
        return;
    }
    const isViberRide = booking.source === 'viber_match';
    const phoneOnly = (0, phone_booking_1.isPhoneOnlyBooking)(booking);
    try {
        const message = `
🎫 <b>Нове бронювання #${booking.id}</b>${isViberRide ? ' · 🚗 Попутка' : ''}

🚌 <b>Маршрут:</b> ${getRouteName(booking.route)}
📅 <b>Дата:</b> ${formatDate(booking.date)}
🕐 <b>Час відправлення:</b> ${booking.departureTime}
🎫 <b>Місць:</b> ${booking.seats}

👤 <b>Клієнт:</b> ${booking.name}
📞 <b>Телефон:</b> ${formatPhoneTelLink(booking.phone)}

${isViberRide ? '✅ <i>Попутка підтверджена</i>' : '✅ <i>Заявку прийнято</i> (технічний режим)'}${phoneOnly
            ? '\n⛔️ <b>Онлайн-бронь Київ ↔ Малин поки не працює</b> — пасажира попереджено, що місце лише за телефоном. Передзвоніть йому.'
            : ''}
    `.trim();
        await bot.sendMessage(adminChatId, message, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: [[{ text: '✉️ Написати клієнту', callback_data: booking_client_message_1.bookingMessageCallback.menu(booking.id) }]] },
        });
        console.log(`✅ Telegram повідомлення надіслано адміну (booking #${booking.id})`);
    }
    catch (error) {
        console.error('❌ Помилка відправки Telegram повідомлення адміну:', (0, telegram_log_1.describeBotError)(error));
    }
};
exports.sendBookingNotificationToAdmin = sendBookingNotificationToAdmin;
/** Бронювання з усім, що треба для тексту й доставки; null — немає такого */
async function loadBookingForClientMessage(bookingId) {
    const b = await tgPrisma.booking.findUnique({
        where: { id: bookingId },
        select: {
            id: true,
            route: true,
            date: true,
            departureTime: true,
            seats: true,
            name: true,
            phone: true,
            personId: true,
            telegramChatId: true,
            telegramUserId: true,
            schedule: { select: { supportPhone: true } },
            person: { select: { phoneNormalized: true, telegramChatId: true, telegramUserId: true, telegramUsername: true } },
        },
    });
    if (!b)
        return null;
    const supportPhone = b.schedule?.supportPhone ??
        (await (0, support_phone_route_1.getSupportPhoneForRoute)(tgPrisma, b.route).catch(() => null)) ??
        (0, phone_booking_1.zubastykPhones)()[0]?.label ??
        '';
    return {
        fields: {
            id: b.id,
            name: b.name,
            route: getRouteName(b.route),
            date: formatDate(b.date),
            time: b.departureTime,
            seats: b.seats,
            supportPhone,
        },
        phone: b.person?.phoneNormalized ?? b.phone,
        personId: b.personId,
        telegramChatId: b.person?.telegramChatId ?? b.telegramChatId,
        telegramUsername: b.person?.telegramUsername ?? null,
        telegramUserId: b.person?.telegramUserId ?? b.telegramUserId,
    };
}
const clientMessageHead = (b) => `✉️ <b>Повідомлення клієнту · бронювання #${b.fields.id}</b>\n` +
    `👤 ${escapeHtml(b.fields.name)} · 📞 ${formatPhoneTelLink(b.phone)}\n` +
    `🚌 ${b.fields.route} · ${b.fields.date} о ${escapeHtml(b.fields.time)}`;
const clientMessageChannel = (b) => b.telegramChatId
    ? 'Піде в бот; якщо не дійде — з особистого акаунта, потім SMS.'
    : 'Клієнта немає в боті: піде з особистого Telegram-акаунта, якщо не вийде — SMS (платно).';
/** Показати адміну текст з HTML: замінити повідомлення з кнопкою або надіслати нове */
async function showAdminClientMessage(t, html, keyboard) {
    if (!bot)
        return undefined;
    const reply_markup = { inline_keyboard: keyboard };
    if (t.edit && t.messageId) {
        await bot.editMessageText(html, { chat_id: t.chatId, message_id: t.messageId, parse_mode: 'HTML', reply_markup });
        return t.messageId;
    }
    const sent = await bot.sendMessage(t.chatId, html, { parse_mode: 'HTML', reply_markup });
    return sent?.message_id;
}
/** Натискання, що вже шле (захист від подвійного тапу) */
const clientMessageInFlight = new Set();
/** Надіслати клієнту текст і повернути підсумок доставки */
async function sendClientMessage(b, text) {
    return (0, booking_client_message_1.deliverClientMessage)({
        sendBot: async (chatId, body) => {
            if (!bot)
                return false;
            try {
                await bot.sendMessage(chatId, body);
                return true;
            }
            catch (error) {
                await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, error, {
                    chatId,
                    personId: b.personId,
                    normalizedPhone: (0, exports.normalizePhone)(b.phone),
                });
                console.error(`❌ Повідомлення клієнту (booking #${b.fields.id}) у бот не дійшло:`, (0, telegram_log_1.describeBotError)(error));
                return false;
            }
        },
        sendAccount: (target, body) => sendMessageViaUserAccount(target.phone, escapeHtml(body), {
            telegramUsername: target.telegramUsername,
            telegramUserId: target.telegramUserId,
            purpose: 'bookingMessage',
        }),
        sendSms: (phone, body) => (0, sms_fallback_1.sendPaidFallbackSms)(tgPrisma, { phone, text: body, useCase: 'adminMessage', context: { type: 'booking', id: b.fields.id } }),
    }, { phone: b.phone, telegramChatId: b.telegramChatId, telegramUsername: b.telegramUsername, telegramUserId: b.telegramUserId }, text);
}
/** Надіслати й записати підсумок у повідомлення адміна (без кнопок) */
async function sendClientMessageAndReport(t, b, text) {
    const quote = `<blockquote>${escapeHtml(text)}</blockquote>`;
    const statusId = await showAdminClientMessage(t, `${clientMessageHead(b)}\n\n${quote}\n\n⏳ Надсилаю…`, []).catch(() => undefined);
    const result = await sendClientMessage(b, text);
    console.log(`✉️ Повідомлення клієнту (booking #${b.fields.id}): ${result.via}`);
    // правимо саме «⏳ Надсилаю…» (нове або вже наше), ніколи не сповіщення про бронювання
    await showAdminClientMessage(statusId ? { chatId: t.chatId, messageId: statusId, edit: true } : { chatId: t.chatId, edit: false }, `${clientMessageHead(b)}\n\n${quote}\n\n${escapeHtml((0, booking_client_message_1.describeDelivery)(result))}`, []).catch(() => { });
}
/** Кнопки «✉️ Написати клієнту» (callback_data `bkm:*`), лише в адмін-чаті */
async function handleBookingMessageCallback(query, chatId) {
    if (!bot)
        return;
    const action = (0, booking_client_message_1.parseBookingMessageCallback)(query.data ?? '');
    const messageId = query.message?.message_id;
    if (!action) {
        await bot.answerCallbackQuery(query.id).catch(() => { });
        return;
    }
    if (action.kind === 'close') {
        await bot.answerCallbackQuery(query.id).catch(() => { });
        if (messageId)
            await bot.deleteMessage(chatId, messageId).catch(() => { });
        return;
    }
    const b = await loadBookingForClientMessage(action.bookingId);
    if (!b) {
        await bot.answerCallbackQuery(query.id, { text: `Бронювання #${action.bookingId} не знайдено`, show_alert: true });
        return;
    }
    // З повідомлення «🎫 Нове бронювання» — нове повідомлення (сповіщення лишається як є), далі — правимо своє
    const fromNotice = (query.message?.text ?? '').startsWith('🎫');
    const target = { chatId, messageId, edit: !fromNotice };
    const close = { text: '❌ Закрити', callback_data: booking_client_message_1.bookingMessageCallback.close() };
    if (action.kind === 'menu') {
        await bot.answerCallbackQuery(query.id).catch(() => { });
        const { templates } = await (0, booking_client_message_1.getBookingMessageTemplates)(tgPrisma);
        const rows = [];
        for (let i = 0; i < templates.length; i += 2) {
            rows.push(templates.slice(i, i + 2).map((tpl) => ({ text: tpl.title, callback_data: booking_client_message_1.bookingMessageCallback.preview(b.fields.id, tpl.id) })));
        }
        rows.push([{ text: '✍️ Свій текст', callback_data: booking_client_message_1.bookingMessageCallback.custom(b.fields.id) }, close]);
        await showAdminClientMessage(target, `${clientMessageHead(b)}\n\n${clientMessageChannel(b)}\n\nОберіть шаблон (змінюються в адмінці «Сповіщення»):`, rows);
        return;
    }
    if (action.kind === 'custom') {
        await bot.answerCallbackQuery(query.id).catch(() => { });
        await bot.sendMessage(chatId, `${booking_client_message_1.CUSTOM_TEXT_PROMPT_HEAD}${b.fields.id} (${b.fields.name})\n\n` +
            'Напишіть текст відповіддю на це повідомлення — бот одразу надішле його клієнту. ' +
            'Підстановки {клієнт}, {дата}, {час}, {маршрут}, {телефон} теж працюють.', { reply_markup: { force_reply: true, input_field_placeholder: 'Текст клієнту' } });
        return;
    }
    const { templates } = await (0, booking_client_message_1.getBookingMessageTemplates)(tgPrisma);
    const tpl = templates.find((t) => t.id === action.templateId);
    if (!tpl) {
        await bot.answerCallbackQuery(query.id, { text: 'Шаблон змінили в адмінці — оберіть ще раз', show_alert: true });
        return;
    }
    const text = (0, booking_client_message_1.renderBookingMessage)(tpl.text, b.fields);
    if (action.kind === 'preview') {
        await bot.answerCallbackQuery(query.id).catch(() => { });
        await showAdminClientMessage(target, `${clientMessageHead(b)}\n\n<b>${escapeHtml(tpl.title)}</b>:\n<blockquote>${escapeHtml(text)}</blockquote>\n\n${clientMessageChannel(b)}`, [
            [{ text: '✅ Надіслати', callback_data: booking_client_message_1.bookingMessageCallback.send(b.fields.id, tpl.id) }],
            [{ text: '↩️ Інші шаблони', callback_data: booking_client_message_1.bookingMessageCallback.menu(b.fields.id) }, close],
        ]);
        return;
    }
    // send
    const key = `${b.fields.id}:${tpl.id}:${messageId ?? ''}`;
    if (clientMessageInFlight.has(key)) {
        await bot.answerCallbackQuery(query.id, { text: 'Уже надсилаю…' }).catch(() => { });
        return;
    }
    clientMessageInFlight.add(key);
    try {
        await bot.answerCallbackQuery(query.id, { text: 'Надсилаю…' }).catch(() => { });
        await sendClientMessageAndReport(target, b, text);
    }
    finally {
        clientMessageInFlight.delete(key);
    }
}
/** Відповідь адміна на «✍️ Свій текст клієнту · бронювання #N» → надіслати клієнту; false — це не така відповідь */
async function handleBookingCustomTextReply(msg, chatId, text) {
    const replied = msg.reply_to_message;
    if (!bot || !replied?.from?.is_bot)
        return false;
    const bookingId = (0, booking_client_message_1.customTextBookingId)(replied.text);
    if (bookingId == null)
        return false;
    const b = await loadBookingForClientMessage(bookingId);
    if (!b) {
        await bot.sendMessage(chatId, `❌ Бронювання #${bookingId} не знайдено.`);
        return true;
    }
    if (text.length > 1000) {
        await bot.sendMessage(chatId, '❌ Задовгий текст (до 1000 знаків). Напишіть коротше відповіддю на те саме повідомлення.');
        return true;
    }
    await sendClientMessageAndReport({ chatId, edit: false }, b, (0, booking_client_message_1.renderBookingMessage)(text, b.fields));
    return true;
}
/**
 * Сповіщення адміну про першу реєстрацію в Telegram (ID раніше не був прив'язаний).
 */
function sendNewTelegramRegistrationNotificationToAdmin(userId, phone, name) {
    if (!bot || !adminChatId)
        return;
    const displayName = name?.trim() || '—';
    const message = `
🆕 <b>Нова реєстрація в Telegram</b>

👤 Ім'я: ${displayName}
📞 Телефон: ${formatPhoneTelLink(phone)}
🆔 Telegram ID: <code>${userId}</code>

<i>Раніше цей ID не був прив'язаний до жодного акаунту.</i>
  `.trim();
    bot.sendMessage(adminChatId, message, { parse_mode: 'HTML' }).catch((err) => console.error('Notify admin new Telegram reg:', (0, telegram_log_1.describeBotError)(err)));
}
/**
 * Відправка повідомлення адміну про нове оголошення (Viber або Telegram PoDoroguem)
 */
const sendViberListingNotificationToAdmin = async (listing) => {
    if (!bot || !adminChatId) {
        console.log('⚠️ Telegram bot або admin chat ID не налаштовано');
        return;
    }
    try {
        const dateStr = listing.date instanceof Date
            ? formatDate(listing.date)
            : (listing.date && listing.date.slice(0, 10))
                ? formatDate(new Date(listing.date))
                : '—';
        const typeEmoji = listing.listingType === 'driver' ? '🚗' : '👤';
        const typeLabel = listing.listingType === 'driver' ? 'Водій' : 'Пасажир';
        const sourceLabel = listing.source === 'telegram1' ? 'Telegram' : 'Viber';
        const originName = (0, telegram_source_link_1.describeListingOrigin)(listing);
        const originUrl = (0, telegram_source_link_1.buildTelegramMessageLink)(listing);
        const originLine = originName
            ? `📍 <b>Група:</b> ${originUrl ? `<a href="${originUrl}">${originName}</a>` : originName}\n`
            : '';
        const message = `
📱 <b>Нове ${sourceLabel} оголошення #${listing.id}</b>

${typeEmoji} <b>Тип:</b> ${typeLabel}
🛣 <b>Маршрут:</b> ${listing.route}
📅 <b>Дата:</b> ${dateStr}
🕐 <b>Час:</b> ${listing.departureTime ?? '—'}
${listing.seats != null ? `🎫 <b>Місця:</b> ${listing.seats}\n` : ''}${listing.priceUah != null ? `💰 <b>Ціна:</b> ${listing.priceUah} грн\n` : ''}
📞 <b>Телефон:</b> ${formatPhoneTelLink(listing.phone)}
${listing.senderName ? `👤 <b>Відправник:</b> ${listing.senderName}\n` : ''}${originLine}${listing.notes ? `📝 <b>Примітки:</b> ${listing.notes}` : ''}
    `.trim();
        await bot.sendMessage(adminChatId, message, { parse_mode: 'HTML' });
        console.log(`✅ Telegram: адміну надіслано сповіщення про ${sourceLabel} оголошення #${listing.id}`);
    }
    catch (error) {
        console.error('❌ Помилка відправки Telegram сповіщення про оголошення:', (0, telegram_log_1.describeBotError)(error));
    }
};
exports.sendViberListingNotificationToAdmin = sendViberListingNotificationToAdmin;
/**
 * Спроба надіслати автору оголошення повідомлення про публікацію на платформі.
 * Працює тільки якщо номер телефону вже є в базі (користувач колись брався через сайт/бота і прив’язав Telegram).
 * Якщо chatId по телефону не знайдено — нічого не відправляємо (без помилок).
 * При помилці "chat not found" — обнуляємо прив'язку до бота і пробуємо особистий акаунт.
 */
/** Обнулити прив'язку до бота та параметри останньої комунікації для номера (Person + Bookings). */
async function resetTelegramBindingForPhone(phone) {
    const normalized = (0, exports.normalizePhone)(phone);
    const person = await (0, exports.getPersonByPhone)(phone);
    if (person) {
        await tgPrisma.person.update({
            where: { id: person.id },
            data: { telegramChatId: null, telegramUserId: null, telegramPromoSentAt: null },
        });
        await tgPrisma.booking.updateMany({
            where: { personId: person.id },
            data: { telegramChatId: null, telegramUserId: null },
        });
    }
    const bookingsWithTg = await tgPrisma.booking.findMany({
        where: { telegramChatId: { not: null } },
        select: { id: true, phone: true },
    });
    const idsToClear = bookingsWithTg.filter((b) => (0, exports.normalizePhone)(b.phone) === normalized).map((b) => b.id);
    if (idsToClear.length > 0) {
        await tgPrisma.booking.updateMany({
            where: { id: { in: idsToClear } },
            data: { telegramChatId: null, telegramUserId: null },
        });
    }
}
/**
 * Позначити, що автору оголошення надіслано підтвердження про публікацію.
 * Ставиться лише після реальної доставки (бот / особистий акаунт / платне SMS),
 * щоб повторні пости, мерж і апдейти не спамили людину.
 */
async function markViberListingAuthorNotified(listingId) {
    await tgPrisma.viberListing
        .update({ where: { id: listingId }, data: { authorNotifiedAt: new Date() } })
        .catch((e) => console.error('❌ markViberListingAuthorNotified:', e));
}
const sendViberListingConfirmationToUser = async (phone, listing) => {
    const trimmed = phone?.trim();
    if (!trimmed)
        return;
    try {
        // Одне сповіщення на оголошення — не спамимо при повторних постах / мержі / апдейті.
        const notifyState = await tgPrisma.viberListing
            .findUnique({ where: { id: listing.id }, select: { authorNotifiedAt: true } })
            .catch(() => null);
        if (notifyState?.authorNotifiedAt) {
            console.log(`ℹ️ Viber оголошення #${listing.id}: автора вже сповіщено (${notifyState.authorNotifiedAt.toISOString()}), пропускаємо`);
            return;
        }
        if ((0, telegram_contact_1.isTelegramUsernameContact)(trimmed)) {
            const person = await (0, exports.getPersonByTelegramUsername)(trimmed);
            // Безкоштовний канал пробуємо ЗАВЖДИ (це транзакційне підтвердження щойно
            // створеного оголошення), без 7-денного кулдауну telegramPromoSentAt.
            let sent = false;
            if (person && (await userConfirmationAllowed())) {
                const promoMessage = buildViberListingConfirmationMessage(listing, { addSubscribeInstruction: true });
                sent = await sendMessageViaUserAccount(person.phoneNormalized, promoMessage, {
                    telegramUsername: (0, telegram_contact_1.normalizeTelegramUsername)(trimmed),
                    purpose: 'authorConfirmation',
                });
                if (sent) {
                    await tgPrisma.person.update({
                        where: { id: person.id },
                        data: { telegramPromoSentAt: new Date() },
                    });
                    await markViberListingAuthorNotified(listing.id);
                    console.log(`✅ Telegram: автору Viber оголошення #${listing.id} надіслано підтвердження по @${(0, telegram_contact_1.normalizeTelegramUsername)(trimmed)}`);
                }
            }
            if (!sent && person?.phoneNormalized && !(0, telegram_contact_1.isTechnicalPlaceholderPhone)(person.phoneNormalized)) {
                const r = await (0, sms_fallback_1.sendPaidFallbackSms)(tgPrisma, {
                    phone: person.phoneNormalized,
                    text: buildAuthorConfirmationSms(listing),
                    useCase: 'authorConfirmation',
                    context: { type: 'viberListing', id: listing.id },
                });
                if (r.sent)
                    await markViberListingAuthorNotified(listing.id);
            }
            return;
        }
        let chatId = await (0, exports.getChatIdByPhone)(trimmed);
        let botSendFailedChatNotFound = false;
        if (chatId && bot) {
            try {
                const message = buildViberListingConfirmationMessage(listing, { addSubscribeInstruction: false });
                await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
                await markViberListingAuthorNotified(listing.id);
                console.log(`✅ Telegram: автору Viber оголошення #${listing.id} надіслано сповіщення про публікацію (бот)`);
                return;
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                const isChatNotFound = /chat not found|400 Bad Request|bad request: chat|ETELEGRAM/i.test(msg) ||
                    (msg.includes('400') && msg.toLowerCase().includes('chat'));
                if (isChatNotFound) {
                    await resetTelegramBindingForPhone(trimmed);
                    console.log(`ℹ️ Viber оголошення #${listing.id}: chat not found для ${trimmed}, прив'язку Telegram скинуто, пробуємо особистий акаунт`);
                    botSendFailedChatNotFound = true;
                    chatId = null;
                }
                else {
                    throw err;
                }
            }
        }
        if (!chatId || botSendFailedChatNotFound) {
            const person = await (0, exports.getPersonByPhone)(trimmed);
            const phoneForApi = (0, exports.normalizePhone)(trimmed);
            // Безкоштовний канал (Telethon по номеру) пробуємо ЗАВЖДИ — без кулдауну
            // telegramPromoSentAt. Кулдаун лишається лише для масової розсилки неактивним.
            let sent = false;
            if (await userConfirmationAllowed()) {
                const promoMessage = buildViberListingConfirmationMessage(listing, { addSubscribeInstruction: true });
                sent = await sendMessageViaUserAccount(phoneForApi, promoMessage, {
                    telegramUsername: person?.telegramUsername ?? null,
                    telegramUserId: person?.telegramUserId ?? null,
                    purpose: 'authorConfirmation',
                });
                if (sent) {
                    if (person) {
                        await tgPrisma.person.update({
                            where: { id: person.id },
                            data: { telegramPromoSentAt: new Date() },
                        });
                    }
                    await markViberListingAuthorNotified(listing.id);
                    console.log(`✅ Telegram: автору Viber оголошення #${listing.id} надіслано підтвердження від вашого акаунта`);
                }
            }
            if (!sent) {
                const r = await (0, sms_fallback_1.sendPaidFallbackSms)(tgPrisma, {
                    phone: phoneForApi,
                    text: buildAuthorConfirmationSms(listing),
                    useCase: 'authorConfirmation',
                    context: { type: 'viberListing', id: listing.id },
                });
                if (r.sent) {
                    await markViberListingAuthorNotified(listing.id);
                }
                else {
                    console.log(`ℹ️ Viber оголошення #${listing.id}: автор недосяжний (Telegram + SMS), причина SMS: ${r.reason ?? 'n/a'}`);
                }
            }
        }
    }
    catch (error) {
        console.error('❌ Помилка відправки сповіщення автору Viber оголошення:', (0, telegram_log_1.describeBotError)(error));
    }
};
exports.sendViberListingConfirmationToUser = sendViberListingConfirmationToUser;
/** Чи налаштовано відправку одноразового промо від вашого акаунта (Telethon): сесія + API */
/** Підтвердження автору від особистого акаунта: є сесія і не вимкнено в адмінці «Сповіщення» */
async function userConfirmationAllowed() {
    if (!isTelegramUserSenderEnabled())
        return false;
    const s = await (0, notification_settings_1.getNotificationSettings)(tgPrisma).catch(() => null);
    return s?.tgUserAuthorConfirmationEnabled !== false;
}
function isTelegramUserSenderEnabled() {
    const session = process.env.TELEGRAM_USER_SESSION_PATH;
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    return !!(session?.trim() && apiId?.trim() && apiHash?.trim());
}
/** Текст сповіщення про публікацію оголошення (спільний для бота та одноразового промо). */
function buildViberListingConfirmationMessage(listing, options) {
    const dateStr = listing.date instanceof Date
        ? formatDate(listing.date)
        : (listing.date && String(listing.date).slice(0, 10))
            ? formatDate(new Date(listing.date))
            : '—';
    const routeName = getRouteName(listing.route);
    const links = getTelegramScenarioLinks();
    // Сайт за маршрутом: оголошення з коростенських груп ведуть на korosten.kiev.ua
    const site = (0, site_domains_1.siteForRoute)(listing.route);
    let message = `
📱 <b>Ваше оголошення опубліковано на платформі ${site.platformLabel}</b>

🛣 <b>Маршрут:</b> ${routeName}
📅 <b>Дата:</b> ${dateStr}
${listing.departureTime ? `🕐 <b>Час:</b> ${listing.departureTime}\n` : ''}${listing.seats != null ? `🎫 <b>Місць:</b> ${listing.seats}\n` : ''}${listing.priceUah != null ? `💰 <b>Ціна:</b> ${listing.priceUah} грн\n` : ''}
Інші користувачі зможуть бачити це оголошення та зв'язатися з вами за телефоном.

<i>Дякуємо, що користуєтесь нашою платформою! 🚐</i>
Сайт: <a href="${(0, site_domains_1.siteUrl)(site)}">${site.domain}</a>
  `.trim();
    if (options.addSubscribeInstruction) {
        message += `

——
<b>Щоб надалі отримувати такі сповіщення в Telegram автоматично</b>, один раз натисніть Start у нашому боті:
• як <b>водій</b>: ${links.driver}
• як <b>пасажир</b>: ${links.passenger}
Після реєстрації номера в боті ми більше не надсилатимемо листи на цей чат.`;
    }
    return message;
}
/** Короткий plain-text для платного SMS автору оголошення (без HTML). Тримаємо в одну SMS. */
function buildAuthorConfirmationSms(listing) {
    const d = listing.date instanceof Date
        ? listing.date
        : listing.date
            ? new Date(listing.date)
            : null;
    // dd.mm без року
    const dateStr = d && !Number.isNaN(d.getTime()) ? formatDate(d).replace(/\.\d{4}$/, '') : '';
    const route = getRouteName(listing.route).replace(/\s*→\s*/g, '→');
    const time = listing.departureTime ? ` ${listing.departureTime}` : '';
    return (`Ваше оголошення ${route} ${dateStr}${time} опубліковано на ${(0, site_domains_1.siteUrlForRoute)(listing.route)}. ` +
        `Інші люди побачать його і зателефонують вам.`);
}
/**
 * До коли Telegram заборонив нашому акаунту пошук за номером (FLOOD_WAIT з send_message.py). Поки триває —
 * не запускаємо Telethon зовсім: кожен запуск тримав би сесію (слухач обідів і Джура стоять) і лише
 * дратував Telegram. Пам'ять процесу: після рестарту перший запит дізнається строк заново.
 */
let resolvePhoneFloodUntil = 0;
/** Запам'ятати строк, якщо у відповіді скрипта є `flood_wait:<секунд>`. */
function noteResolvePhoneFlood(text) {
    const m = /flood_wait:(\d+)/.exec(text ?? '');
    if (m)
        resolvePhoneFloodUntil = Date.now() + Number(m[1]) * 1000;
}
/** `flood_wait:<секунд, що лишились>`, поки діє заборона Telegram; інакше null. */
function resolvePhoneFloodLeft() {
    const left = resolvePhoneFloodUntil - Date.now();
    return left > 0 ? `flood_wait:${Math.ceil(left / 1000)}` : null;
}
function resetResolvePhoneFloodForTests() {
    resolvePhoneFloodUntil = 0;
}
/**
 * Знайти ім'я в Telegram по номеру телефону (Python send_message.py --resolve).
 * Використовується перед збереженням Viber-оголошення/Person без імені.
 */
async function resolveNameByPhoneFromTelegram(phone) {
    const sessionPath = process.env.TELEGRAM_USER_SESSION_PATH?.trim();
    const scriptDir = sessionPath ? path_1.default.dirname(sessionPath) : '';
    const scriptPath = path_1.default.join(scriptDir, 'send_message.py');
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    if (!sessionPath || !apiId || !apiHash || !phone?.trim())
        return null;
    if (resolvePhoneFloodLeft())
        return null;
    const pythonCmd = process.env.TELEGRAM_USER_PYTHON?.trim() || 'python3';
    return withTelegramUserSessionExclusive(() => new Promise((resolve) => {
        const child = spawnChild(pythonCmd, [scriptPath, '--resolve', phone.trim()], {
            env: {
                ...process.env,
                TELEGRAM_USER_SESSION_PATH: sessionPath,
                TELEGRAM_API_ID: apiId,
                TELEGRAM_API_HASH: apiHash,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('close', (code) => {
            if (code === 0 && stdout.trim()) {
                resolve(stdout.trim());
            }
            else {
                if (code !== 1) {
                    noteResolvePhoneFlood(stderr);
                    console.error(`ℹ️ resolveNameByPhone (${phone}): код ${code}`, stderr.slice(0, 200));
                }
                resolve(null);
            }
        });
        child.on('error', () => resolve(null));
    }), () => null);
}
/**
 * Знайти @username в Telegram по номеру телефону (Python send_message.py --resolve-username).
 * Повертає username без @ або null.
 */
async function resolveUsernameByPhoneFromTelegram(phone) {
    const sessionPath = process.env.TELEGRAM_USER_SESSION_PATH?.trim();
    const scriptDir = sessionPath ? path_1.default.dirname(sessionPath) : '';
    const scriptPath = path_1.default.join(scriptDir, 'send_message.py');
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    if (!sessionPath || !apiId || !apiHash || !phone?.trim())
        return null;
    if (resolvePhoneFloodLeft())
        return null;
    const pythonCmd = process.env.TELEGRAM_USER_PYTHON?.trim() || 'python3';
    return withTelegramUserSessionExclusive(() => new Promise((resolve) => {
        const child = spawnChild(pythonCmd, [scriptPath, '--resolve-username', phone.trim()], {
            env: {
                ...process.env,
                TELEGRAM_USER_SESSION_PATH: sessionPath,
                TELEGRAM_API_ID: apiId,
                TELEGRAM_API_HASH: apiHash,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('close', (code) => {
            if (code === 0 && stdout.trim()) {
                try {
                    const parsed = JSON.parse(stdout.trim());
                    const username = parsed.telegramUsername?.trim();
                    resolve(username || null);
                }
                catch {
                    resolve(null);
                }
            }
            else {
                if (code !== 1) {
                    noteResolvePhoneFlood(stderr);
                    console.error(`ℹ️ resolveUsernameByPhone (${phone}): код ${code}`, stderr.slice(0, 200));
                }
                resolve(null);
            }
        });
        child.on('error', () => resolve(null));
    }), () => null);
}
/**
 * Ім'я, @username і причина відмови одним запуском (send_message.py --resolve-json) — для детального пошуку
 * за номером в адмінці. `error`: `flood_wait:<секунд>` (Telegram обмежив пошук за номером), `not_authorized`,
 * `no_session` (бекенд без сесії), `bad_output` або назва помилки Python. Раніше будь-яка відмова Telegram
 * виглядала як «не знайдено» (08.12.2026).
 */
async function resolveTelegramByPhone(phone) {
    const empty = (error) => ({ name: null, username: null, error });
    const sessionPath = process.env.TELEGRAM_USER_SESSION_PATH?.trim();
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    if (!phone?.trim())
        return empty(null);
    if (!sessionPath || !apiId || !apiHash)
        return empty('no_session');
    const flooded = resolvePhoneFloodLeft();
    if (flooded)
        return empty(flooded);
    const scriptPath = path_1.default.join(path_1.default.dirname(sessionPath), 'send_message.py');
    const pythonCmd = process.env.TELEGRAM_USER_PYTHON?.trim() || 'python3';
    return withTelegramUserSessionExclusive(() => new Promise((resolve) => {
        const child = spawnChild(pythonCmd, [scriptPath, '--resolve-json', phone.trim()], {
            env: {
                ...process.env,
                TELEGRAM_USER_SESSION_PATH: sessionPath,
                TELEGRAM_API_ID: apiId,
                TELEGRAM_API_HASH: apiHash,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('close', (code) => {
            const parsed = parseTelegramPhoneLookup(stdout);
            if (code === 0 && parsed) {
                noteResolvePhoneFlood(parsed.error);
                if (parsed.error)
                    console.log(`ℹ️ resolveTelegramByPhone (${phone}): ${parsed.error}`);
                resolve(parsed);
                return;
            }
            console.error(`ℹ️ resolveTelegramByPhone (${phone}): код ${code}`, stderr.slice(0, 200));
            resolve(empty(code === 0 ? 'bad_output' : `exit_${code}`));
        });
        child.on('error', () => resolve(empty('spawn_failed')));
    }), () => empty('session_busy'));
}
/** Розібрати stdout `--resolve-json`; null — не той формат. */
function parseTelegramPhoneLookup(stdout) {
    try {
        const raw = JSON.parse(stdout.trim());
        if (!raw || typeof raw !== 'object')
            return null;
        const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
        return { name: text(raw.name), username: text(raw.username), error: text(raw.error) };
    }
    catch {
        return null;
    }
}
/** Групи-джерела для fetch_telegram_messages.py. topicId 0 = плоска група без топіків. */
const TELEGRAM_GROUPS = [
    { chat: 'PoDoroguem', topicIds: [2, 6, 108] },
    { chat: 'poputka_zhytomyr_kyiv', topicIds: [0] },
    { chat: 'poputka_zhitomir', topicIds: [0] },
    { chat: 'Korosten_Kyiv', topicIds: [0] },
];
/**
 * Завантажити повідомлення з Telegram групи PoDoroguem через особистий акаунт (Telethon).
 * Зберігає lastMessageId по топиках — парсить тільки нові повідомлення.
 * Повертає текст у форматі "SenderName: text\n---\n" для парсингу parseTelegramMessages.
 * text=null = помилка, text="" = успіх але немає нових повідомлень.
 */
async function fetchTelegramGroupMessages(options) {
    const sessionPath = process.env.TELEGRAM_USER_SESSION_PATH?.trim();
    const scriptDir = sessionPath ? path_1.default.dirname(sessionPath) : '';
    const scriptPath = path_1.default.join(scriptDir, 'fetch_telegram_messages.py');
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    if (!sessionPath || !apiId || !apiHash) {
        return {
            text: null,
            error: 'Немає TELEGRAM_USER_SESSION_PATH / TELEGRAM_API_ID / TELEGRAM_API_HASH',
        };
    }
    const limit = options?.limit ?? 50;
    const hours = options?.hours;
    const fullFetch = options?.fullFetch ?? false;
    // Вкладена мапа курсорів по групах: { [chat]: { [topicId]: lastMessageId } }
    const lastIds = {};
    for (const g of TELEGRAM_GROUPS) {
        lastIds[g.chat] = {};
        for (const t of g.topicIds)
            lastIds[g.chat][String(t)] = 0;
    }
    if (!fullFetch) {
        const states = await tgPrisma.telegramFetchState.findMany();
        for (const s of states) {
            const chat = s.chat || 'PoDoroguem';
            if (!lastIds[chat])
                lastIds[chat] = {};
            lastIds[chat][String(s.topicId)] = s.lastMessageId;
        }
    }
    const pythonCmd = process.env.TELEGRAM_USER_PYTHON?.trim() || 'python3';
    const args = [scriptPath, '--limit', String(limit)];
    if (hours != null && hours > 0)
        args.push('--hours', String(hours));
    if (fullFetch)
        args.push('--full');
    return withTelegramUserSessionExclusive(async () => {
        const spawnResult = await new Promise((resolve) => {
            const child = spawnChild(pythonCmd, args, {
                env: {
                    ...process.env,
                    TELEGRAM_USER_SESSION_PATH: sessionPath,
                    TELEGRAM_API_ID: apiId,
                    TELEGRAM_API_HASH: apiHash,
                    TELEGRAM_LAST_IDS: JSON.stringify(lastIds),
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stdout = '';
            let stderr = '';
            child.stdout?.on('data', (chunk) => {
                stdout += chunk.toString();
            });
            child.stderr?.on('data', (chunk) => {
                stderr += chunk.toString();
            });
            child.on('close', (code) => {
                resolve({ code, stdout, stderr });
            });
            child.on('error', (err) => {
                console.error('fetchTelegramGroupMessages spawn error:', err);
                resolve({ code: null, stdout, stderr, spawnError: err.message });
            });
        });
        if (spawnResult.spawnError) {
            return { text: null, error: `spawn: ${spawnResult.spawnError}` };
        }
        if (spawnResult.code !== 0) {
            const detail = (spawnResult.stderr.trim() || `python exit ${spawnResult.code}`).slice(0, 400);
            console.error('fetchTelegramGroupMessages:', spawnResult.code, detail);
            const fatal = (0, telegram_session_lease_1.fatalTelegramSessionError)(spawnResult.stderr);
            if (fatal) {
                return {
                    text: null,
                    error: `Сесію Telegram відкликано (${fatal}) — потрібен новий вхід: backend/telegram-user/auth_session.py`,
                };
            }
            return { text: null, error: detail };
        }
        // Успіх: навіть порожній stdout (немає __LAST_IDS__) — не плутати з помилкою
        const result = spawnResult.stdout.trim();
        const metaIdx = result.indexOf('__LAST_IDS__');
        let messagesText = result;
        let newLastIdsJson = null;
        if (metaIdx >= 0) {
            messagesText = result.slice(0, metaIdx).trim();
            newLastIdsJson = result.slice(metaIdx + 12).trim();
        }
        if (newLastIdsJson) {
            try {
                const parsed = JSON.parse(newLastIdsJson);
                // Приймаємо вкладений { chat: { topic: id } } і старий плоский { topic: id } (→ PoDoroguem)
                const nested = {};
                if (parsed && typeof parsed === 'object') {
                    for (const [k, v] of Object.entries(parsed)) {
                        if (v && typeof v === 'object') {
                            nested[k] = v;
                        }
                        else {
                            (nested.PoDoroguem ?? (nested.PoDoroguem = {}))[k] = Number(v);
                        }
                    }
                }
                for (const [chat, topics] of Object.entries(nested)) {
                    for (const [topicStr, msgIdRaw] of Object.entries(topics)) {
                        const topicId = parseInt(topicStr, 10);
                        const msgId = Number(msgIdRaw);
                        if (Number.isNaN(topicId) || !Number.isFinite(msgId) || msgId <= 0)
                            continue;
                        await tgPrisma.telegramFetchState.upsert({
                            where: { chat_topicId: { chat, topicId } },
                            create: { chat, topicId, lastMessageId: msgId },
                            update: { lastMessageId: msgId },
                        });
                    }
                }
            }
            catch (e) {
                console.error('fetchTelegramGroupMessages: parse LAST_IDS', e);
            }
        }
        return { text: messagesText };
    }, () => ({ text: null, error: telegram_session_lease_1.TELEGRAM_SESSION_BUSY_ERROR }));
}
/** Person + контакт для ViberListing при імпорті з Telegram групи. */
async function resolveTelegramImportPerson(params) {
    const { parsed, tgUsername, tgUserId } = params;
    const nameFromDb = parsed.phone?.trim() ? await (0, exports.getNameByPhone)(parsed.phone) : null;
    // Лише те, що вже є (БД/текст). Пошук через бота, Telethon і Opendatabot — job
    // resolve_sender_name після імпорту (Фаза 5.2/5.4), а не spawn Python у циклі імпорту.
    const senderName = nameFromDb ?? parsed.senderName ?? null;
    if (parsed.phone?.trim()) {
        const phone = parsed.phone.trim();
        const person = await (0, exports.findOrCreatePersonByPhone)(phone, {
            fullName: senderName ?? undefined,
            telegramUsername: tgUsername ?? undefined,
        });
        return { person, senderName, listingPhone: phone };
    }
    if (tgUsername?.trim()) {
        const person = await (0, exports.findOrCreatePersonByTelegramUsername)(tgUsername, {
            fullName: parsed.senderName ?? senderName ?? undefined,
        });
        return {
            person,
            senderName: senderName?.trim() ? senderName : (person.fullName ?? parsed.senderName ?? null),
            listingPhone: (0, telegram_contact_1.formatTelegramUsernameForDisplay)(tgUsername),
        };
    }
    if (tgUserId?.trim()) {
        // Ні номера, ні @username: Person за числовим id (технічний номер як контакт). Написати такій людині можна
        // особистим акаунтом по id (sendMessageViaUserAccount), а після /start у боті вона підхопиться сама.
        const person = await (0, exports.findOrCreatePersonByTelegramUserId)(tgUserId, { fullName: parsed.senderName ?? senderName ?? undefined });
        return { person, senderName: senderName ?? person.fullName ?? parsed.senderName ?? null, listingPhone: person.phoneNormalized };
    }
    return { person: null, senderName, listingPhone: parsed.phone || '' };
}
async function getAuthorChatIdForListing(listing) {
    if (listing.personId) {
        const person = await tgPrisma.person.findUnique({
            where: { id: listing.personId },
            select: { telegramChatId: true },
        });
        const chatId = person?.telegramChatId?.trim();
        if (chatId && chatId !== '0')
            return chatId;
    }
    const phone = listing.phone?.trim();
    if (phone && !(0, telegram_contact_1.isTelegramUsernameContact)(phone)) {
        return (0, exports.getChatIdByPhone)(phone);
    }
    return null;
}
async function afterTelegramListingImported(listing) {
    if (!(0, exports.isTelegramEnabled)())
        return;
    if ((0, index_helpers_1.isPastRideDate)(listing.date)) {
        // Поїздка вже минула — createOrMergeViberListing вже архівував запис
        // (isActive:false); ніколи не сповіщаємо людей про вчорашні/старіші події.
        console.log(`🗄️ Telegram-імпорт: оголошення #${listing.id} у минулому, сповіщення пропущено`);
        return;
    }
    await (0, exports.sendViberListingNotificationToAdmin)({
        id: listing.id,
        listingType: listing.listingType,
        route: listing.route,
        date: listing.date,
        departureTime: listing.departureTime,
        seats: listing.seats,
        phone: listing.phone,
        senderName: listing.senderName,
        notes: listing.notes,
        priceUah: listing.priceUah ?? undefined,
        source: listing.source,
        sourceChat: listing.sourceChat,
        sourceTopicId: listing.sourceTopicId,
        sourceMessageId: listing.sourceMessageId,
    }).catch((err) => console.error('Telegram notify:', (0, telegram_log_1.describeBotError)(err)));
    if (listing.phone?.trim()) {
        (0, exports.sendViberListingConfirmationToUser)(listing.phone, {
            id: listing.id,
            route: listing.route,
            date: listing.date,
            departureTime: listing.departureTime,
            seats: listing.seats,
            listingType: listing.listingType,
        }).catch((err) => console.error('Telegram user notify:', (0, telegram_log_1.describeBotError)(err)));
    }
    // Спершу ім'я (job виконуються по id), потім перетини — щоб у розсилці був не «Водій»
    if (!listing.senderName?.trim() &&
        listing.phone?.trim() &&
        !(0, telegram_contact_1.isTelegramUsernameContact)(listing.phone) &&
        !(0, telegram_contact_1.isTechnicalPlaceholderPhone)(listing.phone)) {
        await (0, notification_queue_1.enqueueResolveSenderName)(tgPrisma, listing.id, listing.phone);
    }
    const authorChatId = await getAuthorChatIdForListing(listing);
    await (0, notification_queue_1.enqueueListingMatch)(tgPrisma, listing.id, authorChatId);
}
/**
 * Розпізнати типові помилки Telethon-сесії, щоб підказка в боті була по суті,
 * а не «перевірте, чи ви в групі» (найчастіша плутанина при AUTH_KEY_DUPLICATED).
 * Повертає готовий текст або null, якщо помилка невідома.
 */
function describeTelegramUserSessionError(detail) {
    const text = (detail || '').toLowerCase();
    if (!text)
        return null;
    if (text.includes('auth_key_duplicated') || text.includes('two different ip addresses')) {
        return ('🔑 Сесію Telegram-акаунта відкликано Telegram: один і той самий session-файл ' +
            'працював з двох IP одночасно (локальний запуск + Railway).\n' +
            'Це не про членство в групі — доступ до групи ні до чого.\n' +
            'Потрібна нова авторизація: backend/telegram-user → python3 auth_session.py, ' +
            'потім оновити session-файл на сервері.');
    }
    if (text.includes('auth_key_unregistered') ||
        text.includes('session_revoked') ||
        text.includes('user_deactivated') ||
        text.includes('не авторизована')) {
        return ('🔑 Сесія Telegram-акаунта недійсна (відкликана або розлогінена). ' +
            'Перезапустіть авторизацію: backend/telegram-user → python3 auth_session.py.');
    }
    if (text.includes('database is locked')) {
        return ('⏳ Session-файл зайнятий іншим Telethon-процесом (lunch listener). ' +
            'Спробуйте ще раз за кілька секунд.');
    }
    return null;
}
/**
 * Завантажити нові повідомлення з груп попуток (PoDoroguem тощо) і імпортувати їх у Viber listings.
 * Джерело — «Джура» (DzhuraMessage), не окремий Telethon-spawn; курсор — TelegramFetchState.
 * Викликається внутрішнім планувальником (index.ts) і вручну: POST /telegram/fetch-group-messages.
 */
let telegramImportInFlight = null;
function fetchAndImportTelegramGroupMessages() {
    // Планувальник і ручний POST не повинні імпортувати одне й те саме паралельно
    if (!telegramImportInFlight) {
        telegramImportInFlight = importTelegramGroupMessagesOnce().finally(() => {
            telegramImportInFlight = null;
        });
    }
    return telegramImportInFlight;
}
async function importTelegramGroupMessagesOnce() {
    const source = await (0, telegram_dzhura_source_1.fetchGroupMessagesFromDzhura)(tgPrisma, TELEGRAM_GROUPS);
    const { missingGroups, enabledGroups } = source;
    if (missingGroups.length) {
        console.warn(`⚠️ Telegram-імпорт: Джура не бачить групи: ${missingGroups.join(', ')}`);
    }
    if (enabledGroups.length) {
        console.log(`ℹ️ Telegram-імпорт: увімкнено «Читати» для: ${enabledGroups.join(', ')}`);
    }
    const extra = { missingGroups, enabledGroups };
    // По одному повідомленню: парсер лишається текстовим, але група/топік/id повідомлення йдуть у провенанс
    // (одне повідомлення = один виклик парсера, без евристики поділу тексту на кілька оголошень)
    const parsedMessages = source.items.flatMap((item) => {
        const parsed = (0, telegram_parser_1.parseTelegramMessage)(item.line);
        return parsed
            ? [{ parsed, rawMessage: item.line, telegramUsername: (0, telegram_parser_1.extractTelegramUsername)(item.line), origin: item }]
            : [];
    });
    if (parsedMessages.length === 0) {
        await (0, telegram_dzhura_source_1.saveCursors)(tgPrisma, source.cursors);
        return { success: true, created: 0, total: 0, ...extra };
    }
    let created = 0;
    for (let i = 0; i < parsedMessages.length; i++) {
        const { parsed, rawMessage: rawTextItem, telegramUsername: tgUsername, origin } = parsedMessages[i];
        try {
            const { person, senderName, listingPhone } = await resolveTelegramImportPerson({ parsed, tgUsername, tgUserId: origin.senderTgId });
            const { listing, isNew } = await createOrMergeViberListing({
                rawMessage: rawTextItem,
                source: 'telegram1',
                sourceChat: origin.chat,
                sourceTopicId: origin.topicId || null,
                sourceMessageId: origin.messageId,
                senderName: senderName ?? undefined,
                listingType: parsed.listingType,
                route: parsed.route,
                date: parsed.date,
                departureTime: parsed.departureTime,
                seats: parsed.seats,
                phone: listingPhone,
                notes: parsed.notes,
                priceUah: parsed.price ?? undefined,
                isActive: true,
                personId: person?.id ?? undefined,
            });
            if (isNew)
                created++;
            await afterTelegramListingImported(listing);
        }
        catch (err) {
            console.error(`fetchAndImportTelegramGroupMessages item ${i} error:`, err);
        }
    }
    // Курсор рухаємо після імпорту: збій посеред тіку не губить повідомлення (дублі зливає createOrMergeViberListing)
    await (0, telegram_dzhura_source_1.saveCursors)(tgPrisma, source.cursors);
    console.log(`📥 Telegram fetch: імпортовано ${created} нових з ${parsedMessages.length} повідомлень`);
    return { success: true, created, total: parsedMessages.length, ...extra };
}
/**
 * Знайти ім'я ФОП за номером телефону через Opendatabot (Python run_opendatabot_phone_lookup.py).
 * Використовується як додаткове джерело імені при оновленні Person.
 */
async function resolveNameByPhoneFromOpendatabot(phone) {
    if (!phone?.trim())
        return null;
    const pythonCmd = process.env.OPENDATABOT_PYTHON?.trim() ||
        process.env.TELEGRAM_USER_PYTHON?.trim() ||
        'python3';
    const scriptPath = path_1.default.join(__dirname, '..', 'opendatabot-fop-parser', 'run_opendatabot_phone_lookup.py');
    const normalizedPhone = phone.trim().replace(/^\+/, '');
    return new Promise((resolve) => {
        const child = spawnChild(pythonCmd, [scriptPath, normalizedPhone], {
            env: {
                ...process.env,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr?.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('close', (code) => {
            const text = stdout.trim();
            if (code === 0 && text && text !== 'ФОП не знайдено') {
                resolve(text);
            }
            else {
                if (code && code !== 0) {
                    console.error(`ℹ️ resolveNameByPhoneFromOpendatabot (${normalizedPhone}): код ${code}`, stderr.slice(0, 200));
                }
                resolve(null);
            }
        });
        child.on('error', () => resolve(null));
    });
}
async function sendMessageViaUserAccount(phone, message, options) {
    const username = options?.telegramUsername?.trim().replace(/^@/, '');
    const purpose = options?.purpose ?? 'other';
    // Серіалізуємо разом із lunch.listener та іншими Telethon-скриптами: спільний
    // .session — це SQLite, паралельний доступ дає "database is locked".
    return withTelegramUserSessionExclusive(async () => {
        const attempt = async () => {
            // Якщо є @username — спочатку пробуємо по ньому (1 API call). Інакше ResolvePhone (до 3 викликів) + send = багато запитів підряд → Too many requests.
            if (username) {
                const sentByUsername = await spawnSendMessage(username, message, true);
                if (sentByUsername) {
                    console.log(`ℹ️ Telegram user-sender: надіслано по @${username}`);
                    return 'username';
                }
                // Пауза перед спробою по телефону, щоб не перевищити rate limit
                await new Promise((r) => setTimeout(r, 10000));
            }
            // Автор без username: пишемо за числовим id (його бачили в групі) — з предохранителем, бо це незнайомі люди
            const userId = options?.telegramUserId?.trim();
            if (userId && /^\d+$/.test(userId)) {
                const settings = await (0, notification_settings_1.getNotificationSettings)(tgPrisma).catch(() => null);
                if (!telegram_user_dm_guard_1.idDmGuard.tryAcquire((0, telegram_user_dm_guard_1.idDmLimits)(settings))) {
                    console.log(`ℹ️ Telegram user-sender: DM по id ${userId} пропущено (вимкнено, добовий ліміт або PEER_FLOOD)`);
                }
                else {
                    const accessHash = await getDzhuraAccessHash(userId);
                    if (await spawnSendMessage(userId, message, 'id', { accessHash })) {
                        console.log(`ℹ️ Telegram user-sender: надіслано по id ${userId}`);
                        return 'id';
                    }
                }
            }
            // 380010000000+ — не телефон: шукати його в Telegram безглуздо
            if ((0, telegram_contact_1.isTechnicalPlaceholderPhone)(phone))
                return null;
            const sentByPhone = await spawnSendMessage(phone, message, false);
            if (sentByPhone)
                return 'phone';
            if (username) {
                console.log(`ℹ️ Telegram user-sender: по @${username} та по телефону ${phone} не вдалося`);
            }
            return null;
        };
        const method = await attempt();
        // лише лічильник: без контакту й тексту
        await tgPrisma.telegramUserSendLog
            .create({ data: { purpose, method, ok: method != null } })
            .catch((e) => console.error('❌ TelegramUserSendLog:', e));
        return method != null;
    }, () => false);
}
/** access_hash автора, збережений Джурою (без нього писати за числовим id неможливо після рестарту сесії). */
async function getDzhuraAccessHash(userId) {
    try {
        const row = await tgPrisma.dzhuraPerson.findUnique({
            where: { tgUserId: BigInt(userId) },
            select: { accessHash: true },
        });
        return row?.accessHash != null ? row.accessHash.toString() : null;
    }
    catch {
        return null;
    }
}
function spawnSendMessage(value, message, mode, extra) {
    const isUsername = mode === true;
    const byId = mode === 'id';
    const sessionPath = process.env.TELEGRAM_USER_SESSION_PATH?.trim();
    const scriptDir = sessionPath ? path_1.default.dirname(sessionPath) : '';
    const scriptPath = path_1.default.join(scriptDir, 'send_message.py');
    const apiId = process.env.TELEGRAM_API_ID;
    const apiHash = process.env.TELEGRAM_API_HASH;
    if (!sessionPath || !apiId || !apiHash)
        return Promise.resolve(false);
    const pythonCmd = process.env.TELEGRAM_USER_PYTHON?.trim() || 'python3';
    const args = byId
        ? [scriptPath, '--user-id', value, ...(extra?.accessHash ? ['--access-hash', extra.accessHash] : [])]
        : isUsername
            ? [scriptPath, '--username', value]
            : [scriptPath, '--report-name', value];
    return new Promise((resolve) => {
        const child = spawnChild(pythonCmd, args, {
            env: {
                ...process.env,
                TELEGRAM_USER_SESSION_PATH: sessionPath,
                TELEGRAM_API_ID: apiId,
                TELEGRAM_API_HASH: apiHash,
            },
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        const stderrDone = new Promise((r) => {
            if (!child.stderr) {
                r();
                return;
            }
            child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
            child.stderr.once('end', r);
            child.stderr.once('close', r);
        });
        child.stdin?.end(message, 'utf8');
        child.on('close', async (code) => {
            await stderrDone; // Дочекатись повного stderr (close може спрацювати раніше)
            if (code === 0) {
                if (!isUsername && !byId && stdout.trim()) {
                    try {
                        const parsed = JSON.parse(stdout.trim());
                        if (parsed.phone && parsed.telegramUsername?.trim()) {
                            await (0, exports.findOrCreatePersonByPhone)(parsed.phone, { telegramUsername: parsed.telegramUsername.trim() }).catch((e) => console.error('❌ Оновлення Person після send_message:', e));
                        }
                    }
                    catch {
                        // stdout може містити щось інше — ігноруємо
                    }
                }
                resolve(true);
                return;
            }
            if (code === 1 && byId) {
                console.log(`ℹ️ Telegram user-sender: по id ${value} написати не можна (код 1): ${stderr.trim().slice(0, 200)}`);
            }
            else if (code === 1 && !isUsername) {
                console.log(`ℹ️ Telegram user-sender: по телефону ${value} не знайдено або номер приховано (код 1)`);
            }
            else if (code !== 1) {
                console.error(`❌ Telegram user-sender помилка (код ${code}):`, stderr.slice(0, 500));
                // Telegram обмежив розсилку з акаунта — до кінця доби за id більше не пишемо
                if (/PEER_FLOOD/i.test(stderr))
                    telegram_user_dm_guard_1.idDmGuard.trip();
                const errorText = stderr.trim() || `(код ${code}, stderr порожній)`;
                recordTelegramUserSendError(value, byId ? 'user_id' : isUsername ? 'username' : 'phone', code ?? 2, errorText).catch((e) => console.error('❌ recordTelegramUserSendError:', e));
            }
            resolve(false);
        });
        child.on('error', (err) => {
            console.error('❌ Telegram user-sender: не вдалося запустити Python:', err.message);
            resolve(false);
        });
    });
}
async function recordTelegramUserSendError(contact, contactType, errorCode, errorText) {
    try {
        const displayContact = contactType === 'username' && !contact.startsWith('@') ? `@${contact}` : contact;
        await tgPrisma.telegramUserSendError.create({
            data: { contact: displayContact, contactType, errorCode, errorText: errorText || null },
        });
    }
    catch (e) {
        console.error('❌ Не вдалося зберегти TelegramUserSendError:', e);
    }
}
/**
 * Відправка водію запиту на попутку з кнопкою підтвердження.
 * Повертає true, якщо повідомлення водію відправлено.
 */
const sendRideShareRequestToDriver = async (requestId, driver, passenger) => {
    if (!bot)
        return false;
    const driverChatId = await (0, exports.getChatIdByPhone)(driver.phone);
    if (!driverChatId)
        return false;
    const confirmKeyboard = {
        inline_keyboard: [[{ text: '✅ Підтвердити бронювання (1 год)', callback_data: `vibermatch_confirm_${requestId}` }]]
    };
    try {
        await bot.sendMessage(driverChatId, `🎫 <b>Запит на попутку</b>\n\n` +
            `👤 ${(0, person_name_1.displayName)(passenger.senderName, 'Пасажир')} хоче поїхати з вами.\n\n` +
            `🛣 ${getRouteName(driver.route)}\n` +
            `📅 ${formatDate(driver.date)}\n` +
            (driver.departureTime ? `🕐 ${driver.departureTime}\n` : '') +
            `📞 ${formatPhoneTelLink(passenger.phone)}` +
            (passenger.notes ? `\n📝 ${passenger.notes}` : '') +
            `\n\n_У вас є 1 година на підтвердження._`, { parse_mode: 'HTML', reply_markup: confirmKeyboard });
    }
    catch (e) {
        await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, e, {
            chatId: driverChatId,
            normalizedPhone: (0, exports.normalizePhone)(driver.phone),
        });
        console.error('❌ sendRideShareRequestToDriver:', (0, telegram_log_1.describeBotError)(e));
        return false;
    }
    return true;
};
exports.sendRideShareRequestToDriver = sendRideShareRequestToDriver;
/**
 * Відправка підтвердження бронювання клієнту.
 * Тільки для маршруток (schedule). Для попуток (viber_match) пасажиру шле окреме повідомлення "Водій підтвердив ваше бронювання!" в обробнику vibermatch_confirm_.
 */
const sendBookingConfirmationToCustomer = async (chatId, booking) => {
    if (!bot) {
        console.log('⚠️ Telegram bot не налаштовано');
        return;
    }
    const isViberRide = booking.source === 'viber_match';
    try {
        const message = isViberRide
            ? `
✅ <b>Попутку підтверджено</b>

🎫 <b>Номер:</b> #${booking.id}
🚌 <b>Маршрут:</b> ${getRouteName(booking.route)}
📅 <b>Дата:</b> ${formatDate(booking.date)}
🕐 <b>Час:</b> ${booking.departureTime}
👤 <b>Пасажир:</b> ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}

<i>Бажаємо приємної подорожі! 🚐</i>
    `.trim()
            : `
📋 <b>Заявку прийнято</b> (працюємо в технічному режимі)

🎫 <b>Номер:</b> #${booking.id}
🚌 <b>Маршрут:</b> ${getRouteName(booking.route)}
📅 <b>Дата:</b> ${formatDate(booking.date)}
🕐 <b>Час відправлення:</b> ${booking.departureTime}
🎫 <b>Місць:</b> ${booking.seats}
👤 <b>Пасажир:</b> ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}
${(0, phone_booking_1.isPhoneOnlyBooking)(booking) ? `\n${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n` : ''}${booking.supportPhone ? `\n⚠️ Краще уточнити бронювання за телефоном: ${booking.supportPhone}\n` : ''}

<i>Бажаємо приємної подорожі! 🚐</i>
    `.trim();
        await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
        console.log(`✅ Telegram підтвердження надіслано клієнту (booking #${booking.id})`);
    }
    catch (error) {
        await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, error, {
            chatId,
            personId: booking.personId ?? null,
            normalizedPhone: booking.phone ? (0, exports.normalizePhone)(booking.phone) : null,
        });
        console.error('❌ Помилка відправки Telegram підтвердження клієнту:', (0, telegram_log_1.describeBotError)(error));
    }
};
exports.sendBookingConfirmationToCustomer = sendBookingConfirmationToCustomer;
const TRIP_REMINDER_SMS_LEAD = {
    tomorrow: 'Нагадування: завтра поїздка',
    today: 'Сьогодні у вас поїздка',
    in2h: 'Через 2 години у вас поїздка',
    in30m: 'Через 30 хвилин у вас поїздка',
};
function buildTripReminderSms(booking, when) {
    const lead = TRIP_REMINDER_SMS_LEAD[when];
    const drv = booking.driver
        ? ` Водій ${(0, person_name_1.displayName)(booking.driver.senderName, '—')}, тел +${(0, exports.normalizePhone)(booking.driver.phone)}.`
        : '';
    return (`${lead}: ${getRouteName(booking.route)} ${formatDate(booking.date)} о ${booking.departureTime}.${drv} ` +
        `${(0, phone_booking_1.isPhoneOnlyBooking)(booking) ? `${(0, phone_booking_1.phoneOnlySms)()} ` : ''}` +
        `Перевірте бронювання за телефоном — інакше воно не гарантоване. ${(0, site_domains_1.siteDomainForRoute)(booking.route)}`);
}
/** Платний SMS-фолбек нагадування (коли Telegram недосяжний). */
async function sendTripReminderSmsOnly(booking, when) {
    if (!booking.phone)
        return { delivered: 'none' };
    const r = await (0, sms_fallback_1.sendPaidFallbackSms)(tgPrisma, {
        phone: booking.phone,
        text: buildTripReminderSms(booking, when),
        useCase: 'bookingReminder',
        context: booking.bookingId ? { type: 'booking', id: booking.bookingId } : undefined,
    });
    return { delivered: r.sent ? 'sms' : 'none' };
}
const TRIP_REMINDER_TEXT = {
    tomorrow: {
        heading: '🔔 <b>Нагадування про поїздку!</b>',
        intro: (name) => `👋 ${name}, нагадуємо про вашу поїздку завтра:`,
        log: 'нагадування',
    },
    today: {
        heading: '🔔 <b>Сьогодні у вас поїздка!</b>',
        intro: (name) => `👋 ${name}, нагадуємо:`,
        log: 'нагадування (сьогодні)',
    },
    in2h: {
        heading: '🔔 <b>Через 2 години у вас поїздка!</b>',
        intro: (name) => `👋 ${name}, нагадуємо:`,
        log: 'нагадування (за 2 год)',
    },
    in30m: {
        heading: '🔔 <b>Через 30 хвилин у вас поїздка!</b>',
        intro: (name) => `👋 ${name}, нагадуємо:`,
        log: 'нагадування (за 30 хв)',
    },
};
/** Telegram-нагадування про поїздку; недоступний бот/збій → платний SMS-фолбек. */
const sendTripReminderVia = async (chatId, booking, when) => {
    if (!bot) {
        console.log('⚠️ Telegram bot не налаштовано');
        return sendTripReminderSmsOnly(booking, when);
    }
    const text = TRIP_REMINDER_TEXT[when];
    try {
        const schedule = await tgPrisma.schedule.findFirst({
            where: { route: booking.route, supportPhone: { not: null } },
            select: { supportPhone: true }
        });
        const supportPhone = schedule?.supportPhone ?? null;
        const supportPhoneLine = supportPhone
            ? `\n📞 <b>Перевірити бронювання за тел.:</b> ${supportPhone}\n`
            : '';
        const driverLine = booking.driver
            ? `\n🚗 <b>Водій:</b> ${(0, person_name_1.displayName)(booking.driver.senderName, '—')}, 📞 ${formatPhoneTelLink(booking.driver.phone)}\n`
            : '';
        const message = `
⚠️❗ <b>Увага!</b> Якщо ви не перевірили бронювання за телефоном — воно не гарантоване!
${(0, phone_booking_1.isPhoneOnlyBooking)(booking) ? `\n${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n` : ''}
${text.heading}

${text.intro((0, person_name_1.displayName)(booking.name, 'Друже'))}

🚌 <b>Маршрут:</b> ${getRouteName(booking.route)}
📅 <b>Дата:</b> ${formatDate(booking.date)}
🕐 <b>Час відправлення:</b> ${booking.departureTime}
${driverLine}${supportPhoneLine}
<i>Не спізніться! ⏰</i>
    `.trim();
        await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
        console.log(`✅ Telegram ${text.log} надіслано`);
        return { delivered: 'bot' };
    }
    catch (error) {
        await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, error, {
            chatId,
            personId: booking.personId ?? null,
            normalizedPhone: booking.phone ? (0, exports.normalizePhone)(booking.phone) : null,
        });
        console.error(`❌ Помилка відправки Telegram ${text.log}:`, (0, telegram_log_1.describeBotError)(error));
        return sendTripReminderSmsOnly(booking, when);
    }
};
exports.sendTripReminderVia = sendTripReminderVia;
/** Нагадування за день до поїздки (вечір). */
const sendTripReminder = (chatId, booking) => (0, exports.sendTripReminderVia)(chatId, booking, 'tomorrow');
exports.sendTripReminder = sendTripReminder;
/** Нагадування в день поїздки (ранок). */
const sendTripReminderToday = (chatId, booking) => (0, exports.sendTripReminderVia)(chatId, booking, 'today');
exports.sendTripReminderToday = sendTripReminderToday;
/**
 * Текст нагадування неактивним (з посиланнями на сценарії). Використовується ботом та відправкою від особистого акаунта.
 */
/** Короткий plain-text для платного SMS (реактивація неактивних). Одна SMS. */
function buildInactivityReminderSms() {
    return 'Давно не бачилися! Попутки Київ↔Малин на https://malin.kiev.ua';
}
function buildInactivityReminderMessage() {
    const links = getTelegramScenarioLinks();
    return `
👋 <b>Давно не бачилися!</b>

Ми помітили, що ви давно не користувалися сервісом поїздок Київ, Житомир, Коростень ↔️ Малин.

Якщо плануєте дорогу:
• як <b>водій</b> — створіть нову поїздку: ${links.driver}
• як <b>пасажир</b> — створіть запит на поїздку: ${links.passenger}

Вільний перегляд поїздок: ${links.poputkyWeb}

<i>Дякуємо, що користуєтесь нашим сервісом! 🚐</i>
  `.trim();
}
/**
 * Нагадування неактивним користувачам: просте повідомлення з посиланнями на сценарії.
 */
const sendInactivityReminder = async (chatId) => {
    if (!bot) {
        console.log('⚠️ Telegram bot не налаштовано');
        return;
    }
    try {
        const message = buildInactivityReminderMessage();
        await bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
        console.log('✅ Telegram inactivity reminder sent');
    }
    catch (error) {
        console.error('❌ Помилка відправки Telegram inactivity reminder:', (0, telegram_log_1.describeBotError)(error));
        throw error;
    }
};
exports.sendInactivityReminder = sendInactivityReminder;
/**
 * Персональне промо «Приведи друга» з унікальним ref-посиланням для Person.
 */
const sendReferralInvitePromo = async (chatId, personId) => {
    if (!bot) {
        throw new Error('Telegram bot не налаштовано');
    }
    const code = await (0, referral_1.ensurePersonReferralCode)(tgPrisma, personId);
    const link = (0, referral_1.getReferralBotLink)(telegramBotUsername, code);
    await bot.sendMessage(chatId, (0, referral_1.buildReferralProgramTermsHtml)(link), {
        parse_mode: 'HTML',
        reply_markup: (0, referral_1.buildReferralProgramInlineKeyboard)(link),
    });
};
exports.sendReferralInvitePromo = sendReferralInvitePromo;
/**
 * Надіслати HTML-повідомлення користувачу через бота.
 * При блоці бота — revoke + flag невиплачених реферальних нагород.
 */
async function sendTelegramHtmlToChat(chatId, html, ctx) {
    if (!bot || !chatId?.trim())
        return { ok: false, blocked: false };
    try {
        await bot.sendMessage(chatId.trim(), html, { parse_mode: 'HTML' });
        return { ok: true, blocked: false };
    }
    catch (e) {
        console.error('❌ sendTelegramHtmlToChat:', chatId, (0, telegram_log_1.describeBotError)(e));
        await (0, revoke_telegram_bot_1.handleTelegramBotBlockedFromOutboundSend)(tgPrisma, e, {
            chatId: chatId.trim(),
            personId: ctx?.personId,
            normalizedPhone: ctx?.normalizedPhone,
        });
        return { ok: false, blocked: (0, telegram_bot_blocked_1.isTelegramBotBlockedByUserError)(e) };
    }
}
/**
 * Завантажити файл з Telegram за file_id (для адмін-превʼю фото /confirmride).
 */
async function fetchTelegramFileById(fileId) {
    if (!bot || !token || !fileId.trim())
        return null;
    try {
        const file = await bot.getFile(fileId);
        if (!file.file_path)
            return null;
        const url = `https://api.telegram.org/file/bot${token}/${file.file_path}`;
        const res = await fetch(url);
        if (!res.ok) {
            console.error('❌ Telegram getFile download:', res.status, file.file_path);
            return null;
        }
        const arrayBuf = await res.arrayBuffer();
        const lower = file.file_path.toLowerCase();
        let contentType = 'application/octet-stream';
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg'))
            contentType = 'image/jpeg';
        else if (lower.endsWith('.png'))
            contentType = 'image/png';
        else if (lower.endsWith('.webp'))
            contentType = 'image/webp';
        else if (lower.endsWith('.gif'))
            contentType = 'image/gif';
        return { buffer: Buffer.from(arrayBuf), contentType, filePath: file.file_path };
    }
    catch (e) {
        console.error('❌ fetchTelegramFileById:', (0, telegram_log_1.describeBotError)(e));
        return null;
    }
}
;
/**
 * Перевірка чи бот налаштований
 */
const isTelegramEnabled = () => {
    return bot !== null && token !== undefined;
};
exports.isTelegramEnabled = isTelegramEnabled;
/**
 * Реєстрація номера телефону: прив'язка Person до Telegram та синхронізація з бронюваннями.
 * telegramName — ім'я з профілю Telegram (first_name + last_name), зберігається в Person.fullName.
 */
async function registerUserPhone(chatId, userId, phoneInput, telegramName) {
    if (!bot)
        return;
    try {
        const normalizedPhone = (0, exports.normalizePhone)(phoneInput);
        // Заборонений номер: відмовляємо ДО findOrCreatePersonByPhone, щоб людині не
        // прив'язався telegramChatId — інакше всі сповіщення за chatId ожили б.
        // Покриває обидва входи: поділився контактом і ввів номер текстом.
        const blockedByPhone = await tgPrisma.person.findUnique({
            where: { phoneNormalized: normalizedPhone },
            select: { phoneBlockedAt: true },
        });
        if (blockedByPhone?.phoneBlockedAt) {
            await (0, phone_block_1.recordBlockedAttempt)(tgPrisma, normalizedPhone);
            await bot.sendMessage(chatId, phone_block_1.PHONE_BLOCKED_BOT_MESSAGE, { parse_mode: 'HTML' });
            return;
        }
        const referralCodeFromStart = await (0, telegram_referral_1.takePendingReferralCode)(tgPrisma, chatId);
        // Чи цей Telegram ID вже був прив'язаний раніше (Person або Booking)
        const personByTelegram = await (0, exports.getPersonByTelegram)(userId, chatId);
        const bookingByTelegram = await tgPrisma.booking.findFirst({
            where: { telegramUserId: userId },
            select: { id: true },
        });
        const hadAccountBefore = !!(personByTelegram || bookingByTelegram);
        const allBookings = await tgPrisma.booking.findMany({ orderBy: { createdAt: 'desc' } });
        const matchingBookings = allBookings.filter((b) => (0, exports.normalizePhone)(b.phone) === normalizedPhone);
        const userIdBookings = await tgPrisma.booking.findMany({
            where: { telegramUserId: userId },
        });
        const totalBookings = matchingBookings.length + userIdBookings.length;
        const finishReferralLink = async (personId, personWasNewToClientsDb) => {
            await (0, telegram_referral_1.onReferralRegistration)(tgPrisma, personId, normalizedPhone, null, referralCodeFromStart, (text) => {
                if (bot && adminChatId) {
                    bot.sendMessage(adminChatId, text, { parse_mode: 'HTML' }).catch(() => { });
                }
            }, personWasNewToClientsDb).catch((err) => console.error('Referral on registration:', err));
        };
        if (totalBookings === 0) {
            // Додаємо людину в базу (Person), щоб після бронювання на сайті вона отримувала сповіщення
            const created = await (0, exports.findOrCreatePersonByPhone)(phoneInput, {
                fullName: telegramName ?? undefined,
                telegramChatId: chatId,
                telegramUserId: userId,
            });
            if (!hadAccountBefore) {
                const person = await (0, exports.getPersonByPhone)(phoneInput);
                sendNewTelegramRegistrationNotificationToAdmin(userId, phoneInput, person?.fullName ?? telegramName ?? null);
            }
            await finishReferralLink(created.id, created.created);
            await bot.sendMessage(chatId, `✅ <b>Номер додано в базу клієнтів!</b>\n\n` +
                `📱 ${formatPhoneTelLink(phoneInput)}\n\n` +
                `📋 <b>Повна інструкція</b>\n\n` +
                `1️⃣ <b>Забронювати квиток</b> можна двома способами:\n` +
                `   • На сайті: 🌐 https://malin.kiev.ua (вкажіть цей номер телефону)\n` +
                `   • У боті: кнопка «🎫 Бронювання» або команда /book\n\n` +
                `2️⃣ <b>Що ви будете отримувати автоматично:</b>\n` +
                `   • ✅ Підтвердження бронювання (на сайті чи в боті)\n` +
                `   • 🔔 Нагадування за день до поїздки\n\n` +
                `3️⃣ Нижче з\'явилися кнопки меню — користуйтеся ними або командами з довідки /help.`, { parse_mode: 'HTML', reply_markup: getMainMenuKeyboard(chatId) });
            await (0, telegram_referral_1.sendReferralTeaser)(bot, chatId);
            console.log(`✅ Додано Person (без бронювань) для ${userId}, номер ${normalizedPhone}`);
            return;
        }
        const phoneNumbers = [...new Set(matchingBookings.map((b) => b.phone))];
        let linkedPersonId = null;
        let linkedPersonWasNew = false;
        for (const phone of phoneNumbers) {
            const person = await (0, exports.findOrCreatePersonByPhone)(phone, {
                fullName: telegramName ?? undefined,
                telegramChatId: chatId,
                telegramUserId: userId,
            });
            linkedPersonId = person.id;
            linkedPersonWasNew = person.created;
            await updatePersonAndBookingsTelegram(person.id, chatId, userId);
            const norm = (0, exports.normalizePhone)(phone);
            const allWithPhone = await tgPrisma.booking.findMany({ where: {} });
            const toLink = allWithPhone.filter((b) => (0, exports.normalizePhone)(b.phone) === norm);
            for (const b of toLink) {
                if (b.personId !== person.id) {
                    await tgPrisma.booking.update({
                        where: { id: b.id },
                        data: { personId: person.id, telegramChatId: chatId, telegramUserId: userId },
                    });
                }
            }
        }
        await tgPrisma.booking.updateMany({
            where: { telegramUserId: userId, telegramChatId: null },
            data: { telegramChatId: chatId },
        });
        if (!hadAccountBefore) {
            const person = await (0, exports.getPersonByPhone)(phoneInput);
            sendNewTelegramRegistrationNotificationToAdmin(userId, phoneInput, person?.fullName ?? telegramName ?? null);
        }
        if (linkedPersonId)
            await finishReferralLink(linkedPersonId, linkedPersonWasNew);
        console.log(`✅ Оновлено Person та бронювання для користувача ${userId}, номер ${normalizedPhone}`);
        await bot.sendMessage(chatId, `✅ <b>Вітаємо! Ваш акаунт підключено!</b>\n\n` +
            `📱 Номер телефону: ${formatPhoneTelLink(phoneInput)}\n` +
            `🎫 Знайдено бронювань: ${totalBookings}\n\n` +
            `Тепер ви будете отримувати:\n` +
            `• ✅ Підтвердження при створенні бронювання\n` +
            `• 🔔 Нагадування за день до поїздки\n\n` +
            `📋 Нижче з\'явилися кнопки меню — можна користуватися ними замість команд.`, { parse_mode: 'HTML', reply_markup: getMainMenuKeyboard(chatId) });
        if (linkedPersonId) {
            await (0, telegram_referral_1.sendReferralTeaser)(bot, chatId);
        }
    }
    catch (error) {
        console.error('❌ Помилка реєстрації номера:', (0, telegram_log_1.describeBotError)(error));
        await bot.sendMessage(chatId, '❌ Помилка при реєстрації. Спробуйте пізніше.');
    }
}
/** Список команд для меню бота (кнопка "Menu" зліва від вводу) — для всіх клієнтів. */
const CLIENT_BOT_COMMANDS = [
    { command: 'start', description: 'Головне меню' },
    { command: 'help', description: 'Довідка' },
    { command: 'book', description: 'Нове бронювання' },
    { command: 'mybookings', description: 'Мої бронювання' },
    { command: 'allrides', description: 'Всі попутки' },
    { command: 'cancel', description: 'Скасувати бронювання або оголошення попуток' },
    { command: 'mydriverrides', description: 'Мої поїздки (водій)' },
    { command: 'adddriverride', description: 'Додати поїздку' },
    { command: 'mypassengerrides', description: 'Мої запити (пасажир)' },
    { command: 'addpassengerride', description: 'Шукаю поїздку' },
    { command: 'poputky', description: 'Перегляд попуток' },
    { command: 'invite', description: 'Приведи друга' },
    { command: 'confirmride', description: 'Підтвердити поїздку (фото)' },
    { command: 'mydata', description: 'Завантажити мої дані файлом' },
    { command: 'deleteme', description: 'Видалити мій акаунт' },
];
/** Адмін-команди — лише в scope chat для TELEGRAM_ADMIN_CHAT_ID (не видно іншим). */
const ADMIN_EXTRA_BOT_COMMANDS = [
    { command: 'addviber', description: 'Адмін: додати з Viber' },
    { command: 'addtelegram', description: 'Адмін: Telegram PoDoroguem' },
    { command: 'checkclients', description: 'Адмін: перевірити збіги' },
    { command: 'referralreport', description: 'Адмін: звіт рефералів' },
];
const ADMIN_BOT_COMMANDS = [...CLIENT_BOT_COMMANDS, ...ADMIN_EXTRA_BOT_COMMANDS];
/**
 * Reply-меню бота: головний екран компактний, рідкісні дії — у підменю.
 * Головне: Маршрутки | Попутки / Акції | Довідка (+ Адмін лише для адміна)
 */
const MENU_NAV = {
    ROOT_MARSHRUTKY: '🎫 Маршрутки',
    ROOT_POPUTKY: '🚗 Попутки',
    ROOT_PROMO: '🎁 Акції',
    ROOT_HELP: '📚 Довідка',
    ROOT_ADMIN: '🛠 Адмін',
    /** Повернення в корінь — коротка назва, щоб завжди вміщалась у ряд з «Скасувати». */
    BACK: '◀️ Головне меню',
    BOOK: '🎫 Забронювати',
    MY_BOOKINGS: '📋 Мої бронювання',
    CANCEL: '🚫 Скасувати',
    ALL_RIDES: '🌐 Всі попутки',
    ADD_DRIVER_RIDE: '🚗 Додати поїздку',
    ADD_PASSENGER_RIDE: '👤 Шукаю поїздку',
    MY_DRIVER_RIDES: '🚗 Мої поїздки',
    MY_PASSENGER_RIDES: '👤 Мої запити',
    INVITE: '🎁 Приведи друга',
    CONFIRM_RIDE: '📷 Підтвердити поїздку',
    ADMIN_ADD_VIBER: '📱 Add Viber',
    ADMIN_ADD_TELEGRAM: '✈️ Add Telegram',
    ADMIN_CHECK_CLIENTS: '🔍 Check clients',
    ADMIN_REFERRAL_REPORT: '🎁 Referral report',
};
const ADMIN_MENU_BUTTONS = new Set([
    MENU_NAV.ROOT_ADMIN,
    MENU_NAV.ADMIN_ADD_VIBER,
    MENU_NAV.ADMIN_ADD_TELEGRAM,
    MENU_NAV.ADMIN_CHECK_CLIENTS,
    MENU_NAV.ADMIN_REFERRAL_REPORT,
]);
/** Кнопки дій → команди бота (навігація підменю окремо). */
const MENU_BUTTON_TO_COMMAND = {
    [MENU_NAV.BOOK]: '/book',
    [MENU_NAV.MY_BOOKINGS]: '/mybookings',
    [MENU_NAV.CANCEL]: '/cancel',
    [MENU_NAV.ALL_RIDES]: '/allrides',
    [MENU_NAV.ADD_DRIVER_RIDE]: '/adddriverride',
    [MENU_NAV.ADD_PASSENGER_RIDE]: '/addpassengerride',
    [MENU_NAV.MY_DRIVER_RIDES]: '/mydriverrides',
    [MENU_NAV.MY_PASSENGER_RIDES]: '/mypassengerrides',
    [MENU_NAV.INVITE]: '/invite',
    [MENU_NAV.CONFIRM_RIDE]: '/confirmride',
    [MENU_NAV.ROOT_HELP]: '/help',
};
function replyKeyboard(rows) {
    return {
        keyboard: rows.map((row) => row.map((text) => ({ text }))),
        resize_keyboard: true,
        one_time_keyboard: false,
    };
}
/** Головне меню — розділи; кнопка «Адмін» лише для TELEGRAM_ADMIN_CHAT_ID. */
function getMainMenuKeyboard(chatId) {
    const rows = [
        [MENU_NAV.ROOT_MARSHRUTKY, MENU_NAV.ROOT_POPUTKY],
        [MENU_NAV.ROOT_PROMO, MENU_NAV.ROOT_HELP],
    ];
    if (chatId && isTelegramAdminChat(chatId)) {
        rows.push([MENU_NAV.ROOT_ADMIN]);
    }
    return replyKeyboard(rows);
}
function getMarshrutkyMenuKeyboard() {
    return replyKeyboard([
        [MENU_NAV.BOOK, MENU_NAV.MY_BOOKINGS],
        // Один нижній ряд: інакше «Назад» ховається за межею екрана в Telegram.
        [MENU_NAV.CANCEL, MENU_NAV.BACK],
    ]);
}
function getPoputkyMenuKeyboard() {
    return replyKeyboard([
        [MENU_NAV.ALL_RIDES],
        [MENU_NAV.ADD_DRIVER_RIDE, MENU_NAV.ADD_PASSENGER_RIDE],
        [MENU_NAV.MY_DRIVER_RIDES, MENU_NAV.MY_PASSENGER_RIDES],
        [MENU_NAV.CANCEL, MENU_NAV.BACK],
    ]);
}
function getPromoMenuKeyboard() {
    return replyKeyboard([
        [MENU_NAV.INVITE, MENU_NAV.CONFIRM_RIDE],
        [MENU_NAV.BACK],
    ]);
}
function getAdminMenuKeyboard() {
    return replyKeyboard([
        [MENU_NAV.ADMIN_ADD_VIBER, MENU_NAV.ADMIN_ADD_TELEGRAM],
        [MENU_NAV.ADMIN_CHECK_CLIENTS, MENU_NAV.ADMIN_REFERRAL_REPORT],
        [MENU_NAV.BACK],
    ]);
}
/** Відкрити підменю reply-клавіатури або повернутись на головне. */
async function handleMenuNavigation(chatId, text) {
    if (!bot)
        return false;
    // Адмін-кнопки: чужим чатам — тихо ігноруємо (без підказок, що команда існує).
    if (ADMIN_MENU_BUTTONS.has(text)) {
        if (!isTelegramAdminChat(chatId))
            return true;
        if (text === MENU_NAV.ROOT_ADMIN) {
            await bot.sendMessage(chatId, '🛠 <b>Адмін</b>\nКоманди лише для цього чату:\n' +
                '• /addviber — додати оголошення з Viber\n' +
                '• /addtelegram — імпорт з PoDoroguem\n' +
                '• /checkclients — перевірити збіги пасажир↔водій\n' +
                '• /referralreport — звіт «Приведи друга»', { parse_mode: 'HTML', reply_markup: getAdminMenuKeyboard() });
            return true;
        }
        if (text === MENU_NAV.ADMIN_ADD_VIBER) {
            await runAdminAddViber(chatId);
            return true;
        }
        if (text === MENU_NAV.ADMIN_ADD_TELEGRAM) {
            await runAdminAddTelegram(chatId);
            return true;
        }
        if (text === MENU_NAV.ADMIN_CHECK_CLIENTS) {
            await runAdminCheckClients(chatId);
            return true;
        }
        if (text === MENU_NAV.ADMIN_REFERRAL_REPORT) {
            await runAdminReferralReport(chatId);
            return true;
        }
    }
    if (text === MENU_NAV.ROOT_MARSHRUTKY) {
        await bot.sendMessage(chatId, '🎫 <b>Маршрутки</b>\nОберіть дію:', {
            parse_mode: 'HTML',
            reply_markup: getMarshrutkyMenuKeyboard(),
        });
        return true;
    }
    if (text === MENU_NAV.ROOT_POPUTKY) {
        await bot.sendMessage(chatId, '🚗 <b>Попутки</b>\nОберіть дію:', {
            parse_mode: 'HTML',
            reply_markup: getPoputkyMenuKeyboard(),
        });
        return true;
    }
    if (text === MENU_NAV.ROOT_PROMO) {
        await bot.sendMessage(chatId, '🎁 <b>Акції</b>\nПриведи друга або підтверди поїздку фото:', { parse_mode: 'HTML', reply_markup: getPromoMenuKeyboard() });
        return true;
    }
    // «◀️ Назад» — стара підпис кнопки, лишаємо для вже відкритих клавіатур у клієнті.
    if (text === MENU_NAV.BACK || text === '◀️ Назад') {
        await bot.sendMessage(chatId, 'Головне меню:', { reply_markup: getMainMenuKeyboard(chatId) });
        return true;
    }
    return false;
}
/** Старт /addviber — тільки адмін-чат (перевірка на виклику). */
async function runAdminAddViber(chatId) {
    if (!bot || !isTelegramAdminChat(chatId))
        return;
    addViberAwaitingMap.set(chatId, Date.now());
    await bot.sendMessage(chatId, '📱 <b>Додати оголошення з Вайверу</b>\n\n' +
        'Надішліть текст оголошення — такий самий, як вставляєте в адмінці при кнопці «➕ Додати оголошення».\n\n' +
        'Можна одне повідомлення або кілька (скопіювати блок з чату). Через 10 хв очікування скасується.', { parse_mode: 'HTML' });
}
/** Старт /addtelegram — тільки адмін-чат. */
async function runAdminAddTelegram(chatId) {
    if (!bot || !isTelegramAdminChat(chatId))
        return;
    const keyboard = {
        inline_keyboard: [
            [{ text: '📥 Завантажити нові', callback_data: 'addtelegram_fetch' }],
            [{ text: '📥 Завантажити всі (скинути)', callback_data: 'addtelegram_fetch_full' }],
            [{ text: '📋 Вставити текст вручну', callback_data: 'addtelegram_paste' }],
        ],
    };
    await bot.sendMessage(chatId, '✈️ <b>Додати оголошення з Telegram (PoDoroguem)</b>\n\n' +
        '• <b>Завантажити нові</b> — тільки повідомлення, які ще не імпортували\n\n' +
        '• <b>Завантажити всі (скинути)</b> — завантажити всі знову (перший імпорт або скидання)\n\n' +
        '• <b>Вставити текст вручну</b> — переслати або вставити текст', { parse_mode: 'HTML', reply_markup: keyboard });
}
/** /referralreport — тільки адмін-чат. */
async function runAdminReferralReport(chatId) {
    if (!bot || !isTelegramAdminChat(chatId))
        return;
    try {
        const report = await (0, referral_1.buildAdminReferralSummary)(tgPrisma);
        const s = report.summary;
        const flaggedLines = report.flaggedPreview.map((r) => {
            const reason = r.flagReason ? `\n   ${r.flagReason.slice(0, 120)}` : '';
            return `• #${r.id} ${r.rewardType} ${r.amountUah} грн | ref→${r.referrer.phoneNormalized} ← ${r.referredPerson.phoneNormalized}${reason}`;
        });
        const budgetLine = s.budgetExceeded
            ? `⚠️ Бюджет вичерпано (ліміт ${s.budgetUah} грн)`
            : `Бюджет: лишилось ${s.budgetRemainingUah} з ${s.budgetUah} грн`;
        const text = `🎁 <b>Звіт «Приведи друга»</b>\n\n` +
            `Запрошених: ${s.referredPersonsCount}\n` +
            `Нагород: ${s.totalRewards}\n` +
            `⏳ Чекають перевірки фото: ${s.onHoldCount} (${s.onHoldUah} грн)\n` +
            `💳 До виплати: ${s.payableCount} нагород (${s.payableUah} грн)\n` +
            `✅ Paid: ${s.paidCount} (${s.paidUah} грн)\n` +
            `🚩 Flagged (чит/підозра): ${s.flaggedCount} (${s.flaggedUah} грн)\n` +
            `${budgetLine}\n\n` +
            (flaggedLines.length
                ? `<b>Підозрілі:</b>\n${flaggedLines.join('\n')}`
                : 'Підозрілих нагород немає.') +
            `\n\nДеталі — вкладка «Реферали» в адмінці`;
        await bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
    }
    catch (e) {
        console.error('/referralreport:', (0, telegram_log_1.describeBotError)(e));
        await bot.sendMessage(chatId, '❌ Не вдалося сформувати звіт');
    }
}
/**
 * /checkclients — ті самі збіги, що й при новій поїздці; тільки адмін-чат.
 * Пари вже сповіщені раніше пропускаються (ViberMatchPairNotification).
 */
async function runAdminCheckClients(chatId) {
    if (!bot || !isTelegramAdminChat(chatId))
        return;
    const CHECKCLIENTS_PAIR_LINES_LIMIT = 30;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    await bot.sendMessage(chatId, '⏳ Перевіряю співпадіння пасажирів та водіїв у майбутніх поїздках (як при автододаванні)…', {
        parse_mode: 'HTML',
    }).catch(() => { });
    const [drivers, passengers] = await Promise.all([
        tgPrisma.viberListing.findMany({
            where: { listingType: 'driver', isActive: true, date: { gte: now } },
            select: {
                id: true,
                route: true,
                date: true,
                departureTime: true,
                seats: true,
                phone: true,
                senderName: true,
                notes: true,
                fromPointId: true,
                toPointId: true,
                tripRouteId: true,
            },
            orderBy: { date: 'asc' },
        }),
        tgPrisma.viberListing.findMany({
            where: { listingType: 'passenger', isActive: true, date: { gte: now } },
            select: {
                id: true,
                route: true,
                date: true,
                departureTime: true,
                phone: true,
                senderName: true,
                notes: true,
                fromPointId: true,
                toPointId: true,
            },
            orderBy: { date: 'asc' },
        }),
    ]);
    const passengersByDate = new Map();
    for (const p of passengers) {
        const key = toDateKey(p.date);
        const arr = passengersByDate.get(key);
        if (arr)
            arr.push(p);
        else
            passengersByDate.set(key, [p]);
    }
    let pairCount = 0;
    let exactPairCount = 0;
    let approximatePairCount = 0;
    let sameDayPairCount = 0;
    let alongRoutePairCount = 0;
    let passengerSent = 0;
    let passengerSkipped = 0;
    let passengerFailed = 0;
    let driverSent = 0;
    let driverSkipped = 0;
    let driverFailed = 0;
    let sentViaUser = 0;
    let sentViaBot = 0;
    let sentViaSms = 0;
    const pairLinesByType = {
        exact: [],
        approximate: [],
        same_day: [],
    };
    const itineraryCache = new Map();
    for (const d of drivers) {
        const ps = passengersByDate.get(toDateKey(d.date));
        if (!ps || ps.length === 0)
            continue;
        let itineraryPointIds = null;
        if (d.tripRouteId != null) {
            if (itineraryCache.has(d.tripRouteId)) {
                itineraryPointIds = itineraryCache.get(d.tripRouteId) ?? null;
            }
            else {
                itineraryPointIds = await loadItineraryPointIds(d.tripRouteId);
                itineraryCache.set(d.tripRouteId, itineraryPointIds);
            }
        }
        for (const p of ps) {
            const routeMatchKind = (0, poputky_od_1.classifyPoputkyRouteMatch)({
                driver: {
                    route: d.route,
                    fromPointId: d.fromPointId,
                    toPointId: d.toPointId,
                    itineraryPointIds,
                },
                passenger: {
                    route: p.route,
                    fromPointId: p.fromPointId,
                    toPointId: p.toPointId,
                },
            });
            if (!routeMatchKind)
                continue;
            if (routeMatchKind === 'along_route')
                alongRoutePairCount++;
            pairCount++;
            const matchType = resolveMatchType(d.departureTime, p.departureTime);
            if (pairLinesByType[matchType].length < CHECKCLIENTS_PAIR_LINES_LIMIT) {
                const driverTime = d.departureTime ?? '—';
                const passengerTime = p.departureTime ?? '—';
                const timeDelta = parseTimeRangeForMatch(d.departureTime) && parseTimeRangeForMatch(p.departureTime)
                    ? (() => {
                        const dr = parseTimeRangeForMatch(d.departureTime);
                        const pr = parseTimeRangeForMatch(p.departureTime);
                        const overlapStart = Math.max(dr.start, pr.start);
                        const overlapEnd = Math.min(dr.end, pr.end);
                        if (overlapStart <= overlapEnd)
                            return 'перетин';
                        const gap = Math.min(Math.abs(dr.start - pr.end), Math.abs(pr.start - dr.end));
                        return `Δ${gap}хв`;
                    })()
                    : 'час не вказано';
                const alongTag = routeMatchKind === 'along_route' ? ' · по дорозі' : '';
                pairLinesByType[matchType].push(`• #D${d.id}/#P${p.id} · ${getRouteName(d.route)} ↔ ${getRouteName(p.route)}${alongTag} · ${formatDate(d.date)} · 🚗 ${driverTime} ↔ 👤 ${passengerTime} (${timeDelta})`);
            }
            if (matchType === 'exact')
                exactPairCount++;
            else if (matchType === 'approximate')
                approximatePairCount++;
            else
                sameDayPairCount++;
            const pOut = await notifyPassengerAboutDriverPair(d, { id: p.id, phone: p.phone }, matchType, routeMatchKind);
            if (pOut.kind === 'sent') {
                passengerSent++;
                if (pOut.via === 'user')
                    sentViaUser++;
                else if (pOut.via === 'sms')
                    sentViaSms++;
                else
                    sentViaBot++;
            }
            else if (pOut.kind === 'skipped')
                passengerSkipped++;
            else
                passengerFailed++;
            const dOut = await notifyDriverAboutPassengerPair({ id: d.id, phone: d.phone }, p, matchType, routeMatchKind);
            if (dOut.kind === 'sent') {
                driverSent++;
                if (dOut.via === 'user')
                    sentViaUser++;
                else if (dOut.via === 'sms')
                    sentViaSms++;
                else
                    sentViaBot++;
            }
            else if (dOut.kind === 'skipped')
                driverSkipped++;
            else
                driverFailed++;
            await sleepTelethonBatchDelay();
        }
    }
    const userSenderHint = isTelegramUserSenderEnabled()
        ? `\n• Усього відправок через ваш акаунт (Telethon): ${sentViaUser}`
        : `\n• Через ваш акаунт (Telethon): вимкнено (немає TELEGRAM_USER_SESSION_PATH / TELEGRAM_API_ID / TELEGRAM_API_HASH)`;
    await bot.sendMessage(chatId, '✅ <b>/checkclients завершено</b>\n\n' +
        `• Пар (маршрут+дата): ${pairCount} (точний ±45 хв: ${exactPairCount}, приблизний ±2 год: ${approximatePairCount}, поїздки цього дня: ${sameDayPairCount}; з них по дорозі: ${alongRoutePairCount})\n` +
        `• Пасажири: надіслано ${passengerSent}, пропущено (вже було): ${passengerSkipped}, не доставлено: ${passengerFailed}\n` +
        `• Водії: надіслано ${driverSent}, пропущено (вже було): ${driverSkipped}, не доставлено: ${driverFailed}\n` +
        `• Через бот: ${sentViaBot}` +
        (sentViaSms ? `\n• Через платний SMS: ${sentViaSms}` : '') +
        userSenderHint, { parse_mode: 'HTML' }).catch(() => { });
    const sections = [
        { type: 'exact', title: `🎯 <b>Точні пари (±45 хв, до ${CHECKCLIENTS_PAIR_LINES_LIMIT})</b>` },
        { type: 'approximate', title: `📌 <b>Приблизні пари (±2 год, до ${CHECKCLIENTS_PAIR_LINES_LIMIT})</b>` },
        { type: 'same_day', title: `🗓️ <b>Поїздки цього дня (до ${CHECKCLIENTS_PAIR_LINES_LIMIT})</b>` },
    ];
    for (const section of sections) {
        const lines = pairLinesByType[section.type];
        if (lines.length === 0)
            continue;
        await bot.sendMessage(chatId, `${section.title}\n\n${lines.join('\n')}`, {
            parse_mode: 'HTML',
        }).catch(() => { });
    }
}
/** Клавіатура «Поділитися номером» — єдина дія для користувача без номера. */
function getSharePhoneKeyboard() {
    return {
        keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
    };
}
/** Надіслати повідомлення «спочатку поділіться номером» і кнопку. Використовувати для будь-якої дії без реєстрації. */
async function sendSharePhoneOnly(chatId) {
    const text = '📱 <b>Спочатку поділіться номером телефону</b>\n\n' +
        'Щоб користуватися ботом (бронювання, попутки, сповіщення), надішліть номер:\n' +
        '• натисніть кнопку нижче або\n' +
        '• напишіть номер, наприклад 0501234567\n\n' +
        '🌐 Забронювати квиток на сайті: https://malin.kiev.ua';
    await bot?.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: getSharePhoneKeyboard(),
    });
}
exports.DELETE_ME_CONFIRM_CALLBACK = 'deleteme_confirm';
exports.DELETE_ME_CANCEL_CALLBACK = 'deleteme_cancel';
/**
 * /mydata — «Дані належать людині» (Docs/transport-open-data-2026-10.md, фаза 4.1): той самий JSON, що й
 * `GET /user/export`, документом у чат. Ключ — Telegram user id того, хто пише (підпис не потрібен: це сам бот).
 */
async function handleMyDataCommand(chatId, userId) {
    if (!userId || userId === '0')
        return;
    try {
        const now = new Date();
        const data = await (0, person_data_export_1.collectPersonData)(tgPrisma, { telegramUserId: userId, now });
        if (!data) {
            await bot?.sendMessage(chatId, 'ℹ️ Про вас у нас немає жодного запису — експортувати нічого. Поділіться номером, щоб користуватися ботом: /start');
            return;
        }
        const file = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
        await bot?.sendDocument(chatId, file, {
            caption: '📦 Усе, що сайт і бот знають про вас, одним файлом (JSON). Чужі дані (телефон водія, контакт друга) у файл не входять.\n' +
                'Видалити акаунт — /deleteme. Політика конфіденційності: https://malin.kiev.ua/about#privacy-policy',
        }, { filename: (0, person_data_export_1.personDataExportFileName)(now), contentType: 'application/json' });
    }
    catch (error) {
        console.error('❌ /mydata:', (0, telegram_log_1.describeBotError)(error));
        await bot?.sendMessage(chatId, '❌ Не вдалося зібрати дані. Спробуйте пізніше або напишіть нам: https://malin.kiev.ua/support/contact');
    }
}
/** /deleteme — питання з двома кнопками; саме видалення — у `handleDeleteMeCallback` після підтвердження */
async function handleDeleteMeCommand(chatId, userId) {
    if (!userId || userId === '0')
        return;
    await bot?.sendMessage(chatId, '🗑 <b>Видалити акаунт?</b>\n\n' +
        'Ми приберемо ваше ім\'я, телефон і Telegram з бази: майбутні бронювання скасуємо, оголошення попуток знімемо, ' +
        'минулі поїздки лишаться знеособленими для статистики, нарахування «Приведи друга» — в обліку. ' +
        'Бот перестане вам писати. Повернутися можна буде заново через /start.\n\n' +
        'Спершу можете забрати свої дані файлом: /mydata', {
        parse_mode: 'HTML',
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '✅ Так, видалити', callback_data: exports.DELETE_ME_CONFIRM_CALLBACK },
                    { text: '✖️ Ні, залишити', callback_data: exports.DELETE_ME_CANCEL_CALLBACK },
                ],
            ],
        },
    });
}
/** Натискання кнопки з /deleteme. Повертає true, якщо callback був наш. */
async function handleDeleteMeCallback(chatId, userId, data) {
    if (data !== exports.DELETE_ME_CONFIRM_CALLBACK && data !== exports.DELETE_ME_CANCEL_CALLBACK)
        return false;
    if (data === exports.DELETE_ME_CANCEL_CALLBACK) {
        await bot?.sendMessage(chatId, 'Добре, нічого не видаляємо. Головне меню: /start');
        return true;
    }
    if (!userId || userId === '0')
        return true;
    try {
        const result = await (0, person_erase_1.erasePerson)(tgPrisma, { telegramUserId: userId, now: new Date() });
        if (!result) {
            await bot?.sendMessage(chatId, 'ℹ️ Про вас у нас немає жодного запису — видаляти нічого.');
            return true;
        }
        const summary = (0, person_erase_1.describeEraseResult)(result);
        await bot?.sendMessage(chatId, `✅ <b>Акаунт видалено.</b> ${summary}.\n\nБот більше не писатиме вам. Якщо захочете повернутися — /start і номер телефону заново.`, { parse_mode: 'HTML', reply_markup: { remove_keyboard: true } });
        await sendAdminAlertHtml(`🧹 <b>Людина видалила акаунт</b> (бот): Person #${result.personId ?? '—'}, tg ${userId}.\n${summary}`);
    }
    catch (error) {
        console.error('❌ /deleteme:', (0, telegram_log_1.describeBotError)(error));
        await bot?.sendMessage(chatId, '❌ Не вдалося видалити акаунт. Спробуйте пізніше або напишіть нам: https://malin.kiev.ua/support/contact');
    }
    return true;
}
/**
 * Налаштування обробників команд бота
 */
function setupBotCommands() {
    if (!bot)
        return;
    // Меню команд: клієнтські — усім; адмінські — лише в чаті TELEGRAM_ADMIN_CHAT_ID
    bot.setMyCommands(CLIENT_BOT_COMMANDS).catch((err) => console.error('❌ setMyCommands:', (0, telegram_log_1.describeBotError)(err)));
    if (adminChatId) {
        const adminChatScopeId = Number(adminChatId);
        if (!Number.isNaN(adminChatScopeId)) {
            bot
                .setMyCommands(ADMIN_BOT_COMMANDS, { scope: { type: 'chat', chat_id: adminChatScopeId } })
                .catch((err) => console.error('❌ setMyCommands (admin scope):', (0, telegram_log_1.describeBotError)(err)));
        }
    }
    const parseStartScenario = (text) => {
        if (!text)
            return null;
        const match = text.trim().match(/^\/start(?:@\w+)?(?:\s+(.+))?$/i);
        const raw = match?.[1]?.trim().toLowerCase();
        if (!raw)
            return null;
        if (raw === 'driver' || raw === 'adddriverride')
            return 'driver';
        if (raw === 'passenger' || raw === 'addpassengerride')
            return 'passenger';
        if (raw === 'book')
            return 'book';
        if (raw === 'view' || raw === 'poputky' || raw === 'rides')
            return 'view';
        return null;
    };
    const startDriverRideFlow = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        const points = await loadPoputkyPoints();
        const fromKeyboard = buildPoputkyFromKeyboard('adddriver', points);
        if (!userPhone) {
            driverRideStateMap.set(chatId, { state: 'driver_ride_flow', step: 'phone', since: Date.now() });
            const keyboard = {
                keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]],
                resize_keyboard: true,
                one_time_keyboard: true
            };
            await bot?.sendMessage(chatId, '🚗 <b>Додати поїздку (водій)</b>\n\n' +
                'Спочатку вкажіть номер телефону для контакту:\n' +
                '• натисніть кнопку нижче або\n' +
                '• напишіть номер, наприклад 0501234567', { parse_mode: 'HTML', reply_markup: keyboard });
            return;
        }
        driverRideStateMap.set(chatId, { state: 'driver_ride_flow', step: 'from', phone: userPhone, since: Date.now() });
        await bot?.sendMessage(chatId, '🚗 <b>Додати поїздку (водій)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: fromKeyboard });
    };
    const startPassengerRideFlow = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        const points = await loadPoputkyPoints();
        const fromKeyboard = buildPoputkyFromKeyboard('addpassenger', points);
        if (!userPhone) {
            passengerRideStateMap.set(chatId, { state: 'passenger_ride_flow', step: 'phone', since: Date.now() });
            const keyboard = {
                keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]],
                resize_keyboard: true,
                one_time_keyboard: true
            };
            await bot?.sendMessage(chatId, '👤 <b>Шукаю поїздку (пасажир)</b>\n\n' +
                'Спочатку вкажіть номер телефону для контакту:\n' +
                '• натисніть кнопку нижче або\n' +
                '• напишіть номер, наприклад 0501234567', { parse_mode: 'HTML', reply_markup: keyboard });
            return;
        }
        passengerRideStateMap.set(chatId, { state: 'passenger_ride_flow', step: 'from', phone: userPhone, since: Date.now() });
        await bot?.sendMessage(chatId, '👤 <b>Шукаю поїздку (пасажир)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: fromKeyboard });
    };
    /** З бронювання маршрутки: попутка-пасажир з уже відомими звідки/куди/дата. */
    const startPassengerRideFromBookOd = async (chatId, userId, fromCode, toCode, dateYmd, messageId) => {
        let points = await loadPoputkyPoints();
        let from = points.find((p) => p.code === fromCode);
        let to = points.find((p) => p.code === toCode);
        if (!from || !to) {
            const all = await tgPrisma.tripPoint.findMany({
                select: { id: true, code: true, nameUk: true },
                orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            });
            from = from || all.find((p) => p.code === fromCode);
            to = to || all.find((p) => p.code === toCode);
        }
        if (!from || !to || from.id === to.id) {
            return false;
        }
        const route = (0, poputky_od_1.buildOdRouteSlug)(from.code, to.code);
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        const summary = '👤 <b>Шукаю попутку (пасажир)</b>\n\n' +
            `✅ Звідки: ${from.nameUk}\n` +
            `✅ Куди: ${to.nameUk}\n` +
            `✅ Дата: ${formatDate(new Date(dateYmd))}\n\n`;
        if (!userPhone) {
            passengerRideStateMap.set(chatId, {
                state: 'passenger_ride_flow',
                step: 'phone',
                route,
                fromPointId: from.id,
                toPointId: to.id,
                fromCode: from.code,
                date: dateYmd,
                since: Date.now(),
            });
            await bot?.editMessageText(summary + 'Спочатку вкажіть номер телефону для контакту.', {
                chat_id: chatId,
                message_id: messageId,
                parse_mode: 'HTML',
            });
            await bot?.sendMessage(chatId, 'Натисніть кнопку нижче або напишіть номер, наприклад 0501234567', {
                reply_markup: {
                    keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]],
                    resize_keyboard: true,
                    one_time_keyboard: true,
                },
            });
            return true;
        }
        passengerRideStateMap.set(chatId, {
            state: 'passenger_ride_flow',
            step: 'time',
            route,
            fromPointId: from.id,
            toPointId: to.id,
            fromCode: from.code,
            date: dateYmd,
            phone: userPhone,
            since: Date.now(),
        });
        await bot?.editMessageText(summary + '4️⃣ Оберіть час (або Пропустити):', {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'HTML',
            reply_markup: buildPassengerTimeKeyboard(),
        });
        return true;
    };
    const sendFreeViewInfo = async (chatId, replyMarkup) => {
        const links = getTelegramScenarioLinks();
        await bot?.sendMessage(chatId, '🌐 <b>Вільний перегляд попуток</b>\n\n' +
            'Без авторизації можна переглядати всі активні поїздки на сайті:\n' +
            `${links.poputkyWeb}\n\n` +
            'Швидкий старт у Telegram:\n' +
            `🚗 Водій: ${links.driver}\n` +
            `👤 Пасажир: ${links.passenger}`, { parse_mode: 'HTML', ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
    };
    // Команда /start
    bot.onText(/\/start/, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const firstName = (0, person_name_1.firstNameOnly)(msg.from?.first_name) ?? 'Друже';
        const rawStart = msg.text?.trim().match(/^\/start(?:@\w+)?(?:\s+(.+))?$/i)?.[1]?.trim() ?? '';
        // Реферальне посилання: ?start=ref_CODE
        if (rawStart.toLowerCase().startsWith('ref_')) {
            const ok = await (0, telegram_referral_1.handleReferralStartParam)(tgPrisma, chatId, rawStart);
            if (ok) {
                const personAlready = await (0, exports.getPersonByTelegram)(userId, chatId);
                if (personAlready) {
                    // Уже користувач бота — акційне «залучення» не застосовується
                    await (0, telegram_referral_1.takePendingReferralCode)(tgPrisma, chatId);
                    await bot?.sendMessage(chatId, '🙂 Ви вже з нами в боті — це запрошення для нових друзів.\n\n' +
                        'Можете самі когось запросити: /invite\n\n' +
                        '🌐 https://malin.kiev.ua/mizhgorodski', { parse_mode: 'HTML', reply_markup: getMainMenuKeyboard(chatId) });
                    if (bot) {
                        await (0, telegram_referral_1.sendReferralTeaser)(bot, chatId);
                    }
                    return;
                }
                await bot?.sendMessage(chatId, '🎁 <b>Вас запросили за акцією «Приведи друга»!</b>\n\n' +
                    'Щоб взяти участь:\n' +
                    '1️⃣ Поділіться номером телефону\n' +
                    '2️⃣ Відкрийте міжміські: https://malin.kiev.ua/mizhgorodski\n' +
                    '3️⃣ Додайте поїздку як водій або як пасажир через бота\n\n' +
                    'Спочатку надішліть номер:', { parse_mode: 'HTML', reply_markup: getSharePhoneKeyboard() });
                return;
            }
        }
        // Посилання з /allrides: забронювати у водія (book_viber_ID)
        // setup_phone з inline switch_pm — поділитися номером для бронювання
        if (rawStart === telegram_inline_1.INLINE_QUERY_PREFIX.SETUP_PHONE) {
            await bot?.sendMessage(chatId, '📱 <b>Номер для бронювання</b>\n\nПоділіться номером телефону — тоді зможете бронювати та бачити персональні кнопки в /allrides.', { parse_mode: 'HTML', reply_markup: getSharePhoneKeyboard() });
            await bot?.sendMessage(chatId, 'Після реєстрації номера можете знову відкрити inline (@бот) або /allrides.', {
                parse_mode: 'HTML',
                reply_markup: {
                    inline_keyboard: [
                        [
                            {
                                text: '🚌 Попутки в цей чат',
                                switch_inline_query_current_chat: telegram_inline_1.INLINE_QUERY_PREFIX.RIDES_TODAY,
                            },
                        ],
                    ],
                },
            });
            return;
        }
        if (rawStart.startsWith('book_viber_')) {
            const driverListingId = parseInt(rawStart.replace('book_viber_', ''), 10);
            if (!isNaN(driverListingId)) {
                const result = await executeBookViberRideShare(chatId, userId, driverListingId, msg.from?.first_name ?? undefined);
                if (result.ok) {
                    await bot?.sendMessage(chatId, '✅ Запит на бронювання надіслано водію. Він отримає сповіщення і матиме 1 годину на підтвердження. Якщо підтвердить — ви побачите поїздку в /mybookings.', { parse_mode: 'HTML' });
                }
                else {
                    await sendSharePhoneOnly(chatId);
                }
                return;
            }
        }
        // Чернетка з сайту poputky: start=driver_TOKEN або passenger_TOKEN — дані вже заповнені, потрібен лише телефон (або публікація одразу)
        const draftMatch = rawStart.match(/^(driver|passenger)_([a-zA-Z0-9-]{4,32})$/);
        if (draftMatch) {
            const role = draftMatch[1];
            const draftToken = draftMatch[2];
            const draft = getAnnounceDraft(draftToken);
            if (draft && draft.role === role) {
                const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
                const senderName = msg.from?.first_name ? [msg.from.first_name, msg.from?.last_name].filter(Boolean).join(' ') : null;
                if (userPhone) {
                    if (role === 'driver') {
                        const state = { state: 'driver_ride_flow', step: 'notes', route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? undefined, seats: null, priceUah: draft.priceUah ?? null, phone: userPhone, since: Date.now() };
                        await createDriverListingFromState(chatId, state, draft.notes ?? null, senderName);
                    }
                    else {
                        const state = { state: 'passenger_ride_flow', step: 'notes', route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? null, phone: userPhone, since: Date.now() };
                        await createPassengerListingFromState(chatId, state, draft.notes ?? null, senderName);
                    }
                    await bot?.sendMessage(chatId, '✅ Дані з сайту прийнято. Оголошення опубліковано!', { parse_mode: 'HTML' });
                    return;
                }
                if (role === 'driver') {
                    driverRideStateMap.set(chatId, { state: 'driver_ride_flow', step: 'phone', draftToken, since: Date.now() });
                    const keyboard = { keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
                    await bot?.sendMessage(chatId, '📋 <b>Дані з сайту збережені</b> (маршрут, дата, час, примітки).\n\nЗалишилось лише вказати номер телефону для контактів:', { parse_mode: 'HTML', reply_markup: keyboard });
                }
                else {
                    passengerRideStateMap.set(chatId, { state: 'passenger_ride_flow', step: 'phone', draftToken, since: Date.now() });
                    const keyboard = { keyboard: [[{ text: '📱 Поділитися номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
                    await bot?.sendMessage(chatId, '📋 <b>Дані з сайту збережені</b> (маршрут, дата, час, примітки).\n\nЗалишилось лише вказати номер телефону для контактів:', { parse_mode: 'HTML', reply_markup: keyboard });
                }
                return;
            }
        }
        const startScenario = parseStartScenario(msg.text);
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        const existingBooking = await tgPrisma.booking.findFirst({
            where: { telegramUserId: userId },
        });
        const buildRegisteredWelcome = (displayPhone) => `
👋 Привіт знову, ${firstName}!

Я бот для бронювання маршруток <b>Київ, Житомир, Коростень ↔ Малин</b>.

✅ Акаунт: ${displayPhone}

📱 <b>Меню знизу:</b>
🎫 Маршрутки · 🚗 Попутки · 🎁 Акції · 📚 Довідка${isTelegramAdminChat(chatId) ? ' · 🛠 Адмін' : ''}

Або команди: /book /allrides /invite /confirmride /help

🌐 Сайт: https://malin.kiev.ua
    `.trim();
        /** Якщо передано contactKeyboard, при сценарії view зберігаємо кнопку «Поділитися контактом» під повідомленням. */
        const handleStartScenario = async (contactKeyboard) => {
            if (!startScenario)
                return false;
            if (startScenario === 'driver') {
                await bot?.sendMessage(chatId, '🚗 Запускаю сценарій: <b>Запит на поїздку як водій</b>', { parse_mode: 'HTML' });
                await startDriverRideFlow(chatId, userId);
                return true;
            }
            if (startScenario === 'passenger') {
                await bot?.sendMessage(chatId, '👤 Запускаю сценарій: <b>Запит на поїздку як пасажир</b>', { parse_mode: 'HTML' });
                await startPassengerRideFlow(chatId, userId);
                return true;
            }
            if (startScenario === 'book') {
                await handleBook(chatId, userId);
                return true;
            }
            await sendFreeViewInfo(chatId, contactKeyboard);
            return true;
        };
        if (person) {
            await tgPrisma.person.updateMany({
                where: { id: person.id },
                data: { telegramChatId: chatId, telegramUserId: userId },
            });
            if (existingBooking) {
                await tgPrisma.booking.updateMany({
                    where: { telegramUserId: userId, telegramChatId: null },
                    data: { telegramChatId: chatId },
                });
                await updatePersonAndBookingsTelegram(person.id, chatId, userId);
                console.log(`✅ Оновлено Person/Booking для користувача ${userId} при /start`);
            }
            const displayPhone = person.phoneNormalized ? formatPhoneTelLink(person.phoneNormalized) : (existingBooking ? formatPhoneTelLink(existingBooking.phone) : '');
            await bot?.sendMessage(chatId, buildRegisteredWelcome(displayPhone), {
                parse_mode: 'HTML',
                reply_markup: getMainMenuKeyboard(chatId),
            });
            if (await handleStartScenario())
                return;
            if (bot) {
                await (0, telegram_referral_1.sendReferralTeaser)(bot, chatId);
            }
        }
        else {
            if (existingBooking) {
                await tgPrisma.booking.updateMany({
                    where: { telegramUserId: userId, telegramChatId: null },
                    data: { telegramChatId: chatId },
                });
                const p = await (0, exports.findOrCreatePersonByPhone)(existingBooking.phone, {
                    fullName: existingBooking.name,
                    telegramChatId: chatId,
                    telegramUserId: userId,
                });
                await updatePersonAndBookingsTelegram(p.id, chatId, userId);
                console.log(`✅ Оновлено Person/Booking для користувача ${userId} при /start (з booking)`);
                const displayPhone = formatPhoneTelLink(p.phoneNormalized ?? existingBooking.phone);
                await bot?.sendMessage(chatId, buildRegisteredWelcome(displayPhone), {
                    parse_mode: 'HTML',
                    reply_markup: getMainMenuKeyboard(chatId),
                });
                if (await handleStartScenario())
                    return;
                if (bot) {
                    await (0, telegram_referral_1.sendReferralTeaser)(bot, chatId);
                }
                return;
            }
            // Новий користувач — показуємо тільки заклик поділитися номером (без інших команд і сценаріїв)
            const welcomeMessage = `
👋 Привіт, ${firstName}!

Я бот для бронювання маршруток <b>Київ, Житомир, Коростень ↔ Малин</b>.

📱 <b>Щоб продовжити, надішліть номер телефону:</b>
   • кнопкою нижче або
   • напишіть номер, наприклад 0501234567

Після цього зʼявиться меню бронювань, попуток та сповіщень.

🌐 Забронювати квиток на сайті: https://malin.kiev.ua
      `.trim();
            await bot?.sendMessage(chatId, welcomeMessage, {
                parse_mode: 'HTML',
                reply_markup: getSharePhoneKeyboard(),
            });
        }
    });
    // Команда /help — зареєстрований = є в Person (номер уже надано), не тільки по Booking
    bot.onText(/\/help/, async (msg) => {
        await handleHelp(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    bot.onText(/\/poputky/, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        await sendFreeViewInfo(chatId);
    });
    const parseAllridesDateArg = (raw) => {
        const value = raw.trim().toLowerCase();
        if (!value)
            return null;
        if (value === 'сьогодні' || value === 'сегодня' || value === 'today') {
            const d = new Date();
            d.setHours(0, 0, 0, 0);
            return d;
        }
        if (value === 'завтра' || value === 'tomorrow') {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            d.setHours(0, 0, 0, 0);
            return d;
        }
        const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (isoMatch) {
            const year = Number(isoMatch[1]);
            const month = Number(isoMatch[2]);
            const day = Number(isoMatch[3]);
            const date = new Date(year, month - 1, day);
            if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
                return null;
            date.setHours(0, 0, 0, 0);
            return date;
        }
        const dotMatch = value.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
        if (dotMatch) {
            const day = Number(dotMatch[1]);
            const month = Number(dotMatch[2]);
            let year = dotMatch[3] ? Number(dotMatch[3]) : new Date().getFullYear();
            if (year < 100)
                year += 2000;
            const date = new Date(year, month - 1, day);
            if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
                return null;
            date.setHours(0, 0, 0, 0);
            return date;
        }
        return null;
    };
    const getAllridesFilterKeyboard = () => {
        const today = new Date();
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);
        return [
            [
                { text: '📅 Майбутні', callback_data: 'allrides_filter_future' },
                { text: '🗂 Усі', callback_data: 'allrides_filter_all' },
            ],
            [
                { text: `🗓 Сьогодні (${formatDate(today)})`, callback_data: 'allrides_filter_today' },
                { text: `🗓 Завтра (${formatDate(tomorrow)})`, callback_data: 'allrides_filter_tomorrow' },
            ],
            [
                { text: '✏️ Ввести дату', callback_data: 'allrides_filter_custom' },
            ],
        ];
    };
    /** Ряд кнопок фільтра по часу для майбутніх попуток. */
    const getAllridesTimeFilterRow = () => [
        [
            { text: '🕐 Увесь день', callback_data: 'allrides_filter_future' },
            { text: '🌅 Ранок (до 12)', callback_data: 'allrides_filter_future_morning' },
            { text: '☀️ День (12–18)', callback_data: 'allrides_filter_future_afternoon' },
            { text: '🌙 Вечір (18+)', callback_data: 'allrides_filter_future_evening' },
        ],
    ];
    const sendAllrides = async (chatId, userId, filterRaw = '', timeSlot) => {
        try {
            const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
            if (!userPhone) {
                await sendSharePhoneOnly(chatId);
                return;
            }
            const normalizedFilter = filterRaw.trim().toLowerCase();
            const showAll = normalizedFilter === 'all' ||
                normalizedFilter === 'всі' ||
                normalizedFilter === 'усі' ||
                normalizedFilter === 'все';
            const selectedDate = !normalizedFilter || showAll ? null : parseAllridesDateArg(normalizedFilter);
            if (normalizedFilter && !showAll && !selectedDate) {
                await bot?.sendMessage(chatId, '❌ Невірний фільтр для /allrides.\n\n' +
                    'Використайте один з варіантів:\n' +
                    '• /allrides — майбутні попутки\n' +
                    '• /allrides all — усі активні\n' +
                    '• /allrides 21.02 або /allrides 2026-02-21 — попутки на дату', { parse_mode: 'HTML', reply_markup: { inline_keyboard: getAllridesFilterKeyboard() } });
                return;
            }
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const nextDay = selectedDate ? new Date(selectedDate.getTime() + 24 * 60 * 60 * 1000) : null;
            const where = { isActive: true };
            if (!showAll && selectedDate) {
                where.date = { gte: selectedDate, lt: nextDay };
            }
            else if (!showAll) {
                where.date = { gte: today };
            }
            let activeListings = await tgPrisma.viberListing.findMany({
                where,
                orderBy: [{ date: 'asc' }, { departureTime: 'asc' }, { createdAt: 'desc' }],
                take: 80,
            });
            const isFutureView = !showAll && !selectedDate;
            if (isFutureView && timeSlot) {
                activeListings = activeListings.filter((l) => allridesListingMatchesTimeSlot(l.departureTime, timeSlot));
            }
            if (activeListings.length === 0) {
                await bot?.sendMessage(chatId, '📭 <b>Зараз немає активних попуток</b>\n\n' +
                    'Спробуйте змінити фільтр кнопками нижче або створіть свою поїздку:\n' +
                    '🚗 /adddriverride\n' +
                    '👤 /addpassengerride\n' +
                    '🌐 https://malin.kiev.ua/mizhgorodski', { parse_mode: 'HTML', reply_markup: { inline_keyboard: getAllridesFilterKeyboard() } });
                return;
            }
            const driverListings = activeListings.filter((l) => l.listingType === 'driver');
            const passengerListings = activeListings.filter((l) => l.listingType === 'passenger');
            const visibleDriverListings = driverListings.slice(0, 10);
            const formatListingRow = (listing) => {
                const time = listing.departureTime ?? '—';
                const seats = listing.seats != null ? `${listing.seats} місць` : '—';
                const author = (0, person_name_1.displayName)(listing.senderName, '—').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                return `• <b>#${listing.id}</b> ${getRouteName(listing.route)}\n` +
                    `   📅 ${formatDate(listing.date)} · 🕐 ${time}\n` +
                    `   👤 ${author} · 🎫 ${seats}\n` +
                    `   📞 ${formatPhoneTelLink(listing.phone)}`;
            };
            const timeSlotLabel = timeSlot === 'morning'
                ? 'ранок (до 12:00)'
                : timeSlot === 'afternoon'
                    ? 'день (12:00–18:00)'
                    : timeSlot === 'evening'
                        ? 'вечір (після 18:00)'
                        : null;
            const filterTitle = showAll
                ? 'усі активні'
                : selectedDate
                    ? `дата: ${formatDate(selectedDate)}`
                    : timeSlotLabel
                        ? `майбутні · ${timeSlotLabel}`
                        : 'майбутні';
            let message = `🌐 <b>Попутки (${filterTitle})</b>\n\n`;
            message += `🚗 Водії: ${driverListings.length} · 👤 Пасажири: ${passengerListings.length}\n`;
            message += '—\n\n';
            if (driverListings.length > 0) {
                message += '<b>🚗 Водії</b>\n\n';
                message += visibleDriverListings.map(formatListingRow).join('\n\n');
                if (driverListings.length > 10) {
                    message += `\n\n… ще ${driverListings.length - 10}`;
                }
                message += '\n\n';
            }
            if (passengerListings.length > 0) {
                message += '<b>👤 Пасажири</b>\n\n';
                message += passengerListings.slice(0, 10).map(formatListingRow).join('\n\n');
                if (passengerListings.length > 10) {
                    message += `\n\n… ще ${passengerListings.length - 10}`;
                }
            }
            const inlineKeyboard = [];
            // Водії, у яких можна забронювати (є Telegram): окремими повідомленнями з кнопкою під кожною пропозицією.
            const bookableDrivers = [];
            if (visibleDriverListings.length > 0) {
                const chatIds = await Promise.all(visibleDriverListings.map((d) => getChatIdForDriverListing(d)));
                const normalizedUserPhone = userPhone ? (0, exports.normalizePhone)(userPhone) : null;
                for (let i = 0; i < visibleDriverListings.length; i++) {
                    if (!chatIds[i])
                        continue;
                    const d = visibleDriverListings[i];
                    if (normalizedUserPhone && (0, exports.normalizePhone)(d.phone) === normalizedUserPhone)
                        continue;
                    bookableDrivers.push(d);
                }
            }
            if (userPhone) {
                const normalizedPhone = (0, exports.normalizePhone)(userPhone);
                const myDriverListings = driverListings.filter((l) => (0, exports.normalizePhone)(l.phone) === normalizedPhone);
                const myPassengerListings = passengerListings.filter((l) => (0, exports.normalizePhone)(l.phone) === normalizedPhone);
                const seenPassengerToDriver = new Set();
                for (const myPassenger of myPassengerListings.slice(0, 5)) {
                    const matches = await findMatchingDriversForPassenger({
                        route: myPassenger.route,
                        fromPointId: myPassenger.fromPointId,
                        toPointId: myPassenger.toPointId,
                        tripRouteId: myPassenger.tripRouteId,
                        date: myPassenger.date,
                        departureTime: myPassenger.departureTime,
                    });
                    for (const match of matches) {
                        if (match.matchType !== 'exact')
                            continue;
                        if ((0, exports.normalizePhone)(match.listing.phone) === normalizedPhone)
                            continue;
                        const key = `${myPassenger.id}_${match.listing.id}`;
                        if (seenPassengerToDriver.has(key))
                            continue;
                        seenPassengerToDriver.add(key);
                        const driverName = truncateForButton((0, person_name_1.displayName)(match.listing.senderName, 'Водій'));
                        const shortPhone = formatShortPhoneForButton(match.listing.phone);
                        const timePart = match.listing.departureTime ?? '—';
                        inlineKeyboard.push([{
                                text: `🎫 ${driverName} · ${shortPhone} (${timePart})`,
                                callback_data: `vibermatch_book_${myPassenger.id}_${match.listing.id}`,
                            }]);
                        if (inlineKeyboard.length >= 10)
                            break;
                    }
                    if (inlineKeyboard.length >= 10)
                        break;
                }
                const seenDriverToPassenger = new Set();
                for (const myDriver of myDriverListings.slice(0, 5)) {
                    const matches = await findMatchingPassengersForDriver({
                        route: myDriver.route,
                        fromPointId: myDriver.fromPointId,
                        toPointId: myDriver.toPointId,
                        tripRouteId: myDriver.tripRouteId,
                        date: myDriver.date,
                        departureTime: myDriver.departureTime,
                    });
                    for (const match of matches) {
                        if (match.matchType !== 'exact')
                            continue;
                        if ((0, exports.normalizePhone)(match.listing.phone) === normalizedPhone)
                            continue;
                        const key = `${myDriver.id}_${match.listing.id}`;
                        if (seenDriverToPassenger.has(key))
                            continue;
                        seenDriverToPassenger.add(key);
                        const passengerName = truncateForButton((0, person_name_1.displayName)(match.listing.senderName, 'Пасажир'));
                        const shortPhone = formatShortPhoneForButton(match.listing.phone);
                        inlineKeyboard.push([{
                                text: `🤝 ${passengerName} · ${shortPhone}`,
                                callback_data: `vibermatch_book_driver_${myDriver.id}_${match.listing.id}`,
                            }]);
                        if (inlineKeyboard.length >= 20)
                            break;
                    }
                    if (inlineKeyboard.length >= 20)
                        break;
                }
                if (inlineKeyboard.length === 0) {
                    message += '\n\nℹ️ Для швидких дій потрібне точне співпадіння по маршруту, даті та часу (перетин із допуском ±45 хв).\n' +
                        'Щоб з\'являлися кнопки швидких дій, додайте себе:\n' +
                        '🚗 Як водій: /adddriverride\n' +
                        '👤 Як пасажир: /addpassengerride';
                }
                // Якщо є точні співпадіння — їхні кнопки підуть окремим повідомленням нижче.
            }
            else {
                message += '\n\nℹ️ Щоб отримати персональні кнопки швидкого запиту, зареєструйте номер: /start';
            }
            // Перше повідомлення: тільки список і кнопки фільтрів (без кнопок бронювання — вони окремими повідомленнями).
            const filterKeyboard = [
                ...getAllridesFilterKeyboard(),
                ...(isFutureView ? getAllridesTimeFilterRow() : []),
                [
                    {
                        text: '📤 Поділитися попутками в чат',
                        switch_inline_query_current_chat: telegram_inline_1.INLINE_QUERY_PREFIX.RIDES_TODAY,
                    },
                ],
            ];
            await bot?.sendMessage(chatId, message, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: filterKeyboard },
            });
            // Окреме повідомлення для кожного водія з Telegram: картка + посилання «Забронювати» (HTML, як інші лінки).
            const bookViberLink = (driverId) => `https://t.me/${telegramBotUsername}?start=book_viber_${driverId}`;
            for (const d of bookableDrivers) {
                const card = formatListingRow(d);
                const linkHtml = `<a href="${bookViberLink(d.id)}">🎫 Забронювати у водія #${d.id}</a>`;
                await bot?.sendMessage(chatId, `${card}\n\n${linkHtml}`, {
                    parse_mode: 'HTML',
                }).catch((err) => console.error('allrides: send driver card', (0, telegram_log_1.describeBotError)(err)));
            }
            // Точні співпадіння — окремим повідомленням з кнопками.
            if (inlineKeyboard.length > 0) {
                await bot?.sendMessage(chatId, '🎯 <b>Точні співпадіння для вас:</b>\nНатисніть кнопку — запит буде надісланий другій стороні на підтвердження (1 година).', { parse_mode: 'HTML', reply_markup: { inline_keyboard: inlineKeyboard } }).catch((err) => console.error('allrides: send exact matches', (0, telegram_log_1.describeBotError)(err)));
            }
        }
        catch (error) {
            console.error('❌ Помилка /allrides:', (0, telegram_log_1.describeBotError)(error));
            await bot?.sendMessage(chatId, '❌ Помилка при отриманні списку поїздок. Спробуйте пізніше.');
        }
    };
    const handleBook = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        await bot?.sendMessage(chatId, '🎫 <b>Нове бронювання</b>\n\nОберіть тип поїздки:', { parse_mode: 'HTML', reply_markup: buildBookTypeKeyboard() });
    };
    const handleHelp = async (chatId, userId) => {
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        if (person) {
            const displayPhone = person.phoneNormalized ? formatPhoneTelLink(person.phoneNormalized) : '';
            const helpMessage = `📚 <b>Повна довідка по командах</b>

🎫 <b>Бронювання:</b>
/book - створити нове бронювання
/mybookings - переглянути мої бронювання
/allrides - всі активні попутки та швидкі дії
/cancel - скасувати бронювання або оголошення попуток

🚗 <b>Водій:</b>
/mydriverrides - мої поїздки (які я пропоную)
/adddriverride - додати поїздку як водій

👤 <b>Пасажир:</b>
/mypassengerrides - мої запити на поїздку
/addpassengerride - шукаю поїздку (додати запит)

📋 <b>Інше:</b>
/start - головне меню
/help - показати цю довідку
/allrides - показати всі активні попутки

🔐 <b>Мої дані:</b>
/mydata - завантажити все, що ми знаємо про вас, одним файлом
/deleteme - видалити акаунт (бронювання на майбутнє й оголошення знімаються)

💬 <b>У групі (inline):</b>
Наберіть @${telegramBotUsername} у чаті — зʼявляться карточки: запросити друга, попутки сьогодні, допомога, бронювання. Або кнопка «Поділитися попутками» в /allrides.
${(0, telegram_referral_1.buildReferralHelpSection)()}

✅ Ваш акаунт підключено до номера: ${displayPhone}

💡 <b>Що робить бот:</b>
• 🎫 Створює нові бронювання
• 📋 Показує тільки ваші бронювання
• 🚫 Дозволяє скасовувати бронювання
• 🚗 Додавати поїздки як водій та запити як пасажир
• ✅ Надсилає підтвердження після бронювання на сайті
• 🔔 Нагадує за день до поїздки
• 🎁 Акція «Приведи друга»

🌐 Сайт: https://malin.kiev.ua` +
                (isTelegramAdminChat(chatId)
                    ? `

🛠 <b>Адмін (лише ваш чат):</b>
/addviber — додати оголошення з Viber
/addtelegram — імпорт з PoDoroguem
/checkclients — перевірити збіги пасажир↔водій
/referralreport — звіт «Приведи друга»
Або кнопка «🛠 Адмін» у головному меню.`
                    : '');
            await bot?.sendMessage(chatId, helpMessage.trim(), { parse_mode: 'HTML' });
        }
        else {
            await sendSharePhoneOnly(chatId);
        }
    };
    const handleCancel = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        try {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const normalizedPhone = (0, exports.normalizePhone)(userPhone);
            const person = await (0, exports.getPersonByTelegram)(userId, chatId);
            const [futureBookings, driverListings, passengerListings] = await Promise.all([
                tgPrisma.booking.findMany({
                    where: { telegramUserId: userId, date: { gte: today } },
                    orderBy: { date: 'asc' }
                }),
                tgPrisma.viberListing.findMany({
                    where: {
                        listingType: 'driver',
                        isActive: true,
                        date: { gte: today },
                        ...(person ? { personId: person.id } : { phone: normalizedPhone })
                    },
                    orderBy: [{ date: 'asc' }, { departureTime: 'asc' }]
                }),
                tgPrisma.viberListing.findMany({
                    where: {
                        listingType: 'passenger',
                        isActive: true,
                        date: { gte: today },
                        ...(person ? { personId: person.id } : { phone: normalizedPhone })
                    },
                    orderBy: [{ date: 'asc' }, { departureTime: 'asc' }]
                })
            ]);
            const myDriverListings = driverListings;
            const myPassengerListings = passengerListings;
            const hasBookings = futureBookings.length > 0;
            const hasDriver = myDriverListings.length > 0;
            const hasPassenger = myPassengerListings.length > 0;
            if (!hasBookings && !hasDriver && !hasPassenger) {
                await bot?.sendMessage(chatId, '❌ <b>Немає чого скасовувати</b>\n\n' +
                    'У вас немає майбутніх бронювань та активних оголошень попуток.\n\n' +
                    '🎫 /book — забронювати квиток\n' +
                    '🚗 /adddriverride — додати поїздку як водій\n' +
                    '👤 /addpassengerride — шукаю поїздку як пасажир\n' +
                    '🌐 /allrides — всі активні попутки', { parse_mode: 'HTML' });
                return;
            }
            const parts = ['🚫 <b>Скасування</b>\n'];
            const rows = [];
            if (hasBookings) {
                parts.push('🎫 <b>Бронювання</b>\nОберіть бронювання для скасування:\n');
                futureBookings.forEach((b) => {
                    rows.push([{ text: `🎫 #${b.id}: ${getRouteName(b.route)} — ${formatDate(b.date)} о ${b.departureTime ?? '—'}`, callback_data: `cancel_${b.id}` }]);
                });
            }
            if (hasDriver) {
                parts.push('\n🚗 <b>Попутки: я водій</b>\nВідмінити оголошення про поїздку:\n');
                myDriverListings.forEach((l) => {
                    rows.push([{ text: `🚗 #${l.id}: ${getRouteName(l.route)} — ${formatDate(l.date)} о ${l.departureTime ?? '—'}`, callback_data: `cancel_driver_${l.id}` }]);
                });
            }
            if (hasPassenger) {
                parts.push('\n👤 <b>Попутки: я пасажир</b>\nВідмінити заявку на поїздку:\n');
                myPassengerListings.forEach((l) => {
                    rows.push([{ text: `👤 #${l.id}: ${getRouteName(l.route)} — ${formatDate(l.date)} о ${l.departureTime ?? '—'}`, callback_data: `cancel_passenger_${l.id}` }]);
                });
            }
            const keyboard = { inline_keyboard: rows };
            await bot?.sendMessage(chatId, parts.join(''), { parse_mode: 'HTML', reply_markup: keyboard });
        }
        catch (error) {
            console.error('❌ Помилка при отриманні даних для скасування:', (0, telegram_log_1.describeBotError)(error));
            await bot?.sendMessage(chatId, '❌ Помилка. Спробуйте пізніше.');
        }
    };
    const handleMydriverrides = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        const normalized = (0, exports.normalizePhone)(userPhone);
        // personId, якщо є Person (стабільно й після зміни номера); інакше — точний телефон
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        const myListings = await tgPrisma.viberListing.findMany({
            where: {
                listingType: 'driver',
                isActive: true,
                ...(person ? { personId: person.id } : { phone: normalized }),
            },
            orderBy: [{ date: 'asc' }, { departureTime: 'asc' }],
        });
        if (myListings.length === 0) {
            await bot?.sendMessage(chatId, '🚗 <b>Мої поїздки (водій)</b>\n\nУ вас поки немає активних оголошень про поїздки.\n\nДодати поїздку: /adddriverride', { parse_mode: 'HTML' });
            return;
        }
        const lines = myListings.map((l) => {
            const time = l.departureTime ?? '—';
            const seats = l.seats != null ? `, ${l.seats} місць` : '';
            return `• ${getRouteName(l.route)} — ${formatDate(l.date)} о ${time}${seats}`;
        });
        await bot?.sendMessage(chatId, '🚗 <b>Мої поїздки (водій)</b>\n\n' + lines.join('\n') + '\n\nДодати ще: /adddriverride', {
            parse_mode: 'HTML',
            reply_markup: {
                inline_keyboard: myListings.slice(0, 5).map((l) => [
                    {
                        text: `📤 Поділитися #${l.id}`,
                        switch_inline_query_current_chat: `${telegram_inline_1.INLINE_QUERY_PREFIX.SHARE_LISTING}${l.id}`,
                    },
                ]),
            },
        });
        // Співпадіння пасажирів для кожної моєї поїздки (точні + приблизні + поїздки цього дня)
        for (const myDriver of myListings.slice(0, 5)) {
            const matches = await findMatchingPassengersForDriver({
                route: myDriver.route,
                fromPointId: myDriver.fromPointId,
                toPointId: myDriver.toPointId,
                tripRouteId: myDriver.tripRouteId,
                date: myDriver.date,
                departureTime: myDriver.departureTime ?? null,
            });
            const matchesFiltered = matches.filter((m) => (0, exports.normalizePhone)(m.listing.phone) !== normalized);
            const { exact: exactList, approximate: approxList, same_day: sameDayList } = (0, match_notify_format_1.groupListingsByMatchType)(matchesFiltered);
            const passengerLine = (p) => (0, match_notify_format_1.formatCounterpartLine)('passenger', {
                name: (0, person_name_1.displayName)(p.senderName, 'Пасажир'),
                phoneHtml: formatPhoneTelLink(p.phone),
                departureTime: p.departureTime,
                notes: p.notes,
            });
            const routeDateLabel = `${getRouteName(myDriver.route)}, ${formatDate(myDriver.date)} о ${myDriver.departureTime ?? '—'}`;
            if (exactList.length > 0) {
                const linesExact = exactList.map(passengerLine).join('\n');
                const buttons = exactList.map((p) => ([
                    { text: `🤝 ${truncateForButton((0, person_name_1.displayName)(p.senderName, 'Пасажир'))} · ${formatShortPhoneForButton(p.phone)}`, callback_data: `vibermatch_book_driver_${myDriver.id}_${p.id}` }
                ]));
                await bot?.sendMessage(chatId, `🎯 <b>Пряме співпадіння (±45 хв) для поїздки:</b> ${routeDateLabel}\n\n` + linesExact +
                    '\n\n_Натисніть кнопку — запит буде надісланий пасажиру на підтвердження (1 година)._', { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } }).catch((err) => console.error('mydriverrides: exact matches', (0, telegram_log_1.describeBotError)(err)));
            }
            if (approxList.length > 0) {
                const linesApprox = approxList.map(passengerLine).join('\n');
                await bot?.sendMessage(chatId, `📌 <b>Приблизне співпадіння (±2 год)</b> (поїздка: ${routeDateLabel})\n\n` + linesApprox, { parse_mode: 'HTML' }).catch((err) => console.error('mydriverrides: approx matches', (0, telegram_log_1.describeBotError)(err)));
            }
            if (sameDayList.length > 0) {
                const linesSameDay = sameDayList.map(passengerLine).join('\n');
                await bot?.sendMessage(chatId, `🗓️ <b>Поїздки цього дня</b> (поїздка: ${routeDateLabel})\n\n` + linesSameDay, { parse_mode: 'HTML' }).catch((err) => console.error('mydriverrides: same day matches', (0, telegram_log_1.describeBotError)(err)));
            }
        }
    };
    const handleMypassengerrides = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        const normalized = (0, exports.normalizePhone)(userPhone);
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        const myListings = await tgPrisma.viberListing.findMany({
            where: {
                listingType: 'passenger',
                isActive: true,
                ...(person ? { personId: person.id } : { phone: normalized }),
            },
            orderBy: [{ date: 'asc' }, { departureTime: 'asc' }],
        });
        if (myListings.length === 0) {
            await bot?.sendMessage(chatId, '👤 <b>Мої запити (пасажир)</b>\n\nУ вас поки немає активних запитів на поїздку.\n\nДодати запит: /addpassengerride', { parse_mode: 'HTML' });
            return;
        }
        const lines = myListings.map((l) => `• ${getRouteName(l.route)} — ${formatDate(l.date)} о ${l.departureTime ?? '—'}`);
        await bot?.sendMessage(chatId, '👤 <b>Мої запити (пасажир)</b>\n\n' + lines.join('\n') + '\n\nДодати ще: /addpassengerride', { parse_mode: 'HTML' });
        // Співпадіння водіїв для кожного мого запиту (точні + приблизні + поїздки цього дня)
        for (const myPassenger of myListings.slice(0, 5)) {
            const matches = await findMatchingDriversForPassenger({
                route: myPassenger.route,
                fromPointId: myPassenger.fromPointId,
                toPointId: myPassenger.toPointId,
                tripRouteId: myPassenger.tripRouteId,
                date: myPassenger.date,
                departureTime: myPassenger.departureTime ?? null,
            });
            const matchesFiltered = matches.filter((m) => (0, exports.normalizePhone)(m.listing.phone) !== normalized);
            const { exact: exactList, approximate: approxList, same_day: sameDayList } = (0, match_notify_format_1.groupListingsByMatchType)(matchesFiltered);
            const driverLine = (d) => (0, match_notify_format_1.formatCounterpartLine)('driver', {
                name: (0, person_name_1.displayName)(d.senderName, 'Водій'),
                phoneHtml: formatPhoneTelLink(d.phone),
                departureTime: d.departureTime,
                notes: d.notes,
                seatsLabel: d.seats != null ? `${d.seats} місць` : '—',
            });
            const routeDateLabel = `${getRouteName(myPassenger.route)}, ${formatDate(myPassenger.date)} о ${myPassenger.departureTime ?? '—'}`;
            if (exactList.length > 0) {
                const linesExact = exactList.map(driverLine).join('\n');
                const buttons = exactList.map((d) => ([
                    { text: `🎫 ${truncateForButton((0, person_name_1.displayName)(d.senderName, 'Водій'))} · ${formatShortPhoneForButton(d.phone)} (${d.departureTime ?? '—'})`, callback_data: `vibermatch_book_${myPassenger.id}_${d.id}` }
                ]));
                await bot?.sendMessage(chatId, `🎯 <b>Пряме співпадіння (±45 хв) для вашого запиту:</b> ${routeDateLabel}\n\n` + linesExact +
                    '\n\n_Натисніть кнопку — запит буде надісланий водію на підтвердження (1 година)._', { parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } }).catch((err) => console.error('mypassengerrides: exact matches', (0, telegram_log_1.describeBotError)(err)));
            }
            if (approxList.length > 0) {
                const linesApprox = approxList.map(driverLine).join('\n');
                await bot?.sendMessage(chatId, `📌 <b>Приблизне співпадіння (±2 год)</b> (ваш запит: ${routeDateLabel})\n\n` + linesApprox, { parse_mode: 'HTML' }).catch((err) => console.error('mypassengerrides: approx matches', (0, telegram_log_1.describeBotError)(err)));
            }
            if (sameDayList.length > 0) {
                const linesSameDay = sameDayList.map(driverLine).join('\n');
                await bot?.sendMessage(chatId, `🗓️ <b>Поїздки цього дня</b> (ваш запит: ${routeDateLabel})\n\n` + linesSameDay, { parse_mode: 'HTML' }).catch((err) => console.error('mypassengerrides: same day matches', (0, telegram_log_1.describeBotError)(err)));
            }
        }
    };
    const handleMybookings = async (chatId, userId) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        try {
            await tgPrisma.booking.updateMany({ where: { telegramUserId: userId, telegramChatId: null }, data: { telegramChatId: chatId } });
            const allUserBookings = await tgPrisma.booking.findMany({ where: { telegramUserId: userId }, orderBy: { date: 'desc' } });
            if (allUserBookings.length > 0) {
                const userPhones = [...new Set(allUserBookings.map((b) => b.phone))];
                for (const phone of userPhones) {
                    const normalizedPhone = (0, exports.normalizePhone)(phone);
                    const allBookingsForPhone = await tgPrisma.booking.findMany({ where: { OR: [{ telegramUserId: null }, { telegramUserId: '0' }, { telegramUserId: '' }] } });
                    const orphanedBookings = allBookingsForPhone.filter((b) => (0, exports.normalizePhone)(b.phone ?? '') === normalizedPhone);
                    if (orphanedBookings.length > 0) {
                        const person = await (0, exports.findOrCreatePersonByPhone)(phone, { telegramChatId: chatId, telegramUserId: userId });
                        for (const booking of orphanedBookings) {
                            await tgPrisma.booking.update({ where: { id: booking.id }, data: { telegramUserId: userId, telegramChatId: chatId, personId: person.id } });
                        }
                    }
                }
            }
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const futureBookings = await tgPrisma.booking.findMany({
                where: { telegramUserId: userId, date: { gte: today } },
                orderBy: { date: 'asc' },
                take: 10,
                include: { viberListing: true }
            });
            const driverFutureBookings = await (0, exports.getDriverFutureBookingsForMybookings)(userId, chatId, today);
            if (futureBookings.length === 0) {
                const finalAllBookings = await tgPrisma.booking.findMany({ where: { telegramUserId: userId }, orderBy: { date: 'desc' }, include: { viberListing: true } });
                if (finalAllBookings.length > 0) {
                    const recentPast = finalAllBookings.slice(0, 3);
                    let message = `📋 <b>Активних бронювань немає</b>\n\nАле знайдено ${finalAllBookings.length} минулих:\n\n`;
                    recentPast.forEach((booking, index) => {
                        const sourceLabel = booking.source === 'viber_match' ? ' · 🚗 Попутка' : '';
                        message += `${index + 1}. 🎫 <b>#${booking.id}</b>${sourceLabel}\n   🚌 ${getRouteName(booking.route)}\n   📅 ${formatDate(booking.date)} о ${booking.departureTime}\n   🎫 Місць: ${booking.seats}\n   👤 ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}\n`;
                        if (booking.viberListing)
                            message += `   🚗 Водій: ${(0, person_name_1.displayName)(booking.viberListing.senderName, '—')}, 📞 ${formatPhoneTelLink(booking.viberListing.phone)}\n`;
                        message += '\n';
                    });
                    if (driverFutureBookings.length > 0) {
                        message += `\n\n🚗 <b>Забронювали у вас (як у водія):</b>\n\n`;
                        driverFutureBookings.forEach((booking, index) => {
                            message += `${index + 1}. 🎫 <b>#${booking.id}</b>\n   🚌 ${getRouteName(booking.route)}\n   📅 ${formatDate(booking.date)} о ${booking.departureTime}\n   🎫 Місць: ${booking.seats}\n   👤 Пасажир: ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}, 📞 ${formatPhoneTelLink(booking.phone)}\n\n`;
                        });
                    }
                    message += `\n💡 Створіть нове бронювання:\n🎫 /book - через бота\n🌐 /allrides - всі активні попутки\n🌐 https://malin.kiev.ua`;
                    await bot?.sendMessage(chatId, message, { parse_mode: 'HTML' });
                }
                else {
                    let noBookingsMessage = `📋 <b>У вас поки немає бронювань</b>\n\n`;
                    if (driverFutureBookings.length > 0) {
                        driverFutureBookings.forEach((booking, index) => {
                            noBookingsMessage += `${index + 1}. 🎫 <b>#${booking.id}</b>\n   🚌 ${getRouteName(booking.route)}\n   📅 ${formatDate(booking.date)} о ${booking.departureTime}\n   🎫 Місць: ${booking.seats}\n   👤 Пасажир: ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}, 📞 ${formatPhoneTelLink(booking.phone)}\n\n`;
                        });
                        noBookingsMessage += '\n';
                    }
                    noBookingsMessage += `Створіть нове бронювання:\n🎫 /book - через бота\n🌐 /allrides - всі активні попутки\n🌐 https://malin.kiev.ua`;
                    await bot?.sendMessage(chatId, noBookingsMessage, { parse_mode: 'HTML' });
                }
                return;
            }
            let message = `📋 <b>Ваші майбутні бронювання:</b>\n\n`;
            futureBookings.forEach((booking, index) => {
                const sourceLabel = booking.source === 'viber_match' ? ' · 🚗 Попутка' : '';
                message += `${index + 1}. 🎫 <b>Бронювання #${booking.id}</b>${sourceLabel}\n   🚌 ${getRouteName(booking.route)}\n   📅 ${formatDate(booking.date)} о ${booking.departureTime}\n   🎫 Місць: ${booking.seats}\n   👤 ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}\n`;
                if ((0, phone_booking_1.isPhoneOnlyBooking)(booking)) {
                    message += `   ⛔️ Онлайн-бронь поки не діє — підтвердіть місце за тел. <a href="tel:+${(0, phone_booking_1.zubastykPhones)()[0].digits}">${(0, phone_booking_1.zubastykPhones)()[0].label}</a>\n`;
                }
                if (booking.viberListing)
                    message += `   🚗 Водій: ${(0, person_name_1.displayName)(booking.viberListing.senderName, '—')}, 📞 ${formatPhoneTelLink(booking.viberListing.phone)}\n`;
                message += '\n';
            });
            if (driverFutureBookings.length > 0) {
                message += `\n🚗 <b>Забронювали у вас (як у водія):</b>\n\n`;
                driverFutureBookings.forEach((booking, index) => {
                    message += `${index + 1}. 🎫 <b>#${booking.id}</b>\n   🚌 ${getRouteName(booking.route)}\n   📅 ${formatDate(booking.date)} о ${booking.departureTime}\n   🎫 Місць: ${booking.seats}\n   👤 Пасажир: ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}, 📞 ${formatPhoneTelLink(booking.phone)}\n\n`;
                });
            }
            message += `\n🔒 <i>Показано тільки ваші бронювання</i>`;
            await bot?.sendMessage(chatId, message, { parse_mode: 'HTML' });
        }
        catch (error) {
            console.error('❌ Помилка отримання бронювань:', (0, telegram_log_1.describeBotError)(error));
            await bot?.sendMessage(chatId, '❌ Помилка при отриманні бронювань. Спробуйте пізніше.');
        }
    };
    /** Виконання команди з кнопки головного меню (прямий виклик, без emit). */
    const runMenuCommand = async (chatId, userId, command) => {
        const userPhone = await (0, exports.getPhoneByTelegramUser)(userId, chatId);
        if (!userPhone) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        switch (command) {
            case '/book':
                return handleBook(chatId, userId);
            case '/mybookings':
                return handleMybookings(chatId, userId);
            case '/allrides':
                return sendAllrides(chatId, userId, '');
            case '/cancel':
                return handleCancel(chatId, userId);
            case '/mydriverrides':
                return handleMydriverrides(chatId, userId);
            case '/mypassengerrides':
                return handleMypassengerrides(chatId, userId);
            case '/adddriverride':
                return startDriverRideFlow(chatId, userId);
            case '/addpassengerride':
                return startPassengerRideFlow(chatId, userId);
            case '/help':
                return handleHelp(chatId, userId);
            case '/poputky':
                return sendFreeViewInfo(chatId);
            case '/invite': {
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                if (!person || !bot)
                    return;
                return (0, telegram_referral_1.sendInviteProgramMessage)(bot, tgPrisma, chatId, person.id, telegramBotUsername);
            }
            case '/confirmride': {
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                if (!person || !bot)
                    return;
                return (0, telegram_referral_1.startRideProofFlow)(bot, tgPrisma, chatId, person.id);
            }
            default:
                return;
        }
    };
    // Команда /allrides — всі активні попутки + швидкі дії для зареєстрованого користувача
    // Підтримка фільтру: /allrides (майбутні), /allrides all (усі), /allrides DD.MM[.YYYY] або YYYY-MM-DD
    bot.onText(/^\/allrides(?:@\w+)?(?:\s+(.+))?$/i, async (msg, match) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const filterRaw = (match?.[1] ?? '').trim();
        await sendAllrides(chatId, userId, filterRaw);
    });
    // Адмін-команди — лише TELEGRAM_ADMIN_CHAT_ID (див. isTelegramAdminChat / runAdmin*)
    bot.onText(/\/addviber/, async (msg) => {
        await runAdminAddViber(msg.chat.id.toString());
    });
    bot.onText(/\/addtelegram/, async (msg) => {
        await runAdminAddTelegram(msg.chat.id.toString());
    });
    bot.onText(/^\/checkclients(?:@\w+)?$/i, async (msg) => {
        await runAdminCheckClients(msg.chat.id.toString());
    });
    bot.on('contact', async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const phoneNumber = msg.contact?.phone_number;
        if (!phoneNumber) {
            await bot?.sendMessage(chatId, '❌ Не вдалося отримати номер телефону.');
            return;
        }
        const driverState = driverRideStateMap.get(chatId);
        if (driverState?.state === 'driver_ride_flow' && driverState.step === 'phone') {
            const phone = (0, exports.normalizePhone)(phoneNumber);
            if (driverState.draftToken) {
                const draft = getAnnounceDraft(driverState.draftToken);
                if (draft) {
                    driverRideStateMap.set(chatId, { ...driverState, step: 'seats', phone, route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? undefined, priceUah: draft.priceUah ?? null, draftToken: undefined, notesFromDraft: draft.notes ?? null, since: Date.now() });
                    const seatsKeyboard = { inline_keyboard: [
                            [{ text: '1', callback_data: 'adddriver_seats_1' }, { text: '2', callback_data: 'adddriver_seats_2' }, { text: '3', callback_data: 'adddriver_seats_3' }],
                            [{ text: '4', callback_data: 'adddriver_seats_4' }, { text: '5', callback_data: 'adddriver_seats_5' }],
                            [{ text: 'Пропустити', callback_data: 'adddriver_seats_skip' }],
                            [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                        ] };
                    await bot?.sendMessage(chatId, `🛣 ${getRouteName(draft.route)}\n📅 ${formatDate(new Date(draft.date))}\n${draft.departureTime ? `🕐 ${draft.departureTime}\n` : ''}\n🎫 Скільки вільних місць?`, { parse_mode: 'HTML', reply_markup: seatsKeyboard });
                    return;
                }
            }
            driverRideStateMap.set(chatId, { ...driverState, step: 'from', phone, since: Date.now() });
            const points = await loadPoputkyPoints();
            const routeKeyboard = buildPoputkyFromKeyboard('adddriver', points);
            await bot?.sendMessage(chatId, '🚗 <b>Додати поїздку (водій)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: routeKeyboard });
            return;
        }
        const passengerState = passengerRideStateMap.get(chatId);
        if (passengerState?.state === 'passenger_ride_flow' && passengerState.step === 'phone') {
            const phone = (0, exports.normalizePhone)(phoneNumber);
            if (passengerState.draftToken) {
                const draft = getAnnounceDraft(passengerState.draftToken);
                if (draft) {
                    passengerRideStateMap.set(chatId, { ...passengerState, step: 'notes', phone, route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? null, draftToken: undefined, notesFromDraft: draft.notes ?? null, since: Date.now() });
                    const notesKeyboard = { inline_keyboard: [[{ text: 'Пропустити', callback_data: 'addpassenger_notes_skip' }], [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]] };
                    const notesHint = draft.notes ? `\n\nПримітка з сайту: ${draft.notes}\nМожете залишити або змінити:` : '';
                    await bot?.sendMessage(chatId, `🛣 ${getRouteName(draft.route)}\n📅 ${formatDate(new Date(draft.date))}\n${draft.departureTime ? `🕐 ${draft.departureTime}\n` : ''}\nДодати примітку (опціонально)? Напишіть текст або натисніть Пропустити.${notesHint}`, { parse_mode: 'HTML', reply_markup: notesKeyboard });
                    return;
                }
            }
            if (passengerRideHasOdAndDate({ ...passengerState, phone })) {
                passengerRideStateMap.set(chatId, { ...passengerState, step: 'time', phone, since: Date.now() });
                await bot?.sendMessage(chatId, `🛣 ${getRouteName(passengerState.route)}\n📅 ${formatDate(new Date(passengerState.date))}\n\n🕐 Оберіть час (або Пропустити):`, { parse_mode: 'HTML', reply_markup: buildPassengerTimeKeyboard() });
                return;
            }
            passengerRideStateMap.set(chatId, { ...passengerState, step: 'from', phone, since: Date.now() });
            const points = await loadPoputkyPoints();
            const routeKeyboard = buildPoputkyFromKeyboard('addpassenger', points);
            await bot?.sendMessage(chatId, '👤 <b>Шукаю поїздку (пасажир)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: routeKeyboard });
            return;
        }
        const nameFromContact = msg.from?.first_name ? [msg.from.first_name, msg.from?.last_name].filter(Boolean).join(' ') : null;
        await registerUserPhone(chatId, userId, phoneNumber, nameFromContact);
    });
    /** Спільна обробка знімка для /confirmride: і стиснене фото, і файл-зображення */
    const acceptRideProofPhoto = async (chatId, userId, fileId) => {
        if (!bot)
            return;
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        if (!person)
            return;
        await (0, telegram_referral_1.handleRideProofPhoto)(bot, tgPrisma, chatId, person.id, fileId, (text, photoFileIds) => {
            if (!bot || !adminChatId)
                return;
            bot.sendMessage(adminChatId, text, { parse_mode: 'HTML' }).catch(() => { });
            if (photoFileIds?.length) {
                for (const fileId of photoFileIds) {
                    bot.sendPhoto(adminChatId, fileId).catch(() => { });
                }
            }
        }, telegramBotUsername).catch((err) => {
            console.error('Ride proof photo:', (0, telegram_log_1.describeBotError)(err));
            return false;
        });
    };
    // Фото для підтвердження поїздки пасажира (/confirmride)
    bot.on('photo', async (msg) => {
        const photos = msg.photo;
        if (!photos?.length || !bot)
            return;
        const best = photos[photos.length - 1];
        await acceptRideProofPhoto(msg.chat.id.toString(), msg.from?.id.toString() || '', best.file_id);
    });
    // Фото, надіслане файлом («без стиснення») — інакше людина застрягає в кроці фото
    bot.on('document', async (msg) => {
        const doc = msg.document;
        if (!doc || !bot)
            return;
        const isImage = doc.mime_type?.startsWith('image/') || /\.(jpe?g|png|heic|webp)$/i.test(doc.file_name ?? '');
        if (!isImage)
            return;
        await acceptRideProofPhoto(msg.chat.id.toString(), msg.from?.id.toString() || '', doc.file_id);
    });
    // Обробка текстових повідомлень (номер телефону або текст поїздки водія)
    bot.on('message', async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const text = msg.text?.trim();
        // Reply-меню: спочатку підменю (Маршрутки / Попутки / Акції / Назад), потім дії
        if (text && bot) {
            try {
                if (await handleMenuNavigation(chatId, text))
                    return;
            }
            catch (err) {
                console.error('❌ handleMenuNavigation:', (0, telegram_log_1.describeBotError)(err));
            }
        }
        const command = text ? MENU_BUTTON_TO_COMMAND[text] : undefined;
        if (command && bot) {
            try {
                await runMenuCommand(chatId, userId, command);
            }
            catch (err) {
                console.error('❌ runMenuCommand:', (0, telegram_log_1.describeBotError)(err));
                await bot.sendMessage(chatId, '❌ Помилка виконання. Спробуйте ще раз або напишіть /help.');
            }
            return;
        }
        // Ігноруємо команди та контакти (вони обробляються окремо)
        if (msg.text?.startsWith('/') || msg.contact) {
            return;
        }
        // Фото обробляють bot.on('photo') / bot.on('document')
        if (msg.photo || msg.document)
            return;
        // Людина у кроці фото надіслала щось інше — підказуємо, що саме чекаємо
        if (bot) {
            const remindedAboutPhoto = await (0, telegram_referral_1.remindRideProofExpectsPhoto)(bot, chatId).catch(() => false);
            if (remindedAboutPhoto)
                return;
        }
        if (!text)
            return;
        // Адмін відповів на «✍️ Свій текст клієнту · бронювання #N» — надіслати клієнту
        if (isTelegramAdminChat(chatId) && msg.reply_to_message) {
            try {
                if (await handleBookingCustomTextReply(msg, chatId, text))
                    return;
            }
            catch (err) {
                console.error('❌ Свій текст клієнту:', (0, telegram_log_1.describeBotError)(err));
                await bot?.sendMessage(chatId, '❌ Не вдалося надіслати. Спробуйте ще раз.');
                return;
            }
        }
        // Потік запрошення друга (номер / @username)
        {
            const personForInvite = await (0, exports.getPersonByTelegram)(userId, chatId);
            if (personForInvite && bot) {
                const handledInvite = await (0, telegram_referral_1.handleReferralContactInput)(bot, tgPrisma, chatId, personForInvite.id, text).catch(() => false);
                if (handledInvite)
                    return;
            }
        }
        // Потік /addtelegram: адмін надіслав текст з Telegram групи PoDoroguem
        if (isTelegramAdminChat(chatId) && addTelegramAwaitingMap.has(chatId)) {
            const since = addTelegramAwaitingMap.get(chatId);
            addTelegramAwaitingMap.delete(chatId);
            if (Date.now() - since > ADDTELEGRAM_STATE_TTL_MS) {
                await bot?.sendMessage(chatId, '⏱ Час вийшов. Напишіть /addtelegram знову.');
                return;
            }
            try {
                const parsedMessages = (0, telegram_parser_1.parseTelegramMessages)(text);
                if (parsedMessages.length === 0) {
                    await bot?.sendMessage(chatId, '❌ Не вдалося розпарсити жодне повідомлення. Перевірте формат (маршрут, дата, телефон).');
                    return;
                }
                let created = 0;
                for (let i = 0; i < parsedMessages.length; i++) {
                    const { parsed, rawMessage: rawText, telegramUsername: tgUsername } = parsedMessages[i];
                    try {
                        const { person, senderName, listingPhone } = await resolveTelegramImportPerson({ parsed, tgUsername });
                        const { listing, isNew } = await createOrMergeViberListing({
                            rawMessage: rawText,
                            source: 'telegram1',
                            senderName: senderName ?? undefined,
                            listingType: parsed.listingType,
                            route: parsed.route,
                            date: parsed.date,
                            departureTime: parsed.departureTime,
                            seats: parsed.seats,
                            phone: listingPhone,
                            notes: parsed.notes,
                            priceUah: parsed.price ?? undefined,
                            isActive: true,
                            personId: person?.id ?? undefined,
                        });
                        if (isNew)
                            created++;
                        await afterTelegramListingImported(listing);
                    }
                    catch (err) {
                        console.error(`AddTelegram bulk item ${i} error:`, err);
                    }
                }
                await bot?.sendMessage(chatId, `✅ Створено ${created} оголошень з Telegram (з ${parsedMessages.length}).`, { parse_mode: 'HTML' });
            }
            catch (err) {
                console.error('AddTelegram error:', (0, telegram_log_1.describeBotError)(err));
                await bot?.sendMessage(chatId, '❌ Помилка створення оголошення. Спробуйте /addtelegram знову.');
            }
            return;
        }
        // Потік /addviber: адмін надіслав текст оголошення з Вайберу (та сама обробка, що в адмінці)
        if (isTelegramAdminChat(chatId) && addViberAwaitingMap.has(chatId)) {
            const since = addViberAwaitingMap.get(chatId);
            addViberAwaitingMap.delete(chatId);
            if (Date.now() - since > ADDVIBER_STATE_TTL_MS) {
                await bot?.sendMessage(chatId, '⏱ Час вийшов. Напишіть /addviber знову.');
                return;
            }
            try {
                const messageCount = (text.match(/\[.*?\]/g) || []).length;
                if (messageCount > 1) {
                    const parsedMessages = (0, viber_parser_1.parseViberMessages)(text);
                    if (parsedMessages.length === 0) {
                        await bot?.sendMessage(chatId, '❌ Не вдалося розпарсити жодне повідомлення. Перевірте формат.');
                        return;
                    }
                    let created = 0;
                    for (let i = 0; i < parsedMessages.length; i++) {
                        const { parsed, rawMessage: rawText } = parsedMessages[i];
                        try {
                            const nameFromDb = parsed.phone ? await (0, exports.getNameByPhone)(parsed.phone) : null;
                            let senderName = nameFromDb ?? parsed.senderName ?? null;
                            if (parsed.phone?.trim()) {
                                const phone = parsed.phone.trim();
                                const personForChat = await (0, exports.getPersonByPhone)(phone);
                                const chatIdForPerson = personForChat?.telegramChatId ?? null;
                                const { nameFromBot, nameFromUser, nameFromOpendatabot } = await getResolvedNameForPerson(phone, chatIdForPerson);
                                const baseCurrentName = nameFromDb;
                                const { newName } = pickBestNameFromCandidates(baseCurrentName, nameFromBot, nameFromUser, nameFromOpendatabot);
                                if (newName?.trim()) {
                                    senderName = newName.trim();
                                }
                                else if (!senderName || !String(senderName).trim()) {
                                    senderName = parsed.senderName ?? senderName;
                                }
                            }
                            const person = parsed.phone
                                ? await (0, exports.findOrCreatePersonByPhone)(parsed.phone, { fullName: senderName ?? undefined })
                                : null;
                            const { listing, isNew, isPastDate } = await createOrMergeViberListing({
                                rawMessage: rawText,
                                source: 'Viber1',
                                senderName: senderName ?? undefined,
                                listingType: parsed.listingType,
                                route: parsed.route,
                                date: parsed.date,
                                departureTime: parsed.departureTime,
                                seats: parsed.seats,
                                phone: parsed.phone,
                                notes: parsed.notes,
                                priceUah: parsed.price ?? undefined,
                                isActive: true,
                                personId: person?.id ?? undefined,
                            });
                            if (isNew) {
                                created++;
                            }
                            if ((0, exports.isTelegramEnabled)() && !isPastDate) {
                                await (0, exports.sendViberListingNotificationToAdmin)({
                                    id: listing.id,
                                    listingType: listing.listingType,
                                    route: listing.route,
                                    date: listing.date,
                                    departureTime: listing.departureTime,
                                    seats: listing.seats,
                                    phone: listing.phone,
                                    senderName: listing.senderName,
                                    notes: listing.notes,
                                    priceUah: listing.priceUah ?? undefined,
                                    source: listing.source,
                                }).catch((err) => console.error('Telegram Viber notify:', (0, telegram_log_1.describeBotError)(err)));
                                if (listing.phone?.trim()) {
                                    (0, exports.sendViberListingConfirmationToUser)(listing.phone, {
                                        id: listing.id,
                                        route: listing.route,
                                        date: listing.date,
                                        departureTime: listing.departureTime,
                                        seats: listing.seats,
                                        listingType: listing.listingType,
                                    }).catch((err) => console.error('Telegram Viber user notify:', (0, telegram_log_1.describeBotError)(err)));
                                }
                                void (0, notification_queue_1.enqueueListingMatch)(tgPrisma, listing.id).catch((err) => console.error('enqueue listing match:', err));
                            }
                        }
                        catch (err) {
                            console.error(`AddViber bulk item ${i} error:`, err);
                        }
                    }
                    await bot?.sendMessage(chatId, `✅ Створено ${created} оголошень з ${parsedMessages.length}. Адміну надіслано сповіщення.`, { parse_mode: 'HTML' });
                }
                else {
                    const parsed = (0, viber_parser_1.parseViberMessage)(text);
                    if (!parsed) {
                        await bot?.sendMessage(chatId, '❌ Не вдалося розпарсити повідомлення. Перевірте формат.');
                        return;
                    }
                    const nameFromDb = parsed.phone ? await (0, exports.getNameByPhone)(parsed.phone) : null;
                    let senderName = nameFromDb ?? parsed.senderName ?? null;
                    if (parsed.phone?.trim()) {
                        const phone = parsed.phone.trim();
                        const personForChat = await (0, exports.getPersonByPhone)(phone);
                        const chatIdForPerson = personForChat?.telegramChatId ?? null;
                        const { nameFromBot, nameFromUser, nameFromOpendatabot } = await getResolvedNameForPerson(phone, chatIdForPerson);
                        const baseCurrentName = nameFromDb;
                        const { newName } = pickBestNameFromCandidates(baseCurrentName, nameFromBot, nameFromUser, nameFromOpendatabot);
                        if (newName?.trim()) {
                            senderName = newName.trim();
                        }
                        else if (!senderName || !String(senderName).trim()) {
                            senderName = parsed.senderName ?? senderName;
                        }
                    }
                    const person = parsed.phone
                        ? await (0, exports.findOrCreatePersonByPhone)(parsed.phone, { fullName: senderName ?? undefined })
                        : null;
                    const { listing, isNew, isPastDate } = await createOrMergeViberListing({
                        rawMessage: text,
                        source: 'Viber1',
                        senderName: senderName ?? undefined,
                        listingType: parsed.listingType,
                        route: parsed.route,
                        date: parsed.date,
                        departureTime: parsed.departureTime,
                        seats: parsed.seats,
                        phone: parsed.phone,
                        notes: parsed.notes,
                        priceUah: parsed.price ?? undefined,
                        isActive: true,
                        personId: person?.id ?? undefined,
                    });
                    if ((0, exports.isTelegramEnabled)() && !isPastDate) {
                        await (0, exports.sendViberListingNotificationToAdmin)({
                            id: listing.id,
                            listingType: listing.listingType,
                            route: listing.route,
                            date: listing.date,
                            departureTime: listing.departureTime,
                            seats: listing.seats,
                            phone: listing.phone,
                            senderName: listing.senderName,
                            notes: listing.notes,
                            priceUah: listing.priceUah ?? undefined,
                            source: listing.source,
                        }).catch((err) => console.error('Telegram Viber notify:', (0, telegram_log_1.describeBotError)(err)));
                        if (listing.phone?.trim()) {
                            (0, exports.sendViberListingConfirmationToUser)(listing.phone, {
                                id: listing.id,
                                route: listing.route,
                                date: listing.date,
                                departureTime: listing.departureTime,
                                seats: listing.seats,
                                listingType: listing.listingType,
                            }).catch((err) => console.error('Telegram Viber user notify:', (0, telegram_log_1.describeBotError)(err)));
                        }
                        void (0, notification_queue_1.enqueueListingMatch)(tgPrisma, listing.id).catch((err) => console.error('enqueue listing match:', err));
                    }
                    const verb = isNew ? 'створено' : 'оновлено';
                    const statusNote = isPastDate
                        ? 'Дата в минулому — оголошення архівовано (isActive=false), сповіщень не надіслано.'
                        : 'Адміну надіслано сповіщення.';
                    await bot?.sendMessage(chatId, `✅ Оголошення #${listing.id} ${verb}. ${statusNote}`, { parse_mode: 'HTML' });
                }
            }
            catch (err) {
                if ((0, phone_block_1.isPhoneBlockedError)(err)) {
                    await bot?.sendMessage(chatId, `🚫 ${phone_block_1.PHONE_BLOCKED_ADMIN_MESSAGE}`);
                    return;
                }
                console.error('AddViber error:', (0, telegram_log_1.describeBotError)(err));
                await bot?.sendMessage(chatId, '❌ Помилка створення оголошення. Спробуйте /addviber знову.');
            }
            return;
        }
        // Потік /allrides: користувач обрав "Ввести дату" і надіслав дату текстом
        if (allridesAwaitingDateInputMap.has(chatId)) {
            const since = allridesAwaitingDateInputMap.get(chatId);
            if (Date.now() - since > ALLRIDES_FILTER_INPUT_TTL_MS) {
                allridesAwaitingDateInputMap.delete(chatId);
                await bot?.sendMessage(chatId, '⏱ Час на введення дати минув. Надішліть /allrides знову.');
                return;
            }
            const normalized = text.toLowerCase();
            if (normalized === 'скасувати' || normalized === 'cancel') {
                allridesAwaitingDateInputMap.delete(chatId);
                await bot?.sendMessage(chatId, '❌ Введення дати скасовано. Використайте /allrides для перегляду.');
                return;
            }
            const customDate = parseAllridesDateArg(text);
            if (!customDate) {
                await bot?.sendMessage(chatId, '❌ Не вдалося розпізнати дату.\n\n' +
                    'Введіть, наприклад:\n' +
                    '• 21.02\n' +
                    '• 21.02.2026\n' +
                    '• 2026-02-21\n\n' +
                    'Або напишіть "скасувати".');
                return;
            }
            allridesAwaitingDateInputMap.delete(chatId);
            await sendAllrides(chatId, userId, customDate.toISOString().slice(0, 10));
            return;
        }
        // Потік "додати поїздку (водій)" — введення дати, часу або примітки
        const driverState = driverRideStateMap.get(chatId);
        if (driverState?.state === 'driver_ride_flow') {
            if (Date.now() - driverState.since > DRIVER_RIDE_STATE_TTL_MS) {
                driverRideStateMap.delete(chatId);
                await bot?.sendMessage(chatId, '⏱ Час вийшов. /adddriverride — почати знову.');
                return;
            }
            const senderName = msg.from?.first_name ? [msg.from.first_name, msg.from?.last_name].filter(Boolean).join(' ') : null;
            if (driverState.step === 'date_custom') {
                const date = (0, viber_parser_1.extractDate)(text);
                const dateStr = date.toISOString().slice(0, 10);
                driverRideStateMap.set(chatId, { ...driverState, step: 'time', date: dateStr, since: Date.now() });
                const timeKeyboard = {
                    inline_keyboard: [
                        [{ text: '08:00', callback_data: 'adddriver_time_08:00' }, { text: '09:00', callback_data: 'adddriver_time_09:00' }, { text: '10:00', callback_data: 'adddriver_time_10:00' }],
                        [{ text: '11:00', callback_data: 'adddriver_time_11:00' }, { text: '12:00', callback_data: 'adddriver_time_12:00' }, { text: '13:00', callback_data: 'adddriver_time_13:00' }],
                        [{ text: '14:00', callback_data: 'adddriver_time_14:00' }, { text: '15:00', callback_data: 'adddriver_time_15:00' }, { text: '16:00', callback_data: 'adddriver_time_16:00' }],
                        [{ text: '17:00', callback_data: 'adddriver_time_17:00' }, { text: '18:00', callback_data: 'adddriver_time_18:00' }, { text: '19:00', callback_data: 'adddriver_time_19:00' }],
                        [{ text: '✏️ Свій час', callback_data: 'adddriver_time_custom' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.sendMessage(chatId, `📅 Дата: ${formatDate(date)}\n\n🕐 Оберіть час відправлення:`, { parse_mode: 'HTML', reply_markup: timeKeyboard });
                return;
            }
            if (driverState.step === 'time_custom') {
                const time = (0, viber_parser_1.extractTime)(text);
                if (!time) {
                    await bot?.sendMessage(chatId, 'Не вдалося розпізнати час. Напишіть, наприклад: 18:00 або о 9:30');
                    return;
                }
                driverRideStateMap.set(chatId, { ...driverState, step: 'seats', departureTime: time, since: Date.now() });
                const seatsKeyboard = {
                    inline_keyboard: [
                        [{ text: '1', callback_data: 'adddriver_seats_1' }, { text: '2', callback_data: 'adddriver_seats_2' }, { text: '3', callback_data: 'adddriver_seats_3' }],
                        [{ text: '4', callback_data: 'adddriver_seats_4' }, { text: '5', callback_data: 'adddriver_seats_5' }],
                        [{ text: 'Пропустити', callback_data: 'adddriver_seats_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.sendMessage(chatId, `🕐 Час: ${time}\n\n🎫 Скільки вільних місць?`, { parse_mode: 'HTML', reply_markup: seatsKeyboard });
                return;
            }
            if (driverState.step === 'price') {
                const num = parseInt(String(text).trim().replace(/\s/g, ''), 10);
                if (Number.isNaN(num) || num < 0) {
                    await bot?.sendMessage(chatId, 'Введіть число (ціна в гривнях), наприклад: 150, або натисніть Пропустити.');
                    return;
                }
                driverRideStateMap.set(chatId, { ...driverState, step: 'notes', priceUah: num, since: Date.now() });
                const notesKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'adddriver_notes_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.sendMessage(chatId, `💰 Ціна: ${num} грн\n\n6️⃣ Додати примітку (опціонально)?\nНапишіть текст або натисніть Пропустити.`, { parse_mode: 'HTML', reply_markup: notesKeyboard });
                return;
            }
            if (driverState.step === 'notes') {
                driverRideStateMap.delete(chatId);
                try {
                    await createDriverListingFromState(chatId, driverState, text || null, senderName);
                }
                catch (err) {
                    console.error('Create driver listing error:', (0, telegram_log_1.describeBotError)(err));
                    await bot?.sendMessage(chatId, '❌ Помилка збереження. /adddriverride — спробувати знову.');
                }
                return;
            }
            if (driverState.step === 'phone') {
                const phoneRegex = /^[\+\d\s\-\(\)]{10,}$/;
                if (!phoneRegex.test(text)) {
                    await bot?.sendMessage(chatId, 'Введіть коректний номер телефону, наприклад: 0501234567');
                    return;
                }
                const phone = (0, exports.normalizePhone)(text);
                if (driverState.draftToken) {
                    const draft = getAnnounceDraft(driverState.draftToken);
                    if (draft) {
                        driverRideStateMap.set(chatId, { ...driverState, step: 'seats', phone, route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? undefined, priceUah: draft.priceUah ?? null, draftToken: undefined, notesFromDraft: draft.notes ?? null, since: Date.now() });
                        const seatsKeyboard = { inline_keyboard: [
                                [{ text: '1', callback_data: 'adddriver_seats_1' }, { text: '2', callback_data: 'adddriver_seats_2' }, { text: '3', callback_data: 'adddriver_seats_3' }],
                                [{ text: '4', callback_data: 'adddriver_seats_4' }, { text: '5', callback_data: 'adddriver_seats_5' }],
                                [{ text: 'Пропустити', callback_data: 'adddriver_seats_skip' }],
                                [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                            ] };
                        await bot?.sendMessage(chatId, `🛣 ${getRouteName(draft.route)}\n📅 ${formatDate(new Date(draft.date))}\n${draft.departureTime ? `🕐 ${draft.departureTime}\n` : ''}\n🎫 Скільки вільних місць?`, { parse_mode: 'HTML', reply_markup: seatsKeyboard });
                        return;
                    }
                }
                driverRideStateMap.set(chatId, { ...driverState, step: 'from', phone, since: Date.now() });
                const points = await loadPoputkyPoints();
                const routeKeyboard = buildPoputkyFromKeyboard('adddriver', points);
                await bot?.sendMessage(chatId, '🚗 <b>Додати поїздку (водій)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: routeKeyboard });
                return;
            }
        }
        // Потік "шукаю поїздку (пасажир)" — дата, час або примітка
        const passengerState = passengerRideStateMap.get(chatId);
        if (passengerState?.state === 'passenger_ride_flow') {
            if (Date.now() - passengerState.since > PASSENGER_RIDE_STATE_TTL_MS) {
                passengerRideStateMap.delete(chatId);
                await bot?.sendMessage(chatId, '⏱ Час вийшов. /addpassengerride — почати знову.');
                return;
            }
            const senderName = msg.from?.first_name ? [msg.from.first_name, msg.from?.last_name].filter(Boolean).join(' ') : null;
            if (passengerState.step === 'date_custom') {
                const date = (0, viber_parser_1.extractDate)(text);
                const dateStr = date.toISOString().slice(0, 10);
                passengerRideStateMap.set(chatId, { ...passengerState, step: 'time', date: dateStr, since: Date.now() });
                const timeKeyboard = {
                    inline_keyboard: [
                        [{ text: '08:00', callback_data: 'addpassenger_time_08:00' }, { text: '09:00', callback_data: 'addpassenger_time_09:00' }, { text: '10:00', callback_data: 'addpassenger_time_10:00' }],
                        [{ text: '11:00', callback_data: 'addpassenger_time_11:00' }, { text: '12:00', callback_data: 'addpassenger_time_12:00' }, { text: '13:00', callback_data: 'addpassenger_time_13:00' }],
                        [{ text: '14:00', callback_data: 'addpassenger_time_14:00' }, { text: '15:00', callback_data: 'addpassenger_time_15:00' }, { text: '16:00', callback_data: 'addpassenger_time_16:00' }],
                        [{ text: '17:00', callback_data: 'addpassenger_time_17:00' }, { text: '18:00', callback_data: 'addpassenger_time_18:00' }, { text: '19:00', callback_data: 'addpassenger_time_19:00' }],
                        [{ text: '✏️ Свій час', callback_data: 'addpassenger_time_custom' }, { text: 'Пропустити', callback_data: 'addpassenger_time_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.sendMessage(chatId, `📅 Дата: ${formatDate(date)}\n\n🕐 Оберіть час (або Пропустити):`, { parse_mode: 'HTML', reply_markup: timeKeyboard });
                return;
            }
            if (passengerState.step === 'time_custom') {
                const time = (0, viber_parser_1.extractTime)(text);
                if (!time) {
                    await bot?.sendMessage(chatId, 'Не вдалося розпізнати час. Напишіть, наприклад: 18:00 або о 9:30');
                    return;
                }
                passengerRideStateMap.set(chatId, { ...passengerState, step: 'notes', departureTime: time, since: Date.now() });
                const notesKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'addpassenger_notes_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.sendMessage(chatId, `🕐 Час: ${time}\n\nДодати примітку (опціонально)? Напишіть текст або натисніть Пропустити.`, { parse_mode: 'HTML', reply_markup: notesKeyboard });
                return;
            }
            if (passengerState.step === 'notes') {
                passengerRideStateMap.delete(chatId);
                try {
                    await createPassengerListingFromState(chatId, passengerState, text || null, senderName);
                }
                catch (err) {
                    console.error('Create passenger listing error:', (0, telegram_log_1.describeBotError)(err));
                    await bot?.sendMessage(chatId, '❌ Помилка збереження. /addpassengerride — спробувати знову.');
                }
                return;
            }
            if (passengerState.step === 'phone') {
                const phoneRegex = /^[\+\d\s\-\(\)]{10,}$/;
                if (!phoneRegex.test(text)) {
                    await bot?.sendMessage(chatId, 'Введіть коректний номер телефону, наприклад: 0501234567');
                    return;
                }
                const phone = (0, exports.normalizePhone)(text);
                if (passengerState.draftToken) {
                    const draft = getAnnounceDraft(passengerState.draftToken);
                    if (draft) {
                        passengerRideStateMap.set(chatId, { ...passengerState, step: 'notes', phone, route: draft.route, fromPointId: draft.fromPointId ?? null, toPointId: draft.toPointId ?? null, date: draft.date, departureTime: draft.departureTime ?? null, draftToken: undefined, notesFromDraft: draft.notes ?? null, since: Date.now() });
                        const notesKeyboard = { inline_keyboard: [[{ text: 'Пропустити', callback_data: 'addpassenger_notes_skip' }], [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]] };
                        const notesHint = draft.notes ? `\n\nПримітка з сайту: ${draft.notes}\nМожете залишити або змінити:` : '';
                        await bot?.sendMessage(chatId, `🛣 ${getRouteName(draft.route)}\n📅 ${formatDate(new Date(draft.date))}\n${draft.departureTime ? `🕐 ${draft.departureTime}\n` : ''}\nДодати примітку (опціонально)? Напишіть текст або натисніть Пропустити.${notesHint}`, { parse_mode: 'HTML', reply_markup: notesKeyboard });
                        return;
                    }
                }
                if (passengerRideHasOdAndDate({ ...passengerState, phone })) {
                    passengerRideStateMap.set(chatId, { ...passengerState, step: 'time', phone, since: Date.now() });
                    await bot?.sendMessage(chatId, `🛣 ${getRouteName(passengerState.route)}\n📅 ${formatDate(new Date(passengerState.date))}\n\n🕐 Оберіть час (або Пропустити):`, { parse_mode: 'HTML', reply_markup: buildPassengerTimeKeyboard() });
                    return;
                }
                passengerRideStateMap.set(chatId, { ...passengerState, step: 'from', phone, since: Date.now() });
                const points = await loadPoputkyPoints();
                const routeKeyboard = buildPoputkyFromKeyboard('addpassenger', points);
                await bot?.sendMessage(chatId, '👤 <b>Шукаю поїздку (пасажир)</b>\n\n1️⃣ Звідки їдете?', { parse_mode: 'HTML', reply_markup: routeKeyboard });
                return;
            }
        }
        // Перевіряємо чи це схоже на номер телефону
        const phoneRegex = /^[\+\d\s\-\(\)]{10,}$/;
        if (phoneRegex.test(text)) {
            const nameFromMessage = msg.from?.first_name ? [msg.from.first_name, msg.from?.last_name].filter(Boolean).join(' ') : null;
            await registerUserPhone(chatId, userId, text, nameFromMessage);
        }
        else {
            // Якщо користувач ще не зареєстрований, підказуємо
            const existingBooking = await tgPrisma.booking.findFirst({
                where: { telegramUserId: userId }
            });
            if (!existingBooking) {
                await bot?.sendMessage(chatId, '❓ Для початку роботи, будь ласка, надішліть свій номер телефону.\n\n' +
                    'Використайте команду /start для інструкцій.');
            }
        }
    });
    // Команда /mybookings - показує ТІЛЬКИ бронювання поточного користувача
    bot.onText(/\/mybookings/, async (msg) => {
        await handleMybookings(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Команда /cancel - скасування бронювання та оголошень попуток (водій/пасажир)
    bot.onText(/\/cancel/, async (msg) => {
        await handleCancel(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Команда /mydriverrides — мої поїздки як водій
    bot.onText(/\/mydriverrides/, async (msg) => {
        await handleMydriverrides(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Команда /mypassengerrides — мої запити як пасажир
    bot.onText(/\/mypassengerrides/, async (msg) => {
        await handleMypassengerrides(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Команда /adddriverride — додати поїздку як водій (меню)
    bot.onText(/\/adddriverride/, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        await startDriverRideFlow(chatId, userId);
    });
    // Команда /addpassengerride — шукаю поїздку (пасажир)
    bot.onText(/\/addpassengerride/, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        await startPassengerRideFlow(chatId, userId);
    });
    // Команда /book - створення нового бронювання
    bot.onText(/\/book/, async (msg) => {
        await handleBook(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Команда /invite — акція «Приведи друга»
    bot.onText(/^\/invite(?:@\w+)?$/i, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        if (!person || !bot) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        await (0, telegram_referral_1.sendInviteProgramMessage)(bot, tgPrisma, chatId, person.id, telegramBotUsername);
    });
    // Команда /confirmride — фото підтвердження поїздки пасажира
    bot.onText(/^\/confirmride(?:@\w+)?$/i, async (msg) => {
        const chatId = msg.chat.id.toString();
        const userId = msg.from?.id.toString() || '';
        const person = await (0, exports.getPersonByTelegram)(userId, chatId);
        if (!person || !bot) {
            await sendSharePhoneOnly(chatId);
            return;
        }
        await (0, telegram_referral_1.startRideProofFlow)(bot, tgPrisma, chatId, person.id);
    });
    // Фаза 4 «Дані належать людині»: мої дані файлом і видалення акаунта (person-data-export.ts, person-erase.ts)
    bot.onText(/^\/mydata(?:@\w+)?$/i, async (msg) => {
        await handleMyDataCommand(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    bot.onText(/^\/deleteme(?:@\w+)?$/i, async (msg) => {
        await handleDeleteMeCommand(msg.chat.id.toString(), msg.from?.id.toString() || '');
    });
    // Адмін: короткий звіт по реферальній програмі (чит / pending / фото)
    bot.onText(/^\/referralreport(?:@\w+)?$/i, async (msg) => {
        await runAdminReferralReport(msg.chat.id.toString());
    });
    /** Inline-режим (@бот у чатах) */
    bot.on('inline_query', async (query) => {
        if (!bot)
            return;
        await (0, telegram_inline_1.handleInlineQuery)(bot, query, {
            prisma: tgPrisma,
            botUsername: telegramBotUsername,
            getPersonByTelegram: exports.getPersonByTelegram,
            isAdminTelegramUser: (uid) => isTelegramAdminChat(uid),
            formatDate,
            getRouteName,
            normalizePhone: exports.normalizePhone,
        });
    });
    bot.on('chosen_inline_result', async (result) => {
        await (0, telegram_inline_1.handleChosenInlineResult)(result);
    });
    // Обробка callback query (натискання inline кнопок)
    bot.on('callback_query', async (query) => {
        const chatId = query.message?.chat.id.toString();
        const userId = query.from?.id.toString() || '';
        const data = query.data;
        const messageId = query.message?.message_id;
        if (!chatId || !data)
            return;
        // «✉️ Написати клієнту» під новим бронюванням — лише адмін-чат
        if (data.startsWith(booking_client_message_1.BOOKING_MESSAGE_CALLBACK_PREFIX)) {
            if (!isTelegramAdminChat(chatId)) {
                await bot?.answerCallbackQuery(query.id).catch(() => { });
                return;
            }
            try {
                await handleBookingMessageCallback(query, chatId);
            }
            catch (err) {
                console.error('❌ Написати клієнту:', (0, telegram_log_1.describeBotError)(err));
                await bot?.answerCallbackQuery(query.id, { text: 'Помилка, спробуйте ще раз' }).catch(() => { });
            }
            return;
        }
        // Адмін-inline (addtelegram_*): чужим чатам — тиха відмова, без підказок.
        if (data.startsWith('addtelegram_')) {
            if (!isTelegramAdminChat(chatId)) {
                await bot?.answerCallbackQuery(query.id).catch(() => { });
                return;
            }
        }
        try {
            // ---------- /deleteme: підтвердження або відмова ----------
            if (data === exports.DELETE_ME_CONFIRM_CALLBACK || data === exports.DELETE_ME_CANCEL_CALLBACK) {
                await bot?.answerCallbackQuery(query.id).catch(() => { });
                if (messageId)
                    await bot?.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: messageId }).catch(() => { });
                await handleDeleteMeCallback(chatId, userId, data);
                return;
            }
            // ---------- Реферальна програма / підтвердження поїздки ----------
            if (data.startsWith('referral_') ||
                data.startsWith('rideproof_')) {
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                if (!person || !bot) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Спочатку поділіться номером' });
                    return;
                }
                await bot.answerCallbackQuery(query.id).catch(() => { });
                if (data.startsWith('referral_')) {
                    await (0, telegram_referral_1.handleReferralCallback)(bot, tgPrisma, chatId, person.id, telegramBotUsername, data);
                    return;
                }
                await (0, telegram_referral_1.handleRideProofCallback)(bot, tgPrisma, chatId, person.id, data, telegramBotUsername);
                return;
            }
            // ---------- /addtelegram: завантажити з групи або вставити текст ----------
            if (data === 'addtelegram_fetch' || data === 'addtelegram_fetch_full') {
                const fullFetch = data === 'addtelegram_fetch_full';
                await bot?.answerCallbackQuery(query.id, { text: fullFetch ? 'Завантажую всі повідомлення...' : 'Завантажую нові повідомлення...' });
                const statusMsg = await bot?.sendMessage(chatId, fullFetch ? '⏳ Завантаження всіх повідомлень з PoDoroguem...' : '⏳ Завантаження нових повідомлень з PoDoroguem...');
                const fetched = await fetchTelegramGroupMessages({ limit: 50, fullFetch });
                const rawText = fetched.text;
                if (rawText === null) {
                    const detail = fetched.error ? `\n\n<code>${fetched.error.replace(/</g, '&lt;').slice(0, 300)}</code>` : '';
                    const sessionHint = describeTelegramUserSessionError(fetched.error);
                    await bot?.editMessageText((sessionHint ??
                        '❌ Не вдалося завантажити повідомлення. Перевірте:\n' +
                            '• Ваш акаунт додано в групу https://t.me/PoDoroguem\n' +
                            '• TELEGRAM_USER_SESSION_PATH, TELEGRAM_API_ID, TELEGRAM_API_HASH налаштовані') +
                        detail, { chat_id: chatId, message_id: statusMsg?.message_id, parse_mode: 'HTML' });
                    return;
                }
                if (!rawText.trim()) {
                    await bot?.editMessageText('✅ Немає нових повідомлень для імпорту. Усі вже оброблені.', { chat_id: chatId, message_id: statusMsg?.message_id });
                    return;
                }
                const parsedMessages = (0, telegram_parser_1.parseTelegramMessages)(rawText);
                if (parsedMessages.length === 0) {
                    await bot?.editMessageText('❌ Не вдалося розпарсити жодне повідомлення. Спробуйте /addtelegram → Вставити текст вручну.', { chat_id: chatId, message_id: statusMsg?.message_id });
                    return;
                }
                let created = 0;
                for (let i = 0; i < parsedMessages.length; i++) {
                    const { parsed, rawMessage: rawTextItem, telegramUsername: tgUsername } = parsedMessages[i];
                    try {
                        const { person, senderName, listingPhone } = await resolveTelegramImportPerson({ parsed, tgUsername });
                        const { listing, isNew } = await createOrMergeViberListing({
                            rawMessage: rawTextItem,
                            source: 'telegram1',
                            senderName: senderName ?? undefined,
                            listingType: parsed.listingType,
                            route: parsed.route,
                            date: parsed.date,
                            departureTime: parsed.departureTime,
                            seats: parsed.seats,
                            phone: listingPhone,
                            notes: parsed.notes,
                            priceUah: parsed.price ?? undefined,
                            isActive: true,
                            personId: person?.id ?? undefined,
                        });
                        if (isNew)
                            created++;
                        await afterTelegramListingImported(listing);
                    }
                    catch (err) {
                        console.error(`AddTelegram fetch item ${i} error:`, err);
                    }
                }
                await bot?.editMessageText(`✅ Завантажено з групи: створено ${created} оголошень з ${parsedMessages.length}.`, { chat_id: chatId, message_id: statusMsg?.message_id });
                return;
            }
            if (data === 'addtelegram_paste') {
                addTelegramAwaitingMap.set(chatId, Date.now());
                await bot?.sendMessage(chatId, '📋 Надішліть текст оголошення (переслати або вставити). Через 10 хв очікування скасується.', { parse_mode: 'HTML' });
                await bot?.answerCallbackQuery(query.id, { text: 'Очікую текст від вас' });
                return;
            }
            // ---------- /allrides: фільтри списку ----------
            if (data === 'allrides_filter_future') {
                allridesAwaitingDateInputMap.delete(chatId);
                await sendAllrides(chatId, userId, '');
                await bot?.answerCallbackQuery(query.id, { text: 'Показано майбутні попутки' });
                return;
            }
            if (data === 'allrides_filter_future_morning') {
                allridesAwaitingDateInputMap.delete(chatId);
                await sendAllrides(chatId, userId, '', 'morning');
                await bot?.answerCallbackQuery(query.id, { text: 'Показано майбутні попутки (ранок)' });
                return;
            }
            if (data === 'allrides_filter_future_afternoon') {
                allridesAwaitingDateInputMap.delete(chatId);
                await sendAllrides(chatId, userId, '', 'afternoon');
                await bot?.answerCallbackQuery(query.id, { text: 'Показано майбутні попутки (день)' });
                return;
            }
            if (data === 'allrides_filter_future_evening') {
                allridesAwaitingDateInputMap.delete(chatId);
                await sendAllrides(chatId, userId, '', 'evening');
                await bot?.answerCallbackQuery(query.id, { text: 'Показано майбутні попутки (вечір)' });
                return;
            }
            if (data === 'allrides_filter_all') {
                allridesAwaitingDateInputMap.delete(chatId);
                await sendAllrides(chatId, userId, 'all');
                await bot?.answerCallbackQuery(query.id, { text: 'Показано всі активні попутки' });
                return;
            }
            if (data === 'allrides_filter_today' || data === 'allrides_filter_tomorrow') {
                allridesAwaitingDateInputMap.delete(chatId);
                const d = data === 'allrides_filter_today' ? new Date() : (() => { const t = new Date(); t.setDate(t.getDate() + 1); return t; })();
                d.setHours(0, 0, 0, 0);
                await sendAllrides(chatId, userId, d.toISOString().slice(0, 10));
                await bot?.answerCallbackQuery(query.id, { text: 'Фільтр за датою застосовано' });
                return;
            }
            if (data === 'allrides_filter_custom') {
                allridesAwaitingDateInputMap.set(chatId, Date.now());
                await bot?.sendMessage(chatId, '✏️ Введіть дату для /allrides, наприклад:\n' +
                    '• 21.02\n' +
                    '• 21.02.2026\n' +
                    '• 2026-02-21\n\n' +
                    'Або напишіть "скасувати".');
                await bot?.answerCallbackQuery(query.id, { text: 'Очікую дату від вас' });
                return;
            }
            // ---------- Потік "додати поїздку (водій)" ----------
            if (data === 'adddriver_cancel') {
                driverRideStateMap.delete(chatId);
                await bot?.editMessageText('❌ Скасовано. Можете почати знову кнопкою «🚗 Додати поїздку» або /adddriverride.', { chat_id: chatId, message_id: messageId });
                await bot?.sendMessage(chatId, 'Головне меню:', { reply_markup: getMainMenuKeyboard(chatId) });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('adddriver_from_')) {
                const fromCode = data.replace('adddriver_from_', '');
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'from') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const points = await loadPoputkyPoints();
                const fromPoint = points.find((p) => p.code === fromCode);
                if (!fromPoint) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідоме місто' });
                    return;
                }
                driverRideStateMap.set(chatId, {
                    ...state,
                    step: 'to',
                    fromCode,
                    fromPointId: fromPoint.id,
                    since: Date.now(),
                });
                const toKeyboard = buildPoputkyToKeyboard('adddriver', points, fromCode);
                await bot?.editMessageText(`📍 Звідки: ${fromPoint.nameUk}\n\n2️⃣ Куди їдете?`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: toKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('adddriver_to_')) {
                const toCode = data.replace('adddriver_to_', '');
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'to' || !state.fromCode) {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const points = await loadPoputkyPoints();
                const toPoint = points.find((p) => p.code === toCode);
                const fromPoint = points.find((p) => p.code === state.fromCode);
                if (!toPoint || !fromPoint || toPoint.id === fromPoint.id) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідоме місто' });
                    return;
                }
                const route = (0, poputky_od_1.buildOdRouteSlug)(fromPoint.code, toPoint.code);
                driverRideStateMap.set(chatId, {
                    ...state,
                    step: 'date',
                    route,
                    fromPointId: fromPoint.id,
                    toPointId: toPoint.id,
                    since: Date.now(),
                });
                const today = new Date();
                const tomorrow = new Date(today);
                tomorrow.setDate(tomorrow.getDate() + 1);
                const dateKeyboard = {
                    inline_keyboard: [
                        [{ text: `Сьогодні (${formatDate(today)})`, callback_data: 'adddriver_date_today' }],
                        [{ text: `Завтра (${formatDate(tomorrow)})`, callback_data: 'adddriver_date_tomorrow' }],
                        [{ text: '✏️ Інша дата', callback_data: 'adddriver_date_custom' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.editMessageText(`🛣 Напрямок: ${getRouteName(route)}\n\n3️⃣ Оберіть дату:`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: dateKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'adddriver_date_today' || data === 'adddriver_date_tomorrow') {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'date') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const d = data === 'adddriver_date_today' ? new Date() : (() => { const t = new Date(); t.setDate(t.getDate() + 1); return t; })();
                const dateStr = d.toISOString().slice(0, 10);
                driverRideStateMap.set(chatId, { ...state, step: 'time', date: dateStr, since: Date.now() });
                const timeKeyboard = {
                    inline_keyboard: [
                        [{ text: '08:00', callback_data: 'adddriver_time_08:00' }, { text: '09:00', callback_data: 'adddriver_time_09:00' }, { text: '10:00', callback_data: 'adddriver_time_10:00' }],
                        [{ text: '11:00', callback_data: 'adddriver_time_11:00' }, { text: '12:00', callback_data: 'adddriver_time_12:00' }, { text: '13:00', callback_data: 'adddriver_time_13:00' }],
                        [{ text: '14:00', callback_data: 'adddriver_time_14:00' }, { text: '15:00', callback_data: 'adddriver_time_15:00' }, { text: '16:00', callback_data: 'adddriver_time_16:00' }],
                        [{ text: '17:00', callback_data: 'adddriver_time_17:00' }, { text: '18:00', callback_data: 'adddriver_time_18:00' }, { text: '19:00', callback_data: 'adddriver_time_19:00' }],
                        [{ text: '✏️ Свій час', callback_data: 'adddriver_time_custom' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.editMessageText(`📅 Дата: ${formatDate(d)}\n\n3️⃣ Оберіть час:`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: timeKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'adddriver_date_custom') {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'date') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                driverRideStateMap.set(chatId, { ...state, step: 'date_custom', since: Date.now() });
                await bot?.editMessageText('✏️ Напишіть дату, наприклад:\n• 15.02\n• завтра\n• сьогодні', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('adddriver_time_') && data !== 'adddriver_time_custom') {
                const time = data.replace('adddriver_time_', '');
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'time') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                driverRideStateMap.set(chatId, { ...state, step: 'seats', departureTime: time, since: Date.now() });
                const seatsKeyboard = {
                    inline_keyboard: [
                        [{ text: '1', callback_data: 'adddriver_seats_1' }, { text: '2', callback_data: 'adddriver_seats_2' }, { text: '3', callback_data: 'adddriver_seats_3' }],
                        [{ text: '4', callback_data: 'adddriver_seats_4' }, { text: '5', callback_data: 'adddriver_seats_5' }],
                        [{ text: 'Пропустити', callback_data: 'adddriver_seats_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.editMessageText(`🕐 Час: ${time}\n\n4️⃣ Скільки вільних місць?`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: seatsKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'adddriver_time_custom') {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'time') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                driverRideStateMap.set(chatId, { ...state, step: 'time_custom', since: Date.now() });
                await bot?.editMessageText('✏️ Напишіть час, наприклад: 18:00 або о 9:30', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('adddriver_seats_')) {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'seats') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const seats = data === 'adddriver_seats_skip' ? null : parseInt(data.replace('adddriver_seats_', ''), 10);
                driverRideStateMap.set(chatId, { ...state, step: 'price', seats: seats ?? undefined, since: Date.now() });
                const priceKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'adddriver_price_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.editMessageText((state.departureTime ? `🕐 Час: ${state.departureTime}\n` : '') +
                    (seats != null ? `🎫 Місць: ${seats}\n\n` : '') +
                    '5️⃣ Ціна в грн (опціонально)?\nНапишіть число або натисніть Пропустити.', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: priceKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'adddriver_price_skip') {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'price') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                driverRideStateMap.set(chatId, { ...state, step: 'notes', since: Date.now() });
                const notesKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'adddriver_notes_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'adddriver_cancel' }]
                    ]
                };
                await bot?.editMessageText((state.departureTime ? `🕐 Час: ${state.departureTime}\n` : '') +
                    (state.seats != null ? `🎫 Місць: ${state.seats}\n` : '') +
                    '\n6️⃣ Додати примітку (опціонально)?\nНапишіть текст або натисніть Пропустити.', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: notesKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'adddriver_notes_skip') {
                const state = driverRideStateMap.get(chatId);
                if (!state || state.state !== 'driver_ride_flow' || state.step !== 'notes') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                driverRideStateMap.delete(chatId);
                const senderName = query.from?.first_name ? [query.from.first_name, query.from?.last_name].filter(Boolean).join(' ') : null;
                const notes = state.notesFromDraft ?? null;
                try {
                    await createDriverListingFromState(chatId, state, notes, senderName);
                }
                catch (err) {
                    console.error('Create driver listing error:', (0, telegram_log_1.describeBotError)(err));
                    await bot?.sendMessage(chatId, '❌ Помилка збереження. /adddriverride — спробувати знову.');
                }
                await bot?.editMessageText('✅ Готово! Оголошення створено.', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            // ---------- Потік "шукаю поїздку (пасажир)" ----------
            if (data === 'addpassenger_cancel') {
                passengerRideStateMap.delete(chatId);
                await bot?.editMessageText('❌ Скасовано. Можете почати знову кнопкою «👤 Шукаю поїздку» або /addpassengerride.', { chat_id: chatId, message_id: messageId });
                await bot?.sendMessage(chatId, 'Головне меню:', { reply_markup: getMainMenuKeyboard(chatId) });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('addpassenger_from_')) {
                const fromCode = data.replace('addpassenger_from_', '');
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'from') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const points = await loadPoputkyPoints();
                const fromPoint = points.find((p) => p.code === fromCode);
                if (!fromPoint) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідоме місто' });
                    return;
                }
                passengerRideStateMap.set(chatId, {
                    ...state,
                    step: 'to',
                    fromCode,
                    fromPointId: fromPoint.id,
                    since: Date.now(),
                });
                const toKeyboard = buildPoputkyToKeyboard('addpassenger', points, fromCode);
                await bot?.editMessageText(`📍 Звідки: ${fromPoint.nameUk}\n\n2️⃣ Куди їдете?`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: toKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('addpassenger_to_')) {
                const toCode = data.replace('addpassenger_to_', '');
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'to' || !state.fromCode) {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const points = await loadPoputkyPoints();
                const toPoint = points.find((p) => p.code === toCode);
                const fromPoint = points.find((p) => p.code === state.fromCode);
                if (!toPoint || !fromPoint || toPoint.id === fromPoint.id) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідоме місто' });
                    return;
                }
                const route = (0, poputky_od_1.buildOdRouteSlug)(fromPoint.code, toPoint.code);
                passengerRideStateMap.set(chatId, {
                    ...state,
                    step: 'date',
                    route,
                    fromPointId: fromPoint.id,
                    toPointId: toPoint.id,
                    since: Date.now(),
                });
                const today = new Date();
                const tomorrow = new Date(today);
                tomorrow.setDate(tomorrow.getDate() + 1);
                const dateKeyboard = {
                    inline_keyboard: [
                        [{ text: `Сьогодні (${formatDate(today)})`, callback_data: 'addpassenger_date_today' }],
                        [{ text: `Завтра (${formatDate(tomorrow)})`, callback_data: 'addpassenger_date_tomorrow' }],
                        [{ text: '✏️ Інша дата', callback_data: 'addpassenger_date_custom' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.editMessageText(`🛣 Напрямок: ${getRouteName(route)}\n\n3️⃣ Оберіть дату:`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: dateKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'addpassenger_date_today' || data === 'addpassenger_date_tomorrow') {
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'date') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const d = data === 'addpassenger_date_today' ? new Date() : (() => { const t = new Date(); t.setDate(t.getDate() + 1); return t; })();
                const dateStr = d.toISOString().slice(0, 10);
                passengerRideStateMap.set(chatId, { ...state, step: 'time', date: dateStr, since: Date.now() });
                const timeKeyboard = {
                    inline_keyboard: [
                        [{ text: '08:00', callback_data: 'addpassenger_time_08:00' }, { text: '09:00', callback_data: 'addpassenger_time_09:00' }, { text: '10:00', callback_data: 'addpassenger_time_10:00' }],
                        [{ text: '11:00', callback_data: 'addpassenger_time_11:00' }, { text: '12:00', callback_data: 'addpassenger_time_12:00' }, { text: '13:00', callback_data: 'addpassenger_time_13:00' }],
                        [{ text: '14:00', callback_data: 'addpassenger_time_14:00' }, { text: '15:00', callback_data: 'addpassenger_time_15:00' }, { text: '16:00', callback_data: 'addpassenger_time_16:00' }],
                        [{ text: '17:00', callback_data: 'addpassenger_time_17:00' }, { text: '18:00', callback_data: 'addpassenger_time_18:00' }, { text: '19:00', callback_data: 'addpassenger_time_19:00' }],
                        [{ text: '✏️ Свій час', callback_data: 'addpassenger_time_custom' }, { text: 'Пропустити', callback_data: 'addpassenger_time_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.editMessageText(`📅 Дата: ${formatDate(d)}\n\n3️⃣ Оберіть час (або Пропустити):`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: timeKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'addpassenger_date_custom') {
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'date') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                passengerRideStateMap.set(chatId, { ...state, step: 'date_custom', since: Date.now() });
                await bot?.editMessageText('✏️ Напишіть дату, наприклад:\n• 15.02\n• завтра\n• сьогодні', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data.startsWith('addpassenger_time_') && data !== 'addpassenger_time_custom' && data !== 'addpassenger_time_skip') {
                const time = data.replace('addpassenger_time_', '');
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'time') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                passengerRideStateMap.set(chatId, { ...state, step: 'notes', departureTime: time, since: Date.now() });
                const notesKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'addpassenger_notes_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.editMessageText(`🕐 Час: ${time}\n\n4️⃣ Додати примітку (опціонально)? Напишіть текст або натисніть Пропустити.`, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: notesKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'addpassenger_time_skip') {
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'time') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                passengerRideStateMap.set(chatId, { ...state, step: 'notes', departureTime: null, since: Date.now() });
                const notesKeyboard = {
                    inline_keyboard: [
                        [{ text: 'Пропустити', callback_data: 'addpassenger_notes_skip' }],
                        [{ text: '❌ Скасувати', callback_data: 'addpassenger_cancel' }]
                    ]
                };
                await bot?.editMessageText('4️⃣ Додати примітку (опціонально)? Напишіть текст або натисніть Пропустити.', { chat_id: chatId, message_id: messageId, reply_markup: notesKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'addpassenger_time_custom') {
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'time') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                passengerRideStateMap.set(chatId, { ...state, step: 'time_custom', since: Date.now() });
                await bot?.editMessageText('✏️ Напишіть час, наприклад: 18:00 або о 9:30', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            if (data === 'addpassenger_notes_skip') {
                const state = passengerRideStateMap.get(chatId);
                if (!state || state.state !== 'passenger_ride_flow' || state.step !== 'notes') {
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                passengerRideStateMap.delete(chatId);
                const senderName = query.from?.first_name ? [query.from.first_name, query.from?.last_name].filter(Boolean).join(' ') : null;
                const notes = state.notesFromDraft ?? null;
                try {
                    await createPassengerListingFromState(chatId, state, notes, senderName);
                }
                catch (err) {
                    console.error('Create passenger listing error:', (0, telegram_log_1.describeBotError)(err));
                    await bot?.sendMessage(chatId, '❌ Помилка збереження. /addpassengerride — спробувати знову.');
                }
                await bot?.editMessageText('✅ Готово! Запит на поїздку створено.', { chat_id: chatId, message_id: messageId });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            // ---------- Попутка: водій надсилає запит пасажиру (реверс) ----------
            if (data.startsWith('vibermatch_book_driver_')) {
                const parts = data.replace('vibermatch_book_driver_', '').split('_');
                const driverListingId = parseInt(parts[0], 10);
                const passengerListingId = parseInt(parts[1], 10);
                if (isNaN(driverListingId) || isNaN(passengerListingId)) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка даних' });
                    return;
                }
                const [driverListing, passengerListing] = await Promise.all([
                    tgPrisma.viberListing.findUnique({ where: { id: driverListingId } }),
                    tgPrisma.viberListing.findUnique({ where: { id: passengerListingId } }),
                ]);
                if (!driverListing || !passengerListing || driverListing.listingType !== 'driver' || passengerListing.listingType !== 'passenger') {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Оголошення не знайдено' });
                    return;
                }
                const driverPerson = await (0, exports.getPersonByTelegram)(userId, chatId);
                const isDriverOwner = !!driverPerson && (0, exports.normalizePhone)(driverPerson.phoneNormalized) === (0, exports.normalizePhone)(driverListing.phone);
                if (!isDriverOwner) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Ця дія доступна тільки водію цього оголошення' });
                    return;
                }
                const passengerChatId = await (0, exports.getChatIdByPhone)(passengerListing.phone);
                if (!passengerChatId) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Пасажир не підключений до Telegram' });
                    return;
                }
                const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
                const request = await tgPrisma.rideShareRequest.create({
                    data: { passengerListingId, driverListingId, status: 'pending', expiresAt },
                });
                const confirmKeyboard = {
                    inline_keyboard: [[{ text: '✅ Підтвердити поїздку (1 год)', callback_data: `vibermatch_confirm_passenger_${request.id}` }]],
                };
                await bot?.sendMessage(passengerChatId, `🎫 <b>Водій пропонує поїздку</b>\n\n` +
                    `🚗 ${(0, person_name_1.displayName)(driverListing.senderName, 'Водій')} пропонує вам поїздку.\n\n` +
                    `🛣 ${getRouteName(driverListing.route)}\n` +
                    `📅 ${formatDate(driverListing.date)}\n` +
                    (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
                    `📞 ${formatPhoneTelLink(driverListing.phone)}` +
                    (driverListing.notes ? `\n📝 ${driverListing.notes}` : '') +
                    `\n\n_У вас є 1 година на підтвердження._`, { parse_mode: 'HTML', reply_markup: confirmKeyboard }).catch(() => { });
                await bot?.answerCallbackQuery(query.id, { text: 'Запит надіслано пасажиру. Очікуйте підтвердження (1 год).' });
                await bot?.sendMessage(chatId, '✅ Запит надіслано пасажиру. Він отримає сповіщення і матиме 1 годину на підтвердження.', { parse_mode: 'HTML' }).catch(() => { });
                return;
            }
            // ---------- Попутка: пасажир натиснув "Забронювати у водія" ----------
            if (data.startsWith('vibermatch_book_')) {
                const parts = data.replace('vibermatch_book_', '').split('_');
                const passengerListingId = parseInt(parts[0], 10);
                const driverListingId = parseInt(parts[1], 10);
                if (isNaN(passengerListingId) || isNaN(driverListingId)) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка даних' });
                    return;
                }
                const [passengerListing, driverListing] = await Promise.all([
                    tgPrisma.viberListing.findUnique({ where: { id: passengerListingId } }),
                    tgPrisma.viberListing.findUnique({ where: { id: driverListingId } })
                ]);
                if (!passengerListing || !driverListing || passengerListing.listingType !== 'passenger' || driverListing.listingType !== 'driver') {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Оголошення не знайдено' });
                    return;
                }
                const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 година
                const request = await tgPrisma.rideShareRequest.create({
                    data: { passengerListingId, driverListingId, status: 'pending', expiresAt }
                });
                const driverChatId = await (0, exports.getChatIdByPhone)(driverListing.phone);
                const passengerName = (0, person_name_1.displayName)(passengerListing.senderName, 'Пасажир');
                if (driverChatId) {
                    const confirmKeyboard = {
                        inline_keyboard: [[{ text: '✅ Підтвердити бронювання (1 год)', callback_data: `vibermatch_confirm_${request.id}` }]]
                    };
                    await bot?.sendMessage(driverChatId, `🎫 <b>Запит на попутку</b>\n\n` +
                        `👤 ${passengerName} хоче поїхати з вами.\n\n` +
                        `🛣 ${getRouteName(driverListing.route)}\n` +
                        `📅 ${formatDate(driverListing.date)}\n` +
                        (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
                        `📞 ${formatPhoneTelLink(passengerListing.phone)}` +
                        (passengerListing.notes ? `\n📝 ${passengerListing.notes}` : '') +
                        `\n\n_У вас є 1 година на підтвердження._`, { parse_mode: 'HTML', reply_markup: confirmKeyboard }).catch(() => { });
                }
                await bot?.answerCallbackQuery(query.id, { text: 'Запит надіслано водію. Очікуйте підтвердження (1 год).' });
                await bot?.sendMessage(chatId, '✅ Запит на бронювання надіслано водію. Він отримає сповіщення і матиме 1 годину на підтвердження. Якщо підтвердить — ви побачите поїздку в /mybookings.', { parse_mode: 'HTML' }).catch(() => { });
                return;
            }
            // ---------- /book: немає рейсів — пасажир натиснув "Забронювати у водія" (кнопка або посилання) ----------
            if (data.startsWith('book_viber_')) {
                const driverListingId = parseInt(data.replace('book_viber_', ''), 10);
                if (isNaN(driverListingId)) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка даних' });
                    return;
                }
                const result = await executeBookViberRideShare(chatId, userId, driverListingId, query.from?.first_name ?? undefined);
                if (result.ok) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Запит надіслано водію. Очікуйте підтвердження (1 год).' });
                    await bot?.sendMessage(chatId, '✅ Запит на бронювання надіслано водію. Він отримає сповіщення і матиме 1 годину на підтвердження. Якщо підтвердить — ви побачите поїздку в /mybookings.', { parse_mode: 'HTML' }).catch(() => { });
                }
                else {
                    await bot?.answerCallbackQuery(query.id, { text: 'Спочатку поділіться номером телефону' });
                    await sendSharePhoneOnly(chatId);
                }
                return;
            }
            // ---------- Попутка: водій натиснув "Підтвердити бронювання" ----------
            if (data.startsWith('vibermatch_confirm_') && !data.startsWith('vibermatch_confirm_passenger_')) {
                const requestId = parseInt(data.replace('vibermatch_confirm_', ''), 10);
                if (isNaN(requestId)) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка' });
                    return;
                }
                const request = await tgPrisma.rideShareRequest.findUnique({
                    where: { id: requestId },
                    include: { passengerListing: true, driverListing: true }
                });
                if (!request) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Запит не знайдено' });
                    return;
                }
                if (request.status !== 'pending') {
                    await bot?.answerCallbackQuery(query.id, { text: request.status === 'confirmed' ? '✅ Вже підтверджено' : 'Запит не активний' });
                    return;
                }
                if (new Date() > request.expiresAt) {
                    await tgPrisma.rideShareRequest.update({ where: { id: requestId }, data: { status: 'expired' } });
                    await bot?.answerCallbackQuery(query.id, { text: '⏱ Час на підтвердження минув' });
                    return;
                }
                const { passengerListing, driverListing } = request;
                await (0, exports.findOrCreatePersonByPhone)(passengerListing.phone, { fullName: passengerListing.senderName ?? undefined });
                const passengerPerson = await (0, exports.getPersonByPhone)(passengerListing.phone);
                const driverPerson = await (0, exports.getPersonByTelegram)(userId, chatId);
                const isDriver = driverPerson && (0, exports.normalizePhone)(driverPerson.phoneNormalized) === (0, exports.normalizePhone)(driverListing.phone);
                if (!isDriver) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Це підтвердження лише для водія цієї поїздки' });
                    return;
                }
                if (!passengerPerson) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка: пасажир не знайдений' });
                    return;
                }
                const booking = await tgPrisma.booking.create({
                    data: {
                        route: driverListing.route,
                        date: driverListing.date,
                        departureTime: driverListing.departureTime ?? '—',
                        seats: 1,
                        name: passengerListing.senderName ?? 'Пасажир',
                        phone: passengerListing.phone,
                        personId: passengerPerson.id,
                        telegramChatId: passengerPerson.telegramChatId,
                        telegramUserId: passengerPerson.telegramUserId,
                        source: 'viber_match',
                        viberListingId: driverListing.id,
                        fromPointId: driverListing.fromPointId,
                        toPointId: driverListing.toPointId,
                    }
                });
                await tgPrisma.rideShareRequest.update({ where: { id: requestId }, data: { status: 'confirmed' } });
                const passengerChatId = passengerPerson.telegramChatId;
                if (passengerChatId) {
                    await bot?.sendMessage(passengerChatId, `✅ <b>Водій підтвердив ваше бронювання!</b>\n\n` +
                        `🎫 №${booking.id} · 🚗 Попутка\n` +
                        `🛣 ${getRouteName(driverListing.route)}\n` +
                        `📅 ${formatDate(driverListing.date)}\n` +
                        (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
                        `👤 Водій: ${(0, person_name_1.displayName)(driverListing.senderName, '—')}\n` +
                        `📞 ${formatPhoneTelLink(driverListing.phone)}\n\n` +
                        `Поїздка з\'явиться у /mybookings.`, { parse_mode: 'HTML' }).catch(() => { });
                }
                await bot?.answerCallbackQuery(query.id, { text: 'Бронювання підтверджено! Пасажир отримав сповіщення.' });
                await bot?.sendMessage(chatId, '✅ Ви підтвердили бронювання. Пасажир отримав сповіщення.', { parse_mode: 'HTML' }).catch(() => { });
                if (adminChatId) {
                    await bot?.sendMessage(adminChatId, `🚗 <b>Попутка підтверджена</b>\n\n` +
                        `Бронювання #${booking.id} (viber_match)\n` +
                        `Пасажир: ${booking.name}, ${formatPhoneTelLink(booking.phone)}\n` +
                        `Водій: ${driverListing.senderName ?? '—'}, ${formatPhoneTelLink(driverListing.phone)}\n` +
                        `${getRouteName(driverListing.route)} · ${formatDate(driverListing.date)}`, { parse_mode: 'HTML' }).catch(() => { });
                }
                return;
            }
            // ---------- Попутка: пасажир підтверджує запит від водія (реверс) ----------
            if (data.startsWith('vibermatch_confirm_passenger_')) {
                const requestId = parseInt(data.replace('vibermatch_confirm_passenger_', ''), 10);
                if (isNaN(requestId)) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка' });
                    return;
                }
                const request = await tgPrisma.rideShareRequest.findUnique({
                    where: { id: requestId },
                    include: { passengerListing: true, driverListing: true },
                });
                if (!request) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Запит не знайдено' });
                    return;
                }
                if (request.status !== 'pending') {
                    await bot?.answerCallbackQuery(query.id, { text: request.status === 'confirmed' ? '✅ Вже підтверджено' : 'Запит не активний' });
                    return;
                }
                if (new Date() > request.expiresAt) {
                    await tgPrisma.rideShareRequest.update({ where: { id: requestId }, data: { status: 'expired' } });
                    await bot?.answerCallbackQuery(query.id, { text: '⏱ Час на підтвердження минув' });
                    return;
                }
                const { passengerListing, driverListing } = request;
                await (0, exports.findOrCreatePersonByPhone)(passengerListing.phone, { fullName: passengerListing.senderName ?? undefined });
                const passengerPerson = await (0, exports.getPersonByTelegram)(userId, chatId);
                const isPassenger = !!passengerPerson && (0, exports.normalizePhone)(passengerPerson.phoneNormalized) === (0, exports.normalizePhone)(passengerListing.phone);
                if (!isPassenger) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Це підтвердження лише для пасажира цього запиту' });
                    return;
                }
                const booking = await tgPrisma.booking.create({
                    data: {
                        route: driverListing.route,
                        date: driverListing.date,
                        departureTime: driverListing.departureTime ?? '—',
                        seats: 1,
                        name: passengerListing.senderName ?? passengerPerson.fullName?.trim() ?? 'Пасажир',
                        phone: passengerListing.phone,
                        personId: passengerPerson.id,
                        telegramChatId: passengerPerson.telegramChatId,
                        telegramUserId: passengerPerson.telegramUserId,
                        source: 'viber_match',
                        viberListingId: driverListing.id,
                        fromPointId: driverListing.fromPointId,
                        toPointId: driverListing.toPointId,
                    },
                });
                await tgPrisma.rideShareRequest.update({ where: { id: requestId }, data: { status: 'confirmed' } });
                const driverChatId = await (0, exports.getChatIdByPhone)(driverListing.phone);
                if (driverChatId) {
                    await bot?.sendMessage(driverChatId, `✅ <b>Пасажир підтвердив вашу пропозицію!</b>\n\n` +
                        `🎫 №${booking.id} · 🚗 Попутка\n` +
                        `🛣 ${getRouteName(driverListing.route)}\n` +
                        `📅 ${formatDate(driverListing.date)}\n` +
                        (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
                        `👤 Пасажир: ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}\n` +
                        `📞 ${formatPhoneTelLink(booking.phone)}\n\n` +
                        `Поїздка з'явиться у /mybookings.`, { parse_mode: 'HTML' }).catch(() => { });
                }
                await bot?.answerCallbackQuery(query.id, { text: 'Поїздку підтверджено! Водій отримав сповіщення.' });
                await bot?.sendMessage(chatId, '✅ Ви підтвердили поїздку. Водій отримав сповіщення.', { parse_mode: 'HTML' }).catch(() => { });
                if (adminChatId) {
                    await bot?.sendMessage(adminChatId, `🚗 <b>Попутка підтверджена (реверс)</b>\n\n` +
                        `Бронювання #${booking.id} (viber_match)\n` +
                        `Пасажир: ${booking.name}, ${formatPhoneTelLink(booking.phone)}\n` +
                        `Водій: ${driverListing.senderName ?? '—'}, ${formatPhoneTelLink(driverListing.phone)}\n` +
                        `${getRouteName(driverListing.route)} · ${formatDate(driverListing.date)}`, { parse_mode: 'HTML' }).catch(() => { });
                }
                return;
            }
            // Відміна оголошення попутки (водій) — підтвердження
            if (data.startsWith('cancel_driver_')) {
                const listingId = data.replace('cancel_driver_', '');
                const listing = await tgPrisma.viberListing.findFirst({
                    where: { id: Number(listingId), listingType: 'driver', isActive: true }
                });
                if (!listing) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Оголошення не знайдено або вже скасовано' });
                    return;
                }
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                const personPhone = person ? (0, exports.normalizePhone)(person.phoneNormalized ?? '') : '';
                const listingPhoneNorm = (0, exports.normalizePhone)(listing.phone);
                const isMine = person
                    ? (listing.personId === person.id || listingPhoneNorm === personPhone)
                    : (await (0, exports.getPhoneByTelegramUser)(userId, chatId).then((p) => (p ? (0, exports.normalizePhone)(p) : '')) === listingPhoneNorm);
                if (!isMine) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Це не ваше оголошення' });
                    return;
                }
                const confirmKeyboard = {
                    inline_keyboard: [
                        [
                            { text: '✅ Так, відмінити оголошення', callback_data: `confirm_cancel_driver_${listingId}` },
                            { text: '❌ Ні, залишити', callback_data: 'cancel_abort' }
                        ]
                    ]
                };
                await bot?.editMessageText('⚠️ <b>Відміна оголошення (водій)</b>\n\n' +
                    `🚗 #${listing.id}: ${getRouteName(listing.route)} — ${formatDate(listing.date)} о ${listing.departureTime ?? '—'}\n\n` +
                    'Ви впевнені, що хочете відмінити це оголошення? Воно зникне зі списку попуток.', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: confirmKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            // Відміна оголошення попутки (пасажир) — підтвердження
            if (data.startsWith('cancel_passenger_')) {
                const listingId = data.replace('cancel_passenger_', '');
                const listing = await tgPrisma.viberListing.findFirst({
                    where: { id: Number(listingId), listingType: 'passenger', isActive: true }
                });
                if (!listing) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Заявку не знайдено або вже скасовано' });
                    return;
                }
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                const personPhone = person ? (0, exports.normalizePhone)(person.phoneNormalized ?? '') : '';
                const listingPhoneNorm = (0, exports.normalizePhone)(listing.phone);
                const isMine = person
                    ? (listing.personId === person.id || listingPhoneNorm === personPhone)
                    : (await (0, exports.getPhoneByTelegramUser)(userId, chatId).then((p) => (p ? (0, exports.normalizePhone)(p) : '')) === listingPhoneNorm);
                if (!isMine) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Це не ваша заявка' });
                    return;
                }
                const confirmKeyboard = {
                    inline_keyboard: [
                        [
                            { text: '✅ Так, відмінити заявку', callback_data: `confirm_cancel_passenger_${listingId}` },
                            { text: '❌ Ні, залишити', callback_data: 'cancel_abort' }
                        ]
                    ]
                };
                await bot?.editMessageText('⚠️ <b>Відміна заявки (пасажир)</b>\n\n' +
                    `👤 #${listing.id}: ${getRouteName(listing.route)} — ${formatDate(listing.date)} о ${listing.departureTime ?? '—'}\n\n` +
                    'Ви впевнені, що хочете відмінити цю заявку на поїздку?', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', reply_markup: confirmKeyboard });
                await bot?.answerCallbackQuery(query.id);
                return;
            }
            // Підтвердження відміни оголошення (водій)
            if (data.startsWith('confirm_cancel_driver_')) {
                const listingId = data.replace('confirm_cancel_driver_', '');
                const listing = await tgPrisma.viberListing.findFirst({
                    where: { id: Number(listingId), listingType: 'driver' }
                });
                if (!listing) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Оголошення не знайдено' });
                    return;
                }
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                const canCancel = person ? (listing.personId === person.id || (0, exports.normalizePhone)(listing.phone) === (0, exports.normalizePhone)(person.phoneNormalized ?? '')) : (await (0, exports.getPhoneByTelegramUser)(userId, chatId).then((p) => (p ? (0, exports.normalizePhone)(p) : '')) === (0, exports.normalizePhone)(listing.phone));
                if (!canCancel) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Це не ваше оголошення' });
                    return;
                }
                await tgPrisma.viberListing.update({ where: { id: Number(listingId) }, data: { isActive: false } });
                await bot?.editMessageText('✅ <b>Оголошення (водій) відмінено</b>\n\n' +
                    `🚗 #${listingId}: ${getRouteName(listing.route)} — ${formatDate(listing.date)}\n\n` +
                    '💡 /adddriverride — додати нову поїздку\n🚫 /cancel — скасувати бронювання або інші оголошення', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML' });
                await bot?.answerCallbackQuery(query.id, { text: '✅ Оголошення відмінено' });
                return;
            }
            // Підтвердження відміни заявки (пасажир)
            if (data.startsWith('confirm_cancel_passenger_')) {
                const listingId = data.replace('confirm_cancel_passenger_', '');
                const listing = await tgPrisma.viberListing.findFirst({
                    where: { id: Number(listingId), listingType: 'passenger' }
                });
                if (!listing) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Заявку не знайдено' });
                    return;
                }
                const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                const canCancel = person ? (listing.personId === person.id || (0, exports.normalizePhone)(listing.phone) === (0, exports.normalizePhone)(person.phoneNormalized ?? '')) : (await (0, exports.getPhoneByTelegramUser)(userId, chatId).then((p) => (p ? (0, exports.normalizePhone)(p) : '')) === (0, exports.normalizePhone)(listing.phone));
                if (!canCancel) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Це не ваша заявка' });
                    return;
                }
                await tgPrisma.viberListing.update({ where: { id: Number(listingId) }, data: { isActive: false } });
                await bot?.editMessageText('✅ <b>Заявку (пасажир) відмінено</b>\n\n' +
                    `👤 #${listingId}: ${getRouteName(listing.route)} — ${formatDate(listing.date)}\n\n` +
                    '💡 /addpassengerride — шукати поїздку\n🚫 /cancel — скасувати бронювання або інші оголошення', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML' });
                await bot?.answerCallbackQuery(query.id, { text: '✅ Заявку відмінено' });
                return;
            }
            // Скасування бронювання - показати підтвердження (тільки cancel_<число>)
            if (/^cancel_\d+$/.test(data)) {
                const bookingId = data.replace('cancel_', '');
                // Отримати інформацію про бронювання
                const booking = await tgPrisma.booking.findUnique({
                    where: { id: Number(bookingId) }
                });
                if (!booking) {
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Бронювання не знайдено' });
                    return;
                }
                const confirmKeyboard = {
                    inline_keyboard: [
                        [
                            { text: '✅ Так, скасувати', callback_data: `confirm_cancel_${bookingId}` },
                            { text: '❌ Ні, залишити', callback_data: 'cancel_abort' }
                        ]
                    ]
                };
                await bot?.editMessageText('⚠️ <b>Підтвердження скасування</b>\n\n' +
                    `🎫 <b>Бронювання #${booking.id}</b>\n` +
                    `📍 ${getRouteName(booking.route)}\n` +
                    `📅 ${formatDate(booking.date)} о ${booking.departureTime}\n` +
                    `🎫 Місць: ${booking.seats}\n` +
                    `👤 ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}\n\n` +
                    'Ви впевнені що хочете скасувати це бронювання?', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: confirmKeyboard
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // Підтвердження скасування
            if (data.startsWith('confirm_cancel_')) {
                const bookingId = data.replace('confirm_cancel_', '');
                try {
                    const booking = await tgPrisma.booking.findUnique({
                        where: { id: Number(bookingId) },
                        include: { viberListing: true }
                    });
                    if (!booking) {
                        throw new Error('Бронювання не знайдено');
                    }
                    if (booking.telegramUserId !== userId) {
                        throw new Error('Це не ваше бронювання');
                    }
                    const bookingData = {
                        id: booking.id,
                        route: booking.route,
                        date: booking.date
                    };
                    const isRideShare = booking.source === 'viber_match';
                    const driverListing = booking.viberListing;
                    await tgPrisma.booking.delete({
                        where: { id: Number(bookingId) }
                    });
                    console.log(`✅ Користувач ${userId} скасував бронювання #${bookingId}`);
                    // Сповістити водія про скасування попутки
                    if (isRideShare && driverListing) {
                        const driverChatId = await (0, exports.getChatIdByPhone)(driverListing.phone);
                        if (driverChatId) {
                            await bot?.sendMessage(driverChatId, `🚫 <b>Пасажир скасував бронювання попутки</b>\n\n` +
                                `🎫 №${bookingData.id}\n` +
                                `👤 Пасажир: ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}\n` +
                                `📞 ${formatPhoneTelLink(booking.phone)}\n` +
                                `🛣 ${getRouteName(bookingData.route)}\n` +
                                `📅 ${formatDate(bookingData.date)}\n\n` +
                                `Місце знову вільне — можете запропонувати його іншим.`, { parse_mode: 'HTML' }).catch((err) => console.error('Notify driver about cancel:', (0, telegram_log_1.describeBotError)(err)));
                        }
                    }
                    await bot?.editMessageText('✅ <b>Бронювання успішно скасовано!</b>\n\n' +
                        `🎫 Номер: #${bookingData.id}\n` +
                        `📍 ${getRouteName(bookingData.route)}\n` +
                        `📅 ${formatDate(bookingData.date)}\n\n` +
                        '💡 Ви можете:\n' +
                        '🎫 /book - Створити нове бронювання\n' +
                        '🌐 /allrides - Переглянути всі активні попутки\n' +
                        '📋 /mybookings - Переглянути інші бронювання', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML'
                    });
                    await bot?.answerCallbackQuery(query.id, { text: '✅ Бронювання скасовано' });
                }
                catch (error) {
                    console.error('❌ Помилка скасування:', (0, telegram_log_1.describeBotError)(error));
                    await bot?.editMessageText('❌ <b>Помилка при скасуванні бронювання</b>\n\n' +
                        `Деталі: ${error.message || 'Невідома помилка'}\n\n` +
                        'Спробуйте команду /mybookings щоб переглянути актуальний список.', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML'
                    });
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка' });
                }
            }
            // Відміна скасування
            if (data === 'cancel_abort') {
                await bot?.editMessageText('✅ <b>Скасування відмінено</b>\n\n' +
                    'Ваше бронювання збережено.\n\n' +
                    '📋 /mybookings - Переглянути всі бронювання\n' +
                    '🌐 /allrides - Переглянути всі активні попутки', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML'
                });
                await bot?.answerCallbackQuery(query.id, { text: '✅ Залишено' });
            }
            // Вибір типу поїздки (маршрутка / електричка)
            if (data === 'book_type_marshrutka') {
                const points = await loadMarshrutkaOdPoints();
                if (points.length < 2) {
                    await bot?.editMessageText('❌ Немає доступних міст для бронювання маршрутки.\n\nАдмін має увімкнути «У звідки/куди» для міст.', { chat_id: chatId, message_id: messageId, parse_mode: 'HTML' });
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚌 Маршрутка\n\n1️⃣ Оберіть звідки:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: buildBookOdFromKeyboard(points),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data === 'book_type_elektrichka') {
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚆 Електричка\n\n1️⃣ Оберіть напрямок:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: await buildBookDirectionKeyboard('el_dir', '🚆'),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data === 'book_type_back') {
                await bot?.editMessageText('🎫 <b>Нове бронювання</b>\n\nОберіть тип поїздки:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: buildBookTypeKeyboard(),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // Маршрутка OD: звідки
            if (data.startsWith('book_m_from_')) {
                const fromCode = data.replace('book_m_from_', '');
                const points = await loadMarshrutkaOdPoints();
                const from = points.find((p) => p.code === fromCode);
                if (!from) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідоме місто' });
                    return;
                }
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚌 Маршрутка\n\n' +
                    `✅ Звідки: ${from.nameUk}\n\n2️⃣ Оберіть куди:`, {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: buildBookOdToKeyboard(points, fromCode),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // Маршрутка OD: куди → дати
            if (data.startsWith('book_m_to_')) {
                const rest = data.replace('book_m_to_', '');
                const sep = rest.indexOf('_');
                const fromCode = sep >= 0 ? rest.slice(0, sep) : '';
                const toCode = sep >= 0 ? rest.slice(sep + 1) : '';
                const points = await loadMarshrutkaOdPoints();
                const from = points.find((p) => p.code === fromCode);
                const to = points.find((p) => p.code === toCode);
                if (!from || !to) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідома пара міст' });
                    return;
                }
                const dates = [];
                for (let i = 0; i < 7; i++) {
                    const date = new Date();
                    date.setDate(date.getDate() + i);
                    const dateStr = date.toISOString().split('T')[0];
                    const label = i === 0 ? ' (сьогодні)' : i === 1 ? ' (завтра)' : '';
                    dates.push({
                        text: formatDate(date) + label,
                        callback_data: `book_m_date_${fromCode}_${toCode}_${dateStr.replace(/-/g, '_')}`,
                    });
                }
                const dateKeyboard = {
                    inline_keyboard: dates.map((d) => [d]).concat([
                        [
                            { text: '⬅️ Назад', callback_data: `book_m_from_${fromCode}` },
                            { text: '❌ Скасувати', callback_data: 'book_cancel' },
                        ],
                    ]),
                };
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚌 Маршрутка\n\n' +
                    `✅ Напрямок: ${odPairLabel(from.nameUk, to.nameUk)}\n\n` +
                    '3️⃣ Оберіть дату:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: dateKeyboard,
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // Маршрутка OD: дата → часи (рейси, де OD на itinerary)
            if (data.startsWith('book_m_date_')) {
                const parts = data.replace('book_m_date_', '').split('_');
                // … from to YYYY MM DD
                if (parts.length < 5) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Некоректні дані' });
                    return;
                }
                const selectedDate = parts.slice(-3).join('-');
                const fromCode = parts[0];
                const toCode = parts.slice(1, -3).join('_'); // rare multi-segment codes
                const points = await loadMarshrutkaOdPoints();
                const from = points.find((p) => p.code === fromCode);
                const to = points.find((p) => p.code === toCode);
                if (!from || !to) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Невідома пара міст' });
                    return;
                }
                const allSchedules = await tgPrisma.schedule.findMany({
                    where: { NOT: { vehicleType: 'elektrichka' } },
                    include: {
                        tripRoute: { include: { stops: { orderBy: { position: 'asc' } } } },
                    },
                    orderBy: { departureTime: 'asc' },
                });
                const schedules = allSchedules.filter((s) => (0, schedule_trip_1.isScheduleActiveOnDate)(s.activeWeekdays, selectedDate, s.runDates) &&
                    (0, schedule_trip_1.scheduleMatchesOdAlongStops)(s.tripRoute?.stops, from.id, to.id));
                if (schedules.length === 0) {
                    await bot?.editMessageText('❌ <b>Немає доступних рейсів</b> за розкладом для цього напрямку.\n\n' +
                        `Напрямок: ${odPairLabel(from.nameUk, to.nameUk)}\n` +
                        `Дата: ${formatDate(new Date(selectedDate))}\n\n` +
                        '🎫 /book - Почати заново', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML',
                        reply_markup: {
                            inline_keyboard: [
                                [
                                    {
                                        text: '👤 Попутка?',
                                        callback_data: `book_m_poputky_${fromCode}_${toCode}_${selectedDate.replace(/-/g, '_')}`,
                                    },
                                ],
                                [
                                    { text: '⬅️ Назад', callback_data: `book_m_to_${fromCode}_${toCode}` },
                                    { text: '❌ Скасувати', callback_data: 'book_cancel' },
                                ],
                            ],
                        },
                    });
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const timeButtons = await Promise.all(schedules.map(async (schedule) => {
                    const startOfDay = new Date(selectedDate);
                    startOfDay.setHours(0, 0, 0, 0);
                    const endOfDay = new Date(selectedDate);
                    endOfDay.setHours(23, 59, 59, 999);
                    const existingBookings = await tgPrisma.booking.findMany({
                        where: {
                            OR: [
                                { scheduleId: schedule.id },
                                {
                                    scheduleId: null,
                                    route: schedule.route,
                                    departureTime: schedule.departureTime,
                                },
                            ],
                            date: { gte: startOfDay, lte: endOfDay },
                        },
                    });
                    const bookedSeats = existingBookings.reduce((sum, b) => sum + b.seats, 0);
                    const availableSeats = schedule.maxSeats - bookedSeats;
                    const isAvailable = availableSeats > 0;
                    const emoji = isAvailable ? '✅' : '❌';
                    const boardTime = (0, schedule_trip_1.boardingTimeAtStop)(schedule.departureTime, schedule.tripRoute?.stops, from.id);
                    return {
                        text: `${emoji} ${boardTime} (${availableSeats}/${schedule.maxSeats})`,
                        callback_data: isAvailable
                            ? `book_sched_${schedule.id}_${selectedDate.replace(/-/g, '_')}`
                            : 'book_unavailable',
                    };
                }));
                const timeKeyboard = {
                    inline_keyboard: timeButtons.map((b) => [b]).concat([
                        [
                            { text: '⬅️ Назад', callback_data: `book_m_to_${fromCode}_${toCode}` },
                            { text: '❌ Скасувати', callback_data: 'book_cancel' },
                        ],
                    ]),
                };
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚌 Маршрутка\n\n' +
                    `✅ Напрямок: ${odPairLabel(from.nameUk, to.nameUk)}\n` +
                    `✅ Дата: ${formatDate(new Date(selectedDate))}\n\n` +
                    (schedules.some((sch) => (0, phone_booking_1.isPhoneOnlyBooking)(sch)) ? `${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n\n` : '') +
                    '4️⃣ Оберіть час посадки:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: timeKeyboard,
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data.startsWith('book_m_poputky_')) {
                const parsed = parseBookOdDateCallback(data, 'book_m_poputky_');
                if (!parsed || messageId == null) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Некоректні дані' });
                    return;
                }
                const ok = await startPassengerRideFromBookOd(chatId, userId, parsed.fromCode, parsed.toCode, parsed.dateYmd, messageId);
                if (!ok) {
                    await bot?.answerCallbackQuery(query.id, {
                        text: 'Ці міста ще не в попутках. Увімкніть «У попутках» в адмінці.',
                        show_alert: true,
                    });
                    return;
                }
                await bot?.answerCallbackQuery(query.id, { text: 'Перехід до попутки' });
            }
            // Legacy book_dir_* kept for old messages / deep links — redirect to OD flow
            if (data.startsWith('book_dir_')) {
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚌 Маршрутка\n\nОберіть звідки (оновлений потік):', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: buildBookOdFromKeyboard(await loadMarshrutkaOdPoints()),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // Legacy book_date_* for marshrutka — ignore / redirect
            if (data.startsWith('book_date_') && !data.startsWith('book_m_date_')) {
                await bot?.editMessageText('🎫 Цей крок застарів. Почніть бронювання знову: /book', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: buildBookTypeKeyboard(),
                });
                await bot?.answerCallbackQuery(query.id);
            }
            // ——— Електричка: напрямок → дата → час → посилання на покупку (без booking.create) ———
            if (data.startsWith('el_dir_')) {
                const direction = data.replace('el_dir_', '');
                const dates = [];
                for (let i = 0; i < 7; i++) {
                    const date = new Date();
                    date.setDate(date.getDate() + i);
                    const dateStr = date.toISOString().split('T')[0];
                    const label = i === 0 ? ' (сьогодні)' : i === 1 ? ' (завтра)' : '';
                    dates.push({
                        text: formatDate(date) + label,
                        callback_data: `el_date_${direction}_${dateStr.replace(/-/g, '_')}`,
                    });
                }
                const dateKeyboard = {
                    inline_keyboard: dates.map((d) => [d]).concat([[
                            { text: '⬅️ Назад', callback_data: 'book_type_elektrichka' },
                            { text: '❌ Скасувати', callback_data: 'book_cancel' },
                        ]]),
                };
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚆 Електричка\n\n' +
                    `✅ Напрямок: ${getRouteName(direction)}\n\n` +
                    '2️⃣ Оберіть дату:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: dateKeyboard,
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data.startsWith('el_date_')) {
                const parts = data.replace('el_date_', '').split('_');
                const selectedDate = parts.slice(-3).join('-');
                const direction = parts.slice(0, -3).join('-');
                const allSchedules = await tgPrisma.schedule.findMany({
                    where: {
                        route: { startsWith: direction },
                        vehicleType: 'elektrichka',
                    },
                    orderBy: { departureTime: 'asc' },
                });
                const schedules = allSchedules.filter((s) => (0, schedule_trip_1.isScheduleActiveOnDate)(s.activeWeekdays, selectedDate, s.runDates));
                if (schedules.length === 0) {
                    await bot?.editMessageText('❌ <b>Немає рейсів електрички</b> на цю дату.\n\n' +
                        'Спробуйте інший напрямок або дату.\n\n' +
                        '🎫 /book - Почати заново', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML',
                        reply_markup: {
                            inline_keyboard: [[
                                    { text: '⬅️ Назад', callback_data: `el_dir_${direction}` },
                                    { text: '❌ Скасувати', callback_data: 'book_cancel' },
                                ]],
                        },
                    });
                    await bot?.answerCallbackQuery(query.id);
                    return;
                }
                const dateForCallback = selectedDate.replace(/-/g, '_');
                const timeButtons = schedules.map((schedule) => {
                    const tripLabel = schedule.tripNumber ? ` №${schedule.tripNumber}` : '';
                    const routeLabel = schedule.route.includes('Irpin')
                        ? ' (Ірпінь)'
                        : schedule.route.includes('Bucha')
                            ? ' (Буча)'
                            : '';
                    return {
                        text: `🚆 ${schedule.departureTime}${tripLabel}${routeLabel}`,
                        callback_data: `el_time_${schedule.route}_${schedule.departureTime}_${dateForCallback}`,
                    };
                });
                await bot?.editMessageText('🎫 <b>Нове бронювання</b> · 🚆 Електричка\n\n' +
                    `✅ Напрямок: ${getRouteName(direction)}\n` +
                    `✅ Дата: ${formatDate(new Date(selectedDate))}\n\n` +
                    '3️⃣ Оберіть час відправлення:', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: {
                        inline_keyboard: timeButtons.map((b) => [b]).concat([[
                                { text: '⬅️ Назад', callback_data: `el_dir_${direction}` },
                                { text: '❌ Скасувати', callback_data: 'book_cancel' },
                            ]]),
                    },
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data.startsWith('el_time_')) {
                const parts = data.replace('el_time_', '').split('_');
                const selectedDate = parts.slice(-3).join('-');
                const time = parts[parts.length - 4];
                const route = parts.slice(0, -4).join('-');
                const schedule = await tgPrisma.schedule.findFirst({
                    where: {
                        route,
                        departureTime: time,
                        vehicleType: 'elektrichka',
                    },
                });
                if (!schedule) {
                    await bot?.answerCallbackQuery(query.id, {
                        text: '❌ Рейс не знайдено',
                        show_alert: true,
                    });
                    return;
                }
                if (!(0, schedule_trip_1.isScheduleActiveOnDate)(schedule.activeWeekdays, selectedDate, schedule.runDates)) {
                    await bot?.answerCallbackQuery(query.id, {
                        text: '❌ Рейс не курсує в цей день',
                        show_alert: true,
                    });
                    return;
                }
                const purchaseText = buildElektrichkaPurchaseMessage(schedule, {
                    dateLabel: formatDate(new Date(selectedDate)),
                    routeDisplayName: getRouteName(schedule.route),
                });
                const purchaseKeyboard = buildElektrichkaPurchaseKeyboard(schedule);
                // Додати «Назад» до списку часів
                const dateForCallback = selectedDate.replace(/-/g, '_');
                const direction = schedule.route.split('-').slice(0, 2).join('-') ||
                    (typeof route === 'string' ? route.split('-').slice(0, 2).join('-') : 'Kyiv-Malyn');
                purchaseKeyboard.inline_keyboard.push([
                    {
                        text: '⬅️ Назад',
                        callback_data: `el_date_${direction}_${dateForCallback}`,
                    },
                ]);
                await bot?.editMessageText(purchaseText, {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: purchaseKeyboard,
                });
                if (!schedule.ticketPurchaseUrl?.trim()) {
                    await bot?.answerCallbackQuery(query.id, {
                        text: '⚠️ Посилання на покупку ще не налаштоване',
                        show_alert: true,
                    });
                }
                else {
                    await bot?.answerCallbackQuery(query.id);
                }
            }
            // Legacy book_time_* — no dual-read; ask user to restart
            if (data.startsWith('book_time_') && data !== 'book_unavailable') {
                await bot?.answerCallbackQuery(query.id, {
                    text: 'Оновіть меню: /book',
                    show_alert: true,
                });
                return;
            }
            // Вибір часу за scheduleId — запитати кількість місць
            if (data.startsWith('book_sched_') &&
                !data.startsWith('book_sched_seats_') &&
                !data.startsWith('book_sched_confirm_')) {
                const parts = data.replace('book_sched_', '').split('_');
                // Format: scheduleId_YYYY_MM_DD
                if (parts.length < 4) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Некоректні дані' });
                    return;
                }
                const scheduleId = Number(parts[0]);
                const selectedDate = parts.slice(1).join('-');
                const dateForCallback = selectedDate.replace(/-/g, '_');
                const schedule = await tgPrisma.schedule.findUnique({
                    where: { id: scheduleId },
                    include: { tripRoute: { include: { startPoint: true, endPoint: true } } },
                });
                if (!schedule) {
                    await bot?.answerCallbackQuery(query.id, { text: 'Рейс не знайдено', show_alert: true });
                    return;
                }
                const routeLabel = schedule.tripRoute?.labelUk?.trim() || getRouteName(schedule.route);
                const seatsKeyboard = {
                    inline_keyboard: [
                        [{ text: '1 місце', callback_data: `book_sched_seats_${scheduleId}_${dateForCallback}_1` }],
                        [{ text: '2 місця', callback_data: `book_sched_seats_${scheduleId}_${dateForCallback}_2` }],
                        [{ text: '3 місця', callback_data: `book_sched_seats_${scheduleId}_${dateForCallback}_3` }],
                        [{ text: '4 місця', callback_data: `book_sched_seats_${scheduleId}_${dateForCallback}_4` }],
                        [{ text: '❌ Скасувати', callback_data: 'book_cancel' }],
                    ],
                };
                await bot?.editMessageText('🎫 <b>Нове бронювання</b>\n\n' +
                    `✅ Напрямок: ${routeLabel}\n` +
                    `✅ Дата: ${formatDate(new Date(selectedDate))}\n` +
                    `✅ Час: ${schedule.departureTime}\n\n` +
                    ((0, phone_booking_1.isPhoneOnlyBooking)(schedule) ? `${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n\n` : '') +
                    '4️⃣ Скільки місць забронювати?', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: seatsKeyboard,
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data.startsWith('book_sched_seats_')) {
                const parts = data.replace('book_sched_seats_', '').split('_');
                // scheduleId_YYYY_MM_DD_seats
                const seats = parts[parts.length - 1];
                const selectedDate = parts.slice(1, -1).join('-');
                const scheduleId = Number(parts[0]);
                const dateForCallback = selectedDate.replace(/-/g, '_');
                const schedule = await tgPrisma.schedule.findUnique({
                    where: { id: scheduleId },
                    include: { tripRoute: true },
                });
                const routeLabel = schedule?.tripRoute?.labelUk?.trim() || (schedule ? getRouteName(schedule.route) : '—');
                const confirmKeyboard = {
                    inline_keyboard: [
                        [
                            {
                                text: '✅ Підтвердити бронювання',
                                callback_data: `book_sched_confirm_${scheduleId}_${dateForCallback}_${seats}`,
                            },
                        ],
                        [{ text: '❌ Скасувати', callback_data: 'book_cancel' }],
                    ],
                };
                await bot?.editMessageText('🎫 <b>Підтвердження бронювання</b>\n\n' +
                    `📍 <b>Маршрут:</b> ${routeLabel}\n` +
                    `📅 <b>Дата:</b> ${formatDate(new Date(selectedDate))}\n` +
                    `🕐 <b>Час:</b> ${schedule?.departureTime ?? '—'}\n` +
                    `🎫 <b>Місць:</b> ${seats}\n\n` +
                    (schedule && (0, phone_booking_1.isPhoneOnlyBooking)(schedule)
                        ? `${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n` +
                            'Заявку ми збережемо, але місце вона не гарантує — забронюйте його дзвінком.\n\n'
                        : '') +
                    '⚠️ Підтверджуєте бронювання?', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    reply_markup: confirmKeyboard,
                });
                await bot?.answerCallbackQuery(query.id);
            }
            if (data.startsWith('book_sched_confirm_')) {
                const parts = data.replace('book_sched_confirm_', '').split('_');
                const seats = Number(parts[parts.length - 1]);
                const selectedDate = parts.slice(1, -1).join('-');
                const scheduleId = Number(parts[0]);
                try {
                    const userBooking = await tgPrisma.booking.findFirst({
                        where: { telegramUserId: userId },
                    });
                    const person = await (0, exports.getPersonByTelegram)(userId, chatId);
                    const userName = userBooking?.name ?? person?.fullName?.trim() ?? 'Клієнт';
                    const userPhone = userBooking?.phone ?? person?.phoneNormalized;
                    const userPersonId = userBooking?.personId ?? person?.id;
                    if (!userPhone) {
                        throw new Error('Користувач не знайдений. Напишіть /start і надішліть номер телефону.');
                    }
                    const startOfDay = new Date(selectedDate);
                    startOfDay.setHours(0, 0, 0, 0);
                    const endOfDay = new Date(selectedDate);
                    endOfDay.setHours(23, 59, 59, 999);
                    const schedule = await tgPrisma.schedule.findUnique({
                        where: { id: scheduleId },
                        include: { tripRoute: true },
                    });
                    if (!schedule) {
                        throw new Error('Графік не знайдено');
                    }
                    if (schedule.vehicleType === 'elektrichka') {
                        throw new Error('Квитки на електричку купуються в застосунку перевізника');
                    }
                    if (!(0, schedule_trip_1.isScheduleActiveOnDate)(schedule.activeWeekdays, selectedDate, schedule.runDates)) {
                        throw new Error('Рейс не курсує в цей день');
                    }
                    const existingBookings = await tgPrisma.booking.findMany({
                        where: {
                            OR: [
                                { scheduleId: schedule.id },
                                {
                                    scheduleId: null,
                                    route: schedule.route,
                                    departureTime: schedule.departureTime,
                                },
                            ],
                            date: {
                                gte: startOfDay,
                                lte: endOfDay,
                            },
                        },
                    });
                    const bookedSeats = existingBookings.reduce((sum, b) => sum + b.seats, 0);
                    const availableSeats = schedule.maxSeats - bookedSeats;
                    if (availableSeats < seats) {
                        throw new Error(`Недостатньо місць. Доступно: ${availableSeats}, запитано: ${seats}`);
                    }
                    const booking = await tgPrisma.booking.create({
                        data: {
                            route: schedule.route,
                            date: new Date(selectedDate),
                            departureTime: schedule.departureTime,
                            seats,
                            name: userName,
                            phone: userPhone,
                            telegramChatId: chatId,
                            telegramUserId: userId,
                            personId: userPersonId ?? undefined,
                            scheduleId: schedule.id,
                            tripRouteId: schedule.tripRouteId,
                            source: 'schedule',
                        },
                    });
                    console.log(`✅ Створено бронювання #${booking.id} користувачем ${userId} через бот`);
                    const routeLabel = schedule.tripRoute?.labelUk?.trim() || getRouteName(booking.route);
                    const phoneOnly = (0, phone_booking_1.isPhoneOnlyBooking)(schedule);
                    const supportPhoneLine = schedule.supportPhone
                        ? `\n⚠️ Краще уточнити бронювання за телефоном: ${schedule.supportPhone}\n\n`
                        : '\n\n';
                    await bot?.editMessageText('📋 <b>Заявку прийнято</b> (працюємо в технічному режимі)\n\n' +
                        (phoneOnly ? `${(0, phone_booking_1.phoneOnlyNoticeHtml)()}\n\n` : '') +
                        `🎫 <b>Номер:</b> #${booking.id}\n` +
                        `📍 <b>Маршрут:</b> ${routeLabel}\n` +
                        `📅 <b>Дата:</b> ${formatDate(booking.date)}\n` +
                        `🕐 <b>Час:</b> ${booking.departureTime}\n` +
                        `🎫 <b>Місць:</b> ${booking.seats}\n` +
                        `👤 <b>Пасажир:</b> ${(0, person_name_1.displayName)(booking.name, 'Пасажир')}` +
                        supportPhoneLine +
                        '💡 Корисні команди:\n' +
                        '📋 /mybookings - Переглянути всі бронювання\n' +
                        '🌐 /allrides - Переглянути всі активні попутки\n' +
                        '🚫 /cancel - Скасувати бронювання або оголошення попуток\n' +
                        '🎫 /book - Створити ще одне бронювання', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML',
                    });
                    await bot?.answerCallbackQuery(query.id, {
                        text: phoneOnly
                            ? (0, phone_booking_1.phoneOnlyToast)()
                            : schedule.supportPhone
                                ? 'Заявку прийнято. Краще уточнити за тел. ' + schedule.supportPhone
                                : '✅ Заявку прийнято!',
                    });
                    await (0, exports.sendBookingNotificationToAdmin)(booking).catch((err) => console.error('Telegram notify admin:', (0, telegram_log_1.describeBotError)(err)));
                }
                catch (error) {
                    console.error('❌ Помилка створення бронювання:', (0, telegram_log_1.describeBotError)(error));
                    await bot?.editMessageText('❌ <b>Помилка при створенні бронювання</b>\n\n' +
                        `Деталі: ${error.message || 'Невідома помилка'}\n\n` +
                        'Спробуйте:\n' +
                        '🎫 /book - Почати заново\n' +
                        '🌐 https://malin.kiev.ua - Забронювати на сайті', {
                        chat_id: chatId,
                        message_id: messageId,
                        parse_mode: 'HTML',
                    });
                    await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка' });
                }
            }
            // Legacy book_seats_ / book_confirm_ (route string SoT) — restart
            if (data.startsWith('book_seats_') && !data.startsWith('book_sched_seats_')) {
                await bot?.answerCallbackQuery(query.id, {
                    text: 'Оновіть меню: /book',
                    show_alert: true,
                });
                return;
            }
            if (data.startsWith('book_confirm_') && !data.startsWith('book_sched_confirm_')) {
                await bot?.answerCallbackQuery(query.id, {
                    text: 'Оновіть меню: /book',
                    show_alert: true,
                });
                return;
            }
            // Скасування процесу бронювання
            if (data === 'book_cancel') {
                await bot?.editMessageText('❌ <b>Бронювання скасовано</b>\n\n' +
                    'Ви можете:\n' +
                    '🎫 /book - Почати заново\n' +
                    '🌐 /allrides - Переглянути всі активні попутки\n' +
                    '📋 /mybookings - Переглянути існуючі бронювання\n' +
                    '🌐 https://malin.kiev.ua - Забронювати на сайті', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML'
                });
                await bot?.answerCallbackQuery(query.id, { text: '❌ Скасовано' });
            }
            // Недоступний час
            if (data === 'book_unavailable') {
                await bot?.answerCallbackQuery(query.id, {
                    text: '❌ На цей час немає вільних місць',
                    show_alert: true
                });
            }
        }
        catch (error) {
            console.error('❌ Помилка обробки callback:', (0, telegram_log_1.describeBotError)(error));
            await bot?.answerCallbackQuery(query.id, { text: '❌ Помилка' });
        }
    });
    console.log('✅ Bot commands налаштовано');
}
// Ініціалізація бота (якщо токен є); productionTelegramBot — базовий інстанс для resetTelegramBotForTests()
const productionTelegramBot = token ? new node_telegram_bot_api_1.default(token, { polling: true }) : null;
bot = productionTelegramBot;
if (token) {
    console.log('✅ Telegram Bot ініціалізовано з polling');
    setupBotCommands();
    startPendingReferralCodeCleanup();
}
else {
    console.log('⚠️ TELEGRAM_BOT_TOKEN не знайдено - Telegram notifications вимкнено');
}
/** Прибирання протермінованих ref-кодів: при старті і далі раз на добу */
function startPendingReferralCodeCleanup() {
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    const run = () => {
        (0, telegram_referral_1.cleanupExpiredPendingReferralCodes)(tgPrisma)
            .then((count) => {
            if (count > 0)
                console.log(`🧹 Видалено протермінованих ref-кодів: ${count}`);
        })
            .catch((e) => console.error('❌ cleanupExpiredPendingReferralCodes:', e));
    };
    run();
    setInterval(run, ONE_DAY_MS).unref();
}
/** Юніт-тести: підставити мок TelegramBot (sendMessage тощо). */
function setTelegramBotForTests(instance) {
    bot = instance;
}
function resetTelegramBotForTests() {
    bot = productionTelegramBot;
}
/**
 * Отримання chat_id по номеру телефону: спочатку Person, інакше Booking.
 */
const getChatIdByPhone = async (phone) => {
    try {
        const person = await (0, exports.getPersonByPhone)(phone);
        // Заборонений номер не адресується взагалі — і через Person, і через fallback на
        // Booking.telegramChatId (інакше заборона протікала б крізь старі бронювання).
        if (person?.phoneBlockedAt)
            return null;
        if (person?.telegramChatId && person.telegramChatId !== '0' && person.telegramChatId.trim() !== '') {
            return person.telegramChatId;
        }
        // Fallback на старі бронювання: лише рядки з таким «хвостом» номера, а не вся таблиця
        const tail = phoneTailForLookup(phone);
        if (!tail)
            return null;
        const bookings = await tgPrisma.booking.findMany({
            where: {
                telegramChatId: { not: null },
                telegramUserId: { not: null },
                phone: { contains: tail },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: { phone: true, telegramChatId: true },
        });
        const normalizedPhone = (0, exports.normalizePhone)(phone);
        const matching = bookings.find((b) => (0, exports.normalizePhone)(b.phone) === normalizedPhone);
        return matching?.telegramChatId ?? null;
    }
    catch (error) {
        console.error('❌ Помилка отримання chat_id:', error);
        return null;
    }
};
exports.getChatIdByPhone = getChatIdByPhone;
/**
 * Chat_id водія для кнопки «Забронювати» в /allrides: по телефону, а якщо не знайдено — по personId оголошення.
 */
async function getChatIdForDriverListing(listing) {
    const byPhone = await (0, exports.getChatIdByPhone)(listing.phone);
    if (byPhone)
        return byPhone;
    if (listing.personId) {
        const person = await tgPrisma.person.findUnique({
            where: { id: listing.personId },
            select: { telegramChatId: true },
        });
        if (person?.telegramChatId && person.telegramChatId !== '0' && person.telegramChatId.trim() !== '') {
            return person.telegramChatId;
        }
    }
    return null;
}
/**
 * Виконати запит на попутку до водія (Viber-оголошення). Викликається з callback book_viber_ та з /start?start=book_viber_ID.
 */
async function executeBookViberRideShare(chatId, userId, driverListingId, passengerDisplayName) {
    const driverListing = await tgPrisma.viberListing.findUnique({ where: { id: driverListingId } });
    if (!driverListing || driverListing.listingType !== 'driver' || !driverListing.isActive) {
        return { ok: false, error: '❌ Оголошення водія не знайдено' };
    }
    const person = await (0, exports.getPersonByTelegram)(userId, chatId);
    if (!person?.phoneNormalized) {
        return { ok: false, error: 'Спочатку надішліть номер телефону: /start' };
    }
    const { listing: passengerListing } = await createOrMergeViberListing({
        rawMessage: `[Бот] ${driverListing.route} ${driverListing.date.toISOString().slice(0, 10)} ${driverListing.departureTime ?? ''}`,
        senderName: person.fullName?.trim() ?? passengerDisplayName ?? 'Пасажир',
        listingType: 'passenger',
        route: driverListing.route,
        date: driverListing.date,
        departureTime: driverListing.departureTime,
        seats: null,
        phone: person.phoneNormalized,
        notes: null,
        isActive: true,
        personId: person.id,
    });
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const request = await tgPrisma.rideShareRequest.create({
        data: { passengerListingId: passengerListing.id, driverListingId: driverListing.id, status: 'pending', expiresAt },
    });
    const driverChatId = await getChatIdForDriverListing(driverListing);
    const passengerName = (0, person_name_1.displayName)(passengerListing.senderName, 'Пасажир');
    if (driverChatId) {
        const confirmKeyboard = {
            inline_keyboard: [[{ text: '✅ Підтвердити бронювання (1 год)', callback_data: `vibermatch_confirm_${request.id}` }]],
        };
        await bot?.sendMessage(driverChatId, `🎫 <b>Запит на попутку</b>\n\n` +
            `👤 ${passengerName} хоче поїхати з вами.\n\n` +
            `🛣 ${getRouteName(driverListing.route)}\n` +
            `📅 ${formatDate(driverListing.date)}\n` +
            (driverListing.departureTime ? `🕐 ${driverListing.departureTime}\n` : '') +
            `📞 ${formatPhoneTelLink(passengerListing.phone)}` +
            `\n\n_У вас є 1 година на підтвердження._`, { parse_mode: 'HTML', reply_markup: confirmKeyboard }).catch(() => { });
    }
    return { ok: true };
}
/**
 * Отримати ім'я з профілю Telegram по chat_id (бот має доступ до чату).
 * Для приватного чату повертає first_name + last_name.
 */
async function getTelegramNameByChatId(chatId) {
    if (!bot || !chatId?.trim())
        return null;
    try {
        const chat = await bot.getChat(chatId);
        if (!chat)
            return null;
        const first = chat.first_name ?? '';
        const last = chat.last_name ?? '';
        const name = `${first} ${last}`.trim();
        return name || null;
    }
    catch {
        return null;
    }
}
/** Перевірка на наявність кирилиці в рядку */
function hasCyrillic(str) {
    return /[\u0400-\u04FF]/.test(str || '');
}
/**
 * Зібрати імена: спочатку з бота (по chatId), потім по номеру (ваш акаунт, send_message.py --resolve).
 */
async function getResolvedNameForPerson(phone, chatId) {
    const trimChatId = chatId && chatId !== '0' ? chatId.trim() : null;
    let nameFromBot = null;
    let nameFromUser = null;
    let nameFromOpendatabot = null;
    if (trimChatId) {
        const fromBot = await getTelegramNameByChatId(trimChatId);
        if (fromBot?.trim())
            nameFromBot = fromBot.trim();
    }
    if (phone?.trim()) {
        const normalizedPhone = phone.trim();
        const fromUser = await resolveNameByPhoneFromTelegram(normalizedPhone);
        if (fromUser?.trim())
            nameFromUser = fromUser.trim();
        const fromOpendatabot = await resolveNameByPhoneFromOpendatabot(normalizedPhone);
        if (fromOpendatabot?.trim())
            nameFromOpendatabot = fromOpendatabot.trim();
    }
    return { nameFromBot, nameFromUser, nameFromOpendatabot };
}
/**
 * Вибрати найкраще ім'я: якщо у нас взагалі не було — заповнити будь-яким першим; далі серед усіх варіантів вибрати найдовше кириличне.
 */
function pickBestNameFromCandidates(currentFullName, nameFromBot, nameFromUser, nameFromOpendatabot) {
    const cur = (currentFullName ?? '').trim() || null;
    const fromBot = (nameFromBot ?? '').trim() || null;
    const fromUser = (nameFromUser ?? '').trim() || null;
    const fromOpendatabot = (nameFromOpendatabot ?? '').trim() || null;
    const candidates = [];
    if (cur)
        candidates.push({ name: cur, source: null });
    if (fromBot)
        candidates.push({ name: fromBot, source: 'bot' });
    if (fromUser)
        candidates.push({ name: fromUser, source: 'user_account' });
    if (fromOpendatabot)
        candidates.push({ name: fromOpendatabot, source: 'opendatabot' });
    const unique = Array.from(new Map(candidates.map((c) => [c.name, c])).values());
    if (unique.length === 0)
        return { newName: cur, source: null };
    const cyrillic = unique.filter((c) => hasCyrillic(c.name));
    const byLength = (a, b) => b.name.length - a.name.length;
    if (cyrillic.length > 0) {
        cyrillic.sort(byLength);
        const best = cyrillic[0];
        return { newName: best.name, source: best.source };
    }
    // Якщо поточного не було — заповнити будь-яким отриманим, навіть не кириличним (кирилиці може взагалі не бути).
    if (!cur) {
        unique.sort(byLength);
        const best = unique[0];
        return { newName: best.name, source: best.source };
    }
    return { newName: cur, source: null };
}
exports.default = bot;
