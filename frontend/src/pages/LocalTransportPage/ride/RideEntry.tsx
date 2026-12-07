/**
 * «Маячок» на табло зупинки (Docs/transport-rides-roadmap.md, фаза 2б): вхід у поїздку. Стан — useRideEntry.ts.
 *
 * - `RideCardButton` — «Я їду цим» під карткою найближчого рейсу (`inRideWindow`).
 * - `RideOtherBus` — «Сідаєте в інший автобус?»: поїздка маршрутом без рейсу з розкладу.
 * - `RideScreenHost` — сам екран окремим чанком: звичайний відвідувач його коду не завантажує.
 */
import { Suspense, lazy } from 'react';
import { visitorId } from '@/analytics/visitorId';
import { routeNo } from '@/utils/routeNames';
import type { RideView } from '@/types';
import { routeColorStyle } from '../routeColors';
import type { LineStop } from './rideText';
import type { RideEntry } from './useRideEntry';
import './RideEntry.css';

const RideScreen = lazy(() => import('./RideScreen'));

export function RideCardButton({ routeId, onClick }: { routeId: string; onClick: () => void }) {
  return (
    <button type="button" className="lt-ride-btn" onClick={onClick} aria-label={`Я їду цим автобусом, маршрут ${routeNo(routeId)}`}>
      <span className="lt-ride-btn__dot" aria-hidden />
      Я їду цим
    </button>
  );
}

/** Автобус прийшов не за розкладом або його рейсу немає серед карток: обирають лише маршрут */
export function RideOtherBus({ routeIds, onPick }: { routeIds: readonly string[]; onPick: (routeId: string) => void }) {
  if (!routeIds.length) return null;
  return (
    <div className="lt-ride-other">
      <p className="lt-ride-other__title">Сідаєте в інший автобус?</p>
      <ul className="lt-ride-other__routes">
        {routeIds.map((id) => (
          <li key={id}>
            <button type="button" className="lt-ride-other__route" style={routeColorStyle(id)} onClick={() => onPick(id)} aria-label={`Я їду маршрутом ${routeNo(id)}`}>
              №{routeNo(id)}
            </button>
          </li>
        ))}
      </ul>
    </div>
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
        onClose={entry.close}
      />
    </Suspense>
  );
}
