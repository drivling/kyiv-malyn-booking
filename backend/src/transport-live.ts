import { createHmac, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Direction } from './gtfs-stop-times';
import { DEFAULT_BIND, DEFAULT_ESTIMATE, type RideBindConfig, type RideEstimateConfig } from './rides/config';
import { clampDelaySec, type Freshness } from './rides/estimate';
import type { RiderLiveView, StopAt } from './rides/live';
import type { TrackerTripView } from './trackers/live';
import { tripRunsOnDate } from './service-calendar';
import { hhmmToMins, kyivClock, kyivServiceTimeMs, shiftDate } from './kyiv-time';

/**
 * Живе табло (Docs/transport-rides-roadmap.md, «Живий шар»): поправка часу одного рейсу на наступних зупинках і
 * попередження «автобуса не було». Перше джерело — позначки пасажирів «Факт прибуття» (`TransportArrivalReport`);
 * поїздки «Маячка» потім ляжуть у ту саму відповідь `GET /transport/live` із `source: 'rider'`.
 *
 * - Позначка «Автобус тут» зсуває лише той рейс, який людина обрала, і лише якщо різниця з графіком у вікні привʼязки
 *   «Маячка» (`rides/bind.ts`): запізнення до `lateMaxMin`, але не більше `lateHeadwayShare` інтервалу до наступного
 *   рейсу того самого маршруту й напрямку в цей день; випередження до `earlyMaxMin`. Більша різниця — найпевніше,
 *   інший автобус (поза графіком): `other_bus`, табло не міняє.
 * - «Автобуса не було» рейс не ховає: на наступних зупинках того рейсу — попередження, поки його не перекриє «Автобус
 *   тут» на тій самій чи пізнішій зупинці.
 * - Позначка живе не довше `ttlMin` від події; що рейс уже пройшов кінцеву, вирішує табло (воно знає час рейсу).
 * - Фаза 5 «Маячка»: поїздки — друге джерело (`mergeLive`): на рейс одна поправка, свіжіша; «автобуса не було» знімає
 *   будь-яка GPS-поправка того рейсу; рейси поза графіком — `extra`. Що показувати, вирішують перемикачі поїздок.
 * - Трекери автобусів (Docs/korosten-live-roadmap.md, фаза 2) — третє джерело, `source: 'vehicle'`: те саме правило
 *   «свіжіша», а поправка вперед згасає (`fadeFrom`, `fadeSec`). Лише маршрути, де звіт точності каже «краще»
 *   (`trackers/store.ts` `forBoard`); перемикач — `trackers.delay` у налаштуваннях живого табло міста.
 *
 * Чисті функції + одне читання бази на кожну дію.
 */

export type ArrivalLiveStatus = 'trip' | 'other_bus';
export type LiveSource = 'report' | 'rider' | 'vehicle';

/** Найбільше відхилення, при якому позначка ще про цей рейс, хв: [раніше, пізніше] */
export function reportWindow(headwayMin: number | null, cfg: RideBindConfig = DEFAULT_BIND): { earlyMin: number; lateMin: number } {
  const byHeadway = headwayMin !== null && headwayMin > 0 ? headwayMin * cfg.lateHeadwayShare : Infinity;
  return { earlyMin: cfg.earlyMaxMin, lateMin: Math.min(cfg.lateMaxMin, byHeadway) };
}

/** «Факт − розклад» позначки в хвилинах → чи вона про цей рейс */
export function arrivalLiveStatus(delayMin: number, headwayMin: number | null, cfg: RideBindConfig = DEFAULT_BIND): ArrivalLiveStatus {
  const w = reportWindow(headwayMin, cfg);
  return delayMin >= -w.earlyMin && delayMin <= w.lateMin ? 'trip' : 'other_bus';
}

export interface HeadwayTrip {
  id: string;
  serviceId: string | null;
  departureTime: string | null;
}

