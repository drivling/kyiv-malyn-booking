/**
 * Місцевий розбір питання — миттєво, без мережі (Docs/dovede-roadmap.md, принцип 2).
 * Розуміє прийменники «з/до/в/на», місця словника, день і час, вид транспорту; решту лишає Claude (фаза 2).
 */
import {
  DETAIL_TO_PREPS,
  FILLERS,
  FROM_PREPS,
  HOUR_PREPS,
  NOT_DETAIL_RE,
  STATION_WORD_RE,
  STREET_WORDS,
  TO_PREPS,
  farDetails,
  kyivKnown,
  nominative,
  prepBefore,
  type FarDetail,
} from './cityDetail';
import { CITY_LABEL, findPlaceByToken, type GazetteerPlace, placeById } from './gazetteer';
import { findDates, findUnreadDate, maskDates, nextDate, type DateMention } from './dates';
import { normalizeWord, tokenize, type Token } from './normalize';
import { matchMetro, type MetroMatch } from './kyivMetro';
import { matchRing, type RingMatch } from './kyivRing';
import { resolvePlace } from './places';
import { findRouteMentions, type RouteLike } from './routes';
import { matchSynonym } from './synonyms';
import { matchStopPlace, type StopPlace } from './stopPlaces';
import { landmarkPlace, matchLandmark } from './landmarks';
import { matchStreet, streetPlace, streetPlaceId, streetWins } from './streets';
import type { KyivNow, LocalParse, ParseSpan, PlaceRef, TripIntent, TripMode, TripWhen } from './types';

const MODE_STEMS: Array<[TripMode | 'bus', string[]]> = [
  ['elektrichka', ['електрич', 'електріч', 'электрич', 'потяг', 'поїзд', 'поезд', 'кільцев', 'кольцев', 'експрес', 'экспресс', 'express']],
  ['marshrutka', ['маршрутк', 'маршрутой', 'зубаст']],
  ['poputka', ['попутк', 'попутн', 'блаблакар', 'blablacar']],
  ['bus', ['автобус']],
];

/** ISO-день тижня: пн = 1 … нд = 7 */
const WEEKDAYS: Array<[string, number]> = [
  ['понеділ', 1], ['понедел', 1], ['вівтор', 2], ['вторн', 2], ['серед', 3], ['сред', 3], ['четвер', 4],
  ["п'ятниц", 5], ['пятниц', 5], ['субот', 6], ['неділ', 7], ['воскрес', 7],
];

const PART_START: Record<NonNullable<TripWhen['part']>, number> = { morning: 5 * 60, day: 11 * 60, evening: 17 * 60 };
const PART_END: Record<NonNullable<TripWhen['part']>, number> = { morning: 11 * 60, day: 17 * 60, evening: 23 * 60 };

const ARRIVE_RE = /^(бути|буду|встигн|быть|успет)/;
const PRICE_RE = /^(кошту|коштує|стоит|стоимост|ціна|ціну|цена|вартіст|почем)/;
const CONTACT_RE = /^(телефон|номер|подзвон|позвон|дзвонит|звонит|контакт|диспетчер)/;
const OTHER_RE = /^(погод|курс|новин|температур|дощ|снiг|сніг|снег)/;
const CITY_WORD_RE = /^(київ|києв|киев|малин|житомир|коростен|kyiv|malyn)/;

const pad = (n: number) => String(n).padStart(2, '0');

function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

function dayFromOffset(now: KyivNow, offset: number): string {
  if (offset === 0) return 'today';
  if (offset === 1) return 'tomorrow';
  return addDays(now.date, offset);
}

interface PlaceHit {
  place: GazetteerPlace;
  token: Token;
  spanStart: number;
  role: 'from' | 'to' | null;
}

// ─── Поїздка всередині далекого міста ─────────────────────────────────────────────────────────

/** Місто як місце, де людина вже є: «у Києві», «в Житомирі», «по Києву», «Києвом» або назва на початку («Київ, …») */
const IN_CITY_RE: Array<[RegExp, 'city.Kyiv' | 'city.Zhytomyr', 'locative' | 'bare']> = [
  [/^(києві|киеве|києвом|киевом)$/, 'city.Kyiv', 'locative'],
  [/^(житомирі|житомире|житомиром)$/, 'city.Zhytomyr', 'locative'],
  [/^(київ|киев)$/, 'city.Kyiv', 'bare'],
  [/^(житомир)$/, 'city.Zhytomyr', 'bare'],
];
const BY_PREPS = new Set(['по']);
const STATION_FILLERS = new Set(['метро', 'м', 'ст', 'станції', 'станція', 'станции', 'станция', 'платформи', 'платформа']);
/** Інше місто в питанні — це вже поїздка між містами, не всередині одного */
const OTHER_CITY_RE = /^(малин|коростен|korosten|malyn|київ|києв|киев|kyiv|житомир|zhytomyr)/;

