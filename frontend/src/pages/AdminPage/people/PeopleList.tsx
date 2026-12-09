import React from 'react';
import type { PeopleList as PeopleListData } from '@/types';
import { EmptyState } from '../kit';
import { agoLabel, cityLabel, kindLabel, kyivDateTime, passengerNoText, peopleCount, phoneText, placeLabel, sourceLabel, sourceShort, type PeopleSort } from './peopleText';

const SORT_OPTIONS: Array<{ value: PeopleSort; label: string }> = [
  { value: 'last', label: 'Остання подія' },
  { value: 'first', label: 'Перший візит' },
  { value: 'events', label: 'Подій' },
  { value: 'days', label: 'Діб' },
];

/** Заголовок стовпця, за яким можна сортувати (завжди від більшого / новішого) */
function SortHead({ sort, value, onSort, children, num }: { sort: PeopleSort; value: PeopleSort; onSort: (s: PeopleSort) => void; children: React.ReactNode; num?: boolean }) {
  const on = sort === value;
  return (
    <th scope="col" className={`sortable${num ? ' people-num' : ''}`} aria-sort={on ? 'descending' : 'none'}>
      <button type="button" className="people-sort" onClick={() => onSort(value)}>
        {children}
        <span aria-hidden="true">{on ? ' ▼' : ''}</span>
      </button>
    </th>
  );
}

/**
 * Список людей таблицею: номер, перший візит (коли, чим і де — зупинка чи заклад назвою), остання подія, скільки
 * подій і діб, сервіси, номер телефону. Рядок відкриває картку людини; сортує натиск на заголовок стовпця (на
 * телефоні, де рядки стають картками, — список «Сортувати»).
 */
export const PeopleList: React.FC<{
  list: PeopleListData | null;
  loading: boolean;
  filtered: boolean;
  sort: PeopleSort;
  onSort: (s: PeopleSort) => void;
  openId: number | null;
  onOpen: (id: number) => void;
  onMore: () => void;
  pageSize: number;
  /** У базі люди з кількох міст — тоді місто видно біля місця */
  showCity: boolean;
}> = ({ list, loading, filtered, sort, onSort, openId, onOpen, onMore, pageSize, showCity }) => (
  <section className="people-list" aria-label="Список людей" aria-busy={loading}>
    <div className="people-list-head">
      <h3>{list ? peopleCount(list.total) : 'Люди'}</h3>
      <label className="people-sort-mobile">
        Сортувати
        <select value={sort} onChange={(e) => onSort(e.target.value as PeopleSort)}>
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>

    {list && !list.rows.length && !loading ? (
      <EmptyState>{filtered ? 'За цими фільтрами нікого немає.' : 'База людей ще порожня: події сайту переносяться щохвилини.'}</EmptyState>
    ) : null}

    {list?.rows.length ? (
      <div className={`people-table-wrap${loading ? ' is-loading' : ''}`}>
        <table className="people-table">
          <thead>
            <tr>
              <th scope="col">№</th>
              <SortHead sort={sort} value="first" onSort={onSort}>
                Перший візит
              </SortHead>
              <SortHead sort={sort} value="last" onSort={onSort}>
                Остання подія
              </SortHead>
              <SortHead sort={sort} value="events" onSort={onSort} num>
                Подій
              </SortHead>
              <SortHead sort={sort} value="days" onSort={onSort} num>
                Діб
              </SortHead>
              <th scope="col">Сервіси</th>
              <th scope="col">Номер</th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((r) => (
              <tr key={r.id} className={openId === r.id ? 'is-open' : undefined} onClick={() => onOpen(r.id)}>
                <td data-label="№">
                  <button
                    type="button"
                    className="people-open"
                    aria-label={`Людина #${r.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(r.id);
                    }}
                  >
                    #{r.id}
                  </button>
                  {r.passengers?.length ? (
                    <span className="people-cell-sub" title="Номер пасажира транспорту в місті (порядок появи з наклейок)">
                      пасажир {passengerNoText(r.passengers, showCity)}
                    </span>
                  ) : null}
                </td>
                <td data-label="Перший візит">
                  <strong>{kyivDateTime(r.firstSeenAt)}</strong>
                  <span className="people-cell-sub">
                    {kindLabel(r.firstKind)}
                    {r.firstPlaceId ? ` · ${placeLabel(r.firstPlaceType, r.firstPlaceId, r.firstPlaceName)}` : ''}
                    {showCity && r.firstCity ? ` · ${cityLabel(r.firstCity)}` : ''}
                  </span>
                </td>
                <td data-label="Остання подія">
                  {kyivDateTime(r.lastSeenAt)}
                  <span className="people-cell-sub">{agoLabel(r.lastSeenAt)}</span>
                </td>
                <td data-label="Подій" className="people-num">
                  {r.events}
                </td>
                <td data-label="Діб" className="people-num">
                  {r.activeDays}
                </td>
                <td data-label="Сервіси">
                  {r.sources.map((s) => (
                    <span key={s} className={`people-tag people-tag--${s}`} title={sourceLabel(s)}>
                      {sourceShort(s)}
                    </span>
                  ))}
                </td>
                <td data-label="Номер">
                  {r.phone ? (
                    <>
                      {phoneText(r.phone)}
                      {r.fullName ? <span className="people-cell-sub">{r.fullName}</span> : null}
                    </>
                  ) : (
                    <span className="people-muted">немає</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : null}

    {list && list.rows.length < list.total ? (
      <button type="button" className="admin-kit-btn admin-kit-btn--quiet people-more-rows" disabled={loading} onClick={onMore}>
        {loading ? 'Завантаження…' : `Показати ще ${Math.min(pageSize, list.total - list.rows.length)} з ${list.total - list.rows.length}`}
      </button>
    ) : null}
  </section>
);
