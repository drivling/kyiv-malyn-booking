import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import type { AdminTrackersLive, TrackerAccuracyReport } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { ChipGroup, EmptyState, StatTile, StatTiles, StatusPill } from '../kit';
import { AccuracyTableView } from '../rides/RidesAccuracyPanel';
import { kyivClock } from '../rides/ridesText';
import { FRESHNESS_LABEL, agoText, delayText, statsText } from '../rides/shadowText';
import {
  STATE_LABEL,
  STATE_TONE,
  boardConfirmText,
  boardRoutesText,
  byRouteNo,
  delayRangeText,
  earlierPairText,
  earlierText,
  maePairText,
  onBoardNow,
  pctText,
  routeVerdict,
  shareText,
  tripText,
} from './trackersText';
import '../rides/RidesSection.css';

/** як часто «Зараз на лінії» питає сервер, поки вкладка видима, мс (трекер шле раз на ~5 хв) */
const POLL_MS = 60_000;

const PERIODS = [
  { value: 3, label: '3 дні' },
  { value: 7, label: '7 днів' },
  { value: 14, label: '14 днів' },
  { value: 30, label: '30 днів' },
];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * «Зараз на лінії» за трекерами: кожен автобус фіду — що з ним (на рейсі, поза графіком, стоїть, не на лінії), рейс,
 * зсув від розкладу, остання проїхана зупинка. Над ним — «Показ на табло» (фаза 2): перемикач `trackers.delay` міста й
 * маршрути, які пускає звіт точності за 7 діб; вмикання питає підтвердження з цим списком.
 */