interface InCity {
  cityId: 'city.Kyiv' | 'city.Zhytomyr';
  /** індекс назви міста серед слів */
  cityIndex: number;
  details: FarDetail[];
}

/** Слова місця від `first`: до п'яти слів, номер будинку закінчує; прийменник, час, транспорт чи відоме місце — межа */
function placeWords(toks: Token[], first: number, known: (i: number) => boolean, stopAt: Set<number>): number {
  let j = first;
  let words = 0;
  while (j < toks.length && j - first < 6 && !stopAt.has(j)) {
    const t = toks[j];
    if (/^\d/.test(t.n)) {
      if (!words || /[:.]/.test(t.n) || (toks[j + 1] && /^(ранку|вечора|годин|утра|вечера|дня|ночі|ночи)/.test(toks[j + 1].n))) break;
      j++;
      break;
    }
    if (FROM_PREPS.has(t.n) || TO_PREPS.has(t.n) || DETAIL_TO_PREPS.has(t.n) || HOUR_PREPS.has(t.n) || BY_PREPS.has(t.n)) break;
    if (NOT_DETAIL_RE.test(t.n)) break;
    // «з метро Хрещатик», «від станції Почайна» — це станція, її знає звичайний розбір
    if (STATION_FILLERS.has(t.n)) break;
    if (!STREET_WORDS.has(t.n)) {
      if (known(j)) break;
      words++;
    }
    j++;
  }
  return words ? j : first;
}

/**
 * «У Києві з Предславинської 28 на Севастопольську площу», «по Житомиру від Польової 12 до Житнього ринку»,
 * «Київ предславинська 28 севастопільська площа»: обидва кінці — місця всередині одного далекого міста.
 * Лише коли місто названо як «де» (а не «куди / звідки»), іншого міста в питанні немає і хоча б одне місце словами є.
 * Без прийменників («Київ предславинська 28 севастопільська площа») ділимо за номером будинку: до нього — звідки.
 * Відоме місце (метро, вокзал) лишається звичайному розбору — тоді словами лише другий кінець.
 */
