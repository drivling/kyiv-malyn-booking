"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRideshareRouter = createRideshareRouter;
const express_1 = __importDefault(require("express"));
const telegram_1 = require("../telegram");
const viber_listing_merge_1 = require("../viber-listing-merge");
const phone_block_1 = require("../phone-block");
const telegram_login_auth_1 = require("../telegram-login-auth");
const telegram_log_1 = require("../telegram-log");
function createRideshareRouter(deps) {
    const { prisma, telegramBotToken = null } = deps;
    const r = express_1.default.Router();
    // Запит на попутку з сайту: хто пасажир — з підписаного X-Telegram-Login, telegramUserId у тілі ігноруємо
    r.post('/rideshare/request', (0, telegram_login_auth_1.requireTelegramLogin)({ botToken: telegramBotToken }), async (req, res) => {
        const { driverListingId } = req.body;
        const { id: telegramUserId } = (0, telegram_login_auth_1.telegramLoginFromRes)(res);
        if (!driverListingId) {
            return res.status(400).json({ error: 'driverListingId is required' });
        }
        try {
            const driverListing = await prisma.viberListing.findUnique({ where: { id: Number(driverListingId) } });
            if (!driverListing || driverListing.listingType !== 'driver' || !driverListing.isActive) {
                return res.status(404).json({ error: 'Оголошення водія не знайдено або неактивне' });
            }
            const person = await (0, telegram_1.getPersonByTelegram)(String(telegramUserId), '');
            if (!person?.phoneNormalized) {
                return res.status(400).json({
                    error: 'Щоб бронювати попутки, підключіть номер телефону в Telegram боті через /start',
                });
            }
            const { listing: passengerListing } = await (0, viber_listing_merge_1.createOrMergeViberListing)(prisma, {
                rawMessage: `[Сайт /mizhgorodski] ${driverListing.route} ${driverListing.date.toISOString().slice(0, 10)} ${driverListing.departureTime ?? ''}`,
                source: 'Viber1',
                senderName: person.fullName?.trim() || 'Пасажир',
                listingType: 'passenger',
                route: driverListing.route,
                fromPointId: driverListing.fromPointId,
                toPointId: driverListing.toPointId,
                date: driverListing.date,
                departureTime: driverListing.departureTime,
                seats: null,
                phone: person.phoneNormalized,
                notes: 'Запит створено з сайту /mizhgorodski',
                isActive: true,
                personId: person.id,
            });
            const existingRequest = await prisma.rideShareRequest.findFirst({
                where: {
                    passengerListingId: passengerListing.id,
                    driverListingId: driverListing.id,
                    status: { in: ['pending', 'confirmed'] },
                },
            });
            if (existingRequest) {
                return res.status(400).json({
                    error: 'Ви вже надсилали запит цьому водію на цей маршрут і дату. Очікуйте підтвердження або перегляньте /mybookings.',
                });
            }
            const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
            const requestRecord = await prisma.rideShareRequest.create({
                data: {
                    passengerListingId: passengerListing.id,
                    driverListingId: driverListing.id,
                    status: 'pending',
                    expiresAt,
                },
            });
            const driverNotified = await (0, telegram_1.sendRideShareRequestToDriver)(requestRecord.id, {
                route: driverListing.route,
                date: driverListing.date,
                departureTime: driverListing.departureTime,
                phone: driverListing.phone,
                senderName: driverListing.senderName,
            }, {
                phone: passengerListing.phone,
                senderName: passengerListing.senderName,
                notes: passengerListing.notes,
            }).catch((err) => {
                console.error('Telegram ride-share notify driver error:', (0, telegram_log_1.describeBotError)(err));
                return false;
            });
            res.status(201).json({
                success: true,
                requestId: requestRecord.id,
                message: driverNotified
                    ? 'Запит надіслано водію. Очікуйте підтвердження до 1 години.'
                    : 'Запит створено, але водій ще не підключений до Telegram. Спробуйте зв’язатися телефоном.',
                driverNotified,
            });
        }
        catch (error) {
            if ((0, phone_block_1.isPhoneBlockedError)(error)) {
                res.status(403).json({ error: phone_block_1.PHONE_BLOCKED_MESSAGE });
                return;
            }
            console.error('❌ Помилка створення ride-share запиту з сайту:', error);
            res.status(500).json({ error: 'Не вдалося створити запит на попутку' });
        }
    });
    return r;
}
