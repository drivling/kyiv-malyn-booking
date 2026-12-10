import type { ArrivalReportKind, TransportLive, TransportLiveExtra } from '@/types';

/**
 * Живе табло (Docs/transport-rides-roadmap.md, «Живий шар», «UX живого рейсу»): що показати для одного рейсу на одній
 * зупинці з відповіді `GET /transport/live`. Поправка діє лише на свій `tripId` і лише на зупинках, де час рейсу за
 * розкладом не раніший за зупинку, на якій автобус бачили востаннє (раніші він уже проїхав). Сама зупинка
 * позначки — «проїхав о …»; з GPS «Маячка» (фаза 5) і трекера автобуса — кожна зупинка з `passed` (у трекера мить
 * приблизна — між точками раз на ~5 хв, тож «проїхав ≈ …», `passedText`). GPS-дані, старші
 * за `STALE_AFTER_MIN` (трекер — `VEHICLE_STALE_AFTER_MIN`), — «за GPS N хв тому» з порожньою крапкою. Поправка
 * трекера (Docs/korosten-live-roadmap.md, фаза 2) на дальших зупинках менша: згасає з часом рейсу від місця виміру
 * (`fadedDelaySec`). Рейси поза графіком (`extra`) — окремі картки (`liveExtrasAt`). Чистий модуль: «зараз» і доба
 * приходять параметрами.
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
  /** GPS-дані вже не свіжі: порожня крапка, час звичайним кольором */
  stale: boolean;
}

/** GPS «Маячка» старіший за стільки хвилин — уже не «наживо» */
export const STALE_AFTER_MIN = 2;
/** Трекер автобуса шле точку раз на ~5 хв — «наживо» до стількох хвилин (сервер: `liveSec` трекерів) */
export const VEHICLE_STALE_AFTER_MIN = 7;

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

type LiveTrip = TransportLive['trips'][number];

/**
 * Зсув рейсу на зупинці, де за розкладом він о `scheduledMins`, с: у трекера згасає з часом розкладу від місця виміру
 * (зсув × e^(−t / fadeSec), як у звіті точності — backend `fadedDelaySec`); в інших джерел — той самий до кінця рейсу
 */
export function fadedDelaySec(trip: Pick<LiveTrip, 'delaySec' | 'fadeFrom' | 'fadeSec'>, scheduledMins: number): number {
  if (!trip.fadeFrom || !trip.fadeSec || !(trip.fadeSec > 0)) return trip.delaySec;
  const aheadMin = dayDiff(scheduledMins, hhmmToMins(trip.fadeFrom));
  if (!Number.isFinite(aheadMin)) return trip.delaySec;
  return trip.delaySec * Math.exp(-Math.max(0, aheadMin * 60) / trip.fadeSec);
}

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
  const agoMin = agoOf(trip.lastSeenAt, opts.nowMs);
  const delayMin = Math.round(trip.delaySec / 60);
  const stale = isStale(trip, agoMin);
  // GPS бачив, як автобус проїхав саме цю зупинку
  const passedHere = trip.passed?.find((x) => x.stopId === opts.stopId);
  if (passedHere) return { state: 'passed', scheduledMins, shownMins: kyivMinsOf(passedHere.at), delayMin, agoMin, source: trip.source, stale };
  const fromLast = dayDiff(scheduledMins, hhmmToMins(trip.lastStopScheduled));
  if (!Number.isFinite(fromLast) || fromLast < 0) return null;
  if (opts.stopId === trip.lastStopId && fromLast === 0) {
    return { state: 'passed', scheduledMins, shownMins: kyivMinsOf(trip.lastStopAt), delayMin, agoMin, source: trip.source, stale };
  }
  // трекер: на дальших зупинках поправка менша (автобус часто наздоганяє розклад)
  const hereMin = Math.round(fadedDelaySec(trip, scheduledMins) / 60);
  const state: LiveState = Math.abs(hereMin) <= ONTIME_MIN ? 'ontime' : hereMin > 0 ? 'late' : 'early';
  return { state, scheduledMins, shownMins: state === 'ontime' ? scheduledMins : scheduledMins + hereMin, delayMin: hereMin, agoMin, source: trip.source, stale };
}

/**
 * GPS-дані не свіжі (сервер сказав `recent` або вже минуло `STALE_AFTER_MIN`, у трекера — `VEHICLE_STALE_AFTER_MIN`);
 * позначки — завжди «N хв тому» без цього
 */
function isStale(x: { source: string; freshness?: 'live' | 'recent' }, agoMin: number): boolean {
  if (x.source === 'rider') return x.freshness === 'recent' || agoMin >= STALE_AFTER_MIN;
  if (x.source === 'vehicle') return x.freshness === 'recent' || agoMin >= VEHICLE_STALE_AFTER_MIN;
  return false;
}

