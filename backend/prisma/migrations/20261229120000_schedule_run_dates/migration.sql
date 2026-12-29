-- Рейси на окремі дати: порожньо — рейс їздить за activeWeekdays, інакше лише в ці дати.
-- AlterTable
ALTER TABLE "Schedule" ADD COLUMN "runDates" JSONB NOT NULL DEFAULT '[]';

-- Регіональні 855, 859, 856, 860 на свята їдуть до / з Коростеня: 31.12.2026, 01.01, 06.01 і 07.01.2027.
-- Джерело: ПЗЗ, swrailway.gov.ua, напрямок Київ – Тетерів – Коростень, вкладка «Зміни руху» (29.12.2026): дати й час
-- у Коростені; Київ і Малин — з таблиці тієї ж сторінки (у ці дні поїзди йдуть за звичайним часом).
-- Плече Київ ↔ Малин уже є в розкладі щотижневими рядками, тут лише пари з Коростенем.
-- Без timetableSourceUrl: синхронізація (eltrain-sync.ts) їх не змінює, а після останньої дати прибирає.
-- Ціна Малин ↔ Коростень — 120 грн, як на сторінках напрямку; Київ ↔ Коростень — не задана, як і в інших рейсів пари.
INSERT INTO "Schedule" (
  "route", "tripRouteId", "startPointId", "endPointId", "viaPointIds", "vehicleType", "maxSeats",
  "tripNumber", "departureTime", "arrivalTime", "durationMinutes", "boardingPlace", "alightingPlace",
  "activeWeekdays", "runDates", "priceUah", "ticketPurchaseUrl", "updatedAt"
)
SELECT
  tr."slug", tr."id", tr."startPointId", tr."endPointId", '[]'::jsonb, 'elektrichka', 20,
  v.trip, v.dep, v.arr, v.dur, v.board, v.alight,
  '[3,4,5]'::jsonb, '["2026-12-31","2027-01-01","2027-01-06","2027-01-07"]'::jsonb, v.price,
  'https://lnk.ua/8iLMTuFpe', CURRENT_TIMESTAMP
FROM (
  VALUES
    ('Kyiv-Korosten',  '855', '09:20', '12:20', 180, 'Київ-Пас. (Приміський)', 'Коростень', NULL::integer),
    ('Kyiv-Korosten',  '859', '17:33', '20:21', 168, 'Київ-Пас. (Приміський)', 'Коростень', NULL),
    ('Malyn-Korosten', '855', '11:31', '12:20', 49,  'Малин', 'Коростень', 120),
    ('Malyn-Korosten', '859', '19:35', '20:21', 46,  'Малин', 'Коростень', 120),
    ('Korosten-Malyn', '856', '04:55', '05:42', 47,  'Коростень', 'Малин', 120),
    ('Korosten-Malyn', '860', '13:30', '14:20', 50,  'Коростень', 'Малин', 120),
    ('Korosten-Kyiv',  '856', '04:55', '07:44', 169, 'Коростень', 'Київ-Пас. (Приміський)', NULL),
    ('Korosten-Kyiv',  '860', '13:30', '16:25', 175, 'Коростень', 'Київ-Пас. (Приміський)', NULL)
) AS v(slug, trip, dep, arr, dur, board, alight, price)
JOIN "TripRoute" tr ON tr."slug" = v.slug
ON CONFLICT ("tripRouteId", "departureTime") DO NOTHING;
