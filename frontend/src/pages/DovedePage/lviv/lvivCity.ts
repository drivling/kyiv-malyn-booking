/**
 * «Доведе» у Львові (Docs/lviv-transport-2026-12.md, фаза 2): питання про поїздку містом Львовом — «з Сихова до
 * Шувару», «коли трамвай 1 з вокзалу», «як від Політехніки до Оперного театру». Те саме, що режим Коростеня
 * (korosten/korostenCity.ts): `parseLocal` з місцями — зупинками датасету Львова й народними назвами (`lvivPlaces.ts`,
 * спільний із промптом Claude), відповідь — поїздка містом (`intra` / `route_info`) на планувальнику Львова. Місце, якого
 * в зупинках нема, лишається в намірі словами (`city.Lviv` + `detail`): адресу чи заклад («Городоцька 120», «Оперний
 * театр») спершу шукаємо у своїх даних (`lvivStreets.ts`, знімок OSM) — знайшлось, то поїздка від точки до точки на
 * планувальнику Львова без сервера; ні («Парк Знесіння») — питаємо сервер, а від Google береться лише «яка наша
 * зупинка поруч і скільки йти». Коридору з Малина немає: Львів — окреме місто сторінки (`c=Lviv`).
 */
import type { StopLike, StopPlace } from '../nlu/stopPlaces';
import { resolvePlace } from '../nlu/places';
import { tokenize } from '../nlu/normalize';
import type { PlaceRef, TripIntent } from '../nlu/types';
import type { TripShape } from '../compose/composeStories';
import { buildOwnCityPlaces, ownCityShape, withCityWords } from '../korosten/korostenCity';
import { korostenStopForName, type KorostenStopLike } from '../korosten/korostenPlaces';
import { LVIV_ALIASES } from './lvivPlaces';
import { lvivSpot } from './lvivStreets';

export const LVIV = 'Lviv';
const LVIV_ID = 'city.Lviv';

/** Місця Львова для `parseLocal`: зупинки датасету (одна назва — одне місце) і народні назви */
export function buildLvivPlaces(stops: StopLike[]): StopPlace[] {
  return buildOwnCityPlaces(stops, LVIV, LVIV_ALIASES);
}

/** Зупинка з відповіді Google («Площа Ринок», «вул. Городоцька») → наша; null — такої нема */
export function lvivStopForName(stops: KorostenStopLike[], name: string): string | null {
  return korostenStopForName(stops, name, 'same', LVIV_ALIASES);
}

/**
 * Малинські місця кураторського словника, які у Львові мають свою пару: «вокзал» — головний залізничний, «центр» —
 * площа Ринок, «автовокзал» — Стрийський. Решта малинських місць у Львові — невідомі слова.
 */
const MALYN_TO_LVIV: Record<string, string> = {
  'malyn.vokzal': 'st_5004728',
  'malyn.tsentr': 'st_5042756',
  'malyn.avtostantsiya': 'st_5004714',
};

/** Слова, які бувають лише у Львові (місто й райони), і міста, з якими питання вже не про місто Львів */
const LVIV_STEMS = ['львів', 'львов', 'lviv', 'lvov', 'сихів', 'сихов', 'личаків', 'личаков', 'левандів', 'левандов', 'рясн', 'брюхович', 'винник', 'збоїщ', 'майорівк', 'кульпарків', 'сигнівк', 'білогорщ', 'знесінн', 'підзамч', 'шувар'];
const OTHER_CITY_STEMS = ['малин', 'київ', 'києв', 'киев', 'житомир', 'коростен', 'ірпін', 'буч'];

const hasStem = (text: string, stems: string[]) => tokenize(text).some((t) => stems.some((s) => t.n.startsWith(s)));

/** Львівські слова в питанні */
export function mentionsLviv(text: string): boolean {
  return hasStem(text, LVIV_STEMS);
}