/**
 * Інтервал до наступного рейсу (хв) того самого маршруту й напрямку, що йде в цей день, — за часом відправлення з першої
 * зупинки (інтервал однаковий уздовж лінії). Останній рейс дня — інтервал від попереднього. Один рейс — null.
 * `stopTime` — час рейсу на зупинці позначки (HH:MM): якщо він раніший за відправлення рейсу, рейс вирушив напередодні
 * (позначка після півночі), і день для календаря — попередній.
 */
export function headwayMin(trips: HeadwayTrip[], tripId: string, serviceDate: string, stopTime?: string): number | null {
  const own = trips.find((t) => t.id === tripId);
  const ownMins = own?.departureTime ? hhmmToMins(String(own.departureTime).slice(0, 5)) : NaN;
  const stopMins = stopTime ? hhmmToMins(stopTime) : NaN;
  const runDate = Number.isFinite(ownMins) && Number.isFinite(stopMins) && stopMins < ownMins ? shiftDate(serviceDate, -1) : serviceDate;
  const day = trips
    .filter((t) => t.departureTime && tripRunsOnDate(t.serviceId, runDate))
    .map((t) => ({ id: t.id, mins: hhmmToMins(String(t.departureTime).slice(0, 5)) }))
    .filter((t) => Number.isFinite(t.mins))
    .sort((a, b) => a.mins - b.mins || a.id.localeCompare(b.id));
  const i = day.findIndex((t) => t.id === tripId);
  if (i < 0) return null;
  const next = day.slice(i + 1).find((t) => t.mins > day[i].mins);
  if (next) return next.mins - day[i].mins;
  const prev = [...day.slice(0, i)].reverse().find((t) => t.mins < day[i].mins);
  return prev ? day[i].mins - prev.mins : null;
}

/** Статус нової позначки: `missed` — завжди про цей рейс; `arrived` — за вікном від інтервалу рейсу; збій бази — null */
export async function arrivalLiveStatusFor(
  prisma: PrismaClient,
  row: { kind: string; routeId: string; tripId: string; direction: string; serviceDate: string; scheduledTime?: string; delayMin: number | null },
  cityCode: string,
  cfg: RideBindConfig = DEFAULT_BIND
): Promise<ArrivalLiveStatus | null> {
  if (row.kind !== 'arrived' || row.delayMin === null) return 'trip';
  try {
    const directionId = row.direction === 'there' ? '1' : '0';
    const trips = await prisma.transportTrip.findMany({
      where: { cityCode, routeId: row.routeId, directionId },
      select: { id: true, serviceId: true, departureTime: true },
    });
    return arrivalLiveStatus(row.delayMin, headwayMin(trips, row.tripId, row.serviceDate, row.scheduledTime), cfg);
  } catch (e) {
    // позначка важливіша за табло: не вдалося — пишемо її без статусу, на табло вона не потрапить
    console.error('❌ transport-live: статус позначки не визначено:', e instanceof Error ? e.message : e);
    return null;
  }
}

export interface LiveTripView {
  serviceDate: string;
  tripId: string;
  routeId: string;
  /** на скільки рейс відстає від розкладу (мінус — випереджає), с; обмежено −8…+30 хв (вікно привʼязки й межа оцінки) */
  delaySec: number;
  /** зупинка, де автобус бачили востаннє, і його час там за розкладом (HH:MM) */
  lastStopId: string;
  lastStopScheduled: string;
  /** коли автобус був на тій зупинці, ISO */
  lastStopAt: string;
  lastSeenAt: string;
  source: LiveSource;
  /** лише GPS: `live` — дані свіжі, `recent` — «за GPS N хв тому» */
  freshness?: Exclude<Freshness, 'stale'>;
  /** лише GPS: скільки пасажирів у цьому автобусі */
  riders?: number;
  /** лише GPS: пройдені зупинки з миттю проїзду — табло пише «проїхав о …» на кожній */
  passed?: StopAt[];
  /**
   * лише трекер: поправка вперед згасає — на зупинці, до якої від місця виміру (`fadeFrom`, час рейсу там за
   * розкладом, HH:MM) за розкладом t секунд, зсув × e^(−t / fadeSec)
   */
  fadeFrom?: string;
  fadeSec?: number;
}

