-- Львів — місто поїздок і міського транспорту (Docs/lviv-transport-2026-12.md, рішення власника 2026-12-02).
-- Міський транспорт відкрито одразу: розклад сервер тягне сам з GTFS, а «Доведе» у Львові потрібен публічний датасет.
-- Окремих сторінок /transport для Львова ще немає (домен — пізніше), тож людям це видно лише в «Доведе».
-- Попутки — ні (бот і матчинг Львова не знають). Місто вже є (додане в адмінці) — не чіпаємо.
INSERT INTO "TripPoint" ("code", "nameUk", "requiredOnTrip", "appearInFromTo", "appearInPoputky", "hasLocalTransport", "sortOrder", "updatedAt")
VALUES ('Lviv', 'Львів', false, true, false, true, 45, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
