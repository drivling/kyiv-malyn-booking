"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHECK_USERNAMES_BATCH = void 0;
exports.createAdminPersonsRouter = createAdminPersonsRouter;
const express_1 = __importDefault(require("express"));
const telegram_1 = require("../telegram");
const phone_lookup_1 = require("../phone-lookup");
const require_admin_1 = require("../middleware/require-admin");
const person_archive_1 = require("../person-archive");
const telegram_contact_1 = require("../telegram-contact");
/** Скільки людей перевіряє одне натискання «Знайти @username» (≈ 3–4 с на людину, слухач стоїть). */
exports.CHECK_USERNAMES_BATCH = 25;
function createAdminPersonsRouter(deps) {
    const { prisma } = deps;
    const r = express_1.default.Router();
    /** Детальний пошук «хто це» за телефоном: база, Telegram, Opendatabot (ФОП), phonecheck. */
    r.post('/admin/phone-lookup', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const body = (req.body || {});
            const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
            if (!rawPhone) {
                res.status(400).json({ error: 'Потрібен номер телефону' });
                return;
            }
            const report = await (0, phone_lookup_1.lookupPhoneReport)(prisma, rawPhone);
            res.json(report);
        }
        catch (e) {
            const message = e instanceof Error ? e.message : 'Не вдалося виконати пошук';
            console.error('❌ POST /admin/phone-lookup:', e);
            if (message.includes('Некоректний')) {
                res.status(400).json({ error: message });
                return;
            }
            res.status(500).json({ error: 'Не вдалося виконати пошук за телефоном' });
        }
    });
    r.post('/admin/person', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const { phone, fullName } = req.body;
            const rawPhone = typeof phone === 'string' ? phone.trim() : '';
            const rawName = typeof fullName === 'string' ? fullName.trim() : '';
            if (!rawPhone) {
                res.status(400).json({ error: 'Потрібен номер телефону' });
                return;
            }
            if (!rawName) {
                res.status(400).json({ error: 'Потрібне ім\'я' });
                return;
            }
            const person = await (0, telegram_1.findOrCreatePersonByPhone)(rawPhone, { fullName: rawName });
            res.json(person);
        }
        catch (e) {
            console.error('❌ POST /admin/person:', e);
            res.status(500).json({ error: 'Не вдалося створити контакт' });
        }
    });
    /** Список Person для управління даними. Query: ?search= — пошук по телефону або імені. */
    r.get('/admin/persons', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const search = req.query.search?.trim() || '';
            const where = search
                ? {
                    OR: [
                        { phoneNormalized: { contains: search.replace(/\D/g, '') } },
                        { fullName: { contains: search, mode: 'insensitive' } },
                    ],
                }
                : {};
            const persons = await prisma.person.findMany({
                where,
                orderBy: { id: 'asc' },
                include: {
                    _count: { select: { bookings: true, viberListings: true } },
                },
            });
            res.json(persons);
        }
        catch (e) {
            console.error('❌ GET /admin/persons:', e);
            res.status(500).json({ error: 'Не вдалося завантажити список персон' });
        }
    });
    /** Оновити імена персон: спочатку по боту, потім по номеру (ваш акаунт), потім через Opendatabot. Якщо імені не було — заповнити будь-яким; інакше вибрати найдовше кириличне серед усіх. onlyEmpty: true — лише персони без імені в базі. onlyLatin: true — лише персони з іменем, де немає кирилиці (латиниця). */
    r.post('/admin/persons/refresh-names', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const body = (req.body || {});
            const personIds = Array.isArray(body.personIds) ? body.personIds.filter((id) => Number.isInteger(id) && id > 0) : undefined;
            const onlyEmpty = body.onlyEmpty === true;
            const onlyLatin = body.onlyLatin === true;
            const emptyNameCondition = { OR: [{ fullName: null }, { fullName: '' }] };
            const where = onlyEmpty && personIds && personIds.length > 0
                ? { id: { in: personIds }, ...emptyNameCondition }
                : onlyEmpty
                    ? emptyNameCondition
                    : personIds && personIds.length > 0
                        ? { id: { in: personIds } }
                        : {};
            let persons = await prisma.person.findMany({
                where,
                orderBy: { id: 'asc' },
            });
            const totalPersons = persons.length;
            if (onlyEmpty) {
                persons = persons.filter((p) => !p.fullName || !p.fullName.trim());
            }
            let latinCandidates = 0;
            if (onlyLatin) {
                latinCandidates = persons.filter((p) => p.fullName && p.fullName.trim() && !(0, telegram_1.hasCyrillic)(p.fullName)).length;
                persons = persons.filter((p) => p.fullName && p.fullName.trim() && !(0, telegram_1.hasCyrillic)(p.fullName));
            }
            console.log(`[refresh-names] Старт: total=${totalPersons}, latinCandidates=${latinCandidates}, для_перевірки=${persons.length}` +
                `${onlyEmpty ? ' (onlyEmpty)' : ''}` +
                `${onlyLatin ? ' (onlyLatin)' : ''}`);
            const changes = [];
            let updated = 0;
            let skipped = 0;
            const errors = [];
            for (const p of persons) {
                try {
                    const { nameFromBot, nameFromUser, nameFromOpendatabot } = await (0, telegram_1.getResolvedNameForPerson)(p.phoneNormalized, p.telegramChatId);
                    const currentName = p.fullName?.trim() || null;
                    const { newName, source } = (0, telegram_1.pickBestNameFromCandidates)(currentName, nameFromBot, nameFromUser, nameFromOpendatabot);
                    console.log(`[refresh-names] #${p.id} ${p.phoneNormalized}: поточне="${currentName ?? ''}" | бот="${nameFromBot ?? ''}" | по_номеру="${nameFromUser ?? ''}" | opendatabot="${nameFromOpendatabot ?? ''}" → обрано="${newName ?? ''}" (${source ?? '—'})`);
                    if (newName !== currentName && newName) {
                        await prisma.person.update({
                            where: { id: p.id },
                            data: { fullName: newName },
                        });
                        await prisma.booking.updateMany({ where: { personId: p.id }, data: { name: newName } });
                        await prisma.viberListing.updateMany({ where: { personId: p.id }, data: { senderName: newName } });
                        updated++;
                        changes.push({ personId: p.id, phone: p.phoneNormalized, oldName: currentName, newName, source });
                        console.log(`[refresh-names] #${p.id} оновлено: "${currentName ?? ''}" → "${newName}" (${source})`);
                    }
                    else {
                        skipped++;
                    }
                }
                catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    errors.push(`#${p.id} ${p.phoneNormalized}: ${msg}`);
                    console.error(`[refresh-names] #${p.id} ${p.phoneNormalized} помилка:`, msg);
                }
            }
            console.log(`[refresh-names] Підсумок: total=${persons.length}, updated=${updated}, skipped=${skipped}, errors=${errors.length}`);
            // Імена з Telegram цього разу не шукались (обмеження) — скажемо, а не мовчки «пропущено»
            const flooded = (0, telegram_1.resolvePhoneFloodLeft)();
            res.json({
                total: persons.length,
                updated,
                skipped,
                errors: errors.length > 0 ? errors : undefined,
                changes,
                telegramBlocked: flooded ? (0, phone_lookup_1.telegramLookupErrorText)(flooded) : undefined,
            });
        }
        catch (e) {
            console.error('❌ POST /admin/persons/refresh-names:', e);
            res.status(500).json({ error: 'Не вдалося оновити імена' });
        }
    });
    /**
     * Перевірити номера: персони без telegramChatId і без @username — ResolvePhone з особистого акаунта,
     * знайдене пишемо в telegramUsername. Порціями по CHECK_USERNAMES_BATCH, від новіших до старіших:
     * поки йде порція, слухач обідів і Джура стоять (одна Telethon-сесія), тож прохід по всій базі за одне
     * натискання на години вимикав Джуру (08.12.2026). Наступну порцію дає `beforeId` з відповіді.
     */
    r.post('/admin/persons/check-usernames', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const rawBefore = req.body?.beforeId;
            const beforeId = typeof rawBefore === 'number' && Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : null;
            // Telegram обмежив пошук за номером: кожна відповідь була б «не знайдено», а курсор пішов би далі
            const flooded = (0, telegram_1.resolvePhoneFloodLeft)();
            if (flooded) {
                res.status(429).json({ error: (0, phone_lookup_1.telegramLookupErrorText)(flooded) });
                return;
            }
            const pending = {
                telegramChatId: null,
                OR: [{ telegramUsername: null }, { telegramUsername: '' }],
                // Технічні номери (лише @username, стерті акаунти) у Telegram не шукаємо.
                NOT: [{ phoneNormalized: { startsWith: '3800100' } }, { phoneNormalized: { startsWith: telegram_contact_1.ERASED_PHONE_PREFIX } }],
            };
            const persons = await prisma.person.findMany({
                where: beforeId ? { ...pending, id: { lt: beforeId } } : pending,
                orderBy: { id: 'desc' },
                take: exports.CHECK_USERNAMES_BATCH,
            });
            const lastId = persons.length > 0 ? persons[persons.length - 1].id : null;
            const remaining = lastId === null ? 0 : await prisma.person.count({ where: { ...pending, id: { lt: lastId } } });
            console.log(`[check-usernames] Старт: порція=${persons.length}${beforeId ? ` до #${beforeId}` : ''}, далі ще ${remaining}`);
            let updated = 0;
            const errors = [];
            for (const [i, p] of persons.entries()) {
                try {
                    // Пауза між запитами, щоб не перевищити rate limit ResolvePhone
                    if (i > 0)
                        await new Promise((r) => setTimeout(r, 1500));
                    const username = await (0, telegram_1.resolveUsernameByPhoneFromTelegram)(p.phoneNormalized);
                    const floodNow = (0, telegram_1.resolvePhoneFloodLeft)();
                    if (floodNow) {
                        // Курсор не рухаємо: знайдені вже випали з черги, решту порції перевіримо наступного разу
                        console.log(`[check-usernames] Зупинено на #${p.id}: ${floodNow}, оновлено ${updated}`);
                        res.status(429).json({ error: `${(0, phone_lookup_1.telegramLookupErrorText)(floodNow)} Цього разу оновлено @username: ${updated}.` });
                        return;
                    }
                    if (username?.trim()) {
                        await prisma.person.update({
                            where: { id: p.id },
                            data: { telegramUsername: username.trim() },
                        });
                        updated++;
                        console.log(`[check-usernames] #${p.id} ${p.phoneNormalized} → @${username}`);
                    }
                }
                catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    errors.push(`#${p.id} ${p.phoneNormalized}: ${msg}`);
                }
            }
            console.log(`[check-usernames] Підсумок: total=${persons.length}, updated=${updated}, далі ще ${remaining}`);
            res.json({
                total: persons.length,
                updated,
                remaining,
                nextBeforeId: remaining > 0 ? lastId : null,
                errors: errors.length > 0 ? errors : undefined,
            });
        }
        catch (e) {
            console.error('❌ POST /admin/persons/check-usernames:', e);
            res.status(500).json({ error: 'Не вдалося перевірити номера' });
        }
    });
    /** Одна персона за id. */
    r.get('/admin/persons/:id', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (Number.isNaN(id)) {
                res.status(400).json({ error: 'Невірний id' });
                return;
            }
            const person = await prisma.person.findUnique({
                where: { id },
                include: {
                    _count: { select: { bookings: true, viberListings: true } },
                },
            });
            if (!person) {
                res.status(404).json({ error: 'Персону не знайдено' });
                return;
            }
            res.json(person);
        }
        catch (e) {
            console.error('❌ GET /admin/persons/:id:', e);
            res.status(500).json({ error: 'Не вдалося завантажити персону' });
        }
    });
    /** Оновити персону. При зміні телефону або імені оновлюються пов’язані Booking (phone, name) та ViberListing (phone, senderName). */
    r.put('/admin/persons/:id', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (Number.isNaN(id)) {
                res.status(400).json({ error: 'Невірний id' });
                return;
            }
            const body = req.body;
            const person = await prisma.person.findUnique({ where: { id } });
            if (!person) {
                res.status(404).json({ error: 'Персону не знайдено' });
                return;
            }
            const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : (typeof body.phoneNormalized === 'string' ? body.phoneNormalized.trim() : '');
            const newPhoneNormalized = rawPhone ? (0, telegram_1.normalizePhone)(rawPhone) : person.phoneNormalized;
            const newFullName = body.fullName !== undefined ? (typeof body.fullName === 'string' ? body.fullName.trim() || null : null) : person.fullName;
            const newTelegramChatId = body.telegramChatId !== undefined ? (body.telegramChatId === '' ? null : body.telegramChatId) : person.telegramChatId;
            const newTelegramUserId = body.telegramUserId !== undefined ? (body.telegramUserId === '' ? null : body.telegramUserId) : person.telegramUserId;
            const newTelegramUsername = body.telegramUsername !== undefined ? (body.telegramUsername === '' ? null : body.telegramUsername) : person.telegramUsername;
            let newTelegramPromoSentAt = person.telegramPromoSentAt;
            if (body.telegramPromoSentAt !== undefined) {
                if (body.telegramPromoSentAt === null || body.telegramPromoSentAt === '') {
                    newTelegramPromoSentAt = null;
                }
                else {
                    const parsed = new Date(body.telegramPromoSentAt);
                    newTelegramPromoSentAt = Number.isNaN(parsed.getTime()) ? person.telegramPromoSentAt : parsed;
                }
            }
            let newTelegramReminderSentAt = person.telegramReminderSentAt;
            if (body.telegramReminderSentAt !== undefined) {
                if (body.telegramReminderSentAt === null || body.telegramReminderSentAt === '') {
                    newTelegramReminderSentAt = null;
                }
                else {
                    const parsed = new Date(body.telegramReminderSentAt);
                    newTelegramReminderSentAt = Number.isNaN(parsed.getTime()) ? person.telegramReminderSentAt : parsed;
                }
            }
            if (!newPhoneNormalized) {
                res.status(400).json({ error: 'Телефон не може бути порожнім' });
                return;
            }
            const wasBlocked = person.phoneBlockedAt != null;
            const willBeBlocked = body.phoneBlocked !== undefined ? body.phoneBlocked === true : wasBlocked;
            const blockTurnedOn = !wasBlocked && willBeBlocked;
            const blockTurnedOff = wasBlocked && !willBeBlocked;
            const newBlockReason = body.phoneBlockReason !== undefined
                ? (typeof body.phoneBlockReason === 'string' ? body.phoneBlockReason.trim() || null : null)
                : person.phoneBlockReason;
            const phoneChanged = newPhoneNormalized !== person.phoneNormalized;
            const nameChanged = newFullName !== person.fullName;
            const updated = await prisma.person.update({
                where: { id },
                data: {
                    phoneNormalized: newPhoneNormalized,
                    fullName: newFullName,
                    telegramChatId: newTelegramChatId,
                    telegramUserId: newTelegramUserId,
                    telegramUsername: newTelegramUsername,
                    telegramPromoSentAt: newTelegramPromoSentAt,
                    telegramReminderSentAt: newTelegramReminderSentAt,
                    ...(blockTurnedOn && {
                        phoneBlockedAt: new Date(),
                        phoneBlockReason: newBlockReason,
                        // Заблокованому не шлемо нічого і нікуди: адреси Telegram прибираємо.
                        smsOptOut: true,
                        telegramChatId: null,
                        telegramUserId: null,
                    }),
                    ...(blockTurnedOff && {
                        phoneBlockedAt: null,
                        phoneBlockReason: null,
                        blockedAttemptAt: null,
                        blockedAttemptCount: 0,
                    }),
                    ...(!blockTurnedOn && !blockTurnedOff && willBeBlocked && { phoneBlockReason: newBlockReason }),
                },
            });
            // Лише на переході false → true: ховаємо активні оголошення з сайту і закриваємо
            // висячі запити попутників. Повторне збереження картки нічого не перезапускає.
            if (blockTurnedOn) {
                const listings = await prisma.viberListing.findMany({ where: { personId: id }, select: { id: true } });
                const listingIds = listings.map((l) => l.id);
                const hidden = await prisma.viberListing.updateMany({
                    where: { personId: id, isActive: true },
                    data: { isActive: false },
                });
                if (listingIds.length > 0) {
                    await prisma.rideShareRequest.updateMany({
                        where: {
                            status: 'pending',
                            OR: [{ passengerListingId: { in: listingIds } }, { driverListingId: { in: listingIds } }],
                        },
                        data: { status: 'rejected' },
                    });
                }
                await prisma.booking.updateMany({
                    where: { personId: id },
                    data: { telegramChatId: null, telegramUserId: null },
                });
                console.log(`🚫 Заборонено номер персони #${id}: сховано оголошень ${hidden.count}`);
            }
            if (phoneChanged || nameChanged) {
                const bookingData = {};
                if (phoneChanged)
                    bookingData.phone = newPhoneNormalized;
                if (nameChanged)
                    bookingData.name = newFullName ?? '';
                const viberData = {};
                if (phoneChanged)
                    viberData.phone = newPhoneNormalized;
                if (nameChanged)
                    viberData.senderName = newFullName;
                const [bookingsUpdated, viberUpdated] = await Promise.all([
                    Object.keys(bookingData).length > 0
                        ? prisma.booking.updateMany({ where: { personId: id }, data: bookingData })
                        : Promise.resolve({ count: 0 }),
                    Object.keys(viberData).length > 0
                        ? prisma.viberListing.updateMany({ where: { personId: id }, data: viberData })
                        : Promise.resolve({ count: 0 }),
                ]);
                if (bookingsUpdated.count > 0 || viberUpdated.count > 0) {
                    console.log(`📝 Оновлено персону #${id}: booking.count=${bookingsUpdated.count}, viberListing.count=${viberUpdated.count}`);
                }
            }
            res.json(updated);
        }
        catch (e) {
            console.error('❌ PUT /admin/persons/:id:', e);
            res.status(500).json({ error: 'Не вдалося оновити персону' });
        }
    });
    /**
     * Архівувати всі дані персони: JSON-знімок у PersonDataArchive, робочі рядки видалити.
     * Person лишається — він носій заборони на номер і автоматично отримує її.
     */
    r.post('/admin/persons/:id/archive', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (Number.isNaN(id)) {
                res.status(400).json({ error: 'Невірний id' });
                return;
            }
            const body = (req.body || {});
            const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
            if (reason.length < 3) {
                res.status(400).json({ error: 'Потрібна причина архівації (мінімум 3 символи)' });
                return;
            }
            const result = await (0, person_archive_1.archivePersonData)(prisma, { personId: id, reason });
            if (!result) {
                res.status(404).json({ error: 'Персону не знайдено' });
                return;
            }
            res.json(result);
        }
        catch (e) {
            console.error('❌ POST /admin/persons/:id/archive:', e);
            res.status(500).json({ error: 'Не вдалося заархівувати дані персони' });
        }
    });
    /** Список архівів (без payload — він великий). Query: ?search= по телефону/імені/причині. */
    r.get('/admin/person-archives', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const search = req.query.search?.trim() || '';
            const digits = search.replace(/\D/g, '');
            const where = search
                ? {
                    OR: [
                        ...(digits ? [{ phoneNormalized: { contains: digits } }] : []),
                        { fullName: { contains: search, mode: 'insensitive' } },
                        { reason: { contains: search, mode: 'insensitive' } },
                    ],
                }
                : {};
            const archives = await prisma.personDataArchive.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                select: {
                    id: true,
                    personId: true,
                    phoneNormalized: true,
                    fullName: true,
                    reason: true,
                    deletedCounts: true,
                    createdAt: true,
                },
            });
            res.json(archives);
        }
        catch (e) {
            console.error('❌ GET /admin/person-archives:', e);
            res.status(500).json({ error: 'Не вдалося завантажити архів' });
        }
    });
    /** Один архів разом із повним знімком. */
    r.get('/admin/person-archives/:id', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (Number.isNaN(id)) {
                res.status(400).json({ error: 'Невірний id' });
                return;
            }
            const archive = await prisma.personDataArchive.findUnique({ where: { id } });
            if (!archive) {
                res.status(404).json({ error: 'Архів не знайдено' });
                return;
            }
            res.json(archive);
        }
        catch (e) {
            console.error('❌ GET /admin/person-archives/:id:', e);
            res.status(500).json({ error: 'Не вдалося завантажити архів' });
        }
    });
    /** Видалити персону та всі залежні записи по personId (Booking, ViberListing, ViberRideEvent). */
    r.delete('/admin/persons/:id', require_admin_1.requireAdmin, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (Number.isNaN(id)) {
                res.status(400).json({ error: 'Невірний id' });
                return;
            }
            const result = await prisma.$transaction(async (tx) => {
                const person = await tx.person.findUnique({ where: { id } });
                if (!person)
                    return null;
                const [bookingsDeleted, viberListingsDeleted, viberRideEventsDeleted] = await Promise.all([
                    tx.booking.deleteMany({ where: { personId: id } }),
                    tx.viberListing.deleteMany({ where: { personId: id } }),
                    tx.viberRideEvent.deleteMany({ where: { personId: id } }),
                ]);
                await tx.person.delete({ where: { id } });
                return {
                    id,
                    deleted: {
                        bookings: bookingsDeleted.count,
                        viberListings: viberListingsDeleted.count,
                        viberRideEvents: viberRideEventsDeleted.count,
                    },
                };
            });
            if (!result) {
                res.status(404).json({ error: 'Персону не знайдено' });
                return;
            }
            console.log(`🗑️ Видалено персону #${result.id}: booking.count=${result.deleted.bookings}, viberListing.count=${result.deleted.viberListings}, viberRideEvent.count=${result.deleted.viberRideEvents}`);
            res.json(result);
        }
        catch (e) {
            console.error('❌ DELETE /admin/persons/:id:', e);
            res.status(500).json({ error: 'Не вдалося видалити персону' });
        }
    });
    return r;
}