export interface LiveWarningView {
  serviceDate: string;
  tripId: string;
  routeId: string;
  stopId: string;
  /** час рейсу на тій зупинці за розкладом, HH:MM */
  scheduledTime: string;
  /** коли людина повідомила, ISO */
  at: string;
  waitedMin: number | null;
  source: LiveSource;
}

/** Рейс поза графіком із GPS пасажирів: картка від останньої пройденої зупинки до кінця лінії */
export interface LiveExtraView {
  /** сталий ключ картки, поки ті самі пасажири в автобусі (без номерів поїздок) */
  id: string;
  routeId: string;
  direction: Direction;
  variantId: string | null;
  lastStopId: string;
  lastStopAt: string;
  lastSeenAt: string;
  freshness: Exclude<Freshness, 'stale'>;
  riders: number;
  toStopId: string | null;
  /** наступні зупинки з розрахунковим часом */
  ahead: StopAt[];
  source: 'rider';
}

export interface TransportLiveView {
  asOf: string;
  trips: LiveTripView[];
  warnings: LiveWarningView[];
  /** рейси поза графіком (GPS-поїздки «Маячка»); з позначок — ніколи */
  extra: LiveExtraView[];
  /** участь у «Маячку» відкрита всім, хто лишив номер на сайті (табло запрошує) */
  ridesOpen: boolean;
}

export interface MergeLiveOptions {
  /** поправка часу рейсів із GPS (`publicDelays`) */
  delays: boolean;
  /** рейси поза графіком (`publicUnscheduled`; поріг уже враховано в `shown`) */
  extra: boolean;
}

/**
 * Секрет ключів карток поза графіком — свій у кожного процесу. Номери поїздок ідуть підряд, тож простий хеш
 * перебрати легко; після перезапуску ключ картки зміниться, а це лише ключ React-елемента.
 */
const EXTRA_ID_KEY = randomBytes(32);

/** Ключ картки рейсу поза графіком: HMAC номерів поїздок, щоб номери не виходили назовні */
export function extraId(rideIds: number[]): string {
  return createHmac('sha256', EXTRA_ID_KEY).update(`extra:${[...rideIds].sort((a, b) => a - b).join(',')}`).digest('hex').slice(0, 12);
}

/**
 * Позначки + поїздки + трекери → публічне табло. На рейс одна поправка: свіжіша за `lastSeenAt` (рівні — GPS; GPS
 * пасажира й трекер рівні — пасажир, його точка раз на 3 с). Попередження «автобуса не було» знімає будь-яка
 * GPS-поправка того рейсу: автобус є, він запізнюється. Рейс поза графіком — лише той, що пройшов поріг (`shown`) і має
 * зупинки попереду. Номерів поїздок і автобусів у відповіді немає.
 */
