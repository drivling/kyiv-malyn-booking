/**
 * Вкладка «Люди» (Docs/people.md) — усе, що не потребує React: фільтр ↔ рядок запиту (той самий для списку, плиток і
 * вивантаження аудиторії) і ↔ адреса сторінки, підписи вибраних фільтрів, подій, сервісів, міст і місць, дрібниці
 * події людськими словами та історія людини по київських добах, де події одного показу реклами зведені в один рядок.
 */
import type { PeopleEventItem, PeoplePlace } from '@/types';

export type PeopleSort = 'last' | 'first' | 'events' | 'days';

export const PEOPLE_ADMIN_BASE = '/admin/people';

/** Розділи вкладки з власними адресами `/admin/people/<slug>`; фільтр у рядку запиту спільний для всіх */
export const PEOPLE_SECTIONS = [
  { slug: '', label: 'Люди' },
  { slug: 'first-visit', label: 'Перший візит' },
  { slug: 'audience', label: 'Аудиторія для реклами' },
] as const;

export type PeopleSection = (typeof PEOPLE_SECTIONS)[number]['slug'];
export const isPeopleSection = (s: string): s is PeopleSection => PEOPLE_SECTIONS.some((x) => x.slug === s);

export interface PeopleFilterState {
  active: '' | '7' | '30' | '90';
  firstFrom: string;
  firstTo: string;
  hourFrom: string;
  hourTo: string;
  weekdays: number[];
  firstKind: string;
  kind: string;
  source: string;
  place: string;
  city: string;
  minEvents: string;
  minDays: string;
  phone: '' | 'yes' | 'no';
  /** yes — лише ті, хто є і в транспорті, і в закладах */
  both: '' | 'yes';
  q: string;
}

export const EMPTY_FILTER: PeopleFilterState = {
  active: '',
  firstFrom: '',
  firstTo: '',
  hourFrom: '',
  hourTo: '',
  weekdays: [],
  firstKind: '',
  kind: '',
  source: '',
  place: '',
  city: '',
  minEvents: '',
  minDays: '',
  phone: '',
  both: '',
  q: '',
};

/** Рядок запиту до сервера без «?»: лише заповнене, у сталому порядку */
export function peopleQuery(f: PeopleFilterState, extra: Record<string, string | number> = {}): string {
  const p = new URLSearchParams();
  const put = (k: string, v: string) => {
    if (v.trim()) p.set(k, v.trim());
  };
  put('active', f.active);
  put('firstFrom', f.firstFrom);
  put('firstTo', f.firstTo);
  put('hourFrom', f.hourFrom);
  put('hourTo', f.hourTo);
  if (f.weekdays.length && f.weekdays.length < 7) p.set('wd', [...f.weekdays].sort().join(','));
  put('firstKind', f.firstKind);
  put('kind', f.kind);
  put('source', f.source);
  put('place', f.place);
  put('city', f.city);
  put('minEvents', f.minEvents);
  put('minDays', f.minDays);
  put('phone', f.phone);
  put('both', f.both);
  put('q', f.q);
  for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
  return p.toString();
}

export const isFilterEmpty = (f: PeopleFilterState) => peopleQuery(f) === '';

const SORTS: readonly PeopleSort[] = ['last', 'first', 'events', 'days'];

/**
 * Адреса сторінки: ті самі ключі, що й у запиті до сервера, крім міста — воно `misto`, бо `?city=` в адмінці вже
 * означає місто транспортних вкладок. Плюс `sort` (не типове) і `person` (відкрита картка людини).
 */
export function pageSearch(f: PeopleFilterState, view: { sort?: PeopleSort; person?: number | null } = {}): string {
  const p = new URLSearchParams(peopleQuery(f));
  const city = p.get('city');
  if (city) {
    p.delete('city');
    p.set('misto', city);
  }
  if (view.sort && view.sort !== 'last') p.set('sort', view.sort);
  if (view.person) p.set('person', String(view.person));
  return p.toString();
}

