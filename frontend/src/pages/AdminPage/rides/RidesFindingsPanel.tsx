import React, { useEffect, useState } from 'react';
import { apiClient } from '@/api/client';
import type { FindingDayType, RideFindingsReport } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { ChipGroup, EmptyState } from '../kit';
import { DAY_TYPE_LABEL, datesText, lineText, nearestText, shiftText, timesText } from './shadowText';

const PERIODS = [
  { value: 28, label: '4 тижні' },
  { value: 56, label: '8 тижнів' },
  { value: 120, label: '4 місяці' },
];

const DAY_TYPES: readonly FindingDayType[] = ['weekday', 'saturday', 'sunday'];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * «Знахідки графіка» (фаза 3): що поїздки й позначки «Факт прибуття» кажуть про сам розклад, окремо для буднів,
 * суботи й неділі — рейс поза графіком, рейс зі стійким зсувом, рейс, якого не бачили. Датасет не міняється: рішення
 * за власником (форма «Графік транспорту»). Рахується, коли блок відкрили.
 */
export const RidesFindingsPanel: React.FC<{ city: string }> = ({ city }) => {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(56);
  const [data, setData] = useState<RideFindingsReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setData(null);
    setError('');
    apiClient.getRideFindings(city, days).then(
      (r) => alive && setData(r),
      (e) => alive && setError(message(e, 'Не вдалося зібрати знахідки')),
    );
    return () => {
      alive = false;
    };
  }, [open, city, days]);

  const any = data && (data.unscheduled.length || data.shifts.length || data.notSeen.length);

  return (
    <details className="admin-rides-block" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="admin-rides-summary">Знахідки графіка</summary>
      {open ? (
        <div className="admin-rides-block-body">
          <ChipGroup label="Період" options={PERIODS} value={days} onChange={setDays} />
          {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
          {!data && !error ? <p className="admin-rides-dim">Рахую…</p> : null}
          {data ? (
            <p className="admin-rides-dim">
              Поїздок: {data.rides}, позначок «Факт прибуття»: {data.reports}
              {data.truncated ? ' (узято найновіші)' : ''}. Розклад звіт не міняє — що виправити, вирішуєте ви.
            </p>
          ) : null}
          {data && !any ? <EmptyState>Знахідок немає: рейсів поза графіком, стійких зсувів чи рейсів, яких не бачили, за цей період не видно.</EmptyState> : null}
          {data && any
            ? DAY_TYPES.map((dayType) => {
                const unscheduled = data.unscheduled.filter((f) => f.dayType === dayType);
                const shifts = data.shifts.filter((f) => f.dayType === dayType);
                const notSeen = data.notSeen.filter((f) => f.dayType === dayType);
                if (!unscheduled.length && !shifts.length && !notSeen.length) return null;
                return (
                  <section key={dayType} className="admin-rides-acc" aria-label={DAY_TYPE_LABEL[dayType]}>
                    <h4 className="admin-rides-subhead">{DAY_TYPE_LABEL[dayType]}</h4>
                    <ul className="admin-rides-list">
                      {unscheduled.map((f) => (
                        <li key={`u-${f.routeId}-${f.chainKey}-${f.departure}`}>
                          <b>Рейсу немає в графіку:</b> № {routeNo(f.routeId)} {lineText(f.direction, f.variantId)} ≈ {f.departure}
                          {f.earliest !== f.latest ? ` (${f.earliest}–${f.latest})` : ''} — бачили {timesText(f.dates.length)} ({datesText(f.dates)}) · поїздок {f.rides}, позначок{' '}
                          {f.reports} · {nearestText(f)}
                        </li>
                      ))}
                      {shifts.map((f) => (
                        <li key={`s-${f.tripId}`}>
                          <b>Стійкий зсув:</b> № {routeNo(f.routeId)} рейс {f.departure ?? '?'} ({f.tripId}) — {timesText(f.dates.length)} {shiftText(f)} · {datesText(f.dates)}
                          {f.suggested ? ` · новий час відправлення ≈ ${f.suggested}?` : ''}
                        </li>
                      ))}
                      {notSeen.map((f) => (
                        <li key={`n-${f.tripId}`}>
                          <b>Не бачили:</b> № {routeNo(f.routeId)} рейс {f.departure ?? '?'} ({f.tripId}) — «автобуса не було» від {f.reports} людей ({datesText(f.dates)}), жодної
                          поїздки · перевірити на місці
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
            : null}
        </div>
      ) : null}
    </details>
  );
};
