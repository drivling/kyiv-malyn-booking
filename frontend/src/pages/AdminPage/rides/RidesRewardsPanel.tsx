import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/api/client';
import type { AdminRideRewards, RideSettingsView } from '@/types';
import { EmptyState, StatusPill } from '../kit';
import { budgetText, kyivStamp, payoutStatusText, rewardStatusText, showPhone } from './ridesText';

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Що записати: ключі поверх збереженого `value` або функція від останнього стану сервера (для списків) */
export type RideSettingsPatch = Record<string, unknown> | ((current: RideSettingsView) => Record<string, unknown>);

export interface RideSettingsHandle {
  view: RideSettingsView | null;
  /** записати поверх того, що вже збережено (`value`), по черзі; помилка сервера — виняток із його текстом */
  save: (patch: RideSettingsPatch) => Promise<RideSettingsView>;
}

/**
 * «Бали й виплати» «Маячка» (`#rewards`, Docs/transport-rides-roadmap.md, фаза 4): бюджет місяця, виплати (спершу ті,
 * що чекають, — «Поповнено» / «Скасувати»), люди з балансом (відключити / повернути номер — список `blocked`
 * налаштування) і останні нарахування (анулювати / повернути бали поїздки, відкрити її трек). Сюди веде посилання з
 * повідомлення в адмін-чат «Маячок: N балів — поповнити M ₴».
 */