/** Фільтр, сортування й відкрита людина з адреси сторінки; незрозуміле значення просто не фільтрує */
export function readPageSearch(p: URLSearchParams): { filter: PeopleFilterState; sort: PeopleSort; person: number | null } {
  const get = (k: string) => p.get(k)?.trim() ?? '';
  const num = (k: string, min: number, max: number) => {
    const v = get(k);
    return /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? String(Number(v)) : '';
  };
  const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(get(k)) ? get(k) : '');
  const active = get('active');
  const phone = get('phone');
  const weekdays = [
    ...new Set(
      get('wd')
        .split(',')
        .map(Number)
        .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
    ),
  ].sort();
  const sort = get('sort') as PeopleSort;
  const person = Number(get('person'));
  return {
    filter: {
      active: active === '7' || active === '30' || active === '90' ? active : '',
      firstFrom: date('firstFrom'),
      firstTo: date('firstTo'),
      hourFrom: num('hourFrom', 0, 23),
      hourTo: num('hourTo', 0, 23),
      weekdays: weekdays.length < 7 ? weekdays : [],
      firstKind: get('firstKind'),
      kind: get('kind'),
      source: get('source'),
      place: get('place'),
      city: get('misto'),
      // «від 1» сервер не фільтрує (подія й доба є в кожного), але поле не має стирати набране посеред числа
      minEvents: num('minEvents', 1, 100000),
      minDays: num('minDays', 1, 10000),
      phone: phone === 'yes' || phone === 'no' ? phone : '',
      both: get('both') === 'yes' ? 'yes' : '',
      q: get('q'),
    },
    sort: SORTS.includes(sort) ? sort : 'last',
    person: Number.isInteger(person) && person > 0 ? person : null,
  };
}

const KIND_LABEL: Record<string, string> = {
  sticker_scan: 'Скан наклейки',
  sticker_return: 'Повернувся з наклейки',
  ad_shown: 'Реклама: показ',
  ad_started: 'Реклама: почав дивитись',
  ad_completed: 'Реклама: додивився',
  ad_page: 'Відкрив «Доведе»',
  ad_punched: 'Прокомпостував талон',
  arrival_report: 'Факт прибуття',
  phone_left: 'Залишив номер на табло',
  gift_offer: 'Подарунок № 1000: показали',
  gift_later: 'Подарунок № 1000: відклав',
  gift_phone: 'Подарунок № 1000: дав номер',
  passenger_hundredth: 'Сотий пасажир',
  booking: 'Забронював маршрутку',
  ride: 'Поїздка з Маячком',
  menu_open: 'Відкрив меню закладу',
  dish_open: 'Відкрив страву в меню',
  guest_order: 'Замовлення в закладі',
  guest_phone: 'Залишив номер у меню закладу',
  review: 'Відгук закладу',
  customer_added: 'Клієнт у касі закладу',
  pos_sale: 'Покупка в закладі',
  store_open: 'Відкрив магазин',
  product_open: 'Відкрив товар у магазині',
  online_order: 'Онлайн-замовлення',
};

export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

const SOURCE_LABEL: Record<string, string> = { web: 'Сайт транспорту', liveshop: 'Заклади LiveShop', phone: 'Номер' };
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;
/** Коротко, для позначки в рядку списку */
const SOURCE_SHORT: Record<string, string> = { web: 'Сайт', liveshop: 'Заклади' };
export const sourceShort = (s: string) => SOURCE_SHORT[s] ?? s;

const CITY_LABEL: Record<string, string> = { Malyn: 'Малин', Korosten: 'Коростень', Zhytomyr: 'Житомир', Kyiv: 'Київ' };
export const cityLabel = (c: string) => CITY_LABEL[c] ?? c;

/**
 * Номер пасажира транспорту (порядок появи з наклейок у місті) — не номер людини в базі, який наскрізний для сайту й
 * закладів. Місто — лише коли їх кілька або попросили.
 */
export function passengerNoText(list: ReadonlyArray<{ city: string; number: number }> | undefined, withCity = false): string {
  if (!list?.length) return '';
  const city = withCity || list.length > 1;
  return list.map((p) => `№ ${p.number}${city ? ` ${cityLabel(p.city)}` : ''}`).join(' · ');
}

export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'] as const;

/** Місце події одним словом: назва зупинки чи закладу; зупинка, якої вже нема в датасеті, — «зупинка st_0015» */
export function placeLabel(type: string | null, id: string | null, name: string | null): string {
  if (!id) return '—';
  if (name) return name;
  return type === 'stop' ? `зупинка ${id}` : id;
}

