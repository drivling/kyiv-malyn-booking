import type { ArrivalReportKind, TransportLive } from '@/types';

/**
 * Живе табло (Docs/transport-rides-roadmap.md, «Живий шар», «UX живого рейсу»): що показати для одного рейсу на одній
 * зупинці з відповіді `GET /transport/live`. Поправка діє лише на свій `tripId` і лише на зупинках, де час рейсу за
 * розкладом не раніший за зупинку, на якій автобус бачили востаннє (раніші він уже проїхав). Сама зупинка
 * позначки — «проїхав о …». Чистий модуль: «зараз» і доба приходять параметрами.
 */

export type LiveState = 'passed' | 'late' | 'ontime' | 'early';

export interface LiveAt {
  state: LiveState;
  /** час рейсу на цій зупинці за розкладом, хв від півночі (округлено) */
  scheduledMins: number;
  /** що показати: `passed` — коли автобус був тут; інакше — розклад + запізнення */
  shownMins: number;
  /** «факт − розклад», хв (округлено) */
  delayMin: number;
  /** скільки хвилин тому автобус бачили востаннє */
  agoMin: number;
  source: TransportLive['trips'][number]['source'];
}

export interface LiveWarningAt {
  stopId: string;
  /** час рейсу на тій зупинці за розкладом, HH:MM */
  scheduledTime: string;
  waitedMin: number | null;
  agoMin: number;
}

/** «Їде за графіком»: різниця в межах однієї хвилини в будь-який бік */
export const ONTIME_MIN = 1;

const hhmmToMins = (s: string): number => {
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/** Різниця «a − b» у хвилинах доби з переходом через північ, у [−720, 720) */
const dayDiff = (a: number, b: number): number => ((((a - b + 720) % 1440) + 1440) % 1440) - 720;

/** Хвилини від півночі за Києвом для моменту часу */
export function kyivMinsOf(iso: string): number {
  const d = new Date(iso);
  const [h, m] = d.toLocaleTimeString('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
  return h * 60 + m;
}

const agoOf = (iso: string, nowMs: number): number => Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60_000));

/**
 * Живий стан рейсу `tripId` доби `serviceDate` на зупинці `stopId`, де за розкладом він о `scheduledMins`.
 * null — поправки немає або зупинка раніша за ту, де автобус бачили.
 */
export function liveAt(
  live: TransportLive | null,
  opts: { tripId: string; serviceDate: string; stopId: string; scheduledMins: number; nowMs: number }
): LiveAt | null {
  const trip = live?.trips.find((t) => t.tripId === opts.tripId && t.serviceDate === opts.serviceDate);
  if (!trip) return null;
  const scheduledMins = Math.round(opts.scheduledMins);
  const fromLast = dayDiff(scheduledMins, hhmmToMins(trip.lastStopScheduled));
  if (!Number.isFinite(fromLast) || fromLast < 0) return null;
  const agoMin = agoOf(trip.lastSeenAt, opts.nowMs);
  const delayMin = Math.round(trip.delaySec / 60);
  if (opts.stopId === trip.lastStopId && fromLast === 0) {
    return { state: 'passed', scheduledMins, shownMins: kyivMinsOf(trip.lastStopAt), delayMin, agoMin, source: trip.source };
  }
  const state: LiveState = Math.abs(delayMin) <= ONTIME_MIN ? 'ontime' : delayMin > 0 ? 'late' : 'early';
  return { state, scheduledMins, shownMins: state === 'ontime' ? scheduledMins : scheduledMins + delayMin, delayMin, agoMin, source: trip.source };
}

/** Попередження «автобуса не було» для рейсу на цій зупинці й далі за маршрутом */
export function liveWarningAt(
  live: TransportLive | null,
  opts: { tripId: string; serviceDate: string; scheduledMins: number; nowMs: number }
): LiveWarningAt | null {
  const w = live?.warnings.find((x) => x.tripId === opts.tripId && x.serviceDate === opts.serviceDate);
  if (!w) return null;
  const fromStop = dayDiff(Math.round(opts.scheduledMins), hhmmToMins(w.scheduledTime));
  if (!Number.isFinite(fromStop) || fromStop < 0) return null;
  return { stopId: w.stopId, scheduledTime: w.scheduledTime, waitedMin: w.waitedMin, agoMin: agoOf(w.at, opts.nowMs) };
}

