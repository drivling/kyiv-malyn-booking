/**
 * Київський час в одному місці: дата й хвилини моменту, різниця годин через північ, зсув дати, «стінний» час → UTC.
 * Чистий модуль без імпортів. Старі місця (`arrival-reports.ts`, `transport-gps.ts`) реекспортують звідси.
 */

export const KYIV_TZ = 'Europe/Kyiv';
export const DAY_MS = 24 * 60 * 60 * 1000;

const KYIV_CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: KYIV_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Київська дата (YYYY-MM-DD) і хвилини від півночі моменту часу */
export function kyivClock(d: Date): { date: string; mins: number } {
  const p = Object.fromEntries(KYIV_CLOCK.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, mins: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

export function hhmmToMins(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

export function minsToHhmm(mins: number): string {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Різниця «факт − розклад» у хвилинах з переходом через північ: результат у [−720, 720) */
export function clockDiff(actualMins: number, scheduledMins: number): number {
  return ((((actualMins - scheduledMins + 720) % 1440) + 1440) % 1440) - 720;
}

/** Дата YYYY-MM-DD, зсунута на `days` діб (календарно, без часових поясів) */
export function shiftDate(date: string, days: number): string {
  const t = Date.parse(`${date}T12:00:00Z`) + days * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

function kyivOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: KYIV_TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** «2026-11-17 09:59:44» за Києвом → UTC-момент (літній / зимовий час); не той формат → null */
export function kyivLocalToUtc(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  let guess = naive - kyivOffsetMinutes(new Date(naive)) * 60_000;
  guess = naive - kyivOffsetMinutes(new Date(guess)) * 60_000;
  return Number.isFinite(guess) ? new Date(guess) : null;
}

/**
 * Момент «доба розкладу + хвилини від її півночі» (хвилини можуть бути ≥ 1440: рейс після півночі належить
 * учорашній добі) → UTC, мс. Рахується за стінним годинником, тож у добу переведення годин час рейсу лишається тим,
 * що в розкладі. Не та дата → null.
 */
export function kyivServiceTimeMs(serviceDate: string, mins: number): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !Number.isFinite(mins)) return null;
  const whole = Math.floor(mins);
  const days = Math.floor(whole / 1440);
  const m = whole - days * 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  const at = kyivLocalToUtc(`${shiftDate(serviceDate, days)} ${hh}:${mm}:00`);
  return at ? at.getTime() + Math.round((mins - whole) * 60_000) : null;
}
