/**
 * Живий час за трекерами (Docs/korosten-live-roadmap.md): тексти розділу «Живий час за трекерами» в «Графік
 * транспорту» — чисті функції.
 */
import type { AdminTrackerVehicle, RideErrorStats, TrackerBoard, TrackerDelayStats, TrackerEarlierShare, TrackerRouteAccuracy, TrackerState } from '@/types';
import type { StatusTone } from '../kit';
import { secText, signedSecText } from '../rides/shadowText';

export const STATE_LABEL: Record<TrackerState, string> = {
  trip: 'на рейсі',
  ambiguous: 'два рейси схожі',
  conflict: 'рейс уже везе інший',
  unscheduled: 'поза графіком',
  standing: 'стоїть',
  off_line: 'не на лінії',
  unknown_route: 'невідомий маршрут',
};

export const STATE_TONE: Record<TrackerState, StatusTone> = {
  trip: 'ok',
  ambiguous: 'warn',
  conflict: 'warn',
  unscheduled: 'warn',
  standing: 'off',
  off_line: 'off',
  unknown_route: 'error',
};

/** «12 з 40 (30 %)»; без знаменника — «—» */
export function shareText(part: number, total: number): string {
  if (!total) return '—';
  return `${part} з ${total} (${Math.round((part / total) * 100)} %)`;
}

/** «25 %»; без знаменника — «—» */
export function pctText(part: number, total: number): string {
  return total ? `${Math.round((part / total) * 100)} %` : '—';
}

/** Середня похибка прогнозу й розкладу: «1 хв 57 с / 2 хв 56 с» */
export function maePairText(model: RideErrorStats, schedule: RideErrorStats): string {
  if (!model.n) return '—';
  return `${secText(model.maeSec)} / ${secText(schedule.maeSec)}`;
}

/** «33 % / 24 %» — прогноз / розклад */
export function earlierPairText(e: TrackerEarlierShare): string {
  if (e.model === null || e.schedule === null) return '—';
  return `${e.model} % / ${e.schedule} %`;
}

/** «+2 хв (від −1 хв 40 с до +5 хв 50 с)» — медіана й межі 10–90 % зсуву */
export function delayRangeText(d: TrackerDelayStats): string {
  if (!d.n || d.medianSec === null) return '—';
  return `${signedSecText(d.medianSec)} (від ${signedSecText(d.p10Sec)} до ${signedSecText(d.p90Sec)})`;
}

/** «20 % проти 13 % за розкладом» */
export function earlierText(e: TrackerEarlierShare): string {
  if (e.model === null || e.schedule === null) return '—';
  return `${e.model} % проти ${e.schedule} % за розкладом`;
}

/** Порядок маршрутів за номером: «2», «2b», «10» */
export const byRouteNo = (a: string, b: string) => a.localeCompare(b, 'uk', { numeric: true });

/** Рейс автобуса: «09:20 туди»; без рейсу — «—» */
export function tripText(v: Pick<AdminTrackerVehicle, 'tripDeparture' | 'direction' | 'chainKey'>): string {
  if (!v.tripDeparture) return '—';
  const line = v.chainKey && v.chainKey !== 'there' && v.chainKey !== 'back' ? `шлях ${v.chainKey}` : v.direction === 'back' ? 'назад' : 'туди';
  return `${v.tripDeparture} ${line}`;
}

/** Чи маршрут уже можна показувати людям за звітом: прогноз кращий за розклад на достатній кількості пар */
export function routeVerdict(r: Pick<TrackerRouteAccuracy, 'table'>): { tone: StatusTone; label: string } {
  if (r.table.better === null) return { tone: 'off', label: 'замало пар' };
  return r.table.better ? { tone: 'ok', label: 'краще' } : { tone: 'warn', label: 'не краще' };
}

/**
 * Які маршрути табло показує з трекерів і які ні, за вердиктом звіту: «№ 1, № 3» і «№ 6 (не краще), № 2-Б (замало
 * пар)». `routeNo` — номер для показу.
 */
export function boardRoutesText(board: Pick<TrackerBoard, 'routes' | 'failed'>, routeNo: (id: string) => string): { shown: string; hidden: string } {
  if (board.failed) return { shown: '— (звіт точності не порахувався, спробуємо за 5 хв)', hidden: '' };
  const routes = [...board.routes].sort((a, b) => byRouteNo(a.routeId, b.routeId));
  const shown = routes.filter((r) => r.better === true).map((r) => `№ ${routeNo(r.routeId)}`);
  const hidden = routes.filter((r) => r.better !== true).map((r) => `№ ${routeNo(r.routeId)} (${r.better === null ? 'замало пар' : 'не краще'})`);
  return { shown: shown.length ? shown.join(', ') : '— (жоден маршрут ще не «краще»)', hidden: hidden.join(', ') };
}

/** Рядок автобуса в таблиці: чи його час зараз на табло */
export function onBoardNow(v: Pick<AdminTrackerVehicle, 'state' | 'freshness' | 'routeId'>, board: Pick<TrackerBoard, 'enabled' | 'shown'>): boolean {
  return board.enabled && v.state === 'trip' && (v.freshness === 'live' || v.freshness === 'recent') && v.routeId !== null && board.shown.includes(v.routeId);
}

/** Питання перед показом людям: що каже звіт за 7 діб і які маршрути підуть на табло */
export function boardConfirmText(board: Pick<TrackerBoard, 'routes' | 'failed' | 'days'>, routeNo: (id: string) => string): string {
  const r = boardRoutesText(board, routeNo);
  return (
    `Показати людям на табло й сторінках маршрутів час рейсів за GPS-трекерами автобусів («за GPS автобуса»)?\n\n` +
    `Підуть маршрути, де звіт точності за ${board.days} діб каже «краще»: ${r.shown}.` +
    (r.hidden ? `\nНе підуть: ${r.hidden}.` : '') +
    `\n\nСписок перевіряється щогодини: маршрут зʼявиться чи зникне сам.`
  );
}
