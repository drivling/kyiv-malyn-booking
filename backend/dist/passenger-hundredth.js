"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isHundredth = void 0;
exports.partyTeam = partyTeam;
exports.markHundredth = markHundredth;
const store_1 = require("./people/store");
const isHundredth = (n) => typeof n === 'number' && Number.isInteger(n) && n > 0 && n % 100 === 0;
exports.isHundredth = isHundredth;
/** Команда вечірки для сотого з номером `n`: «1100–2000», місце 1…10; до 1000 включно — без команди */
function partyTeam(n) {
    if (!(0, exports.isHundredth)(n) || n <= 1000)
        return null;
    const to = Math.ceil(n / 1000) * 1000;
    const from = to - 900;
    return { from, to, place: (n - from) / 100 + 1, size: 10 };
}
/** Подія «сотий пасажир» у базі людей; id події сталий, тож повтор нічого не дублює */
async function markHundredth(db, p) {
    if (!(0, exports.isHundredth)(p.number))
        return false;
    const team = partyTeam(p.number);
    await (0, store_1.recordPeopleEvents)(db, [
        {
            identity: { source: 'web', externalId: p.clientId },
            source: 'web',
            kind: 'passenger_hundredth',
            externalEventId: `passenger_hundredth:${p.cityCode}:${p.number}`,
            occurredAt: p.at,
            cityCode: p.cityCode,
            placeType: 'stop',
            placeId: p.stopId,
            detail: { passenger: p.number, ...(team ? { team: `${team.from}–${team.to}`, teamPlace: team.place } : {}) },
        },
    ]);
    return true;
}
