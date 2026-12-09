import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '@/api/client';
import { siteForCityCode, siteOrigin } from '@/site/siteConfig';
import type { PeopleCard } from '@/types';
import {
  agoLabel,
  cityLabel,
  passengerNoText,
  groupByKyivDay,
  kindLabel,
  kyivDateTime,
  kyivTime,
  personDevices,
  phoneText,
  placeLabel,
  sourceLabel,
  sourceShort,
  timelineItems,
} from './peopleText';

/** Табло зупинки на сайті її міста (нова вкладка); місто без власного сайту чи без назви зупинки — без посилання */
function stopBoardHref(city: string | null, stopId: string): string | null {
  if (!city) return null;
  const site = siteForCityCode(city);
  if (site.cityCode !== city) return null;
  return site.isPrimary ? `/transport/stop/${stopId}` : `${siteOrigin(site)}/transport/stop/${stopId}`;
}

/** Місце події: зупинка — назвою з посиланням на її табло й id поруч (за ним шукають у фільтрі), заклад — назвою */
function Place({ type, id, name, city }: { type: string | null; id: string | null; name: string | null; city: string | null }) {
  if (!id) return null;
  const label = placeLabel(type, id, name);
  if (type !== 'stop') return <span className="people-place">{label}</span>;
  const href = name ? stopBoardHref(city, id) : null;
  return (
    <span className="people-place">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" title="Табло зупинки на сайті">
          {label}
        </a>
      ) : (
        label
      )}
      {name ? <code>{id}</code> : null}
    </span>
  );
}

/**
 * Картка людини поверх сторінки: хто це (сервіси, номер), підсумки, звідки прийшла, пристрої, ідентифікатори й
 * історія по київських добах — зупинки назвами, дрібниці подій словами, один показ реклами одним рядком із кроками.
 * Закривається кнопкою, клавішею Esc і натиском повз картку.
 */
export const PersonDrawer: React.FC<{ id: number; onClose: () => void }> = ({ id, onClose }) => {
  const [card, setCard] = useState<PeopleCard | null>(null);
  const [error, setError] = useState('');
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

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

  // фокус — у картку, після закриття — назад на рядок, з якого її відкрили; Esc закриває
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);

  const days = useMemo(() => (card ? groupByKyivDay(card.events).map((d) => ({ ...d, items: timelineItems(d.events) })) : []), [card]);
  const devices = useMemo(() => (card ? personDevices(card.events) : []), [card]);
  const manyCities = (card?.cities.length ?? 0) > 1;

  return (
    <div className="people-drawer-backdrop" onClick={onClose}>
      <section ref={ref} className="people-drawer" role="dialog" aria-modal="true" aria-label={`Людина #${id}`} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <header className="people-drawer-head">
          <div>
            <h3>Людина #{id}</h3>
            {card ? (
              <p className="people-drawer-who">
                {card.sources.map((s) => (
                  <span key={s} className={`people-tag people-tag--${s}`} title={sourceLabel(s)}>
                    {sourceShort(s)}
                  </span>
                ))}
                {card.person ? (
                  <strong>
                    {phoneText(card.person.phoneNormalized)}
                    {card.person.fullName ? ` · ${card.person.fullName}` : ''}
                    {card.person.telegramUsername ? ` · @${card.person.telegramUsername}` : ''}
                  </strong>
                ) : (
                  <span className="people-muted">без номера — анонімна людина</span>
                )}
              </p>
            ) : null}
          </div>
          <button type="button" className="admin-kit-btn admin-kit-btn--quiet" onClick={onClose}>
            Закрити
          </button>
        </header>

        <div className="people-drawer-body">
          {error ? <p className="people-error">{error}</p> : null}
          {!card && !error ? <p className="people-muted">Завантаження…</p> : null}

          {card ? (
            <>
              <dl className="people-drawer-stats">
                <div>
                  <dt>Подій</dt>
                  <dd>{card.eventCount}</dd>
                </div>
                <div>
                  <dt>Діб</dt>
                  <dd>{card.activeDays}</dd>
                </div>
                <div>
                  <dt>Перший візит</dt>
                  <dd>{kyivDateTime(card.firstSeenAt)}</dd>
                </div>
                <div>
                  <dt>Остання подія</dt>
                  <dd>
                    {kyivDateTime(card.lastSeenAt)} <small>{agoLabel(card.lastSeenAt)}</small>
                  </dd>
                </div>
              </dl>

              <dl className="people-facts">
                <dt>Прийшла вперше</dt>
                <dd>
                  {kindLabel(card.firstKind)}
                  {card.firstPlaceId ? (
                    <>
                      {' · '}
                      <Place type={card.firstPlaceType} id={card.firstPlaceId} name={card.firstPlaceName} city={card.firstCity} />
                    </>
                  ) : null}
                </dd>
                {card.passengers?.length ? (
                  <>
                    <dt>Пасажир транспорту</dt>
                    <dd>{passengerNoText(card.passengers, true)}</dd>
                  </>
                ) : null}
                <dt>Міста</dt>
                <dd>{card.cities.map(cityLabel).join(', ') || '—'}</dd>
                {devices.length ? (
                  <>
                    <dt>Пристрої</dt>
                    <dd>{devices.join(', ')}</dd>
                  </>
                ) : null}
                <dt>Ідентифікатори</dt>
                <dd>
                  {card.identities.map((i) => (
                    <span key={`${i.source}:${i.externalId}`} className="people-ident">
                      {sourceLabel(i.source)} <code>{i.source === 'phone' ? phoneText(i.externalId) : i.externalId}</code>
                      {i.linkedVia !== 'first' ? ` — склеєно ${kyivDateTime(i.createdAt)}` : ''}
                    </span>
                  ))}
                </dd>
              </dl>

              <h4>Історія{card.eventsShown < card.eventCount ? ` (останні ${card.eventsShown} з ${card.eventCount})` : ''}</h4>
              <ol className="people-timeline">
                {days.map((d) => (
                  <li key={d.key} className="people-timeline-daygroup">
                    <strong className="people-timeline-day">{d.label}</strong>
                    <ul>
                      {d.items.map((item) => (
                        <li key={item.key} className="people-event">
                          <time>{kyivTime(item.at)}</time>
                          <div className="people-event-body">
                            <p className="people-event-head">
                              <strong>{item.title}</strong>
                              <Place type={item.placeType} id={item.placeId} name={item.placeName} city={item.cityCode} />
                              {manyCities && item.cityCode ? <span className="people-muted">{cityLabel(item.cityCode)}</span> : null}
                            </p>
                            {item.steps ? (
                              <ol className="people-steps" aria-label="Кроки показу">
                                {item.steps.map((s) => (
                                  <li key={`${s.label}:${s.at}`}>
                                    {s.label} <time>{kyivTime(s.at)}</time>
                                  </li>
                                ))}
                              </ol>
                            ) : null}
                            {item.meta ? <p className="people-event-meta">{item.meta}</p> : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
};
