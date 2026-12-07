import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { apiClient } from '@/api/client';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { cityField } from '@/site/transportCity';
import { keepScreenAwake } from '@/utils/screenAwake';
import { routeNo } from '@/utils/routeNames';
import type { RideView } from '@/types';
import { routeColorStyle } from '../routeColors';
import { createRideStore, newClientRideId, type RideSession, type RideTarget } from './rideSession';
import { createRideTracker, type GeoLike, type RideEvent, type RideState, type RideTracker } from './rideTracker';
import { endNote, endTitle, failureText, gpsText, lineWindow, progressText, stopsCount, type LineStop } from './rideText';
import './RideScreen.css';

export interface RideScreenProps {
  city: string;
  /** анонімний id браузера (той самий, що в сканах наклейок) */
  clientId: string;
  /** що обрали на табло; для поновленої поїздки — те, що лежить у `resume` */
  target: RideTarget;
  /** поїздка зі сховища: екран відкривається одразу на ній, без згоди (її вже дали) */
  resume?: RideSession | null;
  stopName: (stopId: string) => string;
  /** пасажирські зупинки лінії, якою їде поїздка, у порядку руху */
  lineStops: (routeId: string, line: NonNullable<RideView['line']>) => LineStop[];
  onClose: () => void;
}

const NO_STATE: RideState | null = null;
const noSubscribe = () => () => {};

/** GA4: лише дія, маршрут і підсумок — жодних координат, зупинок чи часу (Docs/transport-analytics.md) */
function trackRide(e: RideEvent): void {
  if (e.action === 'start') gaTrackEvent('transport_ride', { action: 'start', route_id: e.routeId, picked: e.picked });
  else if (e.action === 'end') gaTrackEvent('transport_ride', { action: 'end', route_id: e.routeId, reason: e.reason, stops: e.stops });
  else gaTrackEvent('transport_ride', { action: 'fail', route_id: e.routeId, reason: e.reason });
}

function browserGeo(): GeoLike | null {
  return typeof navigator !== 'undefined' && navigator.geolocation ? (navigator.geolocation as unknown as GeoLike) : null;
}

/** Трекер на час життя екрана: щосекундний крок, негайна відправка, коли сторінка повернулась чи зʼявилась мережа */
function useRideTracker(session: RideSession | null): { tracker: RideTracker | null; state: RideState | null } {
  const [tracker, setTracker] = useState<RideTracker | null>(null);
  useEffect(() => {
    if (!session) return undefined;
    const t = createRideTracker(
      { api: { start: (b) => apiClient.startRide(b), points: (b) => apiClient.sendRidePoints(b), end: (b) => apiClient.endRide(b) }, geo: browserGeo(), store: createRideStore(), now: () => Date.now(), cityField, onEvent: trackRide },
      session,
    );
    setTracker(t);
    t.begin();
    void t.tick();
    const timer = window.setInterval(() => void t.tick(), 1000);
    const kick = () => {
      if (document.visibilityState === 'visible') void t.kick();
    };
    document.addEventListener('visibilitychange', kick);
    window.addEventListener('online', kick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', kick);
      window.removeEventListener('online', kick);
      t.detach();
    };
  }, [session]);
  const state = useSyncExternalStore(tracker ? tracker.subscribe : noSubscribe, () => (tracker ? tracker.getState() : NO_STATE));
  return { tracker, state };
}

/**
 * Екран поїздки «Маячок» (Docs/transport-rides-roadmap.md, фаза 2б): на весь екран поверх табло.
 * Кроки: згода (що збираємо й навіщо) → поїздка («чекаємо автобус» / «їдемо»: наступна зупинка, шматок лінії,
 * зараховані зупинки, стан GPS) → підсумок. Кінець вирішує сервер; «Завершити поїздку» — прохання до нього.
 * Поки поїздка триває, екран не гасне (Wake Lock), а перезавантаження сторінки повертає сюди (rideSession.ts).
 * Зараз це тестовий режим: бали не нараховуються (фаза 4).
 */