const TrackersLivePanel: React.FC<{ city: string; stopName: (stopId: string) => string }> = ({ city, stopName }) => {
  const [view, setView] = useState<AdminTrackersLive | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const aliveRef = useRef<() => boolean>(() => false);

  const load = useCallback(
    (alive: () => boolean) =>
      apiClient.getTrackersLive(city).then(
        (v) => {
          if (!alive()) return;
          setView(v);
          setError('');
        },
        (e) => alive() && setError(message(e, 'Не вдалося прочитати трекери')),
      ),
    [city],
  );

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

  const vehicles = view?.vehicles ?? [];
  const count = (pred: (v: AdminTrackersLive['vehicles'][number]) => boolean) => vehicles.filter(pred).length;
  const board = view?.board ?? null;
  const boardRoutes = board ? boardRoutesText(board, routeNo) : null;
  const boardTrips = view && board ? view.trips.filter((t) => board.shown.includes(t.routeId)).length : 0;

  /** Показати людям / прибрати: вмикання — лише після підтвердження зі списком маршрутів, які підуть на табло */
  const setBoard = async (on: boolean) => {
    if (!board) return;
    if (on && !window.confirm(boardConfirmText(board, routeNo))) return;
    setBusy(true);
    try {
      await apiClient.setTransportLiveSetting('trackers.delay', on, city);
      await load(aliveRef.current);
    } catch (e) {
      setError(message(e, 'Не вдалося зберегти'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-rides-block" aria-label="Автобуси зараз">
      <div className="admin-rides-detail-head">
        <h3>Зараз на лінії</h3>
        <button type="button" className="admin-rides-btn" onClick={() => void load(aliveRef.current)}>
          Оновити
        </button>
      </div>
      <p className="admin-rides-dim">
        Автобуси з GPS-трекером із фіду ради: точка раз на ~5 хв. Рейс привʼязуємо там, де автобус рушив, зсув від розкладу — в останній точці руху.
      </p>
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
      {!view && !error ? <p className="admin-rides-dim">Завантаження…</p> : null}
      {board && boardRoutes ? (
        <fieldset className="admin-rides-rules admin-rides-public">
          <legend>Показ на табло — для всіх, хто дивиться табло й сторінку маршруту</legend>
          <div className="admin-rides-settings-row">
            <StatusPill tone={board.enabled ? (board.shown.length ? 'ok' : 'warn') : 'off'}>
              {board.enabled ? 'Час за трекерами — на табло' : 'Час за трекерами — лише в адмінці'}
            </StatusPill>
            <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => void setBoard(!board.enabled)}>
              {board.enabled ? 'Прибрати з табло' : 'Показати на табло'}
            </button>
          </div>
          <p className="admin-rides-dim">
            На табло — лише маршрути, де звіт точності за {board.days} діб каже «краще» (перевіряється щогодини): {boardRoutes.shown}.
            {boardRoutes.hidden ? ` Не йдуть: ${boardRoutes.hidden}.` : ''} Підпис на картці — «за GPS автобуса»; поправка вперед згасає за 30 хв розкладу;
            держномерів люди не бачать.
          </p>
        </fieldset>
      ) : null}
      {view ? (
        <StatTiles label="Автобуси за станом">
          <StatTile label="У фіді за 1,5 год" value={vehicles.length} />
          <StatTile label="На рейсі" value={count((v) => v.state === 'trip' && v.freshness !== 'stale')} sub={`${board?.enabled ? 'на табло' : 'на табло пішло б'}: ${boardTrips}`} />
          <StatTile label="Поза графіком" value={count((v) => v.state === 'unscheduled')} tone={count((v) => v.state === 'unscheduled') ? 'warn' : 'default'} />
          <StatTile label="Стоять / не на лінії" value={count((v) => v.state === 'standing' || v.state === 'off_line')} />
        </StatTiles>
      ) : null}
      {view && !vehicles.length ? <EmptyState>За останні півтори години трекери нічого не надіслали.</EmptyState> : null}
      {vehicles.length ? (
        <div className="admin-rides-scroll">
          <table className="admin-rides-table" aria-label="Автобуси з трекерами">
            <thead>
              <tr>
                <th>Маршрут</th>
                <th>Автобус</th>
                <th>Стан</th>
                <th>Рейс</th>
                <th>Зсув</th>
                <th>Проїхав</th>
                <th>Остання точка</th>
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => (
                <tr key={v.vehicleId}>
                  <td>{v.routeId ? `№ ${routeNo(v.routeId)}` : `«${v.routeNo}» у фіді`}</td>
                  <td className="admin-rides-num">{v.plate || v.vehicleId}</td>
                  <td className="admin-rides-wrap">
                    <StatusPill tone={STATE_TONE[v.state]}>{STATE_LABEL[v.state]}</StatusPill>
                    {board && onBoardNow(v, board) ? <span className="admin-rides-dim"> · на табло</span> : null}
                  </td>
                  <td className="admin-rides-num">{tripText(v)}</td>
                  <td className="admin-rides-wrap">
                    {v.delaySec !== null ? (
                      <>
                        <b>{delayText(v.delaySec)}</b>
                        {v.freshness ? ` · ${FRESHNESS_LABEL[v.freshness]}` : ''}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="admin-rides-wrap">{v.lastStopId ? `«${stopName(v.lastStopId)}» о ${kyivClock(v.lastStopAt)}` : '—'}</td>
                  <td className="admin-rides-wrap">{agoText(v.lastPointAt, view!.asOf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
};

/**
 * «Точність прогнозу» за трекерами: на вже записаних точках — що табло показало б у кожну мить проти того, коли
 * автобус справді доїхав далі, і проти «лише розкладу». Рахується, коли блок відкрили.
 */
const TrackersAccuracyPanel: React.FC<{ city: string }> = ({ city }) => {
  const [open, setOpen] = useState(true);
  const [days, setDays] = useState(7);
  const [data, setData] = useState<TrackerAccuracyReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setData(null);
    setError('');
    apiClient.getTrackerAccuracy(city, days).then(
      (r) => alive && setData(r),
      (e) => alive && setError(message(e, 'Не вдалося порахувати точність')),
    );
    return () => {
      alive = false;
    };
  }, [open, city, days]);

  return (
    <details className="admin-rides-block" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="admin-rides-summary">Точність прогнозу</summary>
      {open ? (
        <div className="admin-rides-block-body">
          <ChipGroup label="Період" options={PERIODS} value={days} onChange={setDays} />
          {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
          {!data && !error ? <p className="admin-rides-dim">Рахую…</p> : null}
          {data && !data.movingPoints ? <EmptyState>Точок руху автобусів за цей період немає — порівнювати ні з чим.</EmptyState> : null}
          {data && data.movingPoints ? (
            <>
              <p className="admin-rides-dim">
                Точок: {data.points}, автобусів: {data.vehicles} ({data.vehicleDays} автобусо-днів). Точок руху на рейсі — {shareText(data.states.trip, data.movingPoints)},
                поза графіком — {shareText(data.states.unscheduled, data.movingPoints)}. Зсув від розкладу: {delayRangeText(data.delay)}.
                {data.unknownRouteNos.length ? ` Номери з фіду, яких немає в розкладі: ${data.unknownRouteNos.join(', ')}.` : ''}
              </p>
              <AccuracyTableView
                title="Прогноз за трекером"
                hint="Розклад місця далі за лінією плюс зсув, виміряний зараз, проти того, коли автобус справді туди доїхав. Зсув уперед згасає: за 30 хв розкладу — майже втричі менший. «Наперед» — хвилини розкладу між цими місцями."
                table={data.table}
              />
              <p className="admin-rides-dim">
                Автобус прийшов раніше за показане більш ніж на хвилину (людина за табло могла його пропустити): {earlierText(data.earlier)}. За
                маршрутами нижче похибка й «раніше на 1+ хв» — у парі «прогноз / розклад».
              </p>
              <div className="admin-rides-scroll">
                <table className="admin-rides-table" aria-label="Точність за маршрутами">
                  <thead>
                    <tr>
                      <th>Маршрут</th>
                      <th>На рейсі</th>
                      <th>Поза графіком</th>
                      <th>Зсув від розкладу</th>
                      <th>Сер. похибка</th>
                      <th>Раніше на 1+ хв</th>
                      <th>Висновок</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.routes]
                      .sort((a, b) => byRouteNo(a.routeId, b.routeId))
                      .map((r) => {
                        const v = routeVerdict(r);
                        return (
                          <tr key={r.routeId}>
                            <td>№ {routeNo(r.routeId)}</td>
                            <td className="admin-rides-num" title={shareText(r.trip, r.movingPoints)}>
                              {pctText(r.trip, r.movingPoints)}
                            </td>
                            <td className="admin-rides-num" title={shareText(r.unscheduled, r.movingPoints)}>
                              {pctText(r.unscheduled, r.movingPoints)}
                            </td>
                            <td className="admin-rides-wrap">{delayRangeText(r.delay)}</td>
                            <td className="admin-rides-num" title={`прогноз: ${statsText(r.table.total.model)}; розклад: ${statsText(r.table.total.schedule)}`}>
                              {maePairText(r.table.total.model, r.table.total.schedule)}
                            </td>
                            <td className="admin-rides-num">{earlierPairText(r.earlier)}</td>
                            <td>
                              <StatusPill tone={v.tone}>{v.label}</StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </details>
  );
};

/**
 * «Живий час за трекерами» (`/admin/route-schedule/trackers?city=`, Docs/korosten-live-roadmap.md): автобуси з
 * трекерами з фіду ради (Коростень) через той самий розрахунок, що й «Маячок»: хто зараз на якому рейсі, наскільки
 * прогноз точніший за розклад і перемикач показу людям (фаза 2).
 */
export const TrackersSection: React.FC<{ city: string; stopName: (stopId: string) => string }> = ({ city, stopName }) => (
  <div className="admin-rides">
    <TrackersLivePanel city={city} stopName={stopName} />
    <TrackersAccuracyPanel city={city} />
  </div>
);