/** Місця бази для списку фільтра: зупинки й заклади окремо, за назвою; однакова назва в різних містах — з містом */
export function placeOptions(places: PeoplePlace[]): Array<{ group: string; options: Array<{ value: string; label: string }> }> {
  const collator = new Intl.Collator('uk');
  const group = (type: 'stop' | 'store', title: string) => {
    const seen = new Set<string>();
    const options = places
      .filter((p) => (type === 'stop' ? p.placeType === 'stop' : p.placeType !== 'stop'))
      .filter((p) => (seen.has(p.placeId) ? false : (seen.add(p.placeId), true)))
      .map((p) => ({ value: p.placeId, label: `${placeLabel(p.placeType, p.placeId, p.placeName)}${p.city && p.city !== 'Malyn' ? ` (${cityLabel(p.city)})` : ''} — ${p.people}` }))
      .sort((a, b) => collator.compare(a.label, b.label));
    return { group: title, options };
  };
  return [group('stop', 'Зупинки'), group('store', 'Заклади')].filter((g) => g.options.length);
}

const KYIV = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const KYIV_DAY = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const KYIV_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });

export const kyivDateTime = (iso: string) => KYIV.format(new Date(iso));
export const kyivTime = (iso: string) => KYIV_TIME.format(new Date(iso));
const kyivDayKey = (d: Date) => KYIV_KEY.format(d);

/** Як давно за київськими добами: «сьогодні», «вчора», «5 дн. тому» */
export function agoLabel(iso: string, now = new Date()): string {
  const day = (d: Date) => Date.parse(`${kyivDayKey(d)}T00:00:00Z`);
  const days = Math.round((day(now) - day(new Date(iso))) / 86400_000);
  if (days <= 0) return 'сьогодні';
  if (days === 1) return 'вчора';
  return `${days} дн. тому`;
}

