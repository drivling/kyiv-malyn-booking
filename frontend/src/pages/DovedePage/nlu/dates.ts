/**
 * Дата словами в питанні: «31 грудня», «на 1-ше січня», «тридцять першого грудня», «6 января», «31.12.2026», «31 числа».
 * Дату вирізаємо з тексту ще до розбору місць і часу: інакше «на 5 січня» ставало годиною 05:00, а «на Лісову 31
 * грудня» — будинком 31. Коротке «31.12» розбирає сам `parseLocal`. Чистий модуль, «сьогодні» передають ззовні.
 */
import { normalizeWord } from './normalize';

const WORD = `[\\p{L}']`;

/** Родовий і називний відмінки українською й російською та звичні скорочення; порядок — місяці року */
const MONTHS = [
  'січ(?:ня|ень)?|январ[яь]|янв',
  'лют(?:ого|ий)|феврал[яь]|февр?',
  'берез(?:ня|ень)|март[а]?',
  'квіт(?:ня|ень)|апрел[яь]',
  'трав(?:ня|ень)|ма[яй]',
  'черв(?:ня|ень)|июн[яь]',
  'лип(?:ня|ень)|июл[яь]',
  'серп(?:ня|ень)|август[а]?',
  'верес(?:ня|ень)|сентябр[яь]|сент',
  'жовт(?:ня|ень)|октябр[яь]|окт',
  'листопад[а]?|ноябр[яь]|нояб',
  'груд(?:ня|ень)?|декабр[яь]|дек',
];
const MONTH = MONTHS.map((m) => `(${m})`).join('|');

/** Порядкові 1–20 і 30: основа → число; закінчення — середній рід і родовий («перше / першого», «первое / первого») */
const ORDINALS: Array<[string, number]> = [
  ['перш|перв', 1], ['друг|втор', 2], ['трет', 3], ['четверт', 4], ["п'ят|пят", 5], ['шост|шест', 6], ['сьом|седьм', 7], ['восьм', 8],
  ["дев'ят|девят", 9], ['десят', 10], ['одинадцят|одиннадцат', 11], ['дванадцят|двенадцат', 12], ['тринадцят|тринадцат', 13],
  ['чотирнадцят|четырнадцат', 14], ["п'ятнадцят|пятнадцат", 15], ['шістнадцят|шестнадцат', 16], ['сімнадцят|семнадцат', 17],
  ['вісімнадцят|восемнадцат', 18], ["дев'ятнадцят|девятнадцат", 19], ['двадцят|двадцат', 20], ['тридцят|тридцат', 30],
];
const ORDINAL_END = '(?:є|е|ього|его|ого|ое|ье)';
const ORDINAL = `(?:${ORDINALS.map(([stem]) => stem).join('|')})${ORDINAL_END}`;
const SPOKEN_DAY = `(?:(?:двадцять|двадцать|тридцять|тридцать)\\s+)?${ORDINAL}`;
/** «31», «31-го», «1-ше», «31-е» */
const DIGIT_DAY = `\\d{1,2}(?:\\s?-?\\s?(?:ого|го|ше|ге|тє|те|ме|ое|е)(?!${WORD}))?`;
const DAY = `(?:${DIGIT_DAY}|${SPOKEN_DAY})`;
const YEAR = `(?:\\s+(20\\d{2})(?!\\d)(?:\\s*(?:року|рік|года|год|р|г)(?!${WORD})\\.?)?)?`;
/** «на 31 грудня» — прийменник належить даті, а не наступному місцю */
const PREP = `(?:(?<![\\p{L}'])(?:на|в|у|до|к|з|із|с|со|від|от)\\s+)?`;
/** «6 або 7 січня», «6–7 січня»: беремо перший день */
const LIST = `(?:(\\d{1,2})\\s*(?:-|–|—|або|чи|или|і|й|та|и)\\s*)?`;

