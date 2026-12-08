import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import type { AdminTransportLive } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { EmptyState, StatusPill } from '../kit';
import { kyivClock } from './ridesText';
import { FRESHNESS_LABEL, THRESHOLD_LABEL, agoText, delayText, heldText, lineText, liveRows } from './shadowText';

/** як часто панель питає сервер, поки вкладка видима, мс */
const POLL_MS = 30_000;

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * «Зараз на лінії — у тіні» (Docs/transport-rides-roadmap.md, фаза 3): що табло показало б із поїздок, які зараз
 * тривають або щойно скінчились, поруч із тим, що воно показує (чи показало б) із позначок «Факт прибуття». Людям
 * поїздки не показуються — це вмикається у фазі 5. Оновлюється сама раз на 30 с, поки вкладка видима.
 */
export const RidesLivePanel: React.FC<{ city: string; stopName: (stopId: string) => string }> = ({ city, stopName }) => {
  const [view, setView] = useState<AdminTransportLive | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    (alive: () => boolean) =>
      apiClient.getAdminTransportLive(city).then(
        (v) => {
          if (!alive()) return;
          setView(v);
          setError('');
        },
        (e) => alive() && setError(message(e, 'Не вдалося прочитати живий шар')),
      ),
    [city],
  );

  /** чи ще живий поточний цикл опиту: кнопка «Оновити» питає його ж, тож відповідь для попереднього міста не ляже */
  const aliveRef = useRef<() => boolean>(() => false);

  useEffect(() => {
    let alive = true;
    const isAlive = () => alive;
    aliveRef.current = isAlive;
    setView(null);
    void load(isAlive);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(isAlive);
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [load]);

  const rows = view ? liveRows(view) : [];
  const nothing = view && !rows.length && !view.rides.extra.length && !view.rides.held.length && !view.reports.warnings.length;

  return (
    <section className="admin-rides-block" aria-label="Зараз на лінії">
      <div className="admin-rides-detail-head">
        <h3>Зараз на лінії — у тіні</h3>
        <button type="button" className="admin-rides-btn" onClick={() => void load(aliveRef.current)}>
          Оновити
        </button>
      </div>
      <p className="admin-rides-dim">
        Що табло показало б за поїздками «Маячка» поруч із позначками «Факт прибуття». Людям час із поїздок не показується, доки звіт точності не скаже
        «краще за розклад».
      </p>
      {view ? (
        <div className="admin-rides-settings-row" aria-label="Що бачать люди">
          <StatusPill tone={view.shown.reportsDelay ? 'ok' : 'off'}>{view.shown.reportsDelay ? 'Позначки зсувають табло' : 'Позначки табло не зсувають'}</StatusPill>
          <StatusPill tone={view.shown.reportsMissed ? 'ok' : 'off'}>{view.shown.reportsMissed ? '«Не було» — на табло' : '«Не було» — не на табло'}</StatusPill>
          <StatusPill tone={view.shown.ridesDelays ? 'ok' : 'off'}>{view.shown.ridesDelays ? 'Час за GPS — на табло' : 'Час за GPS — лише тут'}</StatusPill>
          <StatusPill tone={view.shown.ridesUnscheduled ? 'ok' : 'off'}>{view.shown.ridesUnscheduled ? 'Поза графіком — на табло' : 'Поза графіком — лише тут'}</StatusPill>
          <span className="admin-rides-dim">Рейс поза графіком показали б: {THRESHOLD_LABEL[view.shown.unscheduledConfidence]}</span>
        </div>
      ) : null}
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
      {!view && !error ? <p className="admin-rides-dim">Завантаження…</p> : null}
      {nothing ? <EmptyState>Зараз на лінії нікого: немає ні поїздок, ні свіжих позначок.</EmptyState> : null}

      {view && rows.length ? (
        <div className="admin-rides-scroll">
          <table className="admin-rides-table" aria-label="Рейси на лінії">
            <thead>
              <tr>
                <th>Маршрут</th>
                <th>Рейс</th>
                <th>За поїздкою</th>
                <th>За позначкою</th>
                <th>Востаннє бачили</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const last = r.rider ?? r.report;
                const lastStopId = r.rider?.lastStopId ?? r.report?.lastStopId ?? null;
                return (
                  <tr key={r.key}>
                    <td>№ {routeNo(r.routeId)}</td>
                    <td className="admin-rides-num">{r.tripId}</td>
                    <td className="admin-rides-wrap">
                      {r.rider ? (
                        <>
                          <b>{delayText(r.rider.delaySec)}</b> · {FRESHNESS_LABEL[r.rider.freshness]}
                          {r.rider.riders > 1 ? ` · пасажирів: ${r.rider.riders}` : ''} · поїздка № {r.rider.rideIds.join(', ')}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="admin-rides-wrap">{r.report ? <b>{delayText(r.report.delaySec)}</b> : '—'}</td>
                    <td className="admin-rides-wrap">
                      {lastStopId ? stopName(lastStopId) : '—'}
                      {last ? ` · ${agoText(last.lastSeenAt, view.asOf)}` : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {view?.rides.extra.length ? (
        <div>
          <h4 className="admin-rides-subhead">Поза графіком</h4>
          <ul className="admin-rides-list">
            {view.rides.extra.map((x) => (
              <li key={x.rideIds.join('-')}>
                № {routeNo(x.routeId)} {lineText(x.direction, x.variantId)} · від «{stopName(x.lastStopId)}» о {kyivClock(x.lastStopAt)} · {agoText(x.lastSeenAt, view.asOf)} · зупинок
                із зупинкою біля них: {x.stopsWithDwell}
                {x.riders > 1 ? ` · пасажирів: ${x.riders}` : ''}
                {x.seenBefore ? ' · такий рейс уже бачили в цей тип дня' : ''} · поїздка № {x.rideIds.join(', ')} ·{' '}
                <StatusPill tone={x.shown ? 'ok' : 'off'}>{x.shown ? 'показали б' : 'ще не показали б'}</StatusPill>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {view?.rides.held.length ? (
        <div>
          <h4 className="admin-rides-subhead">Не показали б</h4>
          <ul className="admin-rides-list">
            {view.rides.held.map((h) => (
              <li key={`${h.rideId}-${h.tripId}`}>
                Поїздка № {h.rideId}: № {routeNo(h.routeId)}, рейс {h.tripId} {delayText(h.delaySec)} — {heldText(h)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {view?.reports.warnings.length ? (
        <div>
          <h4 className="admin-rides-subhead">«Автобуса не було»</h4>
          <ul className="admin-rides-list">
            {view.reports.warnings.map((w) => (
              <li key={`${w.serviceDate}-${w.tripId}`}>
                № {routeNo(w.routeId)}, рейс {w.tripId}: на зупинці «{stopName(w.stopId)}» о {w.scheduledTime} не було · {agoText(w.at, view.asOf)}
                {w.waitedMin ? ` · чекали ${w.waitedMin} хв` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
};