export default function RideScreen({ city, clientId, target, resume = null, stopName, lineStops, onClose }: RideScreenProps) {
  const [session, setSession] = useState<RideSession | null>(resume);
  const { tracker, state } = useRideTracker(session);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [awake, setAwake] = useState(false);
  const route = session ?? target;
  const step: 'consent' | 'starting' | 'active' | 'ended' | 'failed' = !session ? 'consent' : (state?.step ?? 'starting');
  const riding = step === 'starting' || step === 'active';

  // табло під екраном недоступне для фокусу й читача екрана; після закриття фокус повертається туди, де був
  useEffect(() => {
    const active = document.activeElement;
    const before = active instanceof HTMLElement && active !== document.body ? active : null;
    const root = document.getElementById('root');
    if (root) {
      root.inert = true;
      root.setAttribute('aria-hidden', 'true');
    }
    return () => {
      if (root) {
        root.inert = false;
        root.removeAttribute('aria-hidden');
      }
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  // кожен крок — новий заголовок: читач екрана оголошує його
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (!riding) return undefined;
    return keepScreenAwake(setAwake);
  }, [riding]);

  const start = () => {
    setSession({ ...target, clientRideId: newClientRideId(), clientId, city, startedAt: Date.now() });
  };

  const close = useCallback(() => {
    // невдалий старт без мережі лишає поїздку у сховищі для «спробувати ще раз»; закрили екран — вона не потрібна
    if (step === 'failed') createRideStore().clear();
    onClose();
  }, [step, onClose]);

  const latest = useRef({ step, close });
  latest.current = { step, close };
  useEffect(() => {
    // Esc закриває лише згоду й підсумок: поїздку, що триває, випадковою клавішею не обірвати
    const onKey = (e: KeyboardEvent) => {
      const s = latest.current.step;
      if (e.key === 'Escape' && (s === 'consent' || s === 'ended' || s === 'failed')) latest.current.close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const view = state?.view ?? null;
  const line = useMemo(() => (view?.line ? lineStops(view.routeId, view.line) : []), [view?.routeId, view?.line, lineStops]);
  const windowStops = useMemo(() => lineWindow(line, view?.lastStopId ?? view?.board?.stopId ?? null, view?.nextStopId ?? null), [line, view]);

  const badge = (
    <span className="ride__route" style={routeColorStyle(route.routeId)}>
      №{routeNo(route.routeId)}
    </span>
  );
  const head = (text: string) => (
    <h2 id={titleId} ref={title} tabIndex={-1} className="ride__title">
      {text}
    </h2>
  );

  let body: JSX.Element;
  if (step === 'consent') {
    body = (
      <>
        <p className="ride__eyebrow">{badge} {route.destination ? <span>→ {route.destination}</span> : null}</p>
        {head('Поїздка з Маячком')}
        <p className="ride__lead">Ваш телефон підкаже іншим пасажирам, де зараз автобус.</p>
        <ul className="ride__facts">
          <li><b>Що збираємо.</b> Місце телефона (GPS) від «Почати» до кінця поїздки. Нічого більше.</li>
          <li><b>Навіщо.</b> Щоб уточнювати час автобуса на наступних зупинках і перевіряти розклад.</li>
          <li><b>Як їхати.</b> Тримайте цю сторінку відкритою, а екран — увімкненим: інакше браузер не передає місце.</li>
          <li><b>Коли кінець.</b> Запис зупиняється сам, коли ви вийшли, або кнопкою «Завершити поїздку».</li>
        </ul>
        <p className="ride__note">Тестовий режим: бали за поїздки поки не нараховуються.</p>
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" onClick={start}>Почати</button>
          <button type="button" className="ride__btn" onClick={close}>Не зараз</button>
        </div>
      </>
    );
  } else if (step === 'failed') {
    body = (
      <>
        <p className="ride__eyebrow">{badge}</p>
        {head('Поїздка не почалась')}
        <p className="ride__lead" role="alert">{failureText(state?.failure ?? null)}</p>
        <div className="ride__actions">
          {state?.failure === 'network' ? (
            <button type="button" className="ride__btn ride__btn--primary" onClick={() => void tracker?.retryStart()}>Спробувати ще раз</button>
          ) : null}
          <button type="button" className="ride__btn" onClick={close}>Закрити</button>
        </div>
      </>
    );
  } else if (step === 'ended') {
    const from = view?.board?.stopId ? stopName(view.board.stopId) : null;
    const to = view?.lastStopId ? stopName(view.lastStopId) : null;
    const note = state ? endNote(state) : null;
    body = (
      <>
        <p className="ride__eyebrow">{badge}</p>
        {head(state ? endTitle(state) : 'Поїздку завершено')}
        {note ? <p className="ride__lead">{note}</p> : null}
        {view && !state?.cancelled ? (
          <dl className="ride__summary">
            <div><dt>Проїхали</dt><dd>{stopsCount(view.stopsCounted)}</dd></div>
            {from && to && from !== to ? <div><dt>Шлях</dt><dd>{from} → {to}</dd></div> : null}
          </dl>
        ) : null}
        {view && view.stopsCounted > 0 ? <p className="ride__note">Дякуємо! Тестовий режим: бали поки не нараховуються.</p> : null}
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" onClick={close}>До розкладу</button>
        </div>
      </>
    );
  } else {
    const waiting = !view || view.phase === 'waiting';
    const gps = gpsText(state?.gps ?? 'asking');
    const next = view?.nextStopId ? stopName(view.nextStopId) : null;
    body = (
      <>
        <p className="ride__eyebrow">{badge} {route.destination ? <span>→ {route.destination}</span> : null}</p>
        {head(state?.ending ? 'Завершуємо поїздку…' : step === 'starting' ? 'Починаємо…' : waiting ? 'Чекаємо автобус' : 'Їдемо')}
        {state?.ending ? null : waiting ? (
          <p className="ride__lead">
            {route.stopId ? <>Ви на зупинці «{stopName(route.stopId)}». </> : null}
            Щойно автобус рушить, ми це побачимо. Телефон сховати можна — екран лишіть увімкненим.
          </p>
        ) : next ? (
          <p className="ride__next">
            <span className="ride__next-label">Наступна зупинка</span>
            <span className="ride__next-name">{next}</span>
          </p>
        ) : (
          <p className="ride__lead">Їдемо до кінцевої.</p>
        )}
        {!waiting && windowStops.length > 1 ? (
          <ol className="ride__line" aria-label="Зупинки попереду">
            {windowStops.map((s) => (
              <li key={s.id} className={`ride__stop ride__stop--${s.state}`}>
                <span className="ride__stop-dot" aria-hidden />
                <span className="ride__stop-name">{s.name}</span>
                {s.state === 'next' ? <span className="ride__stop-tag">наступна</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
        {view && !waiting ? (
          <div className="ride__progress">
            <div
              className="ride__bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={Math.max(view.minStops, 1)}
              aria-valuenow={Math.min(view.stopsCounted, Math.max(view.minStops, 1))}
              aria-label="Зараховані зупинки"
            >
              <span style={{ width: `${Math.min(100, (view.stopsCounted / Math.max(view.minStops, 1)) * 100)}%` }} />
            </div>
            <p className="ride__progress-text">{progressText(view)}</p>
          </div>
        ) : null}
        <ul className="ride__status" aria-live="polite">
          <li className={`ride__status-item ride__status-item--${gps.tone}`}>{gps.text}</li>
          {state?.offline ? <li className="ride__status-item ride__status-item--warn">Немає мережі — точки збережено, надішлемо, щойно зʼявиться</li> : null}
          {state && state.pending > 12 ? <li className="ride__status-item ride__status-item--warn">{state.pending} точок чекають на мережу</li> : null}
          {riding && !awake ? <li className="ride__status-item ride__status-item--warn">Не дайте екрану згаснути: браузер тоді перестає передавати місце</li> : null}
        </ul>
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--end" disabled={!!state?.ending} onClick={() => void tracker?.end()}>
            {step === 'starting' ? 'Скасувати' : state?.ending ? 'Завершуємо…' : 'Завершити поїздку'}
          </button>
        </div>
      </>
    );
  }

  return createPortal(
    <div className={`ride ride--${step}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="ride__card">{body}</div>
    </div>,
    document.body,
  );
}