const NAMED_RE = new RegExp(`(${PREP})(?<![\\p{L}'\\d.:/])${LIST}(${DAY})\\s*(?:${MONTH})(?!${WORD})\\.?${YEAR}`, 'gu');
/** «31.12.2026», «31.12.26» */
const NUMERIC_RE = new RegExp(`${PREP}(?<![\\d.:/])(\\d{1,2})\\.(\\d{1,2})\\.(20\\d{2}|\\d{2})(?![\\d.:])(?:\\s*(?:року|года|р|г)(?!${WORD})\\.?)?`, 'gu');
/** «31 числа», «тридцять першого числа» */
const MONTHDAY_RE = new RegExp(`${PREP}(?<![\\p{L}'\\d.:/])(${DAY})\\s+числ[ао](?!${WORD})`, 'gu');
/** «поїхати 31-го»: без місяця й слова «числа» — лише коли далі нічого, прийменник, час чи транспорт і це не номер чогось */
const BARE_RE = new RegExp(
  `(${PREP})(?<![\\p{L}'\\d.:/])(\\d{1,2})\\s?-\\s?(?:го|ше|ге|те|е)(?!${WORD})(?=\\s*(?:$|[,.?!]|(?:з|із|зі|від|до|в|у|на|о|об|після|из|от|с|к|зранку|вранці|ввечері|вдень|утром|вечером|днем|електричк|маршруткою|попутк)))`,
  'gu',
);
const NOT_DAY_BEFORE_RE = /(?:^|[^\p{L}])(?:крім|окрім|кроме|без|№|#|номер\p{L}*|маршрут\p{L}*|автобус\p{L}*|трамва\p{L}*|тролейбус\p{L}*)\s*$/u;

/** Дати, якими названо вулиці Малина, Коростеня, Львова й Києва: «до 1 Травня», «на 8 Березня» */
const STREET_DAYS = new Set(['1.5', '8.3', '9.5', '25.10', '24.8', '16.7', '1.12', '1.11']);
const STREET_BEFORE_RE = /(?:^|[^\p{L}])(?:вул|вулиц\p{L}*|ул|улиц\p{L}*|пров|провул\p{L}*|переул\p{L}*|площ\p{L}*|просп\p{L}*|зупин\p{L}*|остановк\p{L}*)\.?\s*$/u;
/** Скільки днів наперед «на 8 березня» — ще дата, а не вулиця */
const STREET_DATE_NEAR = 30;

/** Згадано день, якого словник не читає: свято, вихідні, «через три дні», місяць без числа */
const UNREAD_RE = new RegExp(
  [
    // «1 Травня», «25 Жовтня» з числом попереду — це вже вирішив `findDates`: вулиця
    `(?<![\\p{L}']|\\d\\s*(?:-?\\s?го\\s+)?)(?:січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня|января|февраля|апреля|июня|июля|августа|сентября|октября|ноября|декабря)(?!${WORD})`,
    `(?<!${WORD})(?:на|в|у|перед|під|під час|після|после|под)\\s+(?:нов(?:ий|ого|им|ый|ым)\\s+(?:р(?:ік|оку|оком)|год[ау]?|годом)|різдв(?:о|а|і|ом)|рождеств(?:о|а|е|ом)|свят(?:а|ах|ами|вечір|вечора)?|праздник(?:и|ах|ов|ами)?|вихідн\\p{L}*|выходн\\p{L}*|січні|лютому|березні|квітні|травні|червні|липні|серпні|вересні|жовтні|листопаді|грудні|январе|феврале|марте|апреле|июне|июле|августе|сентябре|октябре|ноябре|декабре)(?!${WORD})`,
    `(?<!${WORD})через\\s+(?:\\d+\\s+|\\p{L}+\\s+)?(?:день|дні|днів|дня|дней|тиждень|тижні|тижнів|неделю|недели|недель)(?!${WORD})`,
    `(?<!${WORD})(?:на\\s+)?(?:наступн\\p{L}+|следующ\\p{L}+)\\s+(?:тижн|недел)\\p{L}*`,
  ].join('|'),
  'u',
);

export interface DateMention {
  /** 'YYYY-MM-DD'; null — такого дня немає («31 листопада») або рік уже минув */
  iso: string | null;
  start: number;
  end: number;
  /** так само зветься вулиця, і до цього дня ще далеко: зупинка з такою назвою важливіша */
  streetLike?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

function isoOf(y: number, mo: number, d: number): string | null {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return mo >= 1 && mo <= 12 && d >= 1 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
}

/** Найближча така дата, починаючи з сьогодні: «1 січня» в грудні — вже наступний рік */
export function nextDate(today: string, mo: number, d: number): string | null {
  const y = Number(today.slice(0, 4));
  return [isoOf(y, mo, d), isoOf(y + 1, mo, d)].find((iso) => iso != null && iso >= today) ?? null;
}

function nextMonthDay(today: string, d: number): string | null {
  const [y, m] = today.split('-').map(Number);
  for (let k = 0; k < 3; k++) {
    const iso = isoOf(y + Math.floor((m - 1 + k) / 12), ((m - 1 + k) % 12) + 1, d);
    if (iso && iso >= today) return iso;
  }
  return null;
}

/** «31», «31-го», «тридцять першого» → 31 */
function dayNumber(said: string): number {
  const digits = /^\d{1,2}/.exec(said);
  if (digits) return Number(digits[0]);
  const words = said.split(/\s+/);
  const last = words[words.length - 1];
  const unit = ORDINALS.find(([stem]) => new RegExp(`^(?:${stem})${ORDINAL_END}$`, 'u').test(last))?.[1] ?? 0;
  if (words.length === 1) return unit;
  return unit < 10 ? (words[0].startsWith('тридц') ? 30 : 20) + unit : 0;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Усі дати словами в порядку появи; `today` немає — дати не рахуємо, лише місця в тексті (назви вулиць — ні) */
export function findDates(text: string, today: string | null): DateMention[] {
  // normalizeWord міняє символи один на один — позиції ті самі, що в тексті
  const t = normalizeWord(text);
  const out: DateMention[] = [];
  const add = (m: RegExpMatchArray, iso: string | null, streetLike = false) => {
    const start = m.index ?? 0;
    const end = start + m[0].trimEnd().length;
    if (!out.some((x) => start < x.end && end > x.start)) out.push({ iso, start, end, ...(streetLike ? { streetLike } : {}) });
  };
  for (const m of t.matchAll(NAMED_RE)) {
    const mo = m.slice(4, 16).findIndex(Boolean) + 1;
    const day = dayNumber(m[3]);
    const d = m[2] && Number(m[2]) >= 1 && Number(m[2]) < day ? Number(m[2]) : day;
    const year = m[16] ? Number(m[16]) : null;
    const iso = today == null ? null : year ? isoOf(year, mo, d) : nextDate(today, mo, d);
    const street = !year && STREET_DAYS.has(`${day}.${mo}`);
    const soon = today != null && iso != null && daysBetween(today, iso) <= STREET_DATE_NEAR;
    if (street) {
      const near = soon && /^(?:на|в|у)\s/.test(m[1]);
      if (STREET_BEFORE_RE.test(t.slice(0, (m.index ?? 0) + m[1].length)) || (m[1] && !near)) continue;
    }
    add(m, iso != null && today != null && iso < today ? null : iso, street && !soon);
  }
  for (const m of t.matchAll(NUMERIC_RE)) {
    const iso = isoOf(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]));
    add(m, today != null && iso != null && iso >= today ? iso : null);
  }
  for (const m of t.matchAll(MONTHDAY_RE)) add(m, today == null ? null : nextMonthDay(today, dayNumber(m[1])));
  for (const m of t.matchAll(BARE_RE)) {
    // «з 2-го до вокзалу», «крім 5-го» — не день
    if (/^(?:з|із|с|со|від|от|до|к)\s/.test(m[1]) || NOT_DAY_BEFORE_RE.test(t.slice(0, m.index ?? 0))) continue;
    add(m, today == null ? null : nextMonthDay(today, Number(m[2])));
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Той самий текст, де замість дат — пробіли: позиції решти слів не міняються */
export function maskDates(text: string, dates: Array<{ start: number; end: number }> = findDates(text, null)): string {
  return dates.reduce((s, d) => s.slice(0, d.start) + ' '.repeat(d.end - d.start) + s.slice(d.end), text);
}

/** День, якого словник не прочитав («на Новий рік», «у вихідні», «через три дні»), — щоб він не став місцем і не загубився */
export function findUnreadDate(text: string): { start: number; end: number } | null {
  const m = UNREAD_RE.exec(normalizeWord(text));
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/** Голос: «тридцять першого грудня» → «31 грудня», поки решта правил не розібрала числа поодинці */
export function dateWordsToDigits(text: string): string {
  const re = new RegExp(`(?<![\\p{L}'\\d])(${SPOKEN_DAY})(?=\\s+(?:(?:${MONTHS.join('|')})(?!${WORD})|числ[ао](?!${WORD})))`, 'gu');
  let out = '';
  let at = 0;
  for (const m of normalizeWord(text).matchAll(re)) {
    const d = dayNumber(m[1]);
    if (!d) continue;
    out += text.slice(at, m.index) + d;
    at = (m.index ?? 0) + m[0].length;
  }
  return out + text.slice(at);
}