function inCityTrip(text: string, toks: Token[], known: (i: number) => boolean): InCity | null {
  let found: { index: number; cityId: InCity['cityId']; kind: 'locative' | 'bare' } | null = null;
  for (let i = 0; i < toks.length; i++) {
    const hit = IN_CITY_RE.find(([re]) => re.test(toks[i].n));
    if (hit) {
      const prev = toks[i - 1];
      // «до Києва», «в Київ», «з Житомира» — це між містами (farDetails); «по Києву» — у місті
      const byPrep = prev && BY_PREPS.has(prev.n);
      const corridor = prev && (FROM_PREPS.has(prev.n) || TO_PREPS.has(prev.n)) && hit[2] === 'bare';
      if (corridor) return null;
      if (found) return null;
      found = { index: i, cityId: hit[1], kind: byPrep ? 'locative' : hit[2] };
      continue;
    }
    if (/^(києву|киеву|житомиру)$/.test(toks[i].n) && toks[i - 1] && BY_PREPS.has(toks[i - 1].n)) {
      if (found) return null;
      found = { index: i, cityId: toks[i].n.startsWith('житомир') ? 'city.Zhytomyr' : 'city.Kyiv', kind: 'locative' };
      continue;
    }
    if (OTHER_CITY_RE.test(toks[i].n)) return null;
  }
  if (!found) return null;
  const city = found;
  const blocked = new Set([city.index, city.index - 1]);
  const details: FarDetail[] = [];
  const take = (role: 'from' | 'to', first: number, end: number, withPrep: boolean) => {
    const said = text.slice(toks[first].start, toks[end - 1].end).replace(/\s+/g, ' ').trim();
    const body = withPrep ? said.replace(/[\p{L}'’ʼ]+/gu, nominative) : said;
    const skip = new Set<number>();
    for (let k = withPrep ? first - 1 : first; k < end; k++) skip.add(k);
    details.push({ role, cityId: city.cityId, text: body, start: toks[first].start, end: toks[end - 1].end, skip });
  };
  // з прийменниками: «з …» — звідки, «на / до / в …» — куди
  for (let i = 0; i < toks.length; i++) {
    if (blocked.has(i) || blocked.has(i + 1)) continue;
    const t = toks[i];
    const role = FROM_PREPS.has(t.n) ? 'from' : TO_PREPS.has(t.n) || DETAIL_TO_PREPS.has(t.n) ? 'to' : null;
    if (!role || details.some((d) => d.role === role)) continue;
    const end = placeWords(toks, i + 1, known, blocked);
    if (end > i + 1) {
      take(role, i + 1, end, true);
      i = end - 1;
    }
  }
  // без прийменників — лише одразу після назви міста на початку питання: до номера будинку — звідки, далі — куди
  if (!details.length && city.kind === 'bare' && city.index === 0) {
    const a = placeWords(toks, 1, known, blocked);
    if (a > 1) {
      const numbered = /^\d/.test(toks[a - 1].n);
      const b = numbered ? placeWords(toks, a, known, blocked) : a;
      if (numbered && b > a) {
        take('from', 1, a, false);
        take('to', a, b, false);
      } else take('to', 1, a, false);
    }
  }
  if (!details.length) return null;
  return { cityId: city.cityId, cityIndex: city.index, details };
}

/** `stops` — зупинки з розкладу міста (`buildStopPlaces`): «Поворот на Коновальця», «Чорновола 36»… */
/** Рід закладу перед назвою орієнтира: «кафе», «магазину», «аптеки», «супермаркет»… (нормалізовані слова) */
const LANDMARK_KIND_RE = /^(кафе|кав.ярн|ресторан|магазин|супермаркет|маркет|аптек|бар|піцер|їдальн|салон|банк|заправк|азс)/;

/** «31.12 або 2.01», «31.12–2.01»: перед другою датою — сполучник чи риска */
const DATE_LIST_RE = /(?:[,–—-]|(?<!\p{L})(?:або|чи|или|і|й|та|и|по|до))\s*$/u;
/** Скільки днів наперед друга дата в такому переліку — ще дата, а не час */
const DATE_LIST_NEAR = 30;

/**
 * «19.05» — час чи дата? Час, коли такої дати не буває («19.30»), коли так сказано («о 19.05», «7.05 ранку») або коли
 * день уже названо іншими словами («завтра 8.05»). Решта («31.12», «на 9.05», «у суботу 2.01») — дата.
 */
function isDotTime(text: string, toks: Token[], i: number, today: string, dayKnown: boolean): boolean {
  const m = /^(\d{1,2})\.(\d{2})$/.exec(toks[i].n);
  if (!m) return false;
  const [h, min] = [Number(m[1]), Number(m[2])];
  if (h > 23 || min > 59) return false;
  if (min < 1 || min > 12 || h < 1) return true;
  if (/^(?:о|об|в|годин[аиіу])$/.test(toks[i - 1]?.n ?? '')) return true;
  if (h <= 12 && /^(?:ранку|утра|вечора|вечера|дня|ночі|ночи)$/.test(toks[i + 1]?.n ?? '')) return true;
  const iso = nextDate(today, min, h);
  if (dayKnown) return !(iso && iso <= addDays(today, DATE_LIST_NEAR) && DATE_LIST_RE.test(normalizeWord(text.slice(0, toks[i].start))));
  for (const t of toks) {
    const wd = WEEKDAYS.find(([stem]) => t.n.startsWith(stem));
    if (wd) return !iso || isoWeekday(iso) !== wd[1];
    const offset = /^(?:післязавтр|послезавтр)/.test(t.n) ? 2 : t.n.startsWith('завтра') ? 1 : /^(?:сьогодн|сегодн)/.test(t.n) ? 0 : null;
    if (offset != null) return iso !== addDays(today, offset);
  }
  return false;
}

/** «Пашини — 1 Травня»: зупинка з назвою-датою, а не день */
function isStopName(text: string, d: DateMention, stops: StopPlace[]): boolean {
  if (!stops.length) return false;
  const toks = tokenize(text);
  const i = toks.findIndex((t) => t.start >= d.start);
  return i >= 0 && matchStopPlace(stops, toks, i) != null;
}

export function parseLocal(said: string, now: KyivNow, stops: StopPlace[] = [], routes: RouteLike[] = []): LocalParse {
  // Дата словами («31 грудня») — раніше за місця й час; далі розбираємо текст без неї, позиції слів ті самі
  const dates = findDates(said, now.date).filter((d) => !d.streetLike || !isStopName(said, d, stops));
  const unread = dates.length ? null : findUnreadDate(said);
  const text = maskDates(said, unread ? [unread] : dates);
  const allToks = tokenize(text);
  // У Києві відоме місце (метро, вокзал, «Святошин») лишається собою; у Житомирі словник місць не має —
  // слово, схоже на малинську вулицю («Польова»), там означає житомирську
  // Коростень: слово, з якого починається зупинка переданого словника Коростеня, лишається зупинкою (у словнику
  // Малина таких немає — там слова після «в Коростень» ідуть місцем словами, а зупинку впізнає коростенський розбір)
  const korostenStops = stops.filter((s) => s.place.city === 'Korosten');
  const details = farDetails(text, allToks, (i, cityId) =>
    cityId === 'city.Kyiv'
      ? kyivKnown(allToks, i) || Boolean(matchSynonym(allToks, i))
      : cityId === 'city.Korosten' && korostenStops.length > 0 && Boolean(matchStopPlace(korostenStops, allToks, i)),
  );
  // «У Києві з Предславинської 28 на Севастопольську площу» — обидва кінці в одному місті (лише Київ знає свої місця)
  const inCity = details.length
    ? null
    : inCityTrip(text, allToks, (i) => {
        const t = allToks[i];
        const place = findPlaceByToken(t.n);
        // «з вокзалу в Києві» — вокзал знає звичайний розбір (у Києві це Київ-Пасажирський)
        if (STATION_WORD_RE.test(t.n)) return true;
        return Boolean(place && place.city === 'Kyiv' && !place.isCity) || Boolean(matchMetro(allToks, i)) || Boolean(matchRing(allToks, i)) || Boolean(matchSynonym(allToks, i));
      });
  if (inCity) details.push(...inCity.details);
  const hidden = new Set<number>(inCity ? [inCity.cityIndex] : []);
  for (const d of details) d.skip.forEach((k) => hidden.add(k));
  const toks = hidden.size ? allToks.filter((_, k) => !hidden.has(k)) : allToks;
  // «автобус №5», «9-ка» — раніше за все інше: цифра маршруту не має стати часом, а «маршрутка 7» — маршруткою на Київ
  const routeMentions = findRouteMentions(text, routes);
  const spans: ParseSpan[] = dates.map((d) => ({ start: d.start, end: d.end, kind: d.iso ? 'when' : 'unknown' }));
  if (unread) spans.push({ ...unread, kind: 'unknown' });
  let badDate = dates.length > 0 && dates.every((d) => !d.iso);
  const hits: PlaceHit[] = [];
  const modes: Array<TripMode | 'bus'> = [];
  const unknown: string[] = [];
  let unknownRole: 'from' | 'to' | null = null;
  // обʼєкт, а не let: присвоєння в assign() TypeScript інакше «звужує» до null
  const st: { from: GazetteerPlace | null; to: GazetteerPlace | null; lastRole: 'from' | 'to' | null } = { from: null, to: null, lastRole: null };
  let dayOffset: number | null = null;
  let explicitDate: string | null = dates.find((d) => d.iso)?.iso ?? null;
  let time: string | null = null;
  let timeByDeadline = false;
  let part: TripWhen['part'] | undefined;
  const wantsArrive = toks.some((t) => ARRIVE_RE.test(t.n));

  const assign = (role: 'from' | 'to', place: GazetteerPlace, hit: PlaceHit) => {
    const cur = st[role];
    let p = place;
    // «до Києва на вокзал» — вокзал київський
    if (p.id === 'malyn.vokzal' && cur?.city === 'Kyiv') p = placeById('kyiv.pas') ?? p;
    hit.place = p;
    // конкретніше місце того самого міста не замінюємо загальним «Малин»
    // «з Малина до Видубичів на автостанцію»: їдуть з Малина до точки в Києві — «автостанція» вже київська, не наша
    const kyivDetail = role === 'to' && cur != null && cur.city === 'Kyiv' && !cur.isCity && p.city === 'Malyn' && st.from?.city === 'Malyn';
    const keep = kyivDetail || (cur && cur.city === p.city && !cur.isCity && p.isCity);
    if (!keep) st[role] = p;
    hit.role = role;
    st.lastRole = role;
  };

  /** Станція метро чи міської електрички як місце: роль за прийменником, без нього — розставимо після циклу, як і міста */
  const takeMetro = (m: MetroMatch | RingMatch, i: number): boolean => {
    const place = resolvePlace(m.station.id);
    if (!place) return false;
    const first = toks[i];
    const lastTok = toks[m.end];
    const whole: Token = { raw: text.slice(first.start, lastTok.end), n: first.n, start: first.start, end: lastTok.end };
    const hit: PlaceHit = { place, token: whole, spanStart: m.marked ? toks[i - 1].start : first.start, role: null };
    hits.push(hit);
    const prep = prepBefore(toks, i);
    if (prep && FROM_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('from', place, hit); }
    else if (prep && TO_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('to', place, hit); }
    else {
      // «з Києва (Позняки)» — те саме місто без прийменника → уточнення
      const cur = st.lastRole ? st[st.lastRole] : null;
      if (st.lastRole && cur && cur.city === 'Kyiv') assign(st.lastRole, place, hit);
    }
    return true;
  };

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const prev = toks[i - 1];
    const next = toks[i + 1];
    const n = t.n;
    if (routeMentions.some((m) => t.start >= m.start && t.end <= m.end)) continue;

    // Синонім з адмінки («епіцентр» → місце): власник навчив саме так, тому він сильніший за решту словників
    const taught = matchSynonym(toks, i);
    if (taught) {
      const lastTok = toks[taught.end];
      const whole: Token = { raw: text.slice(t.start, lastTok.end), n, start: t.start, end: lastTok.end };
      const hit: PlaceHit = { place: taught.place, token: whole, spanStart: t.start, role: null };
      hits.push(hit);
      const prep = prepBefore(toks, i);
      if (prep && FROM_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('from', hit.place, hit); }
      else if (prep && TO_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('to', hit.place, hit); }
      i = taught.end;
      continue;
    }

    // Станція київського метро зі словом «метро / м. / ст.» попереду — раніше за зупинки й вулиці Малина:
    // «до метро Лісова» — це Київ, навіть якщо в Малині є вулиця Лісова
    const marked = matchMetro(toks, i);
    if (marked?.marked && takeMetro(marked, i)) {
      i = marked.end;
      continue;
    }
    // Станція міської електрички з кількох слів («Караваєві Дачі», «Київ-Волинський», «вокзал Дарниця») — теж
    // раніше за решту: інакше «Київ» стане містом, а «вокзал» — вокзалом Малина
    const ringLong = matchRing(toks, i);
    if (ringLong && ringLong.end > i && takeMetro(ringLong, i)) {
      i = ringLong.end;
      continue;
    }

    // Назва зупинки з розкладу — кілька слів, тому раніше за час («до 14 ОМБ») і за прийменники («поворот на…»)
    const stop = stops.length ? matchStopPlace(stops, toks, i) : null;
    if (stop) {
      const lastTok = toks[stop.end];
      const whole: Token = { raw: text.slice(t.start, lastTok.end), n, start: t.start, end: lastTok.end };
      const hit: PlaceHit = { place: stop.entry.place, token: whole, spanStart: t.start, role: null };
      hits.push(hit);
      const prep = prepBefore(toks, i);
      if (prep && FROM_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('from', hit.place, hit); }
      else if (prep && TO_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('to', hit.place, hit); }
      i = stop.end;
      continue;
    }

    // Вулиця чи адреса без зупинки («з Городищанської 20», «до вул. Чапаєва») — лише після прийменника, слова
    // «вулиця» чи з номером будинку: прикметник посеред речення («нова маршрутка») вулицею не вважаємо
    // «з Малина на Теремки», «з Малина до Олімпійської»: людина вже сказала, що їде з міста, тож схожа назва —
    // станція метро, а не садок «Теремок» чи вулиця в Малині. Дослівна назва малинського місця лишається за Малином
    const leaving = st.from?.id === 'city.Malyn' && (matchMetro(toks, i) != null || matchRing(toks, i) != null);
    if (stops.length) {
      const street = leaving ? null : matchStreet(toks, i);
      const prep = street ? prepBefore(toks, i) : null;
      // орієнтир — лише після прийменника: назви крамниць — звичайні слова. «до кафе Пелікан», «до магазину Альянс» —
      // слово-рід перед назвою пропускаємо, якщо сама назва без нього не знайшлась
      const lmFound = prepBefore(toks, i) ? matchLandmark(toks, i) ?? (LANDMARK_KIND_RE.test(n) && i + 1 < toks.length ? matchLandmark(toks, i + 1) : null) : null;
      const lm = lmFound && (lmFound.exact || !leaving) ? lmFound : null;
      // довша назва закладу сильніша за вулицю з того самого слова: «до Слобідської гімназії»
      const lmLonger = lm != null && street != null && lm.end > street.end;
      const place = street && !lmLonger && (prep || street.explicit || street.house) && streetWins(street, n) ? streetPlace(streetPlaceId(street)) : undefined;
      if (street && place) {
        const lastTok = toks[street.end];
        const whole: Token = { raw: text.slice(t.start, lastTok.end), n, start: t.start, end: lastTok.end };
        const hit: PlaceHit = { place, token: whole, spanStart: t.start, role: null };
        hits.push(hit);
        if (prep && FROM_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('from', place, hit); }
        else if (prep && TO_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('to', place, hit); }
        i = street.end;
        continue;
      }
      // Орієнтир без зупинки («до АТБ», «в пенсійний фонд»)
      const lmPlace = lm ? landmarkPlace(lm.landmark.id) : undefined;
      if (lm && lmPlace) {
        const lmPrep = prepBefore(toks, i)!;
        const lastTok = toks[lm.end];
        const whole: Token = { raw: text.slice(t.start, lastTok.end), n, start: t.start, end: lastTok.end };
        const hit: PlaceHit = { place: lmPlace, token: whole, spanStart: lmPrep.start, role: null };
        hits.push(hit);
        assign(FROM_PREPS.has(lmPrep.n) ? 'from' : 'to', lmPlace, hit);
        i = lm.end;
        continue;
      }
    }

    // Час: «18:00», «о 19.05», «о 7», «до 9 ранку», «після 18», «о 7 вечора»
    const dotTime = isDotTime(text, toks, i, now.date, dates.length > 0 || explicitDate != null);
    const hourByPrep = /^\d{1,2}$/.test(n) && prev && HOUR_PREPS.has(prev.n);
    if (/^\d{1,2}:\d{2}$/.test(n) || dotTime || hourByPrep) {
      const [hRaw, mRaw] = n.split(/[:.]/);
      let h = Number(hRaw);
      const m = mRaw ? Number(mRaw) : 0;
      if (h > 23 || m > 59) continue;
      // «ранку / вечора / дня» після години — частина самого часу, а не окрема частина доби
      const qualifier = next && /^(ранку|утра|вечора|вечера|дня|ночі|ночи)$/.test(next.n) ? next : null;
      if (qualifier && /^(вечор|вечер)/.test(qualifier.n) && h < 12) h += 12;
      if (qualifier?.n === 'дня' && h >= 1 && h <= 6) h += 12;
      time = `${pad(h)}:${pad(m)}`;
      if (prev?.n === 'до') timeByDeadline = true;
      const startsAtPrep = prev && HOUR_PREPS.has(prev.n);
      spans.push({ start: startsAtPrep ? prev.start : t.start, end: (qualifier ?? t).end, kind: 'when' });
      if (qualifier) i++;
      continue;
    }
    // Дата «20.11»
    if (/^\d{1,2}\.\d{2}$/.test(n)) {
      const [d, mo] = n.split('.').map(Number);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        const iso = nextDate(now.date, mo, d);
        explicitDate ??= iso;
        // «30.02» — такого дня немає
        if (!iso) badDate = true;
        spans.push({ start: t.start, end: t.end, kind: iso ? 'when' : 'unknown' });
      }
      continue;
    }
    if (/^(післязавтр|послезавтр)/.test(n)) { dayOffset = 2; spans.push({ start: t.start, end: t.end, kind: 'when' }); continue; }
    if (/^завтра/.test(n)) { dayOffset = 1; spans.push({ start: t.start, end: t.end, kind: 'when' }); continue; }
    if (/^(сьогодн|сегодн|зараз|сейчас|найближч|ближайш)/.test(n)) { dayOffset = 0; spans.push({ start: t.start, end: t.end, kind: 'when' }); continue; }
    // «на Воскресенку» — станція електрички, а не «воскресенье»
    const wd = matchRing(toks, i) && !n.startsWith('воскресень') ? undefined : WEEKDAYS.find(([stem]) => n.startsWith(stem));
    if (wd) {
      dayOffset = (wd[1] - isoWeekday(now.date) + 7) % 7;
      const withPrep = prev && TO_PREPS.has(prev.n);
      spans.push({ start: withPrep ? prev.start : t.start, end: t.end, kind: 'when' });
      continue;
    }
    if (/^(зранку|вранці|вранци|утром|утра|ранку|зрання|рано)$/.test(n)) { part = 'morning'; spans.push({ start: t.start, end: t.end, kind: 'when' }); continue; }
    if (/^(ввечері|ввечери|вечером|вечора|вечера|ввечер|вечір)$/.test(n)) { part = 'evening'; spans.push({ start: t.start, end: t.end, kind: 'when' }); continue; }
    if (n.startsWith('робот') && prev && /^(після|после)$/.test(prev.n)) { part = 'evening'; spans.push({ start: prev.start, end: t.end, kind: 'when' }); continue; }
    if (/^(вдень|днем|удень)$/.test(n) || (n.startsWith('обід') && prev && /^(після|после)$/.test(prev.n))) {
      part = 'day';
      spans.push({ start: n.startsWith('обід') ? prev.start : t.start, end: t.end, kind: 'when' });
      continue;
    }
    const mode = MODE_STEMS.find(([, stems]) => stems.some((s) => n.startsWith(s)));
    if (mode) {
      if (!modes.includes(mode[0])) modes.push(mode[0]);
      spans.push({ start: t.start, end: t.end, kind: 'mode' });
      continue;
    }

    // Станція метро без слова «метро» («на Позняки», «з Лівобережної»). Місце кураторського словника з того ж
    // слова лишається за словником: у нього старі id («Святошин», «Академмістечко»)
    // Так само місце з Малина: «Дружба народів» там — крамниця, а не стара назва станції
    const sameInMalyn = matchLandmark(toks, i);
    const metro = !findPlaceByToken(n) && (!sameInMalyn || (leaving && !sameInMalyn.exact)) ? matchMetro(toks, i) ?? matchRing(toks, i) : null;
    if (metro && takeMetro(metro, i)) {
      i = metro.end;
      continue;
    }

    // Місця
    let place = findPlaceByToken(n);
    if (place) {
      if (place.id === 'malyn.vokzal' && toks.slice(i + 1, i + 3).some((x) => /^(києві|киеве|київськ|киевск|києва|киева)/.test(x.n))) {
        place = placeById('kyiv.pas') ?? place;
      }
      // «з автовокзалу Житомира», «вокзал у Житомирі» — це Житомир, а місць усередині нього словник не має
      if ((place.id === 'malyn.avtostantsiya' || place.id === 'malyn.vokzal') && toks.slice(i + 1, i + 3).some((x) => /^(житомир[аіу]?|житомире)$/.test(x.n))) {
        place = placeById('city.Zhytomyr') ?? place;
      }
      const hit: PlaceHit = { place, token: t, spanStart: t.start, role: null };
      hits.push(hit);
      const isLocative = place.locative?.some((l) => n.startsWith(l)) ?? false;
      const lastRole = st.lastRole;
      const cur = lastRole ? st[lastRole] : null;
      // «з вокзалу в Києві», «до автостанції в Малині» — місцевий відмінок уточнює вже назване
      if (isLocative && lastRole && cur && cur.city === place.city) {
        hit.role = lastRole;
        continue;
      }
      // «вокзал у Києві» без прийменника перед місцем: «у Києві» уточнює щойно назване, а не задає «куди»
      const before = hits[hits.length - 2];
      if (isLocative && before && before.role === null && !before.place.isCity && before.place.city === place.city) {
        hits.pop();
        continue;
      }
      const prep = prepBefore(toks, i);
      if (prep && FROM_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('from', place, hit); continue; }
      if (prep && TO_PREPS.has(prep.n)) { hit.spanStart = prep.start; assign('to', place, hit); continue; }
      // «з Києва (Святошин)» — без прийменника, те саме місто → уточнення
      if (lastRole && cur && cur.city === place.city) { assign(lastRole, place, hit); continue; }
      continue; // розставимо після циклу
    }

    // Незнайоме місце: слово з великої літери одразу після «з/до»
    const prep = prepBefore(toks, i);
    if (prep && /^\p{Lu}/u.test(t.raw) && !FILLERS.has(n)) {
      unknown.push(t.raw);
      if (!unknownRole) unknownRole = FROM_PREPS.has(prep.n) ? 'from' : 'to';
      spans.push({ start: t.start, end: t.end, kind: 'unknown' });
    }
  }

  // Місця без прийменника: «Київ Малин» — перше звідки, друге куди; одне — куди
  // Сусідні «місто + місце в ньому» («вокзал у Києві», «Малин вокзал») — одне місце, конкретніше
  const pending: PlaceHit[][] = [];
  for (const h of hits.filter((x) => x.role === null)) {
    const last = pending[pending.length - 1];
    const head = last?.find((x) => !x.place.isCity) ?? last?.[0];
    if (last && head && head.place.city === h.place.city && head.place.isCity !== h.place.isCity) last.push(h);
    else pending.push([h]);
  }
  pending.forEach((group, idx) => {
    const place = (group.find((x) => !x.place.isCity) ?? group[0]).place;
    const give = (role: 'from' | 'to') => {
      st[role] = place;
      group.forEach((x) => { x.role = role; });
    };
    if (pending.length >= 2 && idx === 0 && !st.from) { give('from'); return; }
    if (!st.to) { give('to'); return; }
    if (!st.from) give('from');
  });
  // поїздка всередині міста: кінці, названі словами, — це місто з уточненням; відоме місце (метро) лишається собою
  if (inCity) {
    const cityPlace = placeById(inCity.cityId)!;
    // «з вокзалу в Києві»: назву міста розбір не бачив, тож вокзал вийшов малинським — у Києві це Київ-Пасажирський
    for (const role of ['from', 'to'] as const) {
      if (inCity.cityId === 'city.Kyiv' && st[role]?.id === 'malyn.vokzal') st[role] = placeById('kyiv.pas') ?? st[role];
    }
    for (const d of inCity.details) {
      const cur = st[d.role];
      if (!cur || cur.isCity) st[d.role] = cityPlace;
    }
    const cityTok = allToks[inCity.cityIndex];
    const lead = allToks[inCity.cityIndex - 1];
    spans.push({ start: lead && (BY_PREPS.has(lead.n) || TO_PREPS.has(lead.n)) ? lead.start : cityTok.start, end: cityTok.end, kind: inCity.details.some((d) => d.role === 'from') ? 'from' : 'to' });
  }
  for (const h of hits) if (h.role) spans.push({ start: h.spanStart, end: h.token.end, kind: h.role });
  // місце словами в далекому місті чинне, лише коли це місто й лишилося «звідки» чи «куди»
  const detailOf = (role: 'from' | 'to'): string | null => {
    const d = details.find((x) => x.role === role && x.text && st[role]?.id === x.cityId);
    if (!d) return null;
    spans.push({ start: d.start, end: d.end, kind: role });
    return d.text;
  };
  const detail = { from: detailOf('from'), to: detailOf('to') };
  for (const m of routeMentions) spans.push({ start: m.start, end: m.end, kind: 'mode' });
  const avoidIds = [...new Set(routeMentions.filter((m) => m.avoid).map((m) => m.routeId))];
  const routeIds = [...new Set(routeMentions.filter((m) => !m.avoid).map((m) => m.routeId))].filter((id) => !avoidIds.includes(id));
  if (unknownRole === 'from' && st.from) unknownRole = null;
  if (unknownRole === 'to' && st.to) unknownRole = null;

  // Вид транспорту: «автобус» між двома місцями Малина — міський, інакше — маршрутка
  const fromP = st.from;
  const toP = st.to;
  const tripModes: TripMode[] = [];
  for (const m of modes) {
    const resolved: TripMode = m === 'bus' ? ((fromP?.city ?? 'Malyn') === 'Malyn' && toP?.city === 'Malyn' ? 'city_bus' : 'marshrutka') : m;
    if (!tripModes.includes(resolved)) tripModes.push(resolved);
  }

  // День: явна дата → зсув → «сьогодні»; час або частина дня вже минули → завтра
  const dayGiven = explicitDate != null || dayOffset != null;
  const dateMissed = !dayGiven && (unread != null || badDate);
  let day: string;
  if (explicitDate) day = explicitDate === now.date ? 'today' : explicitDate === addDays(now.date, 1) ? 'tomorrow' : explicitDate;
  else day = dayFromOffset(now, dayOffset ?? 0);
  if (!dayGiven) {
    const [th, tm] = time ? time.split(':').map(Number) : [NaN, NaN];
    const timePassed = time != null && th * 60 + tm < now.mins;
    const partPassed = time == null && part != null && PART_END[part] <= now.mins;
    if (timePassed || partPassed) day = 'tomorrow';
  }
  const when: TripWhen = { day, kind: time && (timeByDeadline || wantsArrive) ? 'arrive' : 'depart' };
  if (time) when.time = time;
  if (part) when.part = part;

  // Маршрут міського автобуса — це завжди міський транспорт
  if ((routeIds.length || avoidIds.length) && !tripModes.includes('city_bus')) tripModes.push('city_bus');

  // Намір
  const words = toks.map((t) => t.n);
  let intent: TripIntent['intent'] = 'trip';
  // назвали маршрут, але не пару «звідки — куди» — питають про сам маршрут: куди їде, коли наступний
  if (routeIds.length && !(fromP && toP)) intent = 'route';
  else if (words.some((w) => PRICE_RE.test(w))) intent = 'price';
  else if (words.some((w) => CONTACT_RE.test(w))) intent = 'contact';
  else if (words.some((w) => OTHER_RE.test(w))) intent = 'other';

  const ref = (p: GazetteerPlace | null, role: 'from' | 'to'): PlaceRef | null => {
    if (!p) return null;
    const own = hits.filter((h) => h.role === role).map((h) => h.token.raw);
    return { id: p.id, text: own.join(' ') || p.label, ...(detail[role] ? { detail: detail[role]! } : {}) };
  };

  const hasCityWord = words.some((w) => CITY_WORD_RE.test(w));
  let confidence: TripIntent['confidence'] = fromP && toP && unknown.length === 0 ? 'high' : fromP || toP ? 'medium' : 'low';
  if (!fromP && toP && !toP.isCity && !hasCityWord && tripModes.length === 0) confidence = 'low';
  if (intent === 'route' && unknown.length === 0) confidence = 'high';
  // день названо, але не прочитано («на Новий рік») — хай його прочитає Claude, а не мовчки «сьогодні»
  if (dateMissed && confidence === 'high') confidence = 'medium';

  return {
    intent: {
      intent,
      from: ref(fromP, 'from'),
      to: ref(toP, 'to'),
      when,
      modes: tripModes,
      ...(routeIds.length ? { routes: routeIds } : {}),
      ...(avoidIds.length ? { avoidRoutes: avoidIds } : {}),
      unknown,
      confidence,
    },
    spans: spans.sort((a, b) => a.start - b.start),
    dayGiven,
    ...(dateMissed ? { dateMissed } : {}),
    unknownRole,
  };
}

/** Початок вікна пошуку для частини дня (хв від півночі) */
export function partStartMins(part: TripWhen['part']): number | null {
  return part ? PART_START[part] : null;
}

export function partEndMins(part: TripWhen['part']): number | null {
  return part ? PART_END[part] : null;
}

/** «Київ · Святошин» для id зі словника */
export function placeIdLabel(id: string): string {
  const p = resolvePlace(id);
  if (!p) return id;
  return p.isCity ? p.label : `${CITY_LABEL[p.city]} · ${p.label}`;
}
