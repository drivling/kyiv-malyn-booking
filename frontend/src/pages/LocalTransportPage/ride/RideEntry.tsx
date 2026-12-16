/**
 * «Маячок» на табло зупинки (Docs/transport-rides-roadmap.md, фаза 2б): вхід у поїздку. Стан — useRideEntry.ts.
 *
 * - `RideCardButton` — «Я їду цим» під карткою рейсу у вікні `inRideWindow`: відривний корінець картки з маячком.
 * - `RideOtherBus` — «Сідаєте в інший автобус?»: поїздка маршрутом без рейсу з розкладу; маршрути — таблички, як за
 *   склом автобуса. Вигляд — мовою «Доведе», як і екран поїздки (RideEntry.css). Поки кнопки «Я їду цим» нема на
 *   жодній картці (`soon`), блок стоїть під найближчими рейсами (`rideOtherSlotIndex`) і каже, коли вона зʼявиться.
 * - `RideScreenHost` — сам екран окремим чанком: звичайний відвідувач його коду не завантажує.
 */
import { Suspense, lazy } from 'react';
import { visitorId } from '@/analytics/visitorId';
import { routeNo } from '@/utils/routeNames';
import type { RideView } from '@/types';
import { routeColorStyle } from '../routeColors';
import type { LineStop } from './rideText';
import { RIDE_WINDOW_BEFORE_MIN, type RideEntry } from './useRideEntry';
import './RideEntry.css';

const RideScreen = lazy(() => import('./RideScreen'));

export function RideCardButton({ routeId, onClick }: { routeId: string; onClick: () => void }) {
  return (
    <button type="button" className="lt-ride-btn" onClick={onClick} aria-label={`Я їду цим автобусом, маршрут ${routeNo(routeId)}`}>
      <span className="lt-ride-btn__dot" aria-hidden />
      <span className="lt-ride-btn__text">Я їду цим</span>
      <span className="lt-ride-btn__tag" aria-hidden>Маячок</span>
      <span className="lt-ride-btn__go" aria-hidden>→</span>
    </button>
  );
}

/**
 * Автобус прийшов не за розкладом або його рейсу немає серед карток: обирають лише маршрут.
 *
 * `soon` — кнопки «Я їду цим» ще нема на жодній картці (до найближчого рейсу понад `RIDE_WINDOW_BEFORE_MIN` хв):
 * це єдиний слід «Маячка» на табло, тож блок називає його й пояснює, коли зʼявиться кнопка. `as="li"` — серед карток.
 */
export function RideOtherBus({
  routeIds,
  onPick,
  soon = false,
  as: Tag = 'div',
}: {
  routeIds: readonly string[];
  onPick: (routeId: string) => void;
  soon?: boolean;
  as?: 'div' | 'li';
}) {
  if (!routeIds.length) return null;
  return (
    <Tag className={`lt-ride-other ${soon ? 'lt-ride-other--soon' : ''}`}>
      {soon ? (
        <p className="lt-ride-other__head">
          <span className="lt-ride-btn__dot" aria-hidden />
          <span className="lt-ride-other__title">Сідаєте в автобус?</span>
          <span className="lt-ride-btn__tag">Маячок</span>
        </p>
      ) : (
        <p className="lt-ride-other__title">Сідаєте в інший автобус?</p>
      )}
      <p className="lt-ride-other__hint">
        {soon
          ? `Кнопка «Я їду цим» зʼявиться на картці рейсу за ${RIDE_WINDOW_BEFORE_MIN} хв до відправлення. Автобус уже тут або його немає серед карток — оберіть номер маршруту.`
          : 'Автобуса немає серед карток? Оберіть номер маршруту.'}
      </p>
      <ul className="lt-ride-other__routes">
        {routeIds.map((id) => (
          <li key={id}>
            <button type="button" className="lt-ride-other__route" style={routeColorStyle(id)} onClick={() => onPick(id)} aria-label={`Я їду маршрутом ${routeNo(id)}`}>
              №{routeNo(id)}
            </button>
          </li>
        ))}
      </ul>
    </Tag>
  );
}

export function RideScreenHost({
  entry,
  city,
  stopName,
  lineStops,
}: {
  entry: RideEntry;
  city: string;
  stopName: (stopId: string) => string;
  lineStops: (routeId: string, line: NonNullable<RideView['line']>) => LineStop[];
}) {
  if (!entry.open) return null;
  const clientId = entry.open.resume?.clientId ?? visitorId();
  if (!clientId) return null;
  return (
    <Suspense fallback={null}>
      <RideScreen
        city={city}
        clientId={clientId}
        target={entry.open.target}
        resume={entry.open.resume}
        stopName={stopName}
        lineStops={lineStops}
        config={entry.config}
        gate={entry.gate}
        onClose={entry.close}
      />
    </Suspense>
  );
}
