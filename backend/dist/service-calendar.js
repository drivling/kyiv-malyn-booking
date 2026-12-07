"use strict";
/**
 * Календар руху міського транспорту на сервері — те саме правило, що `tripRunsOn` / `serviceDayForDate` на сайті
 * (frontend/src/pages/LocalTransportPage/journey/buildTimetable.ts): `weekdays` їздить по буднях, `weekends` — у
 * суботу й неділю, `everyday`, порожній і невідомі рядки — щодня; свят у даних немає. Чистий модуль без імпортів.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.serviceDayOfDate = serviceDayOfDate;
exports.tripRunsOn = tripRunsOn;
exports.tripRunsOnDate = tripRunsOnDate;
/** Тип дня дати розкладу `YYYY-MM-DD` (субота й неділя — вихідний); не та дата → будень */
function serviceDayOfDate(serviceDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(serviceDate ?? '').trim());
    if (!m)
        return 'weekday';
    const dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
    return dow === 0 || dow === 6 ? 'weekend' : 'weekday';
}
function tripRunsOn(serviceId, day) {
    const id = (serviceId ?? '').trim().toLowerCase();
    if (id === 'weekdays')
        return day === 'weekday';
    if (id === 'weekends')
        return day === 'weekend';
    return true;
}
/** Чи їздить рейс із таким `serviceId` у дату розкладу `YYYY-MM-DD` */
function tripRunsOnDate(serviceId, serviceDate) {
    return tripRunsOn(serviceId, serviceDayOfDate(serviceDate));
}
