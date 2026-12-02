# Львів: джерела даних міського транспорту

| Що | Джерело | Як оновлюється |
|---|---|---|
| Маршрути, зупинки (назви, координати), рейси з часом на кожній зупинці | GTFS Static, видавець «Львівавтодор» (`feed_info.txt`), https://track.ua-gis.com/gtfs/lviv/static.zip | сервер сам, кожні `LVIV_GTFS_INTERVAL_MIN` хв (`backend/src/lviv-gtfs-sync.ts`) |

`REPORT.md` поруч — знімок того, як фід ліг у модель сайту (`npm run lviv:gtfs` у `backend/`); руками не правити.
Подробиці — [`Docs/lviv-transport-2026-12.md`](../../Docs/lviv-transport-2026-12.md).
