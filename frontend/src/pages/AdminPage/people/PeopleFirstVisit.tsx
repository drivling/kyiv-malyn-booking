import React from 'react';
import type { PeopleOverview } from '@/types';
import { EmptyState } from '../kit';
import { WEEKDAYS, cityLabel, kindLabel, placeLabel, type PeopleFilterState } from './peopleText';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Стовпчики з числом над кожним і підписом під ним; натиск — фільтр за цим стовпчиком. Коли стовпчиків багато
 * (дні), підписані лише кожен кілька, а числа ховаються — їх видно в підказці.
 */
function Bars({ label, values, names, active, onPick }: { label: string; values: number[]; names: string[]; active: (i: number) => boolean; onPick: (i: number) => void }) {
  const max = Math.max(1, ...values);
  const dense = values.length > 31;
  const step = Math.max(1, Math.ceil(values.length / 16));
  return (
    <div className={`people-bars${dense ? ' people-bars--dense' : ''}`} role="group" aria-label={label}>
      {values.map((n, i) => (
        <button key={names[i]} type="button" className={`people-bar${active(i) ? ' is-on' : ''}${n ? '' : ' is-empty'}`} title={`${names[i]}: ${n}`} aria-label={`${names[i]}: ${n}`} aria-pressed={active(i)} onClick={() => onPick(i)}>
          <span className="people-bar-value">{n && !dense ? n : ''}</span>
          <span className="people-bar-track">
            <span className="people-bar-fill" style={{ height: `${Math.round((n / max) * 100)}%` }} />
          </span>
          <small>{i % step === 0 ? names[i] : ''}</small>
        </button>
      ))}
    </div>
  );
}

/** Чи година `h` у вибраному проміжку (з урахуванням «через північ»: 22…3) */
function hourOn(f: PeopleFilterState, h: number): boolean {
  if (f.hourFrom === '' && f.hourTo === '') return false;
  const from = f.hourFrom === '' ? 0 : Number(f.hourFrom);
  const to = f.hourTo === '' ? 23 : Number(f.hourTo);
  return from <= to ? h >= from && h <= to : h >= from || h <= to;
}

/**
 * Розділ «Перший візит»: коли (година, день тижня, дата), чим і де люди зʼявились уперше — за тим самим фільтром, що
 * й список. Кожен стовпчик і рядок — кнопка: натиск ставить фільтр, повторний — знімає.
 */
export const PeopleFirstVisit: React.FC<{
  overview: PeopleOverview | null;
  filter: PeopleFilterState;
  onChange: (patch: Partial<PeopleFilterState>) => void;
}> = ({ overview, filter, onChange }) => {
  if (!overview) return <p className="people-muted">Завантаження…</p>;
  if (!overview.total) return <EmptyState>За цими фільтрами нікого немає — розподіляти нічого.</EmptyState>;

  const pickHour = (h: number) => {
    const same = filter.hourFrom === String(h) && filter.hourTo === String(h);
    onChange({ hourFrom: same ? '' : String(h), hourTo: same ? '' : String(h) });
  };
  const toggleWeekday = (d: number) => onChange({ weekdays: filter.weekdays.includes(d) ? filter.weekdays.filter((x) => x !== d) : [...filter.weekdays, d] });
  const manyCities = overview.cities.length > 1;

  return (
    <div className="people-firstvisit">
      <p className="people-muted">Стовпчик чи рядок — це кнопка: натисніть, щоб лишити тільки цих людей; ще раз — щоб зняти.</p>

      <div className="people-panels">
        <section className="people-panel">
          <h3>Година першого візиту</h3>
          <Bars label="Година першого візиту" values={overview.byHour} names={HOURS.map((h) => String(h))} active={(i) => hourOn(filter, i)} onPick={pickHour} />
        </section>
        <section className="people-panel">
          <h3>День тижня першого візиту</h3>
          <Bars label="День тижня першого візиту" values={overview.byWeekday} names={[...WEEKDAYS]} active={(i) => filter.weekdays.includes(i + 1)} onPick={(i) => toggleWeekday(i + 1)} />
        </section>
      </div>

      {overview.byDay.length ? (
        <section className="people-panel">
          <h3>Нові люди по днях</h3>
          <Bars
            label="Нові люди по днях"
            values={overview.byDay.map((d) => d.n)}
            names={overview.byDay.map((d) => d.day.slice(5).split('-').reverse().join('.'))}
            active={(i) => filter.firstFrom === overview.byDay[i]!.day && filter.firstTo === overview.byDay[i]!.day}
            onPick={(i) => {
              const day = overview.byDay[i]!.day;
              const same = filter.firstFrom === day && filter.firstTo === day;
              onChange({ firstFrom: same ? '' : day, firstTo: same ? '' : day });
            }}
          />
        </section>
      ) : null}

      <div className="people-panels">
        <section className="people-panel">
          <h3>Чим прийшли вперше</h3>
          <ul className="people-rank">
            {overview.byFirstKind.map((k) => (
              <li key={k.kind}>
                <button type="button" className={`people-rank-row${filter.firstKind === k.kind ? ' is-on' : ''}`} aria-pressed={filter.firstKind === k.kind} onClick={() => onChange({ firstKind: filter.firstKind === k.kind ? '' : k.kind })}>
                  <span>{kindLabel(k.kind)}</span>
                  <span className="people-rank-bar" style={{ width: `${Math.round((k.n / overview.total) * 100)}%` }} aria-hidden="true" />
                  <strong>{k.n}</strong>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="people-panel">
          <h3>Де вперше</h3>
          {overview.byFirstPlace.length ? (
            <ul className="people-rank">
              {overview.byFirstPlace.map((p) => (
                <li key={`${p.placeType}:${p.city ?? ''}:${p.placeId}`}>
                  <button type="button" className={`people-rank-row${filter.place === p.placeId ? ' is-on' : ''}`} aria-pressed={filter.place === p.placeId} title={p.placeId} onClick={() => onChange({ place: filter.place === p.placeId ? '' : p.placeId })}>
                    <span>
                      {placeLabel(p.placeType, p.placeId, p.placeName)}
                      {manyCities && p.city ? <small> · {cityLabel(p.city)}</small> : null}
                    </span>
                    <span className="people-rank-bar" style={{ width: `${Math.round((p.n / overview.total) * 100)}%` }} aria-hidden="true" />
                    <strong>{p.n}</strong>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="people-muted">Перша подія цих людей — без місця (реклама чи сторінка «Доведе»).</p>
          )}
        </section>
      </div>
    </div>
  );
};
