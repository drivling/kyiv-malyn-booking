import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiClient } from '@/api/client';
import type { PeopleCard, PeopleList, PeopleOverview } from '@/types';
import { transportCityOptions } from '@/site/transportCity';
import { AdminSectionHeader, ChipGroup, EmptyState, StatTile, StatTiles } from '../kit';
import {
  EMPTY_FILTER,
  WEEKDAYS,
  cityLabel,
  detailText,
  groupByKyivDay,
  isFilterEmpty,
  kindLabel,
  kyivDateTime,
  kyivTime,
  peopleQuery,
  phoneText,
  placeLabel,
  sourceLabel,
  type PeopleFilterState,
  type PeopleSort,
} from './peopleText';
import './PeopleTab.css';

const PAGE = 50;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const ACTIVE_OPTIONS = [
  { value: '' as const, label: 'Усі' },
  { value: '7' as const, label: '7 днів' },
  { value: '30' as const, label: '30 днів' },
  { value: '90' as const, label: '90 днів' },
];

const SORT_OPTIONS: Array<{ value: PeopleSort; label: string }> = [
  { value: 'last', label: 'Остання подія' },
  { value: 'first', label: 'Перший візит' },
  { value: 'events', label: 'Подій' },
  { value: 'days', label: 'Діб' },
];

/** Стовпчики з підписами; натиск — фільтр за цим стовпчиком */
function Bars({ label, values, names, active, onPick }: { label: string; values: number[]; names: string[]; active: (i: number) => boolean; onPick: (i: number) => void }) {
  const max = Math.max(1, ...values);
  return (
    <div className="people-bars" role="group" aria-label={label}>
      {values.map((n, i) => (
        <button
          key={names[i]}
          type="button"
          className={`people-bar${active(i) ? ' is-on' : ''}`}
          title={`${names[i]}: ${n}`}
          aria-label={`${names[i]}: ${n}`}
          aria-pressed={active(i)}
          onClick={() => onPick(i)}
        >
          <span className="people-bar-fill" style={{ height: `${Math.round((n / max) * 100)}%` }} />
          <small>{names[i]}</small>
        </button>
      ))}
    </div>
  );
}

