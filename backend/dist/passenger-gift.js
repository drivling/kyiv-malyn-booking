"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isGiftNumber = exports.GIFT_MAX_OFFERS = exports.GIFT_REOFFER_AFTER_VISITS = exports.GIFT_VISIT_GAP_MS = exports.GIFT_RIDES = exports.GIFT_UAH = exports.GIFT_NUMBERS = void 0;
exports.giftVisit = giftVisit;
exports.giftDecision = giftDecision;
exports.checkGift = checkGift;
exports.postponeGift = postponeGift;
exports.parseGiftClaim = parseGiftClaim;
exports.claimGift = claimGift;
exports.phoneDisplay = phoneDisplay;
exports.giftOfferAlertHtml = giftOfferAlertHtml;
exports.giftPhoneAlertHtml = giftPhoneAlertHtml;
const store_1 = require("./people/store");
const site_domains_1 = require("./site-domains");
const sticker_people_1 = require("./sticker-people");
/** Круглі номери з подарунком, за містом (TripPoint.code). Інше місто — додати сюди номер */
exports.GIFT_NUMBERS = { Malyn: [1000], Korosten: [1000] };
/** Сума поповнення і скільки це поїздок — у тексті сторінки (frontend gift/passengerGift.ts) і в сповіщенні */
exports.GIFT_UAH = 250;
exports.GIFT_RIDES = 10;
/** Перерва між візитами на табло, як у поверненнях з наклейок (stickerReturn.ts) */
exports.GIFT_VISIT_GAP_MS = 30 * 60 * 1000;
/** На якому візиті після показу пропозицію показати знову */
exports.GIFT_REOFFER_AFTER_VISITS = 3;
/** Скільки всього разів показуємо пропозицію: після ролика і ще раз */
exports.GIFT_MAX_OFFERS = 2;
const isGiftNumber = (cityCode, number) => (exports.GIFT_NUMBERS[cityCode] ?? []).includes(number);
exports.isGiftNumber = isGiftNumber;
const key = (cityCode, clientId) => ({ cityCode_clientId: { cityCode, clientId } });
const web = (clientId) => ({ source: 'web', externalId: clientId });
const isUniqueViolation = (e) => e?.code === 'P2002';
/** Візит на табло: новий, якщо від попереднього минуло ≥ 30 хв (чиста функція) */
function giftVisit(row, now) {
    const fresh = now.getTime() - row.lastVisitAt.getTime() >= exports.GIFT_VISIT_GAP_MS;
    return { visits: row.visits + (fresh ? 1 : 0), lastVisitAt: now };
}
/**
 * Що показати на цьому візиті (чиста функція; `row.visits` — уже з цим візитом):
 * - номер дали — нічого;
 * - ще не показували — `first`;
 * - показали на цьому ж візиті, а людина не відповіла (перезавантажила сторінку) — те саме ще раз, без нового показу;
 * - показали менше `GIFT_MAX_OFFERS` разів і це третій візит після показу — `again`;
 * `isNew` — це новий показ (його рахуємо й пишемо в базу людей).
 */
function giftDecision(row) {
    if (row.phone)
        return null;
    if (row.offers === 0 || row.lastOfferVisit == null)
        return { offer: 'first', isNew: true };
    const kind = row.offers > 1 ? 'again' : 'first';
    const answered = row.declinedAt != null && row.lastOfferAt != null && row.declinedAt >= row.lastOfferAt;
    if (row.visits === row.lastOfferVisit)
        return answered ? null : { offer: kind, isNew: false };
    if (row.offers < exports.GIFT_MAX_OFFERS && row.visits >= row.lastOfferVisit + exports.GIFT_REOFFER_AFTER_VISITS)
        return { offer: 'again', isNew: true };
    return null;
}
/**
 * Рядок подарунка цього браузера: є — повертаємо; нема — створюємо, якщо браузер справді пасажир із круглим номером
 * (StickerPerson міста). Не той пасажир (або не з наклейок) — null.
 */
