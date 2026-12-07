"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.giftPhoneMetaEventId = exports.GIFT_CONSENT_VERSION = exports.isGiftNumber = exports.parseGiftWhere = exports.GIFT_CROWD_MIN_MS = exports.GIFT_CROWD_SAMPLE = exports.GIFT_MAX_OFFERS = exports.GIFT_REOFFER_GAPS = exports.GIFT_VISIT_GAP_MS = exports.GIFT_RIDES = exports.GIFT_UAH = exports.GIFT_NUMBERS = void 0;
exports.giftVisit = giftVisit;
exports.giftDecision = giftDecision;
exports.siteGiftDecision = siteGiftDecision;
exports.checkGift = checkGift;
exports.showGift = showGift;
exports.postponeGift = postponeGift;
exports.parseGiftClaim = parseGiftClaim;
exports.claimGift = claimGift;
exports.phoneDisplay = phoneDisplay;
exports.giftCrowd = giftCrowd;
exports.spanText = spanText;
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
/**
 * Через скільки візитів після n-го показу (індекс n − 1) показати знову: після першого й другого — на наступному
 * візиті, після третього й четвертого — через візит. Після останнього — більше ніколи
 */
exports.GIFT_REOFFER_GAPS = [1, 1, 2, 2];
/** Скільки всього разів показуємо пропозицію: після ролика, двічі поспіль і двічі через візит */
exports.GIFT_MAX_OFFERS = exports.GIFT_REOFFER_GAPS.length + 1;
/** Скільки новеньких перед пасажиром дивимось, щоб помітити накрутку номера */
exports.GIFT_CROWD_SAMPLE = 20;
/** Стільки новеньких швидше, ніж за цей час, — не схоже на людей із зупинок (звичайно це близько доби) */
exports.GIFT_CROWD_MIN_MS = 2 * 60 * 60 * 1000;
const parseGiftWhere = (v) => (v === 'site' ? 'site' : 'board');
exports.parseGiftWhere = parseGiftWhere;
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
 * - показали менше `GIFT_MAX_OFFERS` разів і від останнього показу минуло стільки візитів, скільки каже
 *   `GIFT_REOFFER_GAPS` (1, 1, 2, 2) — `again`;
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
    const gap = exports.GIFT_REOFFER_GAPS[row.offers - 1];
    if (gap != null && row.visits >= row.lastOfferVisit + gap)
        return { offer: 'again', isNew: true };
    return null;
}
/**
 * Показ поза табло — людина відкрила будь-яку іншу сторінку сайту (чиста функція; візитів табло не рахує):
 * - номер дали — нічого;
 * - пропозицію ще не показували ніде — звичайний перший показ (`giftDecision`, рахується в `offers`);
 * - інакше — один додатковий показ `again`, поза розкладом табло: не на тому самому візиті, що показ на табло
 *   (≥ 30 хв після нього); перезавантаження до відповіді — той самий показ ще раз, без нового.
 */
