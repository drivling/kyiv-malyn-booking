/**
 * Правила блоку «Коли» (DateTimeControls): який час лишається, коли людина міняє день, і як день назвати людям.
 * Чисті функції, спільні для планувальника, табло і сторінки маршруту. «Сьогодні» і «зараз» — за Києвом
 * (kyivWallClock): розклад київський, і решта сторінки рахує день так само.
 */
import { nowClock, parseDateUrl, todayDateUrl, tomorrowDateUrl } from './dateUrl';
import { kyivWallClock } from './kyivTime';

/** «Від першого рейсу дня»: час, з якого рахується інший день, поки людина не вибрала свій */
export const DAY_START = '00:00';

/** Скільки хвилин час пошуку може відставати від годинника, щоб усе ще зватися «зараз» */
const NOW_SLACK_MIN = 5;

/** `HH:MM` (або `H:MM` з посилання) → хвилини від півночі; не час доби (`24:00`, `10:99`) → null */
export function clockMins(time: string): number | null {
  const m = time?.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
}

/** Час у вигляді поля `<input type="time">` і `?h=`: `9:30` → `09:30`; не час доби → '' */
export function normalizeClock(time: string): string {
  const mins = clockMins(time);
  if (mins == null) return '';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/** Пошук «на зараз»: сьогодні і час пошуку не відстає від годинника більш ніж на кілька хвилин */
export function isNowPick(date: string, time: string, now: Date = kyivWallClock()): boolean {
  if (date !== todayDateUrl(now)) return false;
  const picked = clockMins(time);
  const current = clockMins(nowClock(now));
  if (picked == null || current == null) return false;
  return picked <= current && current - picked <= NOW_SLACK_MIN;
}

/**
 * Час після натискання на день. Правило власника (2026-12-10): вибір дня — це лише день, час при цьому «не вибрано».
 * - Інший день (завтра, дата з календаря): завжди від першого рейсу — «завтра о тій самій годині, що зараз»
 *   показувало б те саме, що й сьогодні, а ввечері — порожній список. Час людина вибирає вже після дня.
 * - Сьогодні: «зараз».
 * - Той самий день ще раз: час лишається (сьогодні минулий час стає «зараз»).
 */
export function timeForDay(targetDate: string, current: { date: string; time: string }, now: Date = kyivWallClock()): string {
  const today = todayDateUrl(now);
  const clock = nowClock(now);
  if (targetDate !== current.date) return targetDate === today ? clock : DAY_START;
  const time = normalizeClock(current.time);
  if (targetDate === today) return time > clock ? time : clock;
  return time || DAY_START;
}

const WEEKDAY_DATE_LONG = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' });
const WEEKDAY_DATE_SHORT = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', day: 'numeric', month: 'short' });

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

const WEEKDAY_SHORT = new Intl.DateTimeFormat('uk-UA', { weekday: 'short' });

/** Сегмент «Дата», коли вибрано не сьогодні й не завтра: «сб 12.12» (коротко — сегмент вузький) */
export function shortDayLabel(dateUrl: string): string {
  const d = parseDateUrl(dateUrl);
  if (!d) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${WEEKDAY_SHORT.format(d)} ${dd}.${mm}`;
}

/**
 * Заголовок дня над результатами: «Завтра» + «пʼятниця, 11 грудня»; для іншої дати — лише «Субота, 12 грудня».
 * `tag` — те саме одним словом для підпису на картці поїздки («завтра», «сб, 12 груд.»).
 */
export function dayHeading(dateUrl: string, now: Date = kyivWallClock()): { lead: string; rest: string; tag: string } {
  const d = parseDateUrl(dateUrl);
  if (!d) return { lead: '', rest: '', tag: '' };
  const full = WEEKDAY_DATE_LONG.format(d);
  if (dateUrl === todayDateUrl(now)) return { lead: 'Сьогодні', rest: full, tag: 'сьогодні' };
  if (dateUrl === tomorrowDateUrl(now)) return { lead: 'Завтра', rest: full, tag: 'завтра' };
  return { lead: capitalize(full), rest: '', tag: WEEKDAY_DATE_SHORT.format(d) };
}