async function giftRow(db, cityCode, clientId, now) {
    if (!exports.GIFT_NUMBERS[cityCode]?.length)
        return null;
    const known = (await db.passengerGift.findUnique({ where: key(cityCode, clientId) }));
    if (known)
        return { row: known, created: false };
    const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode, clientId } } }));
    if (!person)
        return null;
    const number = await (0, sticker_people_1.passengerNumber)(db, cityCode, person.id);
    if (!(0, exports.isGiftNumber)(cityCode, number))
        return null;
    try {
        const row = (await db.passengerGift.create({ data: { cityCode, number, clientId, lastVisitAt: now, visits: 0 } }));
        return { row, created: true };
    }
    catch (e) {
        if (!isUniqueViolation(e))
            throw e;
        const again = (await db.passengerGift.findUnique({ where: key(cityCode, clientId) }));
        return again ? { row: again, created: false } : null;
    }
}
/** Візит на табло пасажира з круглим номером: рахує візит і каже, чи показати пропозицію; інший браузер — null */
async function checkGift(db, input, now = new Date()) {
    const found = await giftRow(db, input.cityCode, input.clientId, now);
    if (!found)
        return null;
    const { row: prev, created } = found;
    // перший візит — щойно створений рядок (visits 0 → 1)
    const visit = created ? { visits: 1, lastVisitAt: now } : giftVisit(prev, now);
    const decision = giftDecision({ ...prev, ...visit });
    const data = decision?.isNew
        ? { ...visit, offers: prev.offers + 1, lastOfferVisit: visit.visits, lastOfferAt: now }
        : visit;
    const row = (await db.passengerGift.update({ where: key(input.cityCode, input.clientId), data }));
    if (decision?.isNew) {
        await (0, store_1.recordPeopleEvents)(db, [
            {
                identity: web(input.clientId),
                source: 'web',
                kind: 'gift_offer',
                externalEventId: `gift_offer:${input.cityCode}:${row.number}:${row.offers}`,
                occurredAt: now,
                cityCode: input.cityCode,
                detail: { passenger: row.number, offer: decision.offer, visit: row.visits },
            },
        ]);
    }
    return {
        state: { number: row.number, offer: decision?.offer ?? null, claimed: !!row.phone, uah: exports.GIFT_UAH, rides: exports.GIFT_RIDES },
        row,
        firstOffer: !!decision?.isNew && row.offers === 1,
    };
}
/** «Спершу розклад»: людина відклала подарунок; пропозиція повернеться на третьому візиті */
async function postponeGift(db, input, now = new Date()) {
    const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) }));
    if (!row || row.phone)
        return false;
    const next = (await db.passengerGift.update({
        where: key(input.cityCode, input.clientId),
        data: { declines: row.declines + 1, declinedAt: now },
    }));
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'gift_later',
            externalEventId: `gift_later:${input.cityCode}:${row.number}:${next.declines}`,
            occurredAt: now,
            cityCode: input.cityCode,
            detail: { passenger: row.number, offer: row.offers > 1 ? 'again' : 'first' },
        },
    ]);
    return true;
}
/** Тіло `POST /transport/passenger-gift/phone`: `{ clientId, phone, meet?, consent: true }`; інше — null (400) */
function parseGiftClaim(body) {
    const b = (body ?? {});
    const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.clientId.trim()) ? b.clientId.trim() : null;
    const phone = (0, store_1.peoplePhone)(b.phone);
    if (!clientId || !phone || b.consent !== true)
        return null;
    return { clientId, phone, meet: b.meet === true };
}
/**
 * Людина дала номер для подарунка. `changed: false` — той самий номер і та сама відповідь про зустріч уже збережені
 * (повтор форми): сповіщати вдруге не треба. Не пасажир із подарунком — null.
 */
async function claimGift(db, input, now = new Date()) {
    const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) }));
    if (!row)
        return null;
    if (row.phone === input.phone && row.wantsMeeting === input.meet)
        return { row, changed: false, previousPhone: row.phone };
    const next = (await db.passengerGift.update({
        where: key(input.cityCode, input.clientId),
        data: { phone: input.phone, phoneAt: now, wantsMeeting: input.meet },
    }));
    // номер — номер цієї людини в базі людей; заблокований (архів) туди не йде, але для подарунка лишається тут
    await (0, store_1.linkPhone)(db, web(input.clientId), input.phone);
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'gift_phone',
            externalEventId: `gift_phone:${input.cityCode}:${row.number}:${now.getTime()}`,
            occurredAt: now,
            cityCode: input.cityCode,
            detail: { passenger: row.number, meet: input.meet, offer: row.offers > 1 ? 'again' : 'first' },
        },
    ]);
    return { row: next, changed: true, previousPhone: row.phone };
}
// ---- Сповіщення власнику (адмін-чат бота, HTML)
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cityName = (cityCode) => Object.values(site_domains_1.SITES).find((s) => s.cityCode === cityCode)?.cityNameUk ?? cityCode;
/** 380671234567 → +380 67 123 45 67 */
function phoneDisplay(phone) {
    const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
    return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${phone}`;
}
const KYIV_DATE = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long' });
/** Що відомо про пасажира з наклейок — для сповіщення: перша зупинка й скільки сканів */
async function passengerLine(db, row) {
    const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode: row.cityCode, clientId: row.clientId } } }));
    if (!person)
        return '';
    const stop = await db.transportStop.findUnique({ where: { cityCode_id: { cityCode: row.cityCode, id: person.firstStopId } }, select: { name: true } });
    const where = stop?.name ? `«${esc(stop.name)}»` : esc(person.firstStopId);
    return `Перша наклейка: ${where}, ${KYIV_DATE.format(person.firstAt)} · сканів ${person.scans}, зупинок ${person.stopIds.length}`;
}
/** Пасажир із подарунком уперше побачив пропозицію */
async function giftOfferAlertHtml(db, row) {
    const lines = [
        `🎉 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) — щойно на табло</b>`,
        `Подивився ролик «Тисяча крапок» і бачить пропозицію: ${exports.GIFT_UAH} ₴ на мобільний і зустріч.`,
        await passengerLine(db, row),
        'Коли дасть номер — напишу сюди.',
    ];
    return lines.filter(Boolean).join('\n');
}
/** Пасажир дав номер для подарунка */
async function giftPhoneAlertHtml(db, row, previousPhone) {
    const phone = row.phone ? phoneDisplay(row.phone) : '—';
    const lines = [
        `🎁 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) залишив номер</b>`,
        `Телефон: <code>${esc(phone)}</code>${previousPhone && previousPhone !== row.phone ? ` (замість ${esc(phoneDisplay(previousPhone))})` : ''}`,
        `Поповнити: <b>${exports.GIFT_UAH} ₴</b> (${exports.GIFT_RIDES} поїздок)`,
        row.wantsMeeting ? '🤝 <b>Хоче зустрітися</b> — передати подарунок' : 'Зустріч: поки не хоче',
        row.offers > 1 ? `Дав номер з повторної пропозиції (візит ${row.visits}, відкладав ${row.declines} р.)` : 'Дав номер одразу після ролика',
        await passengerLine(db, row),
    ];
    return lines.filter(Boolean).join('\n');
}