/** Рейс поза графіком на одній зупинці */
export interface LiveExtraAt {
  id: string;
  routeId: string;
  direction: TransportLiveExtra['direction'];
  /** кінець лінії, якою автобус їде */
  toStopId: string | null;
  /** розрахунковий час на цій зупинці, хв від півночі за Києвом */
  shownMins: number;
  agoMin: number;
  stale: boolean;
  riders: number;
}

/**
 * Рейси поза графіком, що ще під'їдуть до зупинки `stopId`: вона серед `ahead` і не є кінцем лінії (на своїй кінцевій
 * рейс не «відправляється»). Відфільтрувати за часом і маршрутом — справа табло.
 */
export function liveExtrasAt(live: TransportLive | null, opts: { stopId: string; nowMs: number }): LiveExtraAt[] {
  const out: LiveExtraAt[] = [];
  for (const x of live?.extra ?? []) {
    if (x.toStopId === opts.stopId) continue;
    const here = x.ahead.find((a) => a.stopId === opts.stopId);
    if (!here) continue;
    const agoMin = agoOf(x.lastSeenAt, opts.nowMs);
    out.push({
      id: x.id,
      routeId: x.routeId,
      direction: x.direction,
      toStopId: x.toStopId,
      shownMins: kyivMinsOf(here.at),
      agoMin,
      stale: isStale(x, agoMin),
      riders: x.riders,
    });
  }
  return out;
}

/** «поза графіком · за GPS пасажира щойно» */
export function liveExtraText(x: { agoMin: number }): string {
  return `поза графіком · ${liveSourceText({ agoMin: x.agoMin, source: 'rider' })}`;
}

/** Чи є на табло хоч щось від GPS пасажирів — тоді під картками пояснення й запрошення */
export function hasRiderData(rows: Array<{ live: LiveAt | null }>, extras: LiveExtraAt[]): boolean {
  return extras.length > 0 || rows.some((r) => r.live?.source === 'rider');
}

/** Чи є на табло час із трекерів автобусів — тоді під картками пояснення й джерело даних */
export function hasVehicleData(rows: Array<{ live: LiveAt | null }>): boolean {
  return rows.some((r) => r.live?.source === 'vehicle');
}

/** Чи є сьогодні час із трекерів на рейсах маршруту — тоді й сторінка маршруту називає джерело даних */
export function hasVehicleTrips(live: TransportLive | null, opts: { routeId: string; serviceDate: string }): boolean {
  return Boolean(live?.trips.some((t) => t.source === 'vehicle' && t.routeId === opts.routeId && t.serviceDate === opts.serviceDate));
}

/**
 * «проїхав о 09:31»; за трекером автобуса — «проїхав ≈ 09:31»: мить між двома точками трекера (раз на ~5 хв) —
 * оцінка, а не побачене. `spoken` — для aria-label, словами.
 */
export function passedText(clock: string, source: LiveAt['source'], spoken = false): string {
  if (source !== 'vehicle') return `проїхав о ${clock}`;
  return spoken ? `проїхав приблизно о ${clock}` : `проїхав ≈ ${clock}`;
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

/** «за словами пасажира щойно» / «за GPS пасажира 5 хв тому» / «за GPS автобуса 3 хв тому» */
export function liveSourceText(at: { agoMin: number; source?: string }): string {
  const who = at.source === 'rider' ? 'за GPS пасажира' : at.source === 'vehicle' ? 'за GPS автобуса' : 'за словами пасажира';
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
): { state: Exclude<LiveState, 'passed'>; delayMin: number; agoMin: number; source: LiveAt['source']; lastStopId: string; stale: boolean } | null {
  const trip = live?.trips.find((t) => t.tripId === opts.tripId && t.serviceDate === opts.serviceDate);
  if (!trip) return null;
  const delayMin = Math.round(trip.delaySec / 60);
  const state = Math.abs(delayMin) <= ONTIME_MIN ? 'ontime' : delayMin > 0 ? 'late' : 'early';
  const agoMin = agoOf(trip.lastSeenAt, opts.nowMs);
  return { state, delayMin, agoMin, source: trip.source, lastStopId: trip.lastStopId, stale: isStale(trip, agoMin) };
}

/** Попередження «автобуса не було» рейсу загалом (для нотатки над стрічкою зупинок) */
export function liveTripWarning(live: TransportLive | null, opts: { tripId: string; serviceDate: string; nowMs: number }): LiveWarningAt | null {
  const w = live?.warnings.find((x) => x.tripId === opts.tripId && x.serviceDate === opts.serviceDate);
  return w ? { stopId: w.stopId, scheduledTime: w.scheduledTime, waitedMin: w.waitedMin, agoMin: agoOf(w.at, opts.nowMs) } : null;
}

/** «HH:MM» → хвилини від півночі (NaN — не той формат) */
export const clockToMins = hhmmToMins;
