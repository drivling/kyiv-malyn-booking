/**
 * Вулиці, будинки й орієнтири Львова (Docs/lviv-transport-2026-12.md, фаза 2, пункт 5): адресу («Городоцька 120») чи
 * заклад («Оперний театр», «Форум Львів»), названі словами, шукаємо у своїх даних і ведемо планувальником Львова — без
 * запиту до сервера. Дані — знімок OpenStreetMap (`data/lviv-streets.json`, `data/lviv-landmarks.json`; генератори в
 * `data/lviv-transport/dovede-streets/` і `dovede-landmarks/`), вантажаться окремим шматком лише на сторінці Львова.
 * Пошук той самий, що в Коростеня (`createCitySpots`); простори id — `lstreet.…` і `llm.…`. У намірі й адресі сторінки
 * кінець лишається `city.Lviv` + слова людини, тож номер будинку в адресу не потрапляє.
 */
import { createCitySpots } from '../korosten/korostenStreets';

const LVIV = createCitySpots('Lviv', { street: 'lstreet.', landmark: 'llm.' }, () =>
  Promise.all([import('../data/lviv-streets.json'), import('../data/lviv-landmarks.json')]),
);

/** Для тестів і завантажувача: вулиці як у файлі генератора (id `street.…` стають `lstreet.…`) */
export const setLvivStreets = LVIV.setStreets;
/** Для тестів і завантажувача: орієнтири як у файлі генератора (id `lm.…` стають `llm.…`) */
export const setLvivLandmarks = LVIV.setLandmarks;
/** Завантажити дані Львова (один раз); без мережі адреси просто не знаходяться — відповість сервер */
export const loadLvivStreets = LVIV.load;
/** Слова людини про місце у Львові → місце з точкою, або null — це не адреса чи заклад з наших даних */
export const lvivSpot = LVIV.spot;
