import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PeoplePlace } from '@/types';
import { ChipGroup } from '../kit';
import { WEEKDAYS, cityLabel, filterChips, isFilterEmpty, kindLabel, placeOptions, sourceLabel, type PeopleFilterState } from './peopleText';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

const ACTIVE_OPTIONS = [
  { value: '' as const, label: 'за весь час' },
  { value: '7' as const, label: '7 днів' },
  { value: '30' as const, label: '30 днів' },
  { value: '90' as const, label: '90 днів' },
];

const BOTH_OPTIONS = [
  { value: '' as const, label: 'усі' },
  { value: 'yes' as const, label: 'і транспорт, і заклади' },
];

const PHONE_OPTIONS = [
  { value: '' as const, label: 'усі' },
  { value: 'yes' as const, label: 'з номером' },
  { value: 'no' as const, label: 'без номера' },
];

/**
 * Поле, яке не смикає адресу й сервер на кожну літеру: значення йде далі через 350 мс після останнього натиску
 * (або одразу на Enter). Зміна ззовні (скинули фільтр, прибрали позначку) одразу видна в полі.
 */
function DraftInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState(value);
  const committed = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    setDraft(value);
  }, [value]);

  useEffect(() => {
    if (draft === committed.current) return undefined;
    const t = setTimeout(() => {
      committed.current = draft;
      commit.current(draft);
    }, 350);
    return () => clearTimeout(t);
  }, [draft]);

  return (
    <input
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || draft === committed.current) return;
        committed.current = draft;
        commit.current(draft);
      }}
    />
  );
}

/**
 * Фільтри вкладки «Люди». У рядку завжди видно найчастіше — пошук, «Активні за», «Номер»; решта (перший візит, що
 * робила людина, як часто) — у панелі «Фільтри», яка відкривається кнопкою. Вибране в панелі видно позначками під
 * рядком навіть тоді, коли панель згорнута, і кожну позначку можна прибрати окремо.
 */
export const PeopleFilters: React.FC<{
  filter: PeopleFilterState;
  onChange: (patch: Partial<PeopleFilterState>) => void;
  onReset: () => void;
  kinds: string[];
  cities: string[];
  places: PeoplePlace[];
}> = ({ filter, onChange, onReset, kinds, cities, places }) => {
  const chips = useMemo(() => filterChips(filter, places), [filter, places]);
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => placeOptions(places), [places]);
  // місце з адреси, якого в базі (ще) нема, лишається у списку, щоб вибір було видно
  const placeKnown = !filter.place || places.some((p) => p.placeId === filter.place);
  const toggleWeekday = (d: number) => onChange({ weekdays: filter.weekdays.includes(d) ? filter.weekdays.filter((x) => x !== d) : [...filter.weekdays, d] });

  return (
    <section className="people-filterbar" aria-label="Фільтри">
      <div className="people-filterbar-main">
        <DraftInput
          type="search"
          className="people-search"
          aria-label="Пошук"
          placeholder="Пошук: номер, імʼя, #номер людини, №1100 пасажира або #cd41 браузера"
          value={filter.q}
          onCommit={(q) => onChange({ q })}
        />
        <div className="people-filterbar-group">
          <span>Активні</span>
          <ChipGroup label="Активні за" options={ACTIVE_OPTIONS} value={filter.active} onChange={(active) => onChange({ active })} />
        </div>
        <div className="people-filterbar-group">
          <span>Номер</span>
          <ChipGroup label="Номер" options={PHONE_OPTIONS} value={filter.phone} onChange={(phone) => onChange({ phone })} />
        </div>
        <div className="people-filterbar-group">
          <span>Де</span>
          <ChipGroup label="Де буває" options={BOTH_OPTIONS} value={filter.both} onChange={(both) => onChange({ both })} />
        </div>
        <div className="people-filterbar-actions">
          <button type="button" className={`admin-kit-btn admin-kit-btn--quiet people-more${open ? ' is-open' : ''}`} aria-expanded={open} aria-controls="people-filter-panel" onClick={() => setOpen((o) => !o)}>
            Фільтри{chips.length ? ` · ${chips.length}` : ''}
          </button>
          {!isFilterEmpty(filter) ? (
            <button type="button" className="admin-kit-linkbtn" onClick={onReset}>
              Скинути все
            </button>
          ) : null}
        </div>
      </div>

      {chips.length ? (
        <ul className="people-chips" aria-label="Вибрані фільтри">
          {chips.map((c) => (
            <li key={c.key}>
              <button type="button" className="people-chip" aria-label={`Прибрати фільтр «${c.label}»`} onClick={() => onChange(c.clear)}>
                {c.label}
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div id="people-filter-panel" className="people-filter-panel">
          <fieldset>
            <legend>Перший візит</legend>
            <div className="people-fields">
              <label>
                Дата з
                <input type="date" value={filter.firstFrom} onChange={(e) => onChange({ firstFrom: e.target.value })} />
              </label>
              <label>
                Дата по
                <input type="date" value={filter.firstTo} onChange={(e) => onChange({ firstTo: e.target.value })} />
              </label>
              <label>
                Година з
                <select value={filter.hourFrom} onChange={(e) => onChange({ hourFrom: e.target.value })}>
                  <option value="">будь-яка</option>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Година по
                <select value={filter.hourTo} onChange={(e) => onChange({ hourTo: e.target.value })}>
                  <option value="">будь-яка</option>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:59
                    </option>
                  ))}
                </select>
              </label>
              <div className="people-field people-field--wide">
                <span>День тижня</span>
                <div className="admin-kit-chips" role="group" aria-label="День тижня першого візиту">
                  {WEEKDAYS.map((name, i) => (
                    <button key={name} type="button" className={`admin-kit-chip${filter.weekdays.includes(i + 1) ? ' is-on' : ''}`} aria-pressed={filter.weekdays.includes(i + 1)} onClick={() => toggleWeekday(i + 1)}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <label className="people-field--wide">
                Чим прийшли вперше
                <select value={filter.firstKind} onChange={(e) => onChange({ firstKind: e.target.value })}>
                  <option value="">будь-чим</option>
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {kindLabel(k)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend>Що робила людина</legend>
            <div className="people-fields">
              <label>
                Була подія
                <select value={filter.kind} onChange={(e) => onChange({ kind: e.target.value })}>
                  <option value="">будь-яка</option>
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {kindLabel(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Місце (зупинка чи заклад)
                <select value={filter.place} onChange={(e) => onChange({ place: e.target.value })}>
                  <option value="">будь-яке</option>
                  {!placeKnown ? <option value={filter.place}>{filter.place}</option> : null}
                  {groups.map((g) => (
                    <optgroup key={g.group} label={g.group}>
                      {g.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label>
                Сервіс
                <select value={filter.source} onChange={(e) => onChange({ source: e.target.value })}>
                  <option value="">усі</option>
                  {['web', 'liveshop'].map((s) => (
                    <option key={s} value={s}>
                      {sourceLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Місто
                <select value={filter.city} onChange={(e) => onChange({ city: e.target.value })}>
                  <option value="">усі</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {cityLabel(c)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend>Як часто</legend>
            <div className="people-fields">
              <label>
                Подій від
                <DraftInput type="number" inputMode="numeric" min={2} value={filter.minEvents} onCommit={(minEvents) => onChange({ minEvents })} />
              </label>
              <label>
                Діб від
                <DraftInput type="number" inputMode="numeric" min={2} value={filter.minDays} onCommit={(minDays) => onChange({ minDays })} />
              </label>
            </div>
          </fieldset>
        </div>
      ) : null}
    </section>
  );
};
