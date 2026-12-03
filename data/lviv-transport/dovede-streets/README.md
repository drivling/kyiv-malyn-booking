# Вулиці Львова для «Доведе»

Фаза 2, пункт 5 (`Docs/lviv-transport-2026-12.md`): адресу у Львові («на Городоцьку 120») сторінка знаходить у цих
даних і веде планувальником Львова в браузері — без запиту до сервера й Google.

- `fetch_osm.py` — знімок OpenStreetMap. Львів завеликий для плиток офіційного API, а Overpass і Nominatim з робочого
  середовища не відповідають, тому джерело — вивантаження України з Geofabrik (`ukraine-latest.osm.pbf`, ≈ 0,9 ГБ), з
  якого pyosmium вирізає місто межею його звʼязку OSM (`name=Львів`, найдрібніший `admin_level`: місто без сіл громади,
  де ті самі назви вулиць). Пише `osm/streets.json`, `osm/addresses.json` і `../dovede-landmarks/osm/places.json` у тому
  ж вигляді, що знімок Коростеня. Вивантаження й pyosmium — у тимчасовій теці, у git лише знімок.
- `build.py` — спільний із Малином генератор (`data/malyn-transport/dovede-streets/build.py`, функція `build`): пише
  `frontend/src/pages/DovedePage/data/lviv-streets.json`. Мережі не потребує.

```bash
curl -L -o /tmp/ukraine.osm.pbf https://download.geofabrik.de/europe/ukraine/ukraine-latest.osm.pbf
python3 -m venv /tmp/osm-venv && /tmp/osm-venv/bin/pip install osmium
/tmp/osm-venv/bin/python data/lviv-transport/dovede-streets/fetch_osm.py /tmp/ukraine.osm.pbf
python3 data/lviv-transport/dovede-streets/build.py
python3 data/lviv-transport/dovede-landmarks/build.py
```

`LVIV_BOUNDARY_ID=<id звʼязку>` бере межу за id, якщо назва «Львів» колись знайде не те.

Id вулиць у файлі — `street.<slug>`; сторінка ставить їм простір `lstreet.` (`lviv/lvivStreets.ts`), бо назви вулиць
у містах збігаються. Серверної копії назв немає: промпт Claude для Львова вулиць не містить.

## Ліцензія

Дані © учасники OpenStreetMap, ліцензія ODbL 1.0 — https://www.openstreetmap.org/copyright. Як у Малина й Коростеня
(рішення власника 2026-11-21), згадка джерела лише тут, у репозиторії; на сайті її немає.