/** 2026-11-17 → 17.11.26 */
const shortDate = (ymd: string) => {
  const m = /^(\d{2})(\d{2})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[4]}.${m[3]}.${m[2]}` : ymd;
};
const hh = (h: string) => h.padStart(2, '0');

export interface FilterChip {
  key: string;
  label: string;
  /** Що скинути у фільтрі, коли позначку прибирають */
  clear: Partial<PeopleFilterState>;
}

/**
 * Вибрані фільтри з панелі «Фільтри» позначками, які можна прибрати по одній. Пошук, «Активні за» й «Номер» видно
 * в рядку над списком, тож тут їх немає.
 */
export function filterChips(f: PeopleFilterState, places: PeoplePlace[] = []): FilterChip[] {
  const chips: FilterChip[] = [];
  if (f.firstFrom || f.firstTo) {
    const label =
      f.firstFrom && f.firstTo
        ? f.firstFrom === f.firstTo
          ? shortDate(f.firstFrom)
          : `${shortDate(f.firstFrom)} – ${shortDate(f.firstTo)}`
        : f.firstFrom
          ? `з ${shortDate(f.firstFrom)}`
          : `по ${shortDate(f.firstTo)}`;
    chips.push({ key: 'first', label: `Перший візит: ${label}`, clear: { firstFrom: '', firstTo: '' } });
  }
  if (f.hourFrom || f.hourTo) {
    const label = f.hourFrom && f.hourTo ? `${hh(f.hourFrom)}:00–${hh(f.hourTo)}:59` : f.hourFrom ? `з ${hh(f.hourFrom)}:00` : `до ${hh(f.hourTo)}:59`;
    chips.push({ key: 'hour', label: `Година першого візиту: ${label}`, clear: { hourFrom: '', hourTo: '' } });
  }
  if (f.weekdays.length && f.weekdays.length < 7) {
    chips.push({ key: 'wd', label: `День першого візиту: ${[...f.weekdays].sort().map((d) => WEEKDAYS[d - 1]).join(', ')}`, clear: { weekdays: [] } });
  }
  if (f.firstKind) chips.push({ key: 'firstKind', label: `Прийшли вперше: ${kindLabel(f.firstKind)}`, clear: { firstKind: '' } });
  if (f.kind) chips.push({ key: 'kind', label: `Була подія: ${kindLabel(f.kind)}`, clear: { kind: '' } });
  if (f.source) chips.push({ key: 'source', label: `Сервіс: ${sourceLabel(f.source)}`, clear: { source: '' } });
  if (f.city) chips.push({ key: 'city', label: `Місто: ${cityLabel(f.city)}`, clear: { city: '' } });
  if (f.place) {
    const known = places.find((p) => p.placeId === f.place);
    chips.push({ key: 'place', label: `Місце: ${known ? placeLabel(known.placeType, known.placeId, known.placeName) : f.place}`, clear: { place: '' } });
  }
  if (f.minEvents) chips.push({ key: 'minEvents', label: `Подій від ${f.minEvents}`, clear: { minEvents: '' } });
  if (f.minDays) chips.push({ key: 'minDays', label: `Діб від ${f.minDays}`, clear: { minDays: '' } });
  return chips;
}

/** Історія людини по київських добах, найновіші першими (події вже приходять найновішими першими) */
export function groupByKyivDay(events: PeopleEventItem[]): Array<{ key: string; label: string; events: PeopleEventItem[] }> {
  const out: Array<{ key: string; label: string; events: PeopleEventItem[] }> = [];
  for (const e of events) {
    const key = kyivDayKey(new Date(e.occurredAt));
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: KYIV_DAY.format(new Date(e.occurredAt)), events: [] };
      out.push(g);
    }
    g.events.push(e);
  }
  return out;
}

const SIDE: Record<string, string> = { a: 'бік А', b: 'бік Б', s: 'обидва боки' };
const VIA: Record<string, string> = { reload: 'оновив сторінку', tab: 'повернувся у вкладку', direct: 'відкрив сайт сам' };
const PAGE: Record<string, string> = {
  home: 'головна',
  transport: 'транспорт',
  mizhgorodski: 'міжміські',
  dovede: '«Доведе»',
  zubastyk: '«Зубастик»',
  support: 'довідка',
  about: 'про сервіс',
  user: 'кабінет',
  other: 'інша',
};
const PLACEMENT: Record<string, string> = { sticker: 'перед табло зупинки', dovede: 'на сторінці «Доведе»' };
const DEVICE: Record<string, string> = { ios: 'iPhone / iPad', android: 'Android', desktop: 'компʼютер', other: 'інший пристрій' };
const ACCESS: Record<string, string> = { admin: 'адмін', guest: 'гість із паролем', public: 'відкритий доступ' };
const REPORT: Record<string, string> = { arrived: 'автобус приїхав', missed: 'автобуса не було' };
const DIRECTION: Record<string, string> = { there: 'туди', back: 'назад' };
const FROM: Record<string, string> = { board: 'з табло зупинки', route: 'зі сторінки маршруту', menu: 'з меню', bill: 'з рахунку', ride: 'щоб увімкнути «Маячок»' };
/** 2026-12-05 → 05.12.26 */
const dayMonthYear = (ymd: string) => {
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ymd;
};

/** Пристрій людськими словами (сервер знає лише клас пристрою: ios / android / desktop / other) */
export const deviceLabel = (d: string) => DEVICE[d] ?? d;

/** Ролик за назвою файла без хешу: `intro-357003dc` → інтро «Доведе» */
export function videoLabel(video: string): string {
  if (video.startsWith('welcome-korosten')) return '«Вітаємо в Коростені»';
  if (video.startsWith('welcome')) return '«Вітаємо в Малині»';
  if (video.startsWith('thousand')) return '«Тисяча крапок»';
  if (video.startsWith('intro')) return 'інтро «Доведе»';
  if (video.startsWith('hint')) return 'тизер «Доведе»';
  return video;
}

const DETAIL_LABEL: Record<string, string> = { table: 'стіл', product: 'товар' };

const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).join(', ') : '');

/** Відгук гостя закладу: «оцінка 2 з 5 · Довго чекали · «Чекали піцу 40 хвилин» · страви Борщ 👍 · стіл 5» */
function reviewText(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof d.score === 'number') parts.push(`оцінка ${d.score} з 5`);
  const tags = list(d.tags);
  if (tags) parts.push(tags);
  if (typeof d.comment === 'string' && d.comment.trim()) parts.push(`«${d.comment.trim()}»`);
  const dishes = list(d.dishes);
  if (dishes) parts.push(`страви ${dishes}`);
  if (typeof d.table === 'string' && d.table) parts.push(`стіл ${d.table}`);
  if (d.from === 'bill') parts.push('з рахунку');
  return parts.join(' · ');
}

/** Одна дрібниця події словами; null — службове, людині не показуємо (id показу реклами) */
function detailPart(key: string, v: unknown): string | null {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  switch (key) {
    case 'viewId':
      return null;
    // подарунок пасажирові № 1000 (backend passenger-gift.ts)
    case 'passenger':
      return `пасажир № ${s}`;
    case 'offer':
      return s === 'again' ? 'повторна пропозиція' : 'після ролика';
    case 'where':
      return s === 'site' ? 'на сайті, не на табло' : 'на табло';
    // кожен сотий пасажир (backend passenger-hundredth.ts)
    case 'team':
      return `команда вечірки ${s}`;
    case 'teamPlace':
      return `${s}-й з 10`;
    case 'meet':
      return v === true ? 'хоче зустрітися' : 'без зустрічі';
    case 'visit':
      return `візит ${s}`;
    case 'side':
      return SIDE[s] ?? `бік ${s}`;
    case 'via':
      return VIA[s] ?? s;
    case 'page':
      return `сторінка: ${PAGE[s] ?? s}`;
    case 'placement':
      return PLACEMENT[s] ?? s;
    case 'video':
      return `ролик ${videoLabel(s)}`;
    case 'device':
      return deviceLabel(s);
    case 'access':
      return `доступ: ${ACCESS[s] ?? s}`;
    case 'report':
      return REPORT[s] ?? s;
    case 'routeId':
      return `маршрут ${s}`;
    case 'direction':
      return DIRECTION[s] ?? s;
    case 'scheduledTime':
      return `за розкладом ${s}`;
    case 'delayMin': {
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return n === 0 ? 'вчасно' : n > 0 ? `запізнення ${n} хв` : `раніше на ${-n} хв`;
    }
    case 'from':
      return FROM[s] ?? `звідки ${s}`;
    case 'consent':
      return 'згода на акції й новини';
    case 'trip':
      return `рейс ${s.replace('-', ' → ')}`;
    case 'date':
      return `на ${dayMonthYear(s)}`;
    case 'time':
      return `о ${s}`;
    case 'seats':
      return `місць ${s}`;
    // «Маячок» (backend rides/store.ts recordRideEvent)
    case 'route':
      return `№ ${s}`;
    case 'stops':
      return `зупинок ${s}`;
    case 'points': {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? `балів ${n}` : null;
    }
    case 'reward':
      return RIDE_REWARD[s] ?? s;
    case 'end':
      return RIDE_END[s] ?? s;
    case 'total_cents': {
      const n = Number(v);
      return Number.isFinite(n) ? `сума ${(n / 100).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн` : null;
    }
    default:
      return `${DETAIL_LABEL[key] ?? key} ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
  }
}