function siteGiftDecision(row, now) {
    if (row.phone)
        return null;
    if (row.offers === 0 || row.lastOfferVisit == null)
        return giftDecision(row);
    if (row.siteOfferAt) {
        const answered = row.declinedAt != null && row.declinedAt >= row.siteOfferAt;
        return !answered && now.getTime() - row.siteOfferAt.getTime() < exports.GIFT_VISIT_GAP_MS ? { offer: 'again', isNew: false } : null;
    }
    if (row.lastOfferAt && now.getTime() - row.lastOfferAt.getTime() < exports.GIFT_VISIT_GAP_MS)
        return null;
    return { offer: 'again', isNew: true };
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
const offerKind = (row) => (row.offers > 1 ? 'again' : 'first');
/**
 * Візит на табло пасажира з круглим номером: рахує візит і каже, чи показати пропозицію; інший браузер — null.
 * Показ тут не рахується — його підтверджує сторінка (`showGift`), тож до підтвердження відповідь та сама.
 * `where: 'site'` — людина відкрила не табло: візит не рахується, рішення — `siteGiftDecision`.
 */
async function checkGift(db, input, now = new Date()) {
    const found = await giftRow(db, input.cityCode, input.clientId, now);
    if (!found)
        return null;
    const { row: prev, created } = found;
    if (input.where === 'site') {
        const offer = siteGiftDecision(prev, now)?.offer ?? null;
        return { state: { number: prev.number, offer, claimed: !!prev.phone, uah: exports.GIFT_UAH, rides: exports.GIFT_RIDES }, row: prev };
    }
    // перший візит — щойно створений рядок (visits 0 → 1)
    const visit = created ? { visits: 1, lastVisitAt: now } : giftVisit(prev, now);
    const row = (await db.passengerGift.update({ where: key(input.cityCode, input.clientId), data: visit }));
    // щойно бачив пропозицію на сайті (той самий візит) — на табло не повторюємо одразу
    const justOnSite = !!row.siteOfferAt && now.getTime() - row.siteOfferAt.getTime() < exports.GIFT_VISIT_GAP_MS;
    const decision = justOnSite ? null : giftDecision(row);
    return {
        state: { number: row.number, offer: decision?.offer ?? null, claimed: !!row.phone, uah: exports.GIFT_UAH, rides: exports.GIFT_RIDES },
        row,
    };
}
/**
 * Зарахувати показ, якщо на цьому візиті він новий. Подія бази людей — перша (дубль пропускається), рядок — умовним
 * записом за старим `offers`: із двох одночасних запитів (дві вкладки) показ зараховує один, другий отримує
 * `counted: false`.
 */
async function countOffer(db, row, now) {
    const decision = giftDecision(row);
    if (!decision?.isNew)
        return { row, counted: false };
    const offers = row.offers + 1;
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(row.clientId),
            source: 'web',
            kind: 'gift_offer',
            externalEventId: `gift_offer:${row.cityCode}:${row.number}:${offers}`,
            occurredAt: now,
            cityCode: row.cityCode,
            detail: { passenger: row.number, offer: decision.offer, visit: row.visits },
        },
    ]);
    const { count } = await db.passengerGift.updateMany({
        where: { cityCode: row.cityCode, clientId: row.clientId, offers: row.offers },
        data: { offers, lastOfferVisit: row.visits, lastOfferAt: now },
    });
    if (count === 0) {
        const current = (await db.passengerGift.findUnique({ where: key(row.cityCode, row.clientId) }));
        return { row: current ?? row, counted: false };
    }
    return { row: { ...row, offers, lastOfferVisit: row.visits, lastOfferAt: now }, counted: true };
}
/**
 * Показ поза табло. Ще не бачив пропозицію ніде — це звичайний перший показ (`countOffer`); інакше — додатковий:
 * подія бази людей зі сталим id і `siteOfferAt` умовним записом (дві вкладки — один показ). `regular` — показ
 * зараховано в `offers`.
 */
async function countSiteOffer(db, row, now) {
    const decision = siteGiftDecision(row, now);
    if (!decision?.isNew)
        return { row, counted: false, regular: false };
    if (row.offers === 0 || row.lastOfferVisit == null)
        return { ...(await countOffer(db, row, now)), regular: true };
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(row.clientId),
            source: 'web',
            kind: 'gift_offer',
            externalEventId: `gift_offer:${row.cityCode}:${row.number}:site`,
            occurredAt: now,
            cityCode: row.cityCode,
            detail: { passenger: row.number, offer: decision.offer, where: 'site' },
        },
    ]);
    const { count } = await db.passengerGift.updateMany({
        where: { cityCode: row.cityCode, clientId: row.clientId, siteOfferAt: null },
        data: { siteOfferAt: now },
    });
    if (count === 0) {
        const current = (await db.passengerGift.findUnique({ where: key(row.cityCode, row.clientId) }));
        return { row: current ?? row, counted: false, regular: false };
    }
    return { row: { ...row, siteOfferAt: now }, counted: true, regular: false };
}
/** Зарахувати показ там, де людина його бачить; `firstOffer` — це перший показ узагалі (повідомлення власнику) */
async function countShown(db, row, where, now) {
    if (where === 'site') {
        const shown = await countSiteOffer(db, row, now);
        return { row: shown.row, firstOffer: shown.counted && shown.regular && shown.row.offers === 1 };
    }
    const shown = await countOffer(db, row, now);
    return { row: shown.row, firstOffer: shown.counted && shown.row.offers === 1 };
}
/**
 * Сторінка подарунка зʼявилась на екрані. `firstOffer` — це перший показ (повідомлення власнику); повтор на тому
 * самому візиті (перезавантаження) нічого не змінює. Не пасажир із подарунком — null.
 */
