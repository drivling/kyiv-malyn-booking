/**
 * Правила блоку «Коли» (DateTimeControls): який час лишається, коли людина міняє день, і як день назвати людям.
 * Чисті функції, спільні для планувальника, табло і сторінки маршруту.
 */
import { nowClock, parseDateUrl, todayDateUrl, tomorrowDateUrl } from './dateUrl';

/** «Від першого рейсу дня»: час, з якого рахується інший день, поки людина не вибрала свій */
export const DAY_START = '00:00';

/** Скільки хвилин час пошуку може відставати від годинника, щоб усе ще зватися «зараз» */
const NOW_SLACK_MIN = 5;

/** `HH:MM` → хвилини від півночі; невалідне → null */
export function clockMins(time: string): number | null {
  const m = time?.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins >= 0 && mins < 24 * 60 ? mins : null;
}

/** Пошук «на зараз»: сьогодні і час пошуку не відстає від годинника більш ніж на кілька хвилин */
export function isNowPick(date: string, time: string, now: Date = new Date()): boolean {
  if (date !== todayDateUrl(now)) return false;
  const picked = clockMins(time);
  const current = clockMins(nowClock(now));
  if (picked == null || current == null) return false;
  return picked <= current && current - picked <= NOW_SLACK_MIN;
}

/**
 * Час після зміни дня.
 * - На сьогодні: минулий час нічого не дає — беремо «зараз»; майбутній лишається.
 * - З сьогодні на інший день: час, який людина не вибирала сама (він же «зараз» на момент відкриття), на завтра
 *   безглуздий — увечері після нього рейсів уже немає, і список не міняється. Тоді день показуємо від першого рейсу.
 *   Свій час (змінений у полі або майбутній) переходить на новий день.
 * - Між двома іншими днями час лишається.
 */
export function timeForDay(
  targetDate: string,
  current: { date: string; time: string },
  timeEdited: boolean,
  now: Date = new Date()
): string {
  const today = todayDateUrl(now);
  const clock = nowClock(now);
  const valid = clockMins(current.time) != null;
  if (targetDate === today) return valid && current.time > clock ? current.time : clock;
  if (!valid) return DAY_START;
  if (current.date !== today) return current.time;
  return timeEdited || current.time > clock ? current.time : DAY_START;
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
export function dayHeading(dateUrl: string, now: Date = new Date()): { lead: string; rest: string; tag: string } {
  const d = parseDateUrl(dateUrl);
  if (!d) return { lead: '', rest: '', tag: '' };
  const full = WEEKDAY_DATE_LONG.format(d);
  if (dateUrl === todayDateUrl(now)) return { lead: 'Сьогодні', rest: full, tag: 'сьогодні' };
  if (dateUrl === tomorrowDateUrl(now)) return { lead: 'Завтра', rest: full, tag: 'завтра' };
  return { lead: capitalize(full), rest: '', tag: WEEKDAY_DATE_SHORT.format(d) };
}