/** Що поїздка «Маячка» дала в балах і чим скінчилась */
const RIDE_REWARD: Record<string, string> = {
  credited: 'зараховано',
  short: 'замало зупинок для балу',
  daily: 'без балів: денний ліміт',
  budget: 'без балів: бюджет місяця',
  trip: 'без балів: межа на рейс',
  blocked: 'без балів: відключено',
  void: 'бали анульовано',
};
const RIDE_END: Record<string, string> = {
  alighted: 'вийшов',
  off_route: 'звернув з маршруту',
  stalled: 'автобус стояв',
  silent: 'зник GPS',
  no_boarding: 'так і не сів',
  user: 'завершив сам',
  expired: 'задовга поїздка',
  replaced: 'почав іншу',
};

/** Порядок відомих дрібниць у рядку: спершу що й де сталося, наприкінці пристрій і доступ (JSONB порядку ключів не тримає) */
const DETAIL_ORDER = ['route', 'stops', 'points', 'reward', 'end', 'passenger', 'team', 'teamPlace', 'offer', 'where', 'meet', 'visit', 'report', 'routeId', 'direction', 'scheduledTime', 'delayMin', 'trip', 'date', 'time', 'seats', 'video', 'placement', 'via', 'page', 'side', 'from', 'consent', 'table', 'total_cents', 'device', 'access'];
const detailRank = (k: string) => {
  const i = DETAIL_ORDER.indexOf(k);
  return i < 0 ? DETAIL_ORDER.length : i;
};

/**
 * Дрібниці події одним рядком людськими словами: «бік А · iPhone / iPad»; для відгуку (kind review) — оцінка, чипи й
 * слова гостя. `skip` — ключі, які вже сказано в заголовку рядка (ролик у зведеному показі реклами).
 */