export function mergeLive(
  reports: Pick<TransportLiveView, 'trips' | 'warnings'>,
  riders: RiderLiveView | null,
  opts: MergeLiveOptions,
  vehicles: readonly TrackerTripView[] = []
): Pick<TransportLiveView, 'trips' | 'warnings' | 'extra'> {
  const byKey = new Map<string, LiveTripView>(reports.trips.map((t) => [tripKey(t), t]));
  const gps = new Set<string>();
  if (riders && opts.delays) {
    for (const t of riders.trips) {
      if (!t.lastStopId || !t.lastStopScheduled || !t.lastStopAt || t.freshness === 'stale') continue;
      const key = tripKey(t);
      gps.add(key);
      const report = byKey.get(key);
      if (report && report.lastSeenAt > t.lastSeenAt) continue;
      byKey.set(key, {
        serviceDate: t.serviceDate,
        tripId: t.tripId,
        routeId: t.routeId,
        delaySec: t.delaySec,
        lastStopId: t.lastStopId,
        lastStopScheduled: t.lastStopScheduled,
        lastStopAt: t.lastStopAt,
        lastSeenAt: t.lastSeenAt,
        source: 'rider',
        freshness: t.freshness,
        riders: t.riders,
        passed: t.passed,
      });
    }
  }
  for (const t of vehicles) {
    const key = tripKey(t);
    gps.add(key);
    const cur = byKey.get(key);
    if (cur && (cur.lastSeenAt > t.lastSeenAt || (cur.lastSeenAt === t.lastSeenAt && cur.source === 'rider'))) continue;
    byKey.set(key, {
      serviceDate: t.serviceDate,
      tripId: t.tripId,
      routeId: t.routeId,
      delaySec: t.delaySec,
      lastStopId: t.lastStopId,
      lastStopScheduled: t.lastStopScheduled,
      lastStopAt: t.lastStopAt,
      lastSeenAt: t.lastSeenAt,
      source: 'vehicle',
      freshness: t.freshness,
      passed: t.passed,
      fadeFrom: t.fadeFrom,
      fadeSec: t.fadeSec,
    });
  }
  const extra: LiveExtraView[] =
    riders && opts.extra
      ? riders.extra
          .filter((x) => x.shown && x.ahead.length && x.freshness !== 'stale')
          .map((x) => ({
            id: extraId(x.rideIds),
            routeId: x.routeId,
            direction: x.direction,
            variantId: x.variantId,
            lastStopId: x.lastStopId,
            lastStopAt: x.lastStopAt,
            lastSeenAt: x.lastSeenAt,
            freshness: x.freshness as Exclude<Freshness, 'stale'>,
            riders: x.riders,
            toStopId: x.toStopId,
            ahead: x.ahead,
            source: 'rider' as const,
          }))
      : [];
  const byTrip = (a: { serviceDate: string; tripId: string }, b: { serviceDate: string; tripId: string }) =>
    a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
  return {
    trips: [...byKey.values()].sort(byTrip),
    warnings: reports.warnings.filter((w) => !gps.has(tripKey(w))),
    extra,
  };
}

export interface LiveReportRow {
  id: number;
  kind: string;
  routeId: string;
  tripId: string;
  stopId: string;
  serviceDate: string;
  scheduledTime: string;
  actualTime: string | null;
  delayMin: number | null;
  waitedMin: number | null;
  liveStatus: string | null;
  /** мить події з телефона (офлайн-черга), null — старі рядки */
  occurredAt?: Date | null;
  createdAt: Date;
}

export interface LiveFromReportsOptions {
  delay: boolean;
  missed: boolean;
  ttlMin: number;
  estimate?: RideEstimateConfig;
}

/**
 * Мить позначки: «Автобус тут» — фактичний час на зупинці; «не було» — коли людина натиснула (не коли позначка дійшла).
 * Її ж беруть звіти «Маячка» (точність, знахідки графіка — `rides/accuracy.ts`, `rides/findings.ts`).
 */
export function reportAt(r: Pick<LiveReportRow, 'kind' | 'serviceDate' | 'scheduledTime' | 'actualTime' | 'delayMin' | 'occurredAt' | 'createdAt'>): number {
  if (r.kind === 'arrived' && r.actualTime) {
    const sched = hhmmToMins(r.scheduledTime);
    // фактичний час поруч із розкладом: якщо північ між ними, рахуємо від хвилин розкладу + запізнення
    const mins = r.delayMin !== null ? sched + r.delayMin : hhmmToMins(r.actualTime);
    const t = kyivServiceTimeMs(r.serviceDate, mins);
    if (t !== null) return t;
  }
  return (r.occurredAt ?? r.createdAt).getTime();
}

const tripKey = (r: { serviceDate: string; tripId: string }) => `${r.serviceDate}|${r.tripId}`;

/**
 * Позначки доби → живий стан. Рейс зсуває остання вздовж лінії (найпізніший час за розкладом) позначка «Автобус тут»
 * зі статусом `trip`; попередження — остання «не було», якщо після неї на ту саму чи пізнішу зупинку рейсу немає
 * «Автобус тут». Позначки, старші за `ttlMin`, не беруться.
 */
