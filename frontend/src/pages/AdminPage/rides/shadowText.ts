/**
 * «Маячок», фаза 3 «у тіні» (Docs/transport-rides-roadmap.md): тексти блоків «Зараз на лінії», «Точність прогнозу» й
 * «Знахідки графіка» в розділі «Поїздки» — чисті функції.
 */
import type {
  AdminLiveHeld,
  AdminLiveRiderTrip,
  AdminTransportLive,
  FindingDayType,
  RideAccuracyTable,
  RideErrorStats,
  RideFreshness,
  RideHorizonBucket,
  ShiftFinding,
  TransportLive,
  UnscheduledFinding,
} from '@/types';
import type { StatusTone } from '../kit';

/** «за графіком» (менше хвилини), «+3 хв», «−2 хв» */
export function delayText(sec: number): string {
  const min = Math.round(sec / 60);
  if (min === 0) return 'за графіком';
  return `${min > 0 ? '+' : '−'}${Math.abs(min)} хв`;
}

/** «45 с», «2 хв 10 с», «5 хв»; null — «—» */
export function secText(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—';
  const s = Math.round(Math.abs(sec));
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} хв ${rest} с` : `${m} хв`;
}

/** Похибка зі знаком: «+40 с», «−1 хв 10 с», «0 с» */
export function signedSecText(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  return s === 0 ? '0 с' : `${s > 0 ? '+' : '−'}${secText(s)}`;
}

/** «щойно», «4 хв тому» від миті відповіді сервера */
export function agoText(iso: string, asOf: string): string {
  const min = Math.floor((new Date(asOf).getTime() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(min) || min < 1) return 'щойно';
  return `${min} хв тому`;
}

export const FRESHNESS_LABEL: Record<RideFreshness, string> = { live: 'наживо', recent: 'нещодавно', stale: 'застаріло' };

export const DAY_TYPE_LABEL: Record<FindingDayType, string> = { weekday: 'Будні', saturday: 'Субота', sunday: 'Неділя' };

export const BUCKET_LABEL: Record<RideHorizonBucket | 'all', string> = {
  '0-5': 'до 5 хв',
  '5-10': '5–10 хв',
  '10-20': '10–20 хв',
  '20+': 'понад 20 хв',
  all: 'усі',
};

/** «туди», «назад», «шлях 9-v1» */
export function lineText(direction: 'there' | 'back' | null, variantId: string | null = null): string {
  if (variantId) return `шлях ${variantId}`;
  return direction === 'back' ? 'назад' : direction === 'there' ? 'туди' : '';
}

/** Дати знахідки від старих до нових: «05.12, 12.12, 19.12» */
export function datesText(dates: readonly string[]): string {
  return [...dates]
    .sort()
    .map((d) => {
      const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d);
      return m ? `${m[2]}.${m[1]}` : d;
    })
    .join(', ');
}

/** «1 раз», «3 рази», «5 разів» */
export function timesText(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} раз`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} рази`;
  return `${n} разів`;
}

/** Чи прогноз кращий за розклад — і що з цього робити */
export function verdict(table: RideAccuracyTable, minSamples = 20): { tone: StatusTone; label: string } {
  if (table.better === null) return { tone: 'off', label: `замало даних: ${table.total.model.n} з ${minSamples} пар` };
  return table.better ? { tone: 'ok', label: 'краще за розклад' } : { tone: 'warn', label: 'не краще за розклад — людям не показувати' };
}

/** «сер. 40 с · 90 % — 1 хв 10 с» */
export function statsText(s: RideErrorStats): string {
  if (!s.n) return '—';
  return `сер. ${secText(s.maeSec)} · 90 % — ${secText(s.p90Sec)}`;
}

type ReportTrip = TransportLive['trips'][number];

export interface LiveRow {
  key: string;
  routeId: string;
  tripId: string;
  serviceDate: string;
  rider: AdminLiveRiderTrip | null;
  report: ReportTrip | null;
}

/** Рейси з поїздок і з позначок — одним списком, по рядку на рейс доби; за маршрутом і рейсом */
export function liveRows(view: Pick<AdminTransportLive, 'rides' | 'reports'>): LiveRow[] {
  const rows = new Map<string, LiveRow>();
  const row = (t: { serviceDate: string; tripId: string; routeId: string }) => {
    const key = `${t.serviceDate}|${t.tripId}`;
    const found = rows.get(key) ?? { key, routeId: t.routeId, tripId: t.tripId, serviceDate: t.serviceDate, rider: null, report: null };
    rows.set(key, found);
    return found;
  };
  for (const t of view.rides.trips) row(t).rider = t;
  for (const t of view.reports.trips) row(t).report = t;
  return [...rows.values()].sort((a, b) => a.routeId.localeCompare(b.routeId, 'uk', { numeric: true }) || a.tripId.localeCompare(b.tripId, 'uk', { numeric: true }) || a.serviceDate.localeCompare(b.serviceDate));
}

/** Чому поїздки не показали б: «непевна привʼязка (може, рейс 9-04)», «розходиться з поїздкою № 3 на 820 м» */
export function heldText(h: AdminLiveHeld): string {
  if (h.reason === 'conflict') {
    const other = h.other && 'rideId' in h.other ? ` з поїздкою № ${h.other.rideId}` : '';
    return `розходиться${other}${h.gapM !== null ? ` на ${h.gapM} м` : ''} — одна з привʼязок хибна`;
  }
  const other = h.other && 'tripId' in h.other ? ` (може, рейс ${h.other.tripId})` : '';
  return `непевна привʼязка${other}`;
}

export const THRESHOLD_LABEL: Record<AdminTransportLive['shown']['unscheduledConfidence'], string> = {
  off: 'не показувати',
  two_stops: 'після двох зупинок, двох пасажирів або якщо такий рейс уже бачили',
  immediate: 'одразу',
};

/** «їде пізніше на 12–14 хв (медіана 14)», «їде раніше на 3–5 хв (медіана −4)» */
export function shiftText(f: Pick<ShiftFinding, 'medianMin' | 'minMin' | 'maxMin'>): string {
  const median = Math.round(f.medianMin * 10) / 10;
  const medianText = `${median < 0 ? '−' : ''}${String(Math.abs(median)).replace('.', ',')}`;
  const side = f.medianMin > 0 ? 'їде пізніше' : 'їде раніше';
  const lowMin = Math.round(f.minMin);
  const highMin = Math.round(f.maxMin);
  // у різні дати то раніше, то пізніше — діапазон зі знаками, а не «на 2–10 хв»
  if (lowMin < 0 && highMin > 0) return `${side}: від −${Math.abs(lowMin)} до +${highMin} хв (медіана ${medianText})`;
  const lo = Math.min(Math.abs(lowMin), Math.abs(highMin));
  const hi = Math.max(Math.abs(lowMin), Math.abs(highMin));
  const range = lo === hi ? `${hi}` : `${lo}–${hi}`;
  return `${side} на ${range} хв (медіана ${medianText})`;
}

/** Найближчий рейс розкладу до знахідки: «найближчий у розкладі — 15:00 (9-09), знахідка на 57 хв раніше» */
export function nearestText(f: Pick<UnscheduledFinding, 'nearest'>): string {
  if (!f.nearest) return 'у цей тип дня рейсів цієї лінії в розкладі немає';
  const d = f.nearest.diffMin;
  const when = d === 0 ? 'в той самий час' : `на ${Math.abs(d)} хв ${d > 0 ? 'пізніше' : 'раніше'}`;
  return `найближчий у розкладі — ${f.nearest.departure} (${f.nearest.tripId}), знахідка ${when}`;
}