/** Питання називає інше місто (Малин, Київ, Коростень…) — у режимі Львова це вже не питання про місто Львів */
export function mentionsOtherThanLviv(text: string): boolean {
  return hasStem(text, OTHER_CITY_STEMS);
}

/** Прийменники напрямку: «до Львова», «зі Львова» — Львів як кінець поїздки, не уточнення міста */
const DIRECTION_PREPS = new Set(['з', 'із', 'зі', 'від', 'до', 'в', 'у', 'на', 'во', 'из', 'со', 'от']);

/** Львів — кінець поїздки: «до Львова», «зі Львова» — так; «у Львові» (де?), «центр Львова» (чого?) — ні */
export function namesLvivAsEnd(text: string): boolean {
  const toks = tokenize(text);
  return toks.some((t, i) => /^(львів|львов|lviv|lvov)/.test(t.n) && !/^(львові|львове)$/.test(t.n) && !/^(львівськ|львовск)/.test(t.n) && i > 0 && DIRECTION_PREPS.has(toks[i - 1].n));
}

/**
 * Питання про місто Львів: є львівське слово, нема іншого міста й Львів не названо кінцем поїздки («як доїхати до
 * Львова» — міжміська поїздка, її «Доведе» не знає, вона лишається на сторінці Малина).
 */
export function isLvivQuestion(text: string): boolean {
  return mentionsLviv(text) && !mentionsOtherThanLviv(text) && !namesLvivAsEnd(text);
}

/**
 * Розбір у режимі Львова знайшов місце, яке є лише в Малині (кураторське місце без львівської пари, вулицю чи орієнтир
 * Малина): без львівських слів таке питання — про Малин, сторінка повертається туди. Вулиця чи заклад, які є й у
 * Львові («Шевченка 5», «Сільпо»), — не лише малинські: `isLocal` шукає ті самі слова в даних Львова (`lvivSpot`).
 */
export function hasMalynOnlyPlaceForLviv(intent: TripIntent, isLocal: (words: string) => boolean = () => false): boolean {
  return [intent.from, intent.to].some((r) => {
    if (r == null || MALYN_TO_LVIV[r.id]) return false;
    if (r.id.startsWith('malyn.')) return true;
    return (r.id.startsWith('street.') || r.id.startsWith('lm.')) && !isLocal(r.text);
  });
}

function remapRef(ref: PlaceRef | null, unknown: string[]): PlaceRef | null {
  if (!ref) return null;
  // «у Львові» — уточнення міста, а не точка поїздки; з місцем словами (`detail`) — кінець, дорогу до якого дає сервер
  if (ref.id === LVIV_ID) return ref.detail ? ref : null;
  if (resolvePlace(ref.id)?.city === LVIV) return ref;
  const mapped = MALYN_TO_LVIV[ref.id];
  if (mapped) return { ...ref, id: mapped };
  unknown.push(ref.text);
  return null;
}

/** Назва міста у відмінках (не прикметник «львівський») */
const CITY_WORD_RE = /^(львів|львова|львову|львові|львовом|львов|львове|lviv|lvov)$/;

/** Намір словника → намір у Львові: місця лише львівські, маршрути — Львова, місця словами — `city.Lviv` + `detail` */
export function remapForLviv(intent: TripIntent, text?: string): TripIntent {
  if (text != null) return withCityWords(remapForLviv(intent), text, LVIV_ID, CITY_WORD_RE);
  const unknown = [...intent.unknown];
  const from = remapRef(intent.from, unknown);
  const to = remapRef(intent.to, unknown);
  // трамвай, тролейбус, автобус у місті — міський транспорт; електричка й попутка містом не їздять
  const modes = intent.modes.filter((m) => m === 'city_bus');
  return { ...intent, from, to, modes, unknown };
}

/** Форма відповіді для питання у Львові: поїздка містом, картка маршруту або уточнення */
export function lvivShape(intent: TripIntent): TripShape {
  return ownCityShape(intent, { cityId: LVIV_ID, far: 'Lviv', spot: lvivSpot });
}