function PersonCardView({ id, onClose }: { id: number; onClose: () => void }) {
  const [card, setCard] = useState<PeopleCard | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setCard(null);
    setError('');
    apiClient
      .getPeopleCard(id)
      .then((c) => alive && setCard(c))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Не вдалося завантажити людину'));
    return () => {
      alive = false;
    };
  }, [id]);
  const days = useMemo(() => (card ? groupByKyivDay(card.events) : []), [card]);

  return (
    <div className="people-card-backdrop" onClick={onClose}>
      <section className="people-card" role="dialog" aria-label={`Людина #${id}`} onClick={(e) => e.stopPropagation()}>
        <header className="people-card-head">
          <h3>Людина #{id}</h3>
          <button type="button" className="admin-kit-btn admin-kit-btn--quiet" onClick={onClose}>
            Закрити
          </button>
        </header>
        {error ? <p className="people-error">{error}</p> : null}
        {!card && !error ? <p className="people-note">Завантаження…</p> : null}
        {card ? (
          <>
            <dl className="people-card-facts">
              <dt>Перший візит</dt>
              <dd>
                {kyivDateTime(card.firstSeenAt)} · {kindLabel(card.firstKind)} · {placeLabel(card.firstPlaceType, card.firstPlaceId, card.firstPlaceName)}
              </dd>
              <dt>Остання подія</dt>
              <dd>{kyivDateTime(card.lastSeenAt)}</dd>
              <dt>Подій / діб</dt>
              <dd>
                {card.eventCount} / {card.activeDays}
              </dd>
              <dt>Сервіси</dt>
              <dd>{card.sources.map(sourceLabel).join(', ') || '—'}</dd>
              <dt>Міста</dt>
              <dd>{card.cities.map(cityLabel).join(', ') || '—'}</dd>
              <dt>Номер</dt>
              <dd>{card.person ? `${phoneText(card.person.phoneNormalized)}${card.person.fullName ? ` · ${card.person.fullName}` : ''}${card.person.telegramUsername ? ` · @${card.person.telegramUsername}` : ''}` : '—'}</dd>
              <dt>Ідентифікатори</dt>
              <dd>
                {card.identities.map((i) => (
                  <span key={`${i.source}:${i.externalId}`} className="people-ident">
                    {sourceLabel(i.source)} {i.source === 'phone' ? phoneText(i.externalId) : i.externalId}
                    {i.linkedVia !== 'first' ? ` (склеєно ${kyivDateTime(i.createdAt)})` : ''}
                  </span>
                ))}
              </dd>
            </dl>
            <h4>Історія{card.eventsShown < card.eventCount ? ` (останні ${card.eventsShown} з ${card.eventCount})` : ''}</h4>
            <ol className="people-timeline">
              {days.map((d) => (
                <li key={d.key}>
                  <strong className="people-timeline-day">{d.label}</strong>
                  <ul>
                    {d.events.map((e) => (
                      <li key={e.id} className="people-timeline-event">
                        <time>{kyivTime(e.occurredAt)}</time>
                        <span className="people-timeline-kind">{kindLabel(e.kind)}</span>
                        <span>{placeLabel(e.placeType, e.placeId, e.placeName)}</span>
                        {e.cityCode ? <span className="people-note">{cityLabel(e.cityCode)}</span> : null}
                        {e.detail ? <span className="people-note">{detailText(e.detail, e.kind)}</span> : null}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </section>
    </div>
  );
}

/**
 * «Люди» (/admin/people, Docs/people.md): єдина база людей сайту транспорту й закладів LiveShop. Фільтри (активність,
 * дата, година й день тижня першого візиту, перша й будь-яка подія, сервіс, місце, місто, номер, пошук), плитки й
 * розподіли першого візиту за тим самим фільтром, список і картка людини з повною історією. Відфільтрованих людей з
 * номером можна вивантажити хешованою аудиторією для Google Ads або Meta.
 */
export const PeopleTab: React.FC = () => {
  const [filter, setFilter] = useState<PeopleFilterState>(EMPTY_FILTER);
  const [sort, setSort] = useState<PeopleSort>('last');
  const [list, setList] = useState<PeopleList | null>(null);
  const [overview, setOverview] = useState<PeopleOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [exporting, setExporting] = useState('');

  const query = useMemo(() => peopleQuery(filter), [filter]);
  const set = useCallback(<K extends keyof PeopleFilterState>(k: K, v: PeopleFilterState[K]) => setFilter((f) => ({ ...f, [k]: v })), []);

  // текстові поля не смикають сервер на кожну літеру
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      setLoading(true);
      setError('');
      Promise.all([apiClient.getPeople(peopleQuery(filter, { sort, limit: PAGE })), apiClient.getPeopleOverview(query)])
        .then(([l, o]) => {
          if (!alive) return;
          setList(l);
          setOverview(o);
        })
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Не вдалося завантажити людей'))
        .finally(() => alive && setLoading(false));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [filter, query, sort]);

  const loadMore = async () => {
    if (!list) return;
    setLoading(true);
    try {
      const more = await apiClient.getPeople(peopleQuery(filter, { sort, limit: PAGE, offset: list.rows.length }));
      setList({ total: more.total, rows: [...list.rows, ...more.rows] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося завантажити людей');
    } finally {
      setLoading(false);
    }
  };

  const exportAudience = async (format: 'google' | 'meta') => {
    setExporting(format);
    try {
      const { blob, fileName } = await apiClient.downloadPeopleAudience(query, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося вивантажити аудиторію');
    } finally {
      setExporting('');
    }
  };

  const toggleWeekday = (d: number) => set('weekdays', filter.weekdays.includes(d) ? filter.weekdays.filter((x) => x !== d) : [...filter.weekdays, d]);
  const pickHour = (h: number) => {
    const same = filter.hourFrom === String(h) && filter.hourTo === String(h);
    setFilter((f) => ({ ...f, hourFrom: same ? '' : String(h), hourTo: same ? '' : String(h) }));
  };

  const kinds = overview?.kinds ?? [];
  const cities = overview?.cities?.length ? overview.cities : transportCityOptions().map((c) => c.cityCode);

  return (
    <div className="people-tab">
      <AdminSectionHeader
        title="Люди"
        purpose="Одна база людей сайту транспорту й закладів: хто, коли й чим прийшов уперше, і вся історія кожного."
        actions={
          !isFilterEmpty(filter) ? (
            <button type="button" className="admin-kit-btn admin-kit-btn--quiet" onClick={() => setFilter(EMPTY_FILTER)}>
              Скинути фільтри
            </button>
          ) : null
        }
      />

      <section className="people-filters" aria-label="Фільтри">
        <ChipGroup label="Активні за" options={ACTIVE_OPTIONS} value={filter.active} onChange={(v) => set('active', v)} />
        <div className="people-filter-row">
          <label>
            Перший візит з
            <input type="date" value={filter.firstFrom} onChange={(e) => set('firstFrom', e.target.value)} />
          </label>
          <label>
            по
            <input type="date" value={filter.firstTo} onChange={(e) => set('firstTo', e.target.value)} />
          </label>
          <label>
            година з
            <select value={filter.hourFrom} onChange={(e) => set('hourFrom', e.target.value)}>
              <option value="">—</option>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}
                </option>
              ))}
            </select>
          </label>
          <label>
            по
            <select value={filter.hourTo} onChange={(e) => set('hourTo', e.target.value)}>
              <option value="">—</option>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:59
                </option>
              ))}
            </select>
          </label>
          <div className="admin-kit-chips" role="group" aria-label="День тижня першого візиту">
            {WEEKDAYS.map((name, i) => (
              <button key={name} type="button" className={`admin-kit-chip${filter.weekdays.includes(i + 1) ? ' is-on' : ''}`} aria-pressed={filter.weekdays.includes(i + 1)} onClick={() => toggleWeekday(i + 1)}>
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="people-filter-row">
          <label>
            Перша подія
            <select value={filter.firstKind} onChange={(e) => set('firstKind', e.target.value)}>
              <option value="">будь-яка</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Була подія
            <select value={filter.kind} onChange={(e) => set('kind', e.target.value)}>
              <option value="">будь-яка</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Сервіс
            <select value={filter.source} onChange={(e) => set('source', e.target.value)}>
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
            <select value={filter.city} onChange={(e) => set('city', e.target.value)}>
              <option value="">усі</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {cityLabel(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Місце (зупинка чи заклад)
            <input value={filter.place} placeholder="st_0015, shablya" onChange={(e) => set('place', e.target.value)} />
          </label>
        </div>
        <div className="people-filter-row">
          <label>
            Подій від
            <input type="number" min={2} value={filter.minEvents} onChange={(e) => set('minEvents', e.target.value)} />
          </label>
          <label>
            Діб від
            <input type="number" min={2} value={filter.minDays} onChange={(e) => set('minDays', e.target.value)} />
          </label>
          <label>
            Номер
            <select value={filter.phone} onChange={(e) => set('phone', e.target.value as PeopleFilterState['phone'])}>
              <option value="">усі</option>
              <option value="yes">з номером</option>
              <option value="no">без номера</option>
            </select>
          </label>
          <label className="people-search">
            Пошук
            <input value={filter.q} placeholder="номер, імʼя або #id" onChange={(e) => set('q', e.target.value)} />
          </label>
        </div>
      </section>

      {error ? <p className="people-error">{error}</p> : null}

      {overview ? (
        <>
          <StatTiles label="Підсумок за фільтром">
            <StatTile label="Людей" value={overview.total} />
            <StatTile label="З номером" value={overview.withPhone} />
            <StatTile label="Сайт і заклади разом" value={overview.crossService} />
            <StatTile label="Поверталися" value={overview.returning} sub="в інші доби" />
          </StatTiles>

          <div className="people-charts">
            <div>
              <h4>Година першого візиту</h4>
              <Bars
                label="Година першого візиту"
                values={overview.byHour}
                names={HOURS.map((h) => String(h))}
                active={(i) => filter.hourFrom === String(i) && filter.hourTo === String(i)}
                onPick={pickHour}
              />
            </div>
            <div>
              <h4>День тижня першого візиту</h4>
              <Bars label="День тижня першого візиту" values={overview.byWeekday} names={[...WEEKDAYS]} active={(i) => filter.weekdays.includes(i + 1)} onPick={(i) => toggleWeekday(i + 1)} />
            </div>
          </div>

          {overview.byDay.length ? (
            <div>
              <h4>Нові люди по днях</h4>
              <Bars
                label="Нові люди по днях"
                values={overview.byDay.map((d) => d.n)}
                names={overview.byDay.map((d) => d.day.slice(5).split('-').reverse().join('.'))}
                active={(i) => filter.firstFrom === overview.byDay[i].day && filter.firstTo === overview.byDay[i].day}
                onPick={(i) => {
                  const day = overview.byDay[i].day;
                  const same = filter.firstFrom === day && filter.firstTo === day;
                  setFilter((f) => ({ ...f, firstFrom: same ? '' : day, firstTo: same ? '' : day }));
                }}
              />
            </div>
          ) : null}

          <div className="people-charts">
            <div>
              <h4>Чим прийшли вперше</h4>
              <ul className="people-rank">
                {overview.byFirstKind.map((k) => (
                  <li key={k.kind}>
                    <button type="button" className={`admin-kit-linkbtn${filter.firstKind === k.kind ? ' is-on' : ''}`} onClick={() => set('firstKind', filter.firstKind === k.kind ? '' : k.kind)}>
                      {kindLabel(k.kind)}
                    </button>
                    <span>{k.n}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Де вперше</h4>
              <ul className="people-rank">
                {overview.byFirstPlace.map((p) => (
                  <li key={`${p.placeType}:${p.placeId}`}>
                    <button type="button" className={`admin-kit-linkbtn${filter.place === p.placeId ? ' is-on' : ''}`} onClick={() => set('place', filter.place === p.placeId ? '' : p.placeId)}>
                      {placeLabel(p.placeType, p.placeId, p.placeName)}
                    </button>
                    <span>{p.n}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <section className="people-audience" aria-label="Аудиторія для реклами">
            <div>
              <h4>Аудиторія для реклами</h4>
              <p className="people-note">
                {overview.withPhone} номерів за цим фільтром. Файл містить лише хеші SHA-256 номерів у форматі платформи; завантажується вручну в Google Ads (Customer Match) чи Meta (Custom Audience).
              </p>
            </div>
            <div className="people-audience-actions">
              <button type="button" className="admin-kit-btn" disabled={!overview.withPhone || !!exporting} onClick={() => exportAudience('google')}>
                {exporting === 'google' ? 'Готую…' : 'CSV для Google Ads'}
              </button>
              <button type="button" className="admin-kit-btn" disabled={!overview.withPhone || !!exporting} onClick={() => exportAudience('meta')}>
                {exporting === 'meta' ? 'Готую…' : 'CSV для Meta'}
              </button>
            </div>
          </section>
        </>
      ) : null}

      <div className="people-list-head">
        <h4>{list ? `Людей: ${list.total}` : 'Люди'}</h4>
        <label>
          Сортувати
          <select value={sort} onChange={(e) => setSort(e.target.value as PeopleSort)}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {list && !list.rows.length && !loading ? <EmptyState>{isFilterEmpty(filter) ? 'База людей ще порожня: події сайту переносяться щохвилини.' : 'За цими фільтрами нікого немає.'}</EmptyState> : null}

      {list?.rows.length ? (
        <ul className="people-list">
          {list.rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="people-row" onClick={() => setOpenId(r.id)}>
                <span className="people-row-id">#{r.id}</span>
                <span className="people-row-first">
                  <strong>{kyivDateTime(r.firstSeenAt)}</strong> {kindLabel(r.firstKind)} · {placeLabel(r.firstPlaceType, r.firstPlaceId, r.firstPlaceName)}
                </span>
                <span className="people-row-stats">
                  {r.events} под. · {r.activeDays} діб · ост. {kyivDateTime(r.lastSeenAt)}
                </span>
                <span className="people-row-who">
                  {r.sources.map(sourceLabel).join(' + ')}
                  {r.phone ? ` · ${phoneText(r.phone)}${r.fullName ? ` ${r.fullName}` : ''}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {list && list.rows.length < list.total ? (
        <button type="button" className="admin-kit-btn admin-kit-btn--quiet" disabled={loading} onClick={loadMore}>
          {loading ? 'Завантаження…' : `Ще ${Math.min(PAGE, list.total - list.rows.length)}`}
        </button>
      ) : null}

      {openId !== null ? <PersonCardView id={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
};
