import type { CSSProperties } from 'react';
import { textOn, type WallRide } from './stickerWall';

/** Найбільше клітинок компостера на талоні; зупинок більше — точне число в підписі під талоном (RideMeta) */
const CELLS_MAX = 8;
/** Дірки пробиваються між цими мітками (с) — у такт із «тук-тук-тук» звуку `ride` (wallSound.ts) */
const PUNCH_FROM = 0.75;
const PUNCH_SPAN = 0.5;

/**
 * Талон поїздки «Маячок» для святкування `ride` — мовою екрана поїздки (LocalTransportPage/ride/RideScreen.css): табличка
 * маршруту кольору лінії, «Маячок» із маячком, клітинки компостера на зупинки й штамп «зараховано». Хід (у такт зі звуком
 * `ride`): талон виїжджає, маячок блимає тричі (0,2 / 0,45 / 0,7 с), дірки 0,75–1,25 с — крізь них видно колір лінії,
 * штамп на 1,45 с.
 */
export function WallRideTalon({ ride, color }: { ride: WallRide; color: string }) {
  const cells = Math.min(Math.max(ride.stops, ride.minStops, 1), CELLS_MAX);
  const punched = Math.min(ride.stops, cells);
  const step = punched > 1 ? PUNCH_SPAN / (punched - 1) : 0;
  return (
    <span className="wall-ride-wrap" aria-hidden="true">
      <span className="wall-ride">
        <span className="wall-ride-sign" style={{ background: color, color: textOn(color) }}>
          <small>маршрут</small>
          <b>№{ride.routeNo}</b>
        </span>
        <span className="wall-ride-body">
          <span className="wall-ride-brand">
            <span className="wall-ride-beacon" />
            Маячок
          </span>
          <span className="wall-ride-kind">Талон поїздки</span>
          <span className="wall-ride-punches">
            {Array.from({ length: cells }, (_, i) => (
              <span key={i} className="wall-ride-cell">
                <span className="wall-ride-digit">{i + 1}</span>
                {i < punched ? <span className="wall-ride-hole" style={{ '--t': `${(PUNCH_FROM + i * step).toFixed(3)}s` } as CSSProperties} /> : null}
              </span>
            ))}
          </span>
        </span>
        <span className="wall-ride-stamp">зараховано</span>
      </span>
    </span>
  );
}
