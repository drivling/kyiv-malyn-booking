import React, { useEffect, useState } from 'react';
import { apiClient } from '@/api/client';
import type { RideAccuracyReport, RideAccuracyTable } from '@/types';
import { ChipGroup, EmptyState, StatusPill } from '../kit';
import { BUCKET_LABEL, datesText, secText, signedSecText, statsText, verdict } from './shadowText';

const PERIODS = [
  { value: 7, label: '7 днів' },
  { value: 30, label: '30 днів' },
  { value: 90, label: '90 днів' },
];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Таблиця «прогноз проти розкладу» за кошиками горизонту; її ж показує розділ трекерів (trackers/TrackersSection) */
export const AccuracyTableView: React.FC<{ title: string; hint: string; table: RideAccuracyTable }> = ({ title, hint, table }) => {
  const v = verdict(table);
  return (
    <div className="admin-rides-acc">
      <div className="admin-rides-settings-row">
        <h4 className="admin-rides-subhead">{title}</h4>
        <StatusPill tone={v.tone}>{v.label}</StatusPill>
      </div>
      <p className="admin-rides-dim">{hint}</p>
      {table.total.model.n ? (
        <div className="admin-rides-scroll">
          <table className="admin-rides-table" aria-label={title}>
            <thead>
              <tr>
                <th>Наперед</th>
                <th>Пар</th>
                <th>Прогноз з поправкою</th>
                <th>Лише розклад</th>
                <th>Зсув прогнозу</th>
              </tr>
            </thead>
            <tbody>
              {[...table.rows, table.total]
                .filter((r) => r.model.n)
                .map((r) => (
                  <tr key={r.bucket} className={r.bucket === 'all' ? 'admin-rides-total' : ''}>
                    <td>{BUCKET_LABEL[r.bucket]}</td>
                    <td className="admin-rides-num">{r.model.n}</td>
                    <td className="admin-rides-num">{statsText(r.model)}</td>
                    <td className="admin-rides-num">{statsText(r.schedule)}</td>
                    <td className="admin-rides-num">{signedSecText(r.model.biasSec)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="admin-rides-dim">Пар ще немає.</p>
      )}
    </div>
  );
};

/**
 * «Точність прогнозу» (фаза 3): поїздки — факт, з яким порівнюємо і прогноз із самої поїздки, і те, що табло показує
 * з позначок «Автобус тут». Час із поїздок людям вмикаємо, лише коли він кращий за розклад. Рахується, коли блок
 * відкрили.
 */
export const RidesAccuracyPanel: React.FC<{ city: string; stopName: (stopId: string) => string }> = ({ city, stopName }) => {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<RideAccuracyReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setData(null);
    setError('');
    apiClient.getRideAccuracy(city, days).then(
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
          {data && !data.legs ? <EmptyState>Поїздок, привʼязаних до рейсу, за цей період немає — порівнювати ні з чим.</EmptyState> : null}
          {data && data.legs ? (
            <>
              <p className="admin-rides-dim">
                Поїздок: {data.rides}, відрізків із рейсом: {data.legs}
                {data.truncated ? ' (узято найновіші 1000 поїздок)' : ''}. «Наперед» — скільки хвилин розкладу між зупинкою, де побачили запізнення, і
                зупинкою прогнозу.
              </p>
              <AccuracyTableView
                title="Прогноз із поїздки"
                hint="Розклад наступної зупинки плюс запізнення, виміряне на попередній, проти того, коли автобус справді туди приїхав."
                table={data.ride}
              />
              <AccuracyTableView
                title="Табло з позначок «Автобус тут»"
                hint="Те, що табло показує з позначки пасажира, проти факту з поїздки того самого рейсу на зупинках далі."
                table={data.reports}
              />
              <div className="admin-rides-acc">
                <h4 className="admin-rides-subhead">Позначки проти GPS на тій самій зупинці</h4>
                {data.agreement.n ? (
                  <>
                    <p className="admin-rides-dim">
                      Пар: {data.agreement.n} · різниця {statsText(data.agreement)} · люди натискають у середньому {signedSecText(data.agreement.biasSec)} відносно
                      автобуса.
                    </p>
                    <ul className="admin-rides-list">
                      {data.agreement.pairs.map((p) => (
                        <li key={`${p.serviceDate}-${p.tripId}-${p.stopId}-${p.rideId}`}>
                          {datesText([p.serviceDate])} · рейс {p.tripId} · «{stopName(p.stopId)}» · поїздка № {p.rideId}: {signedSecText(p.diffSec)}
                          {Math.abs(p.diffSec) >= 180 ? ` (${secText(p.diffSec)} — схоже на інший автобус)` : ''}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="admin-rides-dim">Позначок того самого рейсу й зупинки, що й поїздки, ще немає.</p>
                )}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </details>
  );
};