export function detailText(detail: Record<string, unknown> | null, kind?: string, skip: readonly string[] = []): string {
  if (!detail) return '';
  if (kind === 'review') return reviewText(detail);
  return Object.entries(detail)
    .filter(([k, v]) => v !== null && v !== undefined && v !== '' && !skip.includes(k))
    .sort(([a], [b]) => detailRank(a) - detailRank(b))
    .map(([k, v]) => detailPart(k, v))
    .filter((p): p is string => !!p)
    .join(' · ');
}

const AD_STEP: Record<string, string> = { ad_shown: 'показ', ad_started: 'почав дивитись', ad_completed: 'додивився', ad_punched: 'прокомпостував талон' };

export interface TimelineItem {
  key: string;
  /** Коли почалось (для зведеного показу реклами — перша подія показу) */
  at: string;
  title: string;
  placeType: string | null;
  placeId: string | null;
  placeName: string | null;
  cityCode: string | null;
  /** Дрібниці одним рядком */
  meta: string;
  /** Кроки одного показу реклами за часом: показ → почав дивитись → додивився → талон */
  steps: Array<{ at: string; label: string }> | null;
}

const viewIdOf = (e: PeopleEventItem) => (e.kind in AD_STEP && typeof e.detail?.viewId === 'string' ? e.detail.viewId : null);

/**
 * Рядки історії однієї доби: події одного показу реклами (той самий `viewId`: показ, почав дивитись, додивився,
 * талон) — один рядок із кроками, решта — як є. Порядок лишається найновішим першим: зведений рядок стоїть там, де
 * його остання подія.
 */
export function timelineItems(events: PeopleEventItem[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const groups = new Map<string, { item: TimelineItem; events: PeopleEventItem[] }>();
  for (const e of events) {
    const viewId = viewIdOf(e);
    if (!viewId) {
      items.push({
        key: `e${e.id}`,
        at: e.occurredAt,
        title: kindLabel(e.kind),
        placeType: e.placeType,
        placeId: e.placeId,
        placeName: e.placeName,
        cityCode: e.cityCode,
        meta: detailText(e.detail, e.kind),
        steps: null,
      });
      continue;
    }
    let g = groups.get(viewId);
    if (!g) {
      g = { item: { key: `v${viewId}`, at: e.occurredAt, title: '', placeType: null, placeId: null, placeName: null, cityCode: null, meta: '', steps: [] }, events: [] };
      groups.set(viewId, g);
      items.push(g.item);
    }
    g.events.push(e);
  }
  for (const { item, events: group } of groups.values()) {
    const asc = [...group].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.id - b.id);
    const detail = Object.assign({}, ...asc.map((e) => e.detail ?? {})) as Record<string, unknown>;
    const withPlace = asc.find((e) => e.placeId) ?? asc[0]!;
    const video = typeof detail.video === 'string' && detail.video ? videoLabel(detail.video) : '';
    item.at = asc[0]!.occurredAt;
    item.title = video ? `Реклама: ${video}` : 'Реклама';
    item.placeType = withPlace.placeType;
    item.placeId = withPlace.placeId;
    item.placeName = withPlace.placeName;
    item.cityCode = withPlace.cityCode;
    item.meta = detailText(detail, undefined, ['video']);
    item.steps = asc.map((e) => ({ at: e.occurredAt, label: AD_STEP[e.kind] ?? kindLabel(e.kind) }));
  }
  return items;
}

/** З яких пристроїв людина була на сайті (з дрібниць її подій), без повторів */
export function personDevices(events: PeopleEventItem[]): string[] {
  const out = new Set<string>();
  for (const e of events) if (typeof e.detail?.device === 'string' && e.detail.device) out.add(deviceLabel(e.detail.device));
  return [...out];
}

/** Номер для показу: +380 67 955 19 52 */
export function phoneText(p: string | null): string {
  if (!p) return '';
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(p);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${p}`;
}

/** Число зі словом у потрібній формі: 1 людина · 2 людини · 5 людей */
function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} ${one}`;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

export const peopleCount = (n: number) => plural(n, 'людина', 'людини', 'людей');
/** 1 хешований номер · 2 хешовані номери · 5 хешованих номерів */
export const hashedPhonesCount = (n: number) => plural(n, 'хешований номер', 'хешовані номери', 'хешованих номерів');