/** «запізнюється на 6 хв» / «їде раніше на 3 хв» / «їде за графіком» */
export function liveStateText(at: LiveAt): string {
  if (at.state === 'late') return `запізнюється на ${at.delayMin} хв`;
  if (at.state === 'early') return `їде раніше на ${-at.delayMin} хв`;
  if (at.state === 'ontime') return 'їде за графіком';
  return 'автобус уже проїхав';
}

/** «за словами пасажира щойно» / «… 5 хв тому» */
export function liveSourceText(at: { agoMin: number; source?: string }): string {
  const who = at.source === 'rider' ? 'за GPS пасажира' : 'за словами пасажира';
  return at.agoMin < 1 ? `${who} щойно` : `${who} ${at.agoMin} хв тому`;
}

/** Текст попередження: «на «з-д Прожектор» о 17:46 автобуса не дочекались (чекали 20 хв)» */
export function liveWarningText(w: LiveWarningAt, stopName: string): string {
  const waited = w.waitedMin ? ` (чекали ${w.waitedMin >= 45 ? '45+' : w.waitedMin} хв)` : '';
  return `на «${stopName}» о ${w.scheduledTime} автобуса не дочекались${waited}`;
}

/** Попросити табло й сторінку маршруту оновити живі дані зараз (після власної позначки) */
export const LIVE_REFRESH_EVENT = 'transport-live:refresh';
export function requestLiveRefresh(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIVE_REFRESH_EVENT));
}

/**
 * Що сталося з позначкою на живому табло (відповідь сервера `live`): `shown` — інші вже бачать, `other_bus` — різниця з
 * графіком завелика, найпевніше інший автобус; показ вимкнено чи старий сервер — без окремого рядка.
 */
export function liveHint(kind: ArrivalReportKind, live: string | undefined, delayMin: number | null): string | undefined {
  if (live === 'other_bus') return 'Схоже, це був інший автобус, не за графіком: табло не змінюємо, але збережемо для статистики.';
  if (live !== 'shown') return undefined;
  if (kind === 'missed') return 'Люди на наступних зупинках цього рейсу вже бачать попередження.';
  if (delayMin === null || Math.abs(delayMin) <= 1) return 'Люди на наступних зупинках уже бачать, що автобус іде за графіком.';
  return delayMin > 0
    ? `Люди на наступних зупинках уже бачать: запізнюється на ${delayMin} хв.`
    : `Люди на наступних зупинках уже бачать: їде раніше на ${-delayMin} хв.`;
}

/** Живий стан рейсу загалом (для нотатки над стрічкою зупинок): без прив'язки до зупинки */
export function liveTripNote(
  live: TransportLive | null,
  opts: { tripId: string; serviceDate: string; nowMs: number }
): { state: Exclude<LiveState, 'passed'>; delayMin: number; agoMin: number; source: LiveAt['source']; lastStopId: string } | null {
  const trip = live?.trips.find((t) => t.tripId === opts.tripId && t.serviceDate === opts.serviceDate);
  if (!trip) return null;
  const delayMin = Math.round(trip.delaySec / 60);
  const state = Math.abs(delayMin) <= ONTIME_MIN ? 'ontime' : delayMin > 0 ? 'late' : 'early';
  return { state, delayMin, agoMin: agoOf(trip.lastSeenAt, opts.nowMs), source: trip.source, lastStopId: trip.lastStopId };
}

/** Попередження «автобуса не було» рейсу загалом (для нотатки над стрічкою зупинок) */
export function liveTripWarning(live: TransportLive | null, opts: { tripId: string; serviceDate: string; nowMs: number }): LiveWarningAt | null {
  const w = live?.warnings.find((x) => x.tripId === opts.tripId && x.serviceDate === opts.serviceDate);
  return w ? { stopId: w.stopId, scheduledTime: w.scheduledTime, waitedMin: w.waitedMin, agoMin: agoOf(w.at, opts.nowMs) } : null;
}

/** «HH:MM» → хвилини від півночі (NaN — не той формат) */
export const clockToMins = hhmmToMins;
