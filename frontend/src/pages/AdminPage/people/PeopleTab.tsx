import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '@/api/client';
import type { PeopleList as PeopleListData, PeopleOverview, PeoplePlace } from '@/types';
import { transportCityOptions } from '@/site/transportCity';
import { AdminSectionHeader, AdminSectionNav, StatTile, StatTiles } from '../kit';
import { PeopleAudience } from './PeopleAudience';
import { PeopleFilters } from './PeopleFilters';
import { PeopleFirstVisit } from './PeopleFirstVisit';
import { PeopleList } from './PeopleList';
import { PersonDrawer } from './PersonDrawer';
import { EMPTY_FILTER, PEOPLE_ADMIN_BASE, PEOPLE_SECTIONS, isFilterEmpty, isPeopleSection, pageSearch, peopleQuery, readPageSearch, type PeopleFilterState, type PeopleSort } from './peopleText';
import './PeopleTab.css';

const PAGE = 50;

const listQuery = (query: string, sort: PeopleSort, offset = 0) => `${query}${query ? '&' : ''}sort=${sort}&limit=${PAGE}${offset ? `&offset=${offset}` : ''}`;

/**
 * «Люди» (/admin/people, Docs/people.md): єдина база людей сайту транспорту й закладів LiveShop. Три розділи з
 * власними адресами й спільним фільтром:
 * - «Люди» (`/admin/people`) — список таблицею, рядок відкриває картку людини з історією (`?person=<id>`);
 * - «Перший візит» (`/first-visit`) — коли, чим і де люди зʼявились уперше; стовпчик чи рядок ставить фільтр;
 * - «Аудиторія для реклами» (`/audience`) — скільки людей із номером і файл хешів для Google Ads або Meta.
 * Фільтр, сортування й відкрита людина живуть в адресі сторінки: її можна оновити чи переслати.
 */
export const PeopleTab: React.FC<{ section?: string }> = ({ section = '' }) => {
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  const { filter, sort, person } = useMemo(() => readPageSearch(new URLSearchParams(search)), [search]);
  const query = peopleQuery(filter);

  const [list, setList] = useState<PeopleListData | null>(null);
  const [overview, setOverview] = useState<PeopleOverview | null>(null);
  const [places, setPlaces] = useState<PeoplePlace[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const go = useCallback(
    (next: PeopleFilterState, view: { sort: PeopleSort; person: number | null }, push = false) => setParams(pageSearch(next, view), { replace: !push }),
    [setParams],
  );
  const change = (patch: Partial<PeopleFilterState>) => go({ ...filter, ...patch }, { sort, person });

  useEffect(() => {
    let alive = true;
    apiClient
      .getPeoplePlaces()
      .then((r) => alive && setPlaces(r.places))
      // без списку місць фільтр «Місце» просто порожній — решта вкладки працює
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    apiClient
      .getPeopleOverview(query)
      .then((o) => alive && setOverview(o))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Не вдалося завантажити людей'));
    return () => {
      alive = false;
    };
  }, [query]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    apiClient
      .getPeople(listQuery(query, sort))
      .then((l) => alive && setList(l))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Не вдалося завантажити людей'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [query, sort]);

  const loadMore = async () => {
    if (!list) return;
    setLoading(true);
    try {
      const more = await apiClient.getPeople(listQuery(query, sort, list.rows.length));
      setList({ total: more.total, rows: [...list.rows, ...more.rows] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося завантажити людей');
    } finally {
      setLoading(false);
    }
  };

  if (!isPeopleSection(section)) return <Navigate to={{ pathname: PEOPLE_ADMIN_BASE, search: search ? `?${search}` : '' }} replace />;

  const sectionSearch = pageSearch(filter, { sort });
  const cities = overview?.cities?.length ? overview.cities : transportCityOptions().map((c) => c.cityCode);

  return (
    <div className="people-tab">
      <AdminSectionHeader title="Люди" purpose="Одна база людей сайту транспорту й закладів: хто, коли й чим прийшов уперше, і вся історія кожного." />
      <AdminSectionNav base={PEOPLE_ADMIN_BASE} sections={PEOPLE_SECTIONS} label="Розділи вкладки «Люди»" search={sectionSearch} />

      <PeopleFilters filter={filter} onChange={change} onReset={() => go(EMPTY_FILTER, { sort, person })} kinds={overview?.kinds ?? []} cities={cities} places={places} />

      {error ? (
        <p className="people-error" role="alert">
          {error}
        </p>
      ) : null}

      {overview && section !== 'audience' ? (
        <StatTiles label="Підсумок за фільтром">
          <StatTile label="Людей" value={overview.total} />
          <StatTile label="З номером" value={overview.withPhone} to={`${PEOPLE_ADMIN_BASE}/audience${sectionSearch ? `?${sectionSearch}` : ''}`} />
          <StatTile label="І сайт, і заклади" value={overview.crossService} />
          <StatTile label="Поверталися" value={overview.returning} sub="в інші доби" />
        </StatTiles>
      ) : null}

      {section === '' ? (
        <PeopleList
          list={list}
          loading={loading}
          filtered={!isFilterEmpty(filter)}
          sort={sort}
          onSort={(s) => go(filter, { sort: s, person })}
          openId={person}
          onOpen={(id) => go(filter, { sort, person: id }, true)}
          onMore={loadMore}
          pageSize={PAGE}
          showCity={(overview?.cities.length ?? 0) > 1}
        />
      ) : null}
      {section === 'first-visit' ? <PeopleFirstVisit overview={overview} filter={filter} onChange={change} /> : null}
      {section === 'audience' ? <PeopleAudience overview={overview} query={query} onError={setError} /> : null}

      {person !== null ? <PersonDrawer id={person} onClose={() => go(filter, { sort, person: null })} /> : null}
    </div>
  );
};
