/**
 * Вкладка «Люди» (Docs/people.md): фільтр → рядок запиту (той самий для списку, плиток і вивантаження аудиторії) і
 * підписи подій, сервісів, міст і дрібниць події українською.
 */
import type { PeopleEventItem } from '@/types';

export type PeopleSort = 'last' | 'first' | 'events' | 'days';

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
  q: '',
};

/** Рядок запиту без «?»: лише заповнене, у сталому порядку */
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
  put('q', f.q);
  for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
  return p.toString();
}

export const isFilterEmpty = (f: PeopleFilterState) => peopleQuery(f) === '';

const KIND_LABEL: Record<string, string> = {
  sticker_scan: 'Скан наклейки',
  sticker_return: 'Повернувся з наклейки',
  ad_shown: 'Реклама: показ',
  ad_started: 'Реклама: почав дивитись',
  ad_completed: 'Реклама: досмотрів',
  ad_page: 'Відкрив «Доведе»',
  ad_punched: 'Прокомпостував талон',
  arrival_report: 'Факт прибуття',
  menu_open: 'Відкрив меню закладу',
  dish_open: 'Відкрив страву в меню',
  guest_order: 'Замовлення в закладі',
  review: 'Відгук закладу',
  customer_added: 'Клієнт у касі закладу',
  pos_sale: 'Покупка в закладі',
  store_open: 'Відкрив магазин',
  online_order: 'Онлайн-замовлення',
};

export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

const SOURCE_LABEL: Record<string, string> = { web: 'Сайт транспорту', liveshop: 'Заклади LiveShop', phone: 'Номер' };
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;

const CITY_LABEL: Record<string, string> = { Malyn: 'Малин', Korosten: 'Коростень', Zhytomyr: 'Житомир', Kyiv: 'Київ' };
export const cityLabel = (c: string) => CITY_LABEL[c] ?? c;

export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'] as const;

/** Місце події одним словом: «зупинка st_0015», «Шабля» */
export function placeLabel(type: string | null, id: string | null, name: string | null): string {
  if (!id) return '—';
  if (name) return name;
  return type === 'stop' ? `зупинка ${id}` : id;
}

const KYIV = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const KYIV_DAY = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const KYIV_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });

export const kyivDateTime = (iso: string) => KYIV.format(new Date(iso));
export const kyivTime = (iso: string) => KYIV_TIME.format(new Date(iso));

/** Історія людини по київських добах, найновіші першими (події вже приходять найновішими першими) */
export function groupByKyivDay(events: PeopleEventItem[]): Array<{ key: string; label: string; events: PeopleEventItem[] }> {
  const out: Array<{ key: string; label: string; events: PeopleEventItem[] }> = [];
  for (const e of events) {
    const key = KYIV_KEY.format(new Date(e.occurredAt));
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: KYIV_DAY.format(new Date(e.occurredAt)), events: [] };
      out.push(g);
    }
    g.events.push(e);
  }
  return out;
}

const DETAIL_LABEL: Record<string, string> = {
  side: 'бік',
  via: 'як',
  page: 'сторінка',
  placement: 'де',
  video: 'ролик',
  device: 'пристрій',
  access: 'доступ',
  report: 'звіт',
  routeId: 'маршрут',
  direction: 'напрямок',
  scheduledTime: 'за розкладом',
  delayMin: 'запізнення, хв',
  from: 'звідки',
  table: 'стіл',
  total_cents: 'сума, коп.',
};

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

/** Дрібниці події одним рядком: «бік a · пристрій ios»; для відгуку (kind review) — оцінка, чипи й слова гостя */
export function detailText(detail: Record<string, unknown> | null, kind?: string): string {
  if (!detail) return '';
  if (kind === 'review') return reviewText(detail);
  return Object.entries(detail)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${DETAIL_LABEL[k] ?? k} ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

/** Номер для показу: +380 67 955 19 52 */
export function phoneText(p: string | null): string {
  if (!p) return '';
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(p);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${p}`;
}
