import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient } from '@/api/client';
import type { AdminRideDetail, AdminRideRow, RideSettingsView } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { ChipGroup, EmptyState, StatusPill } from '../kit';
import { durationText, kyivClock, kyivStamp, legBindingText, parseTesters, ridePart, ridePasses, rideStatus, showPhone } from './ridesText';
import { RidesAccuracyPanel } from './RidesAccuracyPanel';
import { RidesFindingsPanel } from './RidesFindingsPanel';
import { RidesLivePanel } from './RidesLivePanel';
import './RidesSection.css';

const RideTrackMap = lazy(() => import('./RideTrackMap'));

type StatusFilter = '' | 'active' | 'ended';
const FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: '', label: 'Усі' },
  { value: 'active', label: 'Тривають' },
  { value: 'ended', label: 'Завершені' },
];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * Налаштування «Маячка» (`transport.rides`): вимикач і список тестових номерів. Пишемо поверх того, що вже записано
 * (`value`), тож решта ключів — пороги розбору, міста — лишається як була. Режим «усі, хто лишив номер» вмикається
 * не тут: до нього ще тексти політики й бали (фаза 4).
 */
function RideSettingsBlock({ city }: { city: string }) {
  const [view, setView] = useState<RideSettingsView | null>(null);
  const [testers, setTesters] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((v: RideSettingsView) => {
    setView(v);
    setTesters(v.config.testers.map(showPhone).join('\n'));
  }, []);

  useEffect(() => {
    let alive = true;
    apiClient.getRideSettings().then(
      (v) => alive && apply(v),
      (e) => alive && setError(message(e, 'Не вдалося прочитати налаштування')),
    );
    return () => {
      alive = false;
    };
  }, [apply]);

  const save = async (patch: Record<string, unknown>, done: string) => {
    if (!view) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      apply(await apiClient.putRideSettings({ ...view.value, ...patch }));
      setSaved(done);
    } catch (e) {
      setError(message(e, 'Не вдалося зберегти'));
    } finally {
      setBusy(false);
    }
  };

  const saveTesters = () => {
    const { phones, bad } = parseTesters(testers);
    if (bad.length) {
      setSaved('');
      setError(`Не схоже на номер: ${bad.join(', ')}`);
      return;
    }
    void save({ testers: phones }, `Список збережено: ${phones.length}`);
  };

  if (!view) return error ? <p className="admin-rides-error" role="alert">{error}</p> : <p className="admin-rides-dim">Завантаження налаштувань…</p>;
  const { config } = view;
  const here = config.cities.includes(city);

  return (
    <section className="admin-rides-settings" aria-label="Налаштування поїздок">
      <div className="admin-rides-settings-row">
        <StatusPill tone={config.enabled ? (here ? 'ok' : 'warn') : 'off'}>{config.enabled ? 'Поїздки ввімкнено' : 'Поїздки вимкнено'}</StatusPill>
        <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => void save({ enabled: !config.enabled }, config.enabled ? 'Вимкнено' : 'Увімкнено')}>
          {config.enabled ? 'Вимкнути' : 'Увімкнути'}
        </button>
        <span className="admin-rides-dim">
          Доступ: {config.access === 'testers' ? 'лише тестові номери й адмін' : 'усі, хто лишив номер'} · міста: {config.cities.join(', ') || '—'}
        </span>
      </div>
      {config.enabled && !here ? <p className="admin-rides-dim">У цьому місті поїздок немає: його немає серед міст налаштування.</p> : null}
      <label className="admin-rides-label" htmlFor="admin-rides-testers">
        Тестові номери — по одному в рядку. Кнопку «Я їду цим» бачить браузер, що лишив такий номер на сайті (слот акцій на табло або бронювання), і браузер з адмін-входом.
      </label>
      <textarea id="admin-rides-testers" className="admin-rides-testers" rows={4} value={testers} onChange={(e) => setTesters(e.target.value)} placeholder="093 123 45 67" />
      <div className="admin-rides-settings-row">
        <button type="button" className="admin-rides-btn admin-rides-btn--primary" disabled={busy} onClick={saveTesters}>
          Зберегти список
        </button>
        {saved ? <span className="admin-rides-ok" role="status">{saved}</span> : null}
        {error ? <span className="admin-rides-error" role="alert">{error}</span> : null}
      </div>
    </section>
  );
}

