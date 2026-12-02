import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/api/client';
import type { BookingMessageTemplate, BookingMessageTemplatesView } from '@/types';
import { previewBookingMessage, unknownPlaceholders } from './bookingMessageText';
import './kit/kit.css';

type Draft = { id?: string; title: string; text: string };

const MAX = 6;
const TITLE_MAX = 24;
const TEXT_MAX = 600;
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';

const toDrafts = (list: BookingMessageTemplate[]): Draft[] => list.map((t) => ({ id: t.id, title: t.title, text: t.text }));

/**
 * Шаблони кнопки «✉️ Написати клієнту» під повідомленням «🎫 Нове бронювання» в адмін-чаті бота
 * (`backend/src/booking-client-message.ts`). Бот читає їх при кожному натисканні — без деплою.
 */
export const BookingMessagesPanel: React.FC = () => {
  const [view, setView] = useState<BookingMessageTemplatesView | null>(null);
  const [rows, setRows] = useState<Draft[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const fill = (v: BookingMessageTemplatesView) => {
    setView(v);
    setRows(toDrafts(v.templates));
  };

  const load = useCallback(() => {
    apiClient
      .getBookingMessageTemplates()
      .then((v) => {
        fill(v);
        setError('');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Не вдалося завантажити шаблони'));
  }, []);
  useEffect(() => load(), [load]);

  const save = async (reset: boolean) => {
    if (reset && !window.confirm('Повернути типові шаблони з коду?')) return;
    setBusy(true);
    setNote('');
    setError('');
    try {
      const v = await apiClient.setBookingMessageTemplates(reset ? null : rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), title: r.title, text: r.text })));
      fill(v);
      setNote(reset ? 'Знову типові шаблони з коду.' : 'Збережено. Бот бере нові шаблони з наступного натискання.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося зберегти');
    } finally {
      setBusy(false);
    }
  };

  const known = view?.placeholders ?? {};
  const rowError = (r: Draft): string | null => {
    if (!r.title.trim()) return 'потрібна назва кнопки';
    if (r.title.trim().length > TITLE_MAX) return `назва до ${TITLE_MAX} знаків`;
    if (!r.text.trim()) return 'потрібен текст';
    if (r.text.trim().length > TEXT_MAX) return `текст до ${TEXT_MAX} знаків`;
    const bad = unknownPlaceholders(r.text, known);
    return bad.length ? `невідома підстановка ${bad.map((k) => `{${k}}`).join(' ')}` : null;
  };
  const valid = view != null && rows.length > 0 && rows.length <= MAX && rows.every((r) => !rowError(r));
  const dirty = view != null && JSON.stringify(rows) !== JSON.stringify(toDrafts(view.templates));
  const set = (i: number, patch: Partial<Draft>) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  return (
    <section className="admin-kit-settings booking-messages" aria-labelledby="booking-messages-title">
      <h3 id="booking-messages-title">3. Повідомлення клієнту з бота</h3>
      <div className="booking-messages-intro">
        <p>
          Під кожним «🎫 Нове бронювання» в адмін-чаті бота є кнопка «✉️ Написати клієнту»: обираєте шаблон, бот показує готовий текст,
          «Надіслати» — і клієнт отримує його в боті, а якщо його там немає — з особистого Telegram-акаунта, потім SMS (платно, лише коли
          увімкнено головний вимикач SMS). Можна й свій текст. Шаблони діють з наступного натискання, без деплою.
        </p>
        <p className="booking-messages-placeholders">
          Підстановки:{' '}
          {Object.entries(known).map(([k, what]) => (
            <span key={k} title={what}>
              <code>{`{${k}}`}</code>{' '}
            </span>
          ))}
        </p>
        {view ? <p className="admin-kit-setting-source">{view.changed ? `змінено в адмінці${view.updatedAt ? ` ${when(view.updatedAt)}` : ''}` : 'типові з коду'}</p> : null}
        {error ? (
          <p className="admin-kit-setting-source is-error" role="alert">
            {error}
          </p>
        ) : null}
        {note ? (
          <p className="admin-kit-setting-source" role="status">
            {note}
          </p>
        ) : null}
      </div>

      {rows.map((r, i) => {
        const err = rowError(r);
        return (
          <div key={i} className="booking-message">
            <div className="booking-message-edit">
              <input
                aria-label={`Назва кнопки ${i + 1}`}
                value={r.title}
                maxLength={TITLE_MAX + 10}
                placeholder="Назва кнопки, напр. Не додзвонились"
                onChange={(e) => set(i, { title: e.target.value })}
                aria-invalid={!r.title.trim() || r.title.trim().length > TITLE_MAX}
              />
              <textarea
                aria-label={`Текст шаблону ${i + 1}`}
                value={r.text}
                rows={4}
                placeholder="{клієнт}, добрий день! …"
                onChange={(e) => set(i, { text: e.target.value })}
                aria-invalid={Boolean(err) && err !== 'потрібна назва кнопки'}
              />
              <div className="booking-message-foot">
                <span className={err ? 'is-error' : undefined}>{err ?? `${r.text.trim().length} / ${TEXT_MAX}`}</span>
                <button type="button" className="admin-kit-linkbtn" aria-label={`Прибрати шаблон ${i + 1}`} disabled={rows.length <= 1} onClick={() => setRows((list) => list.filter((_, k) => k !== i))}>
                  прибрати
                </button>
              </div>
            </div>
            <div className="booking-message-preview" aria-label={`Так побачить клієнт: шаблон ${i + 1}`}>
              <span className="booking-message-preview-label">Так побачить клієнт</span>
              <p>{previewBookingMessage(r.text) || '—'}</p>
            </div>
          </div>
        );
      })}

      <div className="admin-kit-setting-form booking-messages-actions">
        <button type="button" className="admin-kit-linkbtn" disabled={rows.length >= MAX} onClick={() => setRows((list) => [...list, { title: '', text: '' }])}>
          + додати шаблон
        </button>
        <button type="button" className="admin-kit-btn" disabled={busy || !valid || !dirty} onClick={() => void save(false)}>
          Зберегти шаблони
        </button>
        {view?.changed ? (
          <button type="button" className="admin-kit-linkbtn" disabled={busy} onClick={() => void save(true)}>
            Скинути до типових з коду
          </button>
        ) : null}
      </div>
    </section>
  );
};