export function liveFromReports(rows: LiveReportRow[], now: Date, opts: LiveFromReportsOptions): Pick<TransportLiveView, 'trips' | 'warnings'> {
  const base = opts.estimate ?? DEFAULT_ESTIMATE;
  // позначка «раніше» пройшла вікно привʼязки (до earlyMaxMin) — межа оцінки не має її зрізати
  const est = { ...base, delayMinSec: Math.min(base.delayMinSec, -DEFAULT_BIND.earlyMaxMin * 60) };
  const fresh = rows.filter((r) => r.liveStatus === 'trip' && now.getTime() - reportAt(r) <= opts.ttlMin * 60_000 && reportAt(r) <= now.getTime() + 5 * 60_000);
  const arrivedBy = new Map<string, LiveReportRow>();
  const missedBy = new Map<string, LiveReportRow>();
  const later = (a: LiveReportRow, b: LiveReportRow) => {
    const d = hhmmToMins(a.scheduledTime) - hhmmToMins(b.scheduledTime);
    return d !== 0 ? d > 0 : reportAt(a) > reportAt(b) || (reportAt(a) === reportAt(b) && a.id > b.id);
  };
  for (const r of fresh) {
    const map = r.kind === 'arrived' ? arrivedBy : r.kind === 'missed' ? missedBy : null;
    if (!map) continue;
    if (r.kind === 'arrived' && r.delayMin === null) continue;
    const cur = map.get(tripKey(r));
    if (!cur || later(r, cur)) map.set(tripKey(r), r);
  }
  const trips: LiveTripView[] = opts.delay
    ? [...arrivedBy.values()].map((r) => ({
        serviceDate: r.serviceDate,
        tripId: r.tripId,
        routeId: r.routeId,
        delaySec: clampDelaySec((r.delayMin ?? 0) * 60, est),
        lastStopId: r.stopId,
        lastStopScheduled: r.scheduledTime,
        lastStopAt: new Date(reportAt(r)).toISOString(),
        lastSeenAt: new Date(reportAt(r)).toISOString(),
        source: 'report' as const,
      }))
    : [];
  const warnings: LiveWarningView[] = opts.missed
    ? [...missedBy.values()]
        .filter((m) => {
          const a = arrivedBy.get(tripKey(m));
          return !a || hhmmToMins(a.scheduledTime) < hhmmToMins(m.scheduledTime);
        })
        .map((m) => ({
          serviceDate: m.serviceDate,
          tripId: m.tripId,
          routeId: m.routeId,
          stopId: m.stopId,
          scheduledTime: m.scheduledTime,
          at: new Date(reportAt(m)).toISOString(),
          waitedMin: m.waitedMin,
          source: 'report' as const,
        }))
    : [];
  const byTrip = (a: { serviceDate: string; tripId: string }, b: { serviceDate: string; tripId: string }) =>
    a.serviceDate.localeCompare(b.serviceDate) || a.tripId.localeCompare(b.tripId);
  return { trips: trips.sort(byTrip), warnings: warnings.sort(byTrip) };
}

/** Доби розкладу, рейси яких ще можуть їхати зараз: сьогодні, а до 04:00 — ще й учора */
export function liveServiceDates(now: Date): string[] {
  const { date, mins } = kyivClock(now);
  return mins < 4 * 60 ? [shiftDate(date, -1), date] : [date];
}

/** Живий стан міста з позначок (вимкнено обидва — нічого не читаємо) */
export async function transportLive(prisma: PrismaClient, cityCode: string, now: Date, opts: LiveFromReportsOptions): Promise<TransportLiveView> {
  const empty: TransportLiveView = { asOf: now.toISOString(), trips: [], warnings: [], extra: [], ridesOpen: false };
  if (!opts.delay && !opts.missed) return empty;
  const rows = await prisma.transportArrivalReport.findMany({
    where: { cityCode, serviceDate: { in: liveServiceDates(now) }, liveStatus: 'trip' },
    select: {
      id: true,
      kind: true,
      routeId: true,
      tripId: true,
      stopId: true,
      serviceDate: true,
      scheduledTime: true,
      actualTime: true,
      delayMin: true,
      waitedMin: true,
      liveStatus: true,
      occurredAt: true,
      createdAt: true,
    },
  });
  return { ...empty, ...liveFromReports(rows, now, opts) };
}
