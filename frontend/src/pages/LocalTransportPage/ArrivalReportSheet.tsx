import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaTrackEvent } from '@/analytics/metaPixel';
import { newOutboxId, sendOrQueue } from '@/pwa/outbox';
import type { ArrivalReportBody, ArrivalReportKind } from '@/types';
import {
  ARRIVED_WINDOW_MIN,
  arrivalClientId,
  arrivalReportWindow,
  delayLabel,
  minsToHhmm,
  queuedArrivalText,
  type ArrivalTarget,
} from './arrivalReport';
import { getKyivDateString, getKyivMinutesNow } from './kyivTime';
import { routeNo } from '@/utils/routeNames';
import { liveHint, requestLiveRefresh } from './live/transportLive';
import './ArrivalReportSheet.css';

const MINUTES_AGO = [2, 5, 10] as const;

const WAITED = [10, 20, 30, 45] as const;

type Props = {
  target: ArrivalTarget | null;
  /** Обрана на сторінці дата — сьогодні (за Києвом) */
  isToday: boolean;
  onClose: () => void;
  /**
   * «Маячок»: цей браузер може поїхати цим рейсом просто зараз (сервер дозволив, рейс у вікні «Я їду цим») — аркуш
   * починається з «Я їду цим». Натискання закриває аркуш і відкриває екран поїздки (ride/RideScreen.tsx).
   */
  onRide?: (() => void) | null;
};

type Phase =
  | { step: 'choose' }
  | { step: 'missed' }
  | { step: 'sending' }
  | { step: 'done'; text: string; live?: string }
  /** Без мережі (або сервер не відповів): запис чекає в outbox і піде сам */
  | { step: 'queued'; text: string }
  | { step: 'error'; text: string };

/**
 * Нижня панель дій із рейсом — після кнопки «⋯» на картці табло або довгого натискання на час рейсу:
 * «Я їду цим» (Маячок, лише коли можна), «Автобус тут» (зараз або N хв тому) чи «Автобуса не було» (скільки чекали). Звіт іде в POST /transport/arrival-reports —
 * поки лише статистика для точніших графіків. Без мережі або коли сервер не відповів — у чергу outbox
 * (src/pwa/outbox.ts) із моментом натискання `occurredAt` і `clientEventId`, щоб повтор не став другим
 * рядком (Docs/transport-offline-writes-2026-10.md).
 */
