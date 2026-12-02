"use strict";
/**
 * «Доведе» у Львові (Docs/lviv-transport-2026-12.md, фаза 2) — народні назви зупинок для словника в браузері й для
 * промпту Claude. Файл байт-у-байт однаковий у frontend/src/pages/DovedePage/lviv/lvivPlaces.ts і
 * backend/src/dovede/lvivPlaces.ts (тест фронтенду їх порівнює) — правити обидва. Нічого не імпортує.
 *
 * Групи зупинок, назви й пошук зупинки за назвою — ті самі, що в Коростеня (`korostenStopGroups`,
 * `korostenStopForName(…, LVIV_ALIASES)` у korostenPlaces.ts); тут лише слова людей.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LVIV_ALIASES = void 0;
/**
 * Народні й короткі назви зупинок Львова → id однієї із зупинок місця. Лише очевидні з назв зупинок датасету (GTFS
 * «Львівавтодору», id `st_` + 5 000 000 + `stop_id`), без вигаданих орієнтирів. Фраза — слова в називному відмінку
 * (відмінки ловить `wordMatchesName`); слово до 4 літер порівнюється цілком.
 */
exports.LVIV_ALIASES = [
    { stopId: 'st_5004728', phrases: ['вокзал', 'головний вокзал', 'жд вокзал', 'залізничний вокзал'] },
    { stopId: 'st_5042756', phrases: ['ринок', 'площа ринок', 'центр', 'ратуша'] },
    { stopId: 'st_5004714', phrases: ['стрийський автовокзал', 'автостанція 8'] },
    { stopId: 'st_5004853', phrases: ['політехніка', 'політех'] },
    { stopId: 'st_5004711', phrases: ['кінг кросс', 'кінг крос', 'king cross'] },
    { stopId: 'st_5042768', phrases: ['стрийського парку', 'стрийському парку'] },
];