async function showGift(db, input, now = new Date()) {
    const row = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) }));
    if (!row)
        return null;
    return countShown(db, row, input.where, now);
}
/**
 * «Спершу розклад»: людина відклала подарунок; пропозиція повернеться на наступних візитах (`GIFT_REOFFER_GAPS`). Відклав — отже бачив:
 * якщо підтвердження показу не дійшло, показ рахується тут (`firstOffer` — тоді й повідомлення власнику).
 * Не пасажир із подарунком або номер уже є — null.
 */
async function postponeGift(db, input, now = new Date()) {
    const found = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) }));
    if (!found || found.phone)
        return null;
    const shown = await countShown(db, found, input.where, now);
    const row = shown.row;
    const declines = row.declines + 1;
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'gift_later',
            externalEventId: `gift_later:${input.cityCode}:${row.number}:${declines}`,
            occurredAt: now,
            cityCode: input.cityCode,
            detail: { passenger: row.number, offer: offerKind(row), ...(input.where === 'site' ? { where: 'site' } : {}) },
        },
    ]);
    const next = (await db.passengerGift.update({
        where: key(input.cityCode, input.clientId),
        data: { declines, declinedAt: now },
    }));
    return { row: next, firstOffer: shown.firstOffer };
}
/** Тіло `POST /transport/passenger-gift/phone`: `{ clientId, phone, meet?, consent: true }`; інше — null (400) */
/**
 * Текст згоди під полем номера на сторінці подарунка (PassengerGiftSheet.tsx): номер — для подарунка й наших акцій,
 * зокрема в рекламі. Іде в подію `gift_phone`; новий текст — нова версія. До `gift-2026-12` текст обіцяв «лише для
 * подарунка».
 */
exports.GIFT_CONSENT_VERSION = 'gift-2026-12';
/** Id події «дав номер для подарунка» для Meta: один на збережений номер; ні id браузера, ні номера в ньому нема */
const giftPhoneMetaEventId = (row) => `gift_phone:${row.cityCode}:${row.number}:${row.phoneAt ? row.phoneAt.getTime() : 0}`;
exports.giftPhoneMetaEventId = giftPhoneMetaEventId;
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
 * (повтор форми): сповіщати вдруге не треба. Не пасажир із подарунком — null. `linked: false` — номер заблоковано
 * (архів): у базу людей і в Meta він не йде, для подарунка лишається.
 *
 * Номер у рядок подарунка пишеться останнім: якщо база людей не відповіла, запит падає, рядок лишається без номера,
 * і повтор форми проходить увесь шлях знову — з повідомленням власнику. Навпаки (спершу рядок) повтор виглядав би
 * як «уже збережено», і власник про номер не дізнався б.
 */
async function claimGift(db, input, now = new Date()) {
    const found = (await db.passengerGift.findUnique({ where: key(input.cityCode, input.clientId) }));
    if (!found)
        return null;
    if (found.phone === input.phone && found.wantsMeeting === input.meet)
        return { row: found, changed: false, previousPhone: found.phone, linked: false };
    // дав номер — отже сторінку бачив (підтвердження показу могло не дійти)
    const row = (await countOffer(db, found, now)).row;
    // номер — номер цієї людини в базі людей; заблокований (архів) туди не йде, але для подарунка лишається тут
    const linked = (await (0, store_1.linkPhone)(db, web(input.clientId), input.phone)) !== null;
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: web(input.clientId),
            source: 'web',
            kind: 'gift_phone',
            // сталий для повтору після збою: час попереднього збереження номера (0 — номера ще не було) і відповідь про зустріч
            externalEventId: `gift_phone:${input.cityCode}:${row.number}:${row.phoneAt ? row.phoneAt.getTime() : 0}:${input.meet ? 1 : 0}`,
            occurredAt: now,
            cityCode: input.cityCode,
            detail: { passenger: row.number, meet: input.meet, offer: offerKind(row), consent: exports.GIFT_CONSENT_VERSION },
        },
    ]);
    const next = (await db.passengerGift.update({
        where: key(input.cityCode, input.clientId),
        data: { phone: input.phone, phoneAt: now, wantsMeeting: input.meet },
    }));
    return { row: next, changed: true, previousPhone: found.phone, linked };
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
/**
 * Новенькі перед пасажиром із подарунком (чиста функція): за скільки вони зʼявились і скільки з них «порожні» —
 * один скан, без повернень і без досмотреного ролика. `suspicious` — повна вибірка швидше, ніж за `GIFT_CROWD_MIN_MS`:
 * так номер накручують скриптом, люди із зупинок приходять разів у десять повільніше.
 */