function RideDetail({ id, city, stopName, onClose }: { id: number; city: string; stopName: (stopId: string) => string; onClose: () => void }) {
  const [detail, setDetail] = useState<AdminRideDetail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setError('');
    apiClient.getAdminRide(id, city).then(
      (d) => alive && setDetail(d),
      (e) => alive && setError(message(e, 'Не вдалося завантажити поїздку')),
    );
    return () => {
      alive = false;
    };
  }, [id, city]);

  const passes = useMemo(() => ridePasses(detail?.summary), [detail]);

  return (
    <section className="admin-rides-detail" aria-label={`Поїздка ${id}`}>
      <div className="admin-rides-detail-head">
        <h3>Поїздка № {id}</h3>
        <button type="button" className="admin-rides-btn" onClick={onClose}>Закрити</button>
      </div>
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
      {!detail && !error ? <p className="admin-rides-dim">Завантаження…</p> : null}
      {detail ? (
        <>
          <p className="admin-rides-part">
            Маршрут № {detail.ride.routeNo || routeNo(detail.ride.routeId)}
            {ridePart(detail.ride, stopName) ? <> · частина маршруту <b>{ridePart(detail.ride, stopName)}</b></> : <> · посадки не зафіксовано</>}
          </p>
          <p className="admin-rides-dim">
            {kyivStamp(detail.ride.startedAt)}
            {detail.ride.endedAt ? ` – ${kyivClock(detail.ride.endedAt)} (${durationText(detail.ride.startedAt, detail.ride.endedAt)})` : ' · триває'}
            {' · '}
            {rideStatus(detail.ride).label} · зараховано зупинок: {detail.ride.stopsCounted} · точок від телефона: {detail.ride.fixCount} · у треку: {detail.track.length}
            {detail.ride.pickedTripId ? ` · обрано рейс ${detail.ride.pickedTripId}` : ' · без рейсу («інший автобус»)'}
          </p>
          <Suspense fallback={<p className="admin-rides-dim">Карта вантажиться…</p>}>
            <RideTrackMap detail={detail} passes={passes} stopName={stopName} />
          </Suspense>
          {detail.ride.legs.length ? (
            <ul className="admin-rides-legs" aria-label="Відрізки поїздки">
              {detail.ride.legs.map((leg, i) => (
                <li key={`${leg.key}-${i}`}>
                  {kyivClock(leg.startAt)}–{kyivClock(leg.endAt)} · {leg.direction === 'there' ? 'туди' : 'назад'}
                  {leg.variantId ? ` (шлях ${leg.variantId})` : ''} · зупинок: {leg.stops} · {legBindingText(leg)}
                </li>
              ))}
            </ul>
          ) : null}
          {passes.length ? (
            <ol className="admin-rides-passes" aria-label="Зупинки поїздки">
              {passes.map((p, i) => (
                <li key={`${p.stopId}-${i}`} className={p.counted || p.boarding ? '' : 'admin-rides-dim'}>
                  <span className="admin-rides-num">{kyivClock(p.at)}</span> {stopName(p.stopId)}
                  {p.boarding ? ' — посадка' : p.counted ? '' : ' — не зараховано'}
                  {p.interpolated ? ' (час відновлено)' : ''}
                </li>
              ))}
            </ol>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * «Поїздки» в «Графік транспорту» (`/admin/route-schedule/rides?city=&ride=`; Docs/transport-rides-roadmap.md, фази 2б і 3):
 * вимикач і тестові номери «Маячка»; «Зараз на лінії — у тіні» (що табло показало б із поїздок поруч із позначками);
 * останні поїздки міста й одна поїздка з треком на карті та позначкою «частина маршруту A → B»; «Точність прогнозу» і
 * «Знахідки графіка». `stopNames` — назви зупинок міста з датасету, що вже завантажив редактор розкладу.
 */
export const RidesSection: React.FC<{ city: string; stopNames: ReadonlyMap<string, string> }> = ({ city, stopNames }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>('');
  const [rides, setRides] = useState<AdminRideRow[] | null>(null);
  const [error, setError] = useState('');
  const [reloads, setReloads] = useState(0);
  const openId = Number(searchParams.get('ride')) || null;
  const stopName = useCallback((id: string) => stopNames.get(id) ?? id, [stopNames]);

  useEffect(() => {
    let alive = true;
    setError('');
    apiClient.getAdminRides(city, filter || undefined).then(
      (r) => alive && setRides(r.rides),
      (e) => {
        if (!alive) return;
        setRides([]);
        setError(message(e, 'Не вдалося завантажити поїздки'));
      },
    );
    return () => {
      alive = false;
    };
  }, [city, filter, reloads]);

  const open = (id: number | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('ride', String(id));
    else next.delete('ride');
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="admin-rides">
      <RideSettingsBlock city={city} />

      <RidesLivePanel city={city} stopName={stopName} />

      <div className="admin-rides-toolbar">
        <ChipGroup label="Стан поїздок" options={FILTERS} value={filter} onChange={setFilter} />
        <button type="button" className="admin-rides-btn" onClick={() => setReloads((n) => n + 1)}>Оновити</button>
      </div>
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}

      {openId ? <RideDetail id={openId} city={city} stopName={stopName} onClose={() => open(null)} /> : null}

      {rides === null ? (
        <p className="admin-rides-dim">Завантаження…</p>
      ) : rides.length === 0 ? (
        !error && <EmptyState>Поїздок ще немає. Увімкніть поїздки, додайте свій номер у тестові й натисніть «Я їду цим» на табло зупинки.</EmptyState>
      ) : (
        <div className="admin-rides-scroll">
          <table className="admin-rides-table">
            <thead>
              <tr>
                <th>Початок</th>
                <th>Маршрут</th>
                <th>Стан</th>
                <th>Частина маршруту</th>
                <th>Зупинок</th>
                <th>Тривалість</th>
                <th>Рейс</th>
                <th aria-label="Дії" />
              </tr>
            </thead>
            <tbody>
              {rides.map((r) => {
                const status = rideStatus(r);
                const leg = r.legs[r.legs.length - 1];
                return (
                  <tr key={r.id} className={r.id === openId ? 'is-open' : ''}>
                    <td className="admin-rides-num">{kyivStamp(r.startedAt)}</td>
                    <td>№ {r.routeNo || routeNo(r.routeId)}</td>
                    <td><StatusPill tone={status.tone}>{status.label}</StatusPill></td>
                    <td className="admin-rides-wrap">{ridePart(r, stopName) ?? '—'}</td>
                    <td className="admin-rides-num">{r.stopsCounted}</td>
                    <td className="admin-rides-num">{durationText(r.startedAt, r.endedAt) || '—'}</td>
                    <td className="admin-rides-wrap">{leg ? legBindingText(leg) : r.pickedTripId ? `обрано ${r.pickedTripId}` : '—'}</td>
                    <td>
                      <button type="button" className="admin-rides-btn" onClick={() => open(r.id)} aria-label={`Показати трек поїздки ${r.id}`}>
                        Трек
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <RidesAccuracyPanel city={city} stopName={stopName} />
      <RidesFindingsPanel city={city} />
    </div>
  );
};
