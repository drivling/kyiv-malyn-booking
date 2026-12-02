"use strict";
/**
 * «Доведе» в Коростені — місця для словника в браузері й для промпту Claude (Docs/dovede-roadmap.md, «Коростень»).
 * Файл байт-у-байт однаковий у frontend/src/pages/DovedePage/korosten/korostenPlaces.ts і
 * backend/src/dovede/korostenPlaces.ts (тест фронтенду їх порівнює) — правити обидва. Нічого не імпортує: так однакові
 * й шляхи.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.KOROSTEN_ALIASES = void 0;
exports.korostenBaseName = korostenBaseName;
exports.isKorostenPassengerStop = isKorostenPassengerStop;
exports.korostenStopGroups = korostenStopGroups;
exports.korostenNameWords = korostenNameWords;
exports.korostenStopForName = korostenStopForName;
/**
 * Народні й короткі назви зупинок Коростеня → id зупинки. Лише очевидні з назв зупинок і розкладу ради, без
 * вигаданих орієнтирів. Кожна фраза — слова назви в називному відмінку (відмінки ловить `wordMatchesName`: «пашини» →
 * «з Пашин», «грозине» → «на Грозиного»); слово до 4 літер порівнюється цілком, тому «суд» / «суду» — окремо.
 */
exports.KOROSTEN_ALIASES = [
    { stopId: 'st_1001', phrases: ['вокзал', 'залізничний вокзал', 'жд вокзал'] },
    { stopId: 'st_1002', phrases: ['ринок', 'ринку', 'ринка', 'базар', 'базару', 'базарі', 'центральний ринок'] },
    { stopId: 'st_1003', phrases: ['центр', 'центру', 'центрі'] },
    { stopId: 'st_1069', phrases: ['гастелло', 'шухевича'] },
    { stopId: 'st_1079', phrases: ['міськлікарня', 'міська лікарня'] },
    { stopId: 'st_1073', phrases: ['районна лікарня', 'залізнична лікарня'] },
    { stopId: 'st_1085', phrases: ['поліклініка'] },
    { stopId: 'st_1010', phrases: ['чолівка', 'переїзд'] },
    { stopId: 'st_1080', phrases: ['автопарк'] },
    { stopId: 'st_1049', phrases: ['житомирська станція', 'станція житомирська'] },
    { stopId: 'st_1031', phrases: ['подільський', 'коростень подільський'] },
    { stopId: 'st_1015', phrases: ['водосховище', 'поліське'] },
    { stopId: 'st_1048', phrases: ['білокоровицьке'] },
    { stopId: 'st_1061', phrases: ['цегельний', 'цегельня'] },
    { stopId: 'st_1037', phrases: ['швейна'] },
    { stopId: 'st_1016', phrases: ['парк', 'древлянський', 'островського'] },
    { stopId: 'st_1055', phrases: ['стадіон', 'локомотив'] },
    { stopId: 'st_1104', phrases: ['виконком', 'міськвиконком'] },
    { stopId: 'st_1038', phrases: ['суд', 'суду', 'суді', 'дім правосуддя'] },
    { stopId: 'st_1043', phrases: ['діагностичний'] },
];
/** Назва зупинки без уточнень у дужках — як `stopBaseName` у nlu/stopPlaces.ts */
function korostenBaseName(name) {
    return name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}
/** Технічні точки геометрії маршруту («№5 т.3») — не зупинки для людей */
function isKorostenPassengerStop(s) {
    return !s.name.trim().startsWith('№');
}
/**
 * Місця Коростеня: пасажирські зупинки з однаковою назвою (обидва боки дороги) — одне місце; id місця — найменший
 * id його зупинок. Цим id словник у браузері й Claude називають місце однаково.
 */
function korostenStopGroups(stops) {
    const byBase = new Map();
    for (const s of [...stops].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
        if (!isKorostenPassengerStop(s))
            continue;
        const base = korostenBaseName(s.name);
        if (!base)
            continue;
        byBase.set(base, [...(byBase.get(base) ?? []), s.id]);
    }
    return [...byBase].map(([label, stopIds]) => ({ id: stopIds[0], label, stopIds }));
}
/** Службові слова назви: «вул.», «м/н», «кафе», «(на вимогу)» — без них назви Google і наші збігаються */
const NAME_SKIP = new Set(['вул', 'вулиця', 'пров', 'провулок', 'мн', 'кафе', 'зупинка', 'на', 'вимогу', 'ім']);
/** Значущі слова назви: нижній регістр, без лапок і ініціалів; російське «-ский» → «-ський» («Ковельский парк») */
function korostenNameWords(name) {
    const text = name.toLowerCase().replace(/ё/g, 'е').replace(/[’ʼ`]/g, "'");
    return (text.match(/[\p{L}']+|\d+/gu) ?? [])
        .map((w) => w.replace(/ский$/, 'ський').replace(/ская$/, 'ська'))
        .filter((w) => /^\d+$/.test(w) || (w.length > 1 && !NAME_SKIP.has(w)));
}
/**
 * Назва місця чи зупинки (наприклад, зупинка з відповіді Google: «вул. Гастелло», «Міська лікарня», «м/н Пашини») →
 * id місця Коростеня (як у `korostenStopGroups`); null — такої зупинки в нас нема («Агромаш»).
 * `same` — ті самі значущі слова, що в назві зупинки, у дужках її назви («Гастелло») чи в народній назві;
 * `contains` — назва містить усі слова зупинки («Загальноосвітня школа №1» → «Школа №1»), як фраза в розборі сторінки.
 */
function korostenStopForName(stops, name, how = 'same', 
// народні назви міста: Коростеня типово, Львова — `LVIV_ALIASES` (lvivPlaces.ts)
aliases = exports.KOROSTEN_ALIASES) {
    const want = new Set(korostenNameWords(name));
    if (!want.size)
        return null;
    const nameOf = new Map(stops.map((s) => [s.id, s.name]));
    for (const g of korostenStopGroups(stops)) {
        const forms = [korostenNameWords(g.label)];
        for (const id of g.stopIds)
            for (const m of (nameOf.get(id) ?? '').matchAll(/\(([^)]*)\)/g))
                forms.push(korostenNameWords(m[1]));
        for (const a of aliases)
            if (g.stopIds.includes(a.stopId))
                for (const p of a.phrases)
                    forms.push(korostenNameWords(p));
        for (const f of forms) {
            if (!f.length || !f.every((w) => want.has(w)))
                continue;
            if (how === 'contains' || new Set(f).size === want.size)
                return g.id;
        }
    }
    return null;
}