function giftCrowd(firstAt, before) {
    const count = before.length;
    const oldest = before.reduce((m, p) => (p.firstAt < m ? p.firstAt : m), firstAt);
    const spanMs = Math.max(0, firstAt.getTime() - oldest.getTime());
    const bare = before.filter((p) => p.scans <= 1 && p.returns === 0 && !p.teaserAt).length;
    return { count, spanMs, bare, suspicious: count >= exports.GIFT_CROWD_SAMPLE && spanMs < exports.GIFT_CROWD_MIN_MS };
}
/** 754 000 мс → «12 хв»; 11 400 000 → «3 год 10 хв»; понад дві доби — «5 діб» */
function spanText(ms) {
    const min = Math.max(1, Math.round(ms / 60000));
    if (min < 60)
        return `${min} хв`;
    const hours = Math.floor(min / 60);
    if (hours >= 48)
        return `${Math.round(hours / 24)} діб`;
    return min % 60 ? `${hours} год ${min % 60} хв` : `${hours} год`;
}
/**
 * Що відомо про пасажира з наклейок — для сповіщення: перша зупинка, скільки сканів, і хто зʼявився перед ним
 * (із попередженням, коли це схоже на накрутку номера)
 */
async function passengerLines(db, row) {
    const person = (await db.stickerPerson.findUnique({ where: { cityCode_clientId: { cityCode: row.cityCode, clientId: row.clientId } } }));
    if (!person)
        return [];
    const stop = await db.transportStop.findUnique({ where: { cityCode_id: { cityCode: row.cityCode, id: person.firstStopId } }, select: { name: true } });
    const where = stop?.name ? `«${esc(stop.name)}»` : esc(person.firstStopId);
    const lines = [`Перша наклейка: ${where}, ${KYIV_DATE.format(person.firstAt)} · сканів ${person.scans}, зупинок ${person.stopIds.length}`];
    const before = (await db.stickerPerson.findMany({
        where: { cityCode: row.cityCode, id: { lt: person.id } },
        orderBy: { id: 'desc' },
        take: exports.GIFT_CROWD_SAMPLE,
        select: { firstAt: true, scans: true, returns: true, teaserAt: true },
    }));
    if (!before.length)
        return lines;
    const crowd = giftCrowd(person.firstAt, before);
    lines.push(`Перед ним: останні ${crowd.count} нових пасажирів зʼявились за ${spanText(crowd.spanMs)}; з них ${crowd.bare} — один скан, без повернень і ролика`);
    if (crowd.suspicious) {
        lines.push(`⚠️ <b>Схоже на накрутку номера</b>: ${crowd.count} нових «пасажирів» за ${spanText(crowd.spanMs)}. Перевірте, перш ніж поповнювати.`);
    }
    return lines;
}
/**
 * Пасажир із подарунком уперше побачив пропозицію. `watched` — чи досмотрів він ролик «Тисяча крапок» (каже браузер;
 * ролика могло не бути — табло відкрили не з наклейки, або він не завантажився); не сказано — про ролик мовчимо.
 */
async function giftOfferAlertHtml(db, row, watched) {
    const video = watched === true ? 'Подивився ролик «Тисяча крапок». ' : watched === false ? 'Ролик «Тисяча крапок» не додивився. ' : '';
    const lines = [
        `🎉 <b>Пасажир № ${row.number} (${esc(cityName(row.cityCode))}) — бачить сторінку подарунка</b>`,
        `${video}Пропозиція: ${exports.GIFT_UAH} ₴ на мобільний і зустріч.`,
        ...(await passengerLines(db, row)),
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
        row.offers > 1 ? `Дав номер з повторної пропозиції (візит ${row.visits}, відкладав ${row.declines} р.)` : 'Дав номер одразу після першої пропозиції',
        ...(await passengerLines(db, row)),
    ];
    return lines.filter(Boolean).join('\n');
}