export const ArrivalReportSheet: React.FC<Props> = ({ target, isToday, onClose, onRide = null }) => {
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [nowMins, setNowMins] = useState(() => getKyivMinutesNow());
  const dialogRef = useRef<HTMLDivElement>(null);
  /**
   * Палець уже торкнувся відкритої панелі. Після довгого натискання Chrome на Android шле ще й
   * «клік» у те саме місце, коли палець піднімають, — а там уже фон або кнопка панелі. Такий клік
   * (без власного pointerdown) не закриває панель і не надсилає звіт. Клавіатура (detail = 0) — як є.
   */
  const armed = useRef(false);

  useEffect(() => {
    if (!target) return;
    armed.current = false;
    setPhase({ step: 'choose' });
    setNowMins(getKyivMinutesNow());
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const win = arrivalReportWindow(target.scheduledTime, nowMins, isToday);

  const send = async (kind: ArrivalReportKind, extra: { minutesAgo?: number; waitedMin?: number }) => {
    setPhase({ step: 'sending' });
    const clientId = arrivalClientId();
    const body: ArrivalReportBody = {
      kind,
      routeId: target.routeId,
      tripId: target.tripId,
      direction: target.direction,
      stopId: target.stopId,
      scheduledTime: target.scheduledTime,
      source: target.source,
      ...extra,
      ...(clientId ? { clientId } : {}),
      occurredAt: new Date().toISOString(),
      clientEventId: newOutboxId(),
    };
    const key = `arrival:${target.tripId}:${target.stopId}:${getKyivDateString()}:${kind}`;
    try {
      const sent = await sendOrQueue('arrival-report', body, key);
      gaTrackEvent('transport_arrival_report', { route_id: target.routeId, kind, source: target.source });
      metaTrackEvent('ArrivalReport', { kind, route: target.routeId, stop: target.stopId }, true);
      if (sent.queued) {
        setPhase({ step: 'queued', text: queuedArrivalText(kind, target.scheduledTime, getKyivMinutesNow(), extra.minutesAgo ?? 0) });
        return;
      }
      const res = sent.result;
      const text =
        kind === 'arrived' && res.actualTime
          ? `Записали: автобус приїхав о ${res.actualTime}${res.delayMin !== null ? ` — ${delayLabel(res.delayMin)}` : ''}.`
          : 'Записали, що автобуса не було.';
      if (res.live === 'shown') requestLiveRefresh();
      setPhase({ step: 'done', text, live: liveHint(kind, res.live, res.delayMin) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      const unavailable = (e as { outbox?: string } | null)?.outbox === 'unavailable';
      setPhase({
        step: 'error',
        text: /too far|too old/i.test(msg)
          ? 'Цей рейс уже далеко від поточного часу — оберіть найближчий.'
          : unavailable
            ? 'Немає мережі, а зберегти запис у браузері не вдалося. Спробуйте, коли зʼявиться зв’язок.'
            : 'Не вдалося надіслати. Перевірте зʼєднання і спробуйте ще раз.',
      });
    }
  };

  const nowClock = minsToHhmm(nowMins);

  return createPortal(
    <div
      className="lt-arrival-backdrop"
      onPointerDownCapture={() => {
        armed.current = true;
      }}
      onClickCapture={(e) => {
        if (armed.current || e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="lt-arrival-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-arrival-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="lt-arrival-close" onClick={onClose} aria-label="Закрити">
          ×
        </button>
        <h2 id="lt-arrival-title" className="lt-arrival-title">
          №{routeNo(target.routeId)} · {target.scheduledTime} за розкладом
        </h2>
        <p className="lt-arrival-sub">
          Зупинка «{target.stopName}»
          {target.destination ? <> · → {target.destination}</> : null}
        </p>

        {onRide && phase.step === 'choose' ? (
          <div className="lt-arrival-block lt-arrival-ride">
            <button type="button" className="lt-arrival-btn lt-arrival-btn--ride" onClick={onRide}>
              <span className="lt-arrival-ride__dot" aria-hidden />
              Я їду цим — увімкнути Маячок
            </button>
            <p className="lt-arrival-hint">Ваш телефон підкаже іншим пасажирам, де автобус, а вам — бали.</p>
          </div>
        ) : null}
        {phase.step === 'done' || phase.step === 'queued' ? (
          <div className="lt-arrival-done" role="status">
            <p>
              <strong>Дякуємо!</strong> {phase.text}
            </p>
            {phase.step === 'queued' ? (
              <p className="lt-arrival-hint">Зараз мережі немає — надішлемо, щойно вона зʼявиться.</p>
            ) : null}
            <p className="lt-arrival-hint">{phase.step === 'done' && phase.live ? phase.live : 'Із таких позначок ми складемо точніший розклад.'}</p>
            <button type="button" className="lt-arrival-btn lt-arrival-btn--primary" onClick={onClose}>
              Готово
            </button>
          </div>
        ) : !isToday ? (
          <p className="lt-arrival-note">Позначити прибуття можна лише для сьогоднішніх рейсів — оберіть «Зараз».</p>
        ) : !win.canArrive && !win.canMiss ? (
          <p className="lt-arrival-note">
            Зараз {nowClock} — цей рейс надто далеко від поточного часу. Позначте рейс у межах{' '}
            {ARRIVED_WINDOW_MIN / 60} год від зараз.
          </p>
        ) : phase.step === 'missed' ? (
          <div className="lt-arrival-block">
            <p className="lt-arrival-q">Скільки ви чекали на зупинці?</p>
            <div className="lt-arrival-chips">
              {WAITED.map((m) => (
                <button key={m} type="button" className="lt-arrival-chip" onClick={() => void send('missed', { waitedMin: m })}>
                  {m === 45 ? '45+ хв' : `${m} хв`}
                </button>
              ))}
            </div>
            <button type="button" className="lt-arrival-link" onClick={() => void send('missed', {})}>
              Не памʼятаю — просто записати
            </button>
            <button type="button" className="lt-arrival-link" onClick={() => setPhase({ step: 'choose' })}>
              ← Назад
            </button>
          </div>
        ) : (
          <div className="lt-arrival-block">
            <p className="lt-arrival-hint">Позначте, коли автобус справді приїхав, — так ми уточнимо розклад.</p>
            {win.canArrive ? (
              <>
                <button
                  type="button"
                  className="lt-arrival-btn lt-arrival-btn--primary"
                  disabled={phase.step === 'sending'}
                  onClick={() => void send('arrived', { minutesAgo: 0 })}
                >
                  Автобус тут — зараз {nowClock}
                </button>
                <div className="lt-arrival-chips" aria-label="Автобус приїхав раніше">
                  <span className="lt-arrival-chips__label">Був раніше:</span>
                  {MINUTES_AGO.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="lt-arrival-chip"
                      disabled={phase.step === 'sending'}
                      onClick={() => void send('arrived', { minutesAgo: m })}
                    >
                      {m} хв тому
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {win.canMiss ? (
              <button
                type="button"
                className="lt-arrival-btn"
                disabled={phase.step === 'sending'}
                onClick={() => setPhase({ step: 'missed' })}
              >
                Чекав(-ла), автобуса не було
              </button>
            ) : null}
            {phase.step === 'error' ? (
              <p className="lt-arrival-error" role="alert">
                {phase.text}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
