/**
 * Дні тижня рейсу (Schedule.activeWeekdays: 1 = понеділок … 7 = неділя; порожньо = щодня).
 * Використовується і в SPA, і в prerender (через vite.ssrLoadModule) — одне джерело правди.
 */
const SHORT = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

export function normalizeWeekdays(days: number[] | null | undefined): number[] {
  const set = new Set((days ?? []).map(Number).filter((d) => d >= 1 && d <= 7));
  return set.size ? [...set].sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6, 7];
}

/** «щодня» · «Пн–Сб» · «Пн, Пт–Нд» · «Пт» */
export function weekdaysLabel(days: number[] | null | undefined): string {
  const d = normalizeWeekdays(days);
  if (d.length === 7) return 'щодня';
  const parts: string[] = [];
  let i = 0;
  while (i < d.length) {
    let j = i;
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j += 1;
    parts.push(j - i >= 2 ? `${SHORT[d[i]]}–${SHORT[d[j]]}` : d.slice(i, j + 1).map((x) => SHORT[x]).join(', '));
    i = j + 1;
  }
  return parts.join(', ');
}

export function isDaily(days: number[] | null | undefined): boolean {
  return normalizeWeekdays(days).length === 7;
}

type TripDays = { activeWeekdays?: number[] | null; runDates?: string[] | null };

const MONTHS = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'];

/** Рейс лише на окремі дати (святкові потяги, `Schedule.runDates`), а не щотижневий. */
export function hasRunDates(s: TripDays): boolean {
  return Array.isArray(s.runDates) && s.runDates.length > 0;
}

/** Дні рейсу для таблиць: дні тижня або «лише 31 груд., 1, 6, 7 січ.» */
export function tripDaysLabel(s: TripDays): string {
  if (!hasRunDates(s)) return weekdaysLabel(s.activeWeekdays);
  const byMonth: Array<{ month: string; days: number[] }> = [];
  for (const iso of [...s.runDates!].sort()) {
    const month = iso.slice(0, 7);
    const last = byMonth[byMonth.length - 1];
    if (last?.month === month) last.days.push(Number(iso.slice(8, 10)));
    else byMonth.push({ month, days: [Number(iso.slice(8, 10))] });
  }
  return `лише ${byMonth.map((m) => `${m.days.join(', ')} ${MONTHS[Number(m.month.slice(5)) - 1]}`).join(', ')}`;
}

/** Скільки рейсів на день по кожному дню тижня → мін/макс (для FAQ «усього N відправлень»). Рейси на окремі дати не рахуються. */
export function tripsPerDay(rows: TripDays[]): { min: number; max: number } {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const r of rows.filter((x) => !hasRunDates(x))) for (const d of normalizeWeekdays(r.activeWeekdays)) counts[d - 1] += 1;
  return { min: Math.min(...counts), max: Math.max(...counts) };
}

/** «10 рейсів щодня» · «від 10 до 13 рейсів залежно від дня тижня» */
export function tripsPerDayText(rows: TripDays[]): string {
  const { min, max } = tripsPerDay(rows);
  return min === max ? `${max} рейсів щодня` : `від ${min} до ${max} рейсів залежно від дня тижня`;
}