export const RidesRewardsPanel: React.FC<{ city: string; settings: RideSettingsHandle; onOpenRide: (rideId: number) => void }> = ({ city, settings, onOpenRide }) => {
  const [data, setData] = useState<AdminRideRewards | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let alive = true;
    setError('');
    apiClient.getRideRewards(city).then(
      (d) => alive && setData(d),
      (e) => alive && setError(message(e, 'Не вдалося завантажити бали')),
    );
    return () => {
      alive = false;
    };
  }, [city, reloads]);

  // посилання з адмін-чату веде на `#rewards`: блок зʼявляється після завантаження — тоді й прокручуємо
  useEffect(() => {
    if (data && window.location.hash === '#rewards') document.getElementById('rewards')?.scrollIntoView({ block: 'start' });
  }, [data]);

  const act = useCallback(async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await run();
      setNote(done);
      setReloads((n) => n + 1);
    } catch (e) {
      setError(message(e, 'Не вдалося'));
    } finally {
      setBusy(false);
    }
  }, []);

  const toggleBlock = (phone: string, block: boolean) => {
    if (block && !window.confirm(`Відключити номер ${showPhone(phone)}? Нові поїздки не почнуться, а завершені не дадуть балів.`)) return;
    // список — з останньої відповіді сервера, а не з екрана: інше збереження могло його щойно змінити
    const next = (current: RideSettingsView) => {
      const list = (current.config.blocked ?? []).filter((p) => p !== phone);
      return { blocked: block ? [...list, phone] : list };
    };
    void act(() => settings.save(next), block ? `Номер ${showPhone(phone)} відключено` : `Номер ${showPhone(phone)} повернуто`);
  };

  const payout = (id: number, action: 'paid' | 'cancel', phone: string | null) => {
    if (action === 'cancel') {
      const why = window.prompt('Чому скасувати виплату? Бали повернуться людині в баланс.', '');
      if (why === null) return;
      void act(() => apiClient.setRidePayout(id, 'cancel', city, why.trim() || undefined), 'Виплату скасовано, бали повернуто в баланс');
      return;
    }
    void act(() => apiClient.setRidePayout(id, 'paid', city), `Позначено: ${phone ? showPhone(phone) : 'номер'} поповнено`);
  };

  const reward = (rideId: number, action: 'void' | 'restore') => {
    if (action === 'void') {
      const why = window.prompt(`Чому анулювати бали поїздки № ${rideId}?`, '');
      if (why === null) return;
      void act(() => apiClient.setRideReward(rideId, 'void', city, why.trim() || undefined), `Бали поїздки № ${rideId} анульовано`);
      return;
    }
    void act(() => apiClient.setRideReward(rideId, 'restore', city), `Бали поїздки № ${rideId} повернуто`);
  };

  const due = data?.payouts.filter((p) => p.status === 'due') ?? [];

  return (
    <section id="rewards" className="admin-rides-rewards" aria-labelledby="admin-rides-rewards-title">
      <div className="admin-rides-detail-head">
        <h3 id="admin-rides-rewards-title">Бали й виплати</h3>
        <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => setReloads((n) => n + 1)}>
          Оновити
        </button>
      </div>
      {note ? <p className="admin-rides-ok" role="status">{note}</p> : null}
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
      {!data ? (
        !error && <p className="admin-rides-dim">Завантаження…</p>
      ) : (
        <>
          <p className="admin-rides-dim">
            Місяць {data.month}: нараховано {budgetText(data.budget)} · {data.rules.payoutPoints} балів = поповнення {data.rules.payoutUah} ₴
            {due.length ? ` · чекають поповнення: ${due.length}` : ''}
            {data.truncated ? ' · показано останні 5000 нарахувань' : ''}
          </p>

          <h4 className="admin-rides-subtitle">Виплати</h4>
          {data.payouts.length === 0 ? (
            <EmptyState>Виплат ще не було: людина має набрати {data.rules.payoutPoints} балів.</EmptyState>
          ) : (
            <div className="admin-rides-scroll">
              <table className="admin-rides-table" aria-label="Виплати">
                <thead>
                  <tr>
                    <th>Номер</th>
                    <th>Сума</th>
                    <th>Стан</th>
                    <th>Коли</th>
                    <th>Примітка</th>
                    <th aria-label="Дії" />
                  </tr>
                </thead>
                <tbody>
                  {data.payouts.map((p) => {
                    const st = payoutStatusText(p.status);
                    return (
                      <tr key={p.id}>
                        <td className="admin-rides-num">{p.phone ? showPhone(p.phone) : `людина ${p.personId}`}</td>
                        <td className="admin-rides-num">
                          {p.uah} ₴ <span className="admin-rides-dim">({p.points} балів)</span>
                        </td>
                        <td>
                          <StatusPill tone={st.tone}>{st.label}</StatusPill>
                        </td>
                        <td className="admin-rides-num">{kyivStamp(p.paidAt ?? p.createdAt)}</td>
                        <td className="admin-rides-wrap">{p.note ?? ''}</td>
                        <td>
                          <div className="admin-rides-actions">
                            {p.status === 'due' ? (
                              <>
                                <button type="button" className="admin-rides-btn admin-rides-btn--primary" disabled={busy} onClick={() => payout(p.id, 'paid', p.phone)}>
                                  Поповнено
                                </button>
                                <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => payout(p.id, 'cancel', p.phone)}>
                                  Скасувати
                                </button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <h4 className="admin-rides-subtitle">Люди</h4>
          {data.people.length === 0 ? (
            <EmptyState>Ще ніхто не отримував балів.</EmptyState>
          ) : (
            <div className="admin-rides-scroll">
              <table className="admin-rides-table" aria-label="Люди з балами">
                <thead>
                  <tr>
                    <th>Номер</th>
                    <th>Імʼя</th>
                    <th>Поїздок</th>
                    <th>Балів</th>
                    <th>Поповнено</th>
                    <th>Чекає</th>
                    <th>Баланс</th>
                    <th aria-label="Дії" />
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((p) => (
                    <tr key={p.personId}>
                      <td className="admin-rides-num">
                        {p.phone ? showPhone(p.phone) : `людина ${p.personId}`}
                        {p.blocked ? (
                          <>
                            {' '}
                            <StatusPill tone="error">відключено</StatusPill>
                          </>
                        ) : null}
                      </td>
                      <td className="admin-rides-wrap">{p.name ?? '—'}</td>
                      <td className="admin-rides-num">
                        {p.credited} з {p.rides}
                      </td>
                      <td className="admin-rides-num">{p.earned}</td>
                      <td className="admin-rides-num">{p.paid}</td>
                      <td className="admin-rides-num">{p.due}</td>
                      <td className="admin-rides-num">
                        <b>{p.balance}</b>
                      </td>
                      <td>
                        <div className="admin-rides-actions">
                          {p.phone && settings.view ? (
                            <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => toggleBlock(p.phone as string, !p.blocked)}>
                              {p.blocked ? 'Повернути' : 'Відключити'}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4 className="admin-rides-subtitle">Останні нарахування</h4>
          {data.recent.length === 0 ? (
            <EmptyState>Нарахувань ще немає.</EmptyState>
          ) : (
            <div className="admin-rides-scroll">
              <table className="admin-rides-table" aria-label="Останні нарахування">
                <thead>
                  <tr>
                    <th>Коли</th>
                    <th>Номер</th>
                    <th>Зупинок</th>
                    <th>Балів</th>
                    <th>Стан</th>
                    <th aria-label="Дії" />
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((r) => {
                    const st = rewardStatusText(r.status);
                    return (
                      <tr key={r.rideId}>
                        <td className="admin-rides-num">{kyivStamp(r.createdAt)}</td>
                        <td className="admin-rides-num">{r.phone ? showPhone(r.phone) : `людина ${r.personId}`}</td>
                        <td className="admin-rides-num">{r.stops}</td>
                        <td className="admin-rides-num">{r.points}</td>
                        <td className="admin-rides-wrap">
                          <StatusPill tone={st.tone}>{st.label}</StatusPill>
                          {r.voidReason ? <span className="admin-rides-dim"> · {r.voidReason}</span> : null}
                        </td>
                        <td>
                          <div className="admin-rides-actions">
                            <button type="button" className="admin-rides-btn" onClick={() => onOpenRide(r.rideId)} aria-label={`Показати трек поїздки ${r.rideId}`}>
                              Трек
                            </button>
                            {r.status === 'credited' ? (
                              <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => reward(r.rideId, 'void')}>
                                Анулювати
                              </button>
                            ) : r.status === 'void' ? (
                              <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => reward(r.rideId, 'restore')}>
                                Повернути бали
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
};
