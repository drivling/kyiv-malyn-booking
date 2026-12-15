import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { apiClient } from '@/api/client';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { cityField } from '@/site/transportCity';
import { keepScreenAwake } from '@/utils/screenAwake';
import { coverRoot } from '@/utils/coverRoot';
import { routeNo } from '@/utils/routeNames';
import type { RideConfig, RideView } from '@/types';
import { routeColorStyle } from '../routeColors';
import { RIDE_SESSION_KEY, createRideStore, newClientRideId, type RideSession, type RideTarget } from './rideSession';
import { createRideTracker, type GeoLike, type RideEvent, type RideState, type RideTracker } from './rideTracker';
import { DEFAULT_RIDE_RULES, alightAskText, dailyUsedText, endNote, endTitle, failureText, gpsText, lineWindow, progressText, rewardLines, rulesText, summaryText, type LineStop } from './rideText';
import { RidePhoneStep } from './RidePhoneStep';
import type { RideGate } from './rideAccess';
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
  /** відповідь сервера про доступ: правила балів і баланс людини (null — ще не прийшла) */
  config?: RideConfig | null;
  /** що стоїть перед згодою: сервер чекає номера (`phone`) чи не пускає (`denied`); null — одразу згода */
  gate?: RideGate;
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
    // поїздку забрала інша вкладка чи завершила її — дізнаємось одразу, а не з наступним кроком
    const onStorage = (e: StorageEvent) => {
      if (e.key === RIDE_SESSION_KEY || e.key === null) void t.tick();
    };
    document.addEventListener('visibilitychange', kick);
    window.addEventListener('online', kick);
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', kick);
      window.removeEventListener('online', kick);
      window.removeEventListener('storage', onStorage);
      t.detach();
    };
  }, [session]);
  const state = useSyncExternalStore(tracker ? tracker.subscribe : noSubscribe, () => (tracker ? tracker.getState() : NO_STATE));
  return { tracker, state };
}

/** Скільки екранів зараз тримають запис-запобіжник в історії (StrictMode монтує ефект двічі) */
let backGuards = 0;
const guarded = () => !!(window.history.state as { rideGuard?: boolean } | null)?.rideGuard;

/**
 * «Назад» (жест Android, кнопка браузера) посеред поїздки не йде з табло: екран поїздки живе на ньому, і разом із
 * табло зник би GPS. Поки поїздка триває, в історії лежить зайвий запис тієї самої адреси; «Назад» забирає його —
 * кладемо знову й кажемо `onBack`. Адреса не змінюється, тож роутер нічого не перемальовує. Поїздка скінчилась —
 * запис прибираємо (якщо людина ще на ньому).
 */
function useBackGuard(active: boolean, onBack: () => void): void {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!active) return undefined;
    const guard = () => window.history.pushState({ ...(window.history.state ?? {}), rideGuard: true }, '');
    if (!guarded()) guard();
    backGuards += 1;
    const onPop = () => {
      if (guarded()) return;
      guard();
      back.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      backGuards -= 1;
      // перемонтування того самого екрана не повинно смикати історію: вирішуємо після нього
      window.setTimeout(() => {
        if (backGuards === 0 && guarded()) window.history.back();
      }, 0);
    };
  }, [active]);
}

/**
 * Тире не переноситься на початок рядка: слово перед ним і саме тире тримаються разом («вийшли —»). Текст і назва
 * заголовка для читача екрана не міняються — лише обгортка без переносу.
 */
function keepDash(text: string): ReactNode {
  const at = text.indexOf(' — ');
  if (at < 0) return text;
  const head = text.slice(0, at);
  const cut = head.lastIndexOf(' ') + 1;
  return (
    <>
      {head.slice(0, cut)}
      <span className="ride__nowrap">{head.slice(cut)} —</span>
      {keepDash(text.slice(at + 2))}
    </>
  );
}

/** Найбільше клітинок компостера на корінці: поріг зупинок більший — решту каже текст */
const PUNCH_SLOTS_MAX = 6;

/**
 * Корінець картки поїздки — талон із компостером: клітинка на кожну зупинку до порога «поїздку зараховано»,
 * зарахована зупинка пробиває дірку; поріг пройдено — штамп. Для читача екрана це шкала (`progressbar`) і рядок тексту.
 */
function RideStub({ view, ended = false }: { view: Pick<RideView, 'stopsCounted' | 'minStops'>; ended?: boolean }) {
  const max = Math.max(view.minStops, 1);
  const slots = view.minStops > 0 ? Math.min(view.minStops, PUNCH_SLOTS_MAX) : 0;
  const done = view.minStops > 0 && view.stopsCounted >= view.minStops;
  return (
    <div className="ride__stub">
      <div className="ride__punches" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(view.stopsCounted, max)} aria-label="Зараховані зупинки">
        {Array.from({ length: slots }, (_, i) => (
          <span key={i} className={`ride__punch${i < view.stopsCounted ? ' is-punched' : ''}`}>
            <i>{i + 1}</i>
          </span>
        ))}
      </div>
      <p className="ride__progress-text">{ended ? summaryText(view) : progressText(view)}</p>
      {done ? <span className="ride__stamp" aria-hidden>зараховано</span> : null}
    </div>
  );
}

/**
 * Екран поїздки «Маячок» (Docs/transport-rides-roadmap.md, фаза 2б): на весь екран поверх табло.
 * Кроки: номер, якщо його ще не лишали (RidePhoneStep.tsx) → згода (що збираємо й навіщо) → поїздка («чекаємо автобус» / «їдемо») → підсумок. Поїздка — одна картка
 * мовою «Доведе»: емалева табличка «Наступна зупинка», лінія маршруту з маячком (місце телефона між зупинками;
 * його колір — стан GPS) і корінець-талон із компостером (зараховані зупинки). Кінець вирішує сервер; «Завершити поїздку» — прохання до нього.
 * Поки поїздка триває, екран не гасне (Wake Lock), а перезавантаження сторінки повертає сюди (rideSession.ts).
 * Згода (фаза 4б): правила балів і «Мені вже є 14 років» — без галочки «Почати» не натиснути (рішення власника
 * 2026-12-08: від 14 років самостійно); сервер приймає старт лише з `age14` і поточною версією тексту згоди.
 * Підсумок — бали за поїздку й баланс (`ride.reward`, rideText.ts `rewardLines`).
 * «Схоже, ви вийшли» (`view.alighting`): сервер бачить вихід, але ще тримає поїздку — замість зупинок попереду питання
 * «Так, завершити поїздку» / «Ні, я ще їду»; без відповіді сервер завершить її сам після строку.
 */
export default function RideScreen({ city, clientId, target, resume = null, stopName, lineStops, config = null, gate = null, onClose }: RideScreenProps) {
  const [session, setSession] = useState<RideSession | null>(resume);
  const { tracker, state } = useRideTracker(session);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [awake, setAwake] = useState(false);
  const route = session ?? target;
  const step: 'phone' | 'denied' | 'consent' | RideState['step'] = !session ? (gate ?? 'consent') : (state?.step ?? 'starting');
  const riding = step === 'starting' || step === 'active';
  const [backTried, setBackTried] = useState(false);
  const [age14, setAge14] = useState(false);
  const ageId = useId();

  // табло під екраном недоступне для фокусу й читача екрана; після закриття фокус повертається туди, де був
  useEffect(() => {
    const active = document.activeElement;
    const before = active instanceof HTMLElement && active !== document.body ? active : null;
    const uncover = coverRoot();
    return () => {
      uncover();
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

  useBackGuard(riding, () => setBackTried(true));

  const start = () => {
    if (!age14) return;
    setSession({ ...target, clientRideId: newClientRideId(), clientId, city, startedAt: Date.now() });
  };

  // поїздка, якої сервер не прийняв, у сховище не потрапляє (rideTracker.ts), тож закриття нічого там не чистить:
  // там може лежати поїздка, яку веде інша вкладка
  const close = useCallback(() => onClose(), [onClose]);

  const latest = useRef({ step, close });
  latest.current = { step, close };
  useEffect(() => {
    // Esc закриває лише номер, згоду й підсумок: поїздку, що триває, випадковою клавішею не обірвати
    const onKey = (e: KeyboardEvent) => {
      const s = latest.current.step;
      if (e.key === 'Escape' && (s === 'phone' || s === 'denied' || s === 'consent' || s === 'ended' || s === 'failed' || s === 'moved')) latest.current.close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const view = state?.view ?? null;
  const line = useMemo(() => (view?.line ? lineStops(view.routeId, view.line) : []), [view?.routeId, view?.line, lineStops]);
  const windowStops = useMemo(() => lineWindow(line, view?.lastStopId ?? view?.board?.stopId ?? null, view?.nextStopId ?? null), [line, view]);

  const colors = routeColorStyle(route.routeId);
  /** Шапка кроку: табличка маршруту, як за склом автобуса, заголовок і напрямок */
  const top = (text: string, withDestination = true) => (
    <header className="ride__top">
      <span className="ride__sign" style={colors}>
        <small>маршрут</small>
        <b>№{routeNo(route.routeId)}</b>
      </span>
      <div className="ride__heading">
        <h2 id={titleId} ref={title} tabIndex={-1} className="ride__title">
          {keepDash(text)}
        </h2>
        {withDestination && route.destination ? <p className="ride__dest">→ {route.destination}</p> : null}
      </div>
    </header>
  );
  /** Емалева табличка — головний рядок картки поїздки */
  const plate = (label: string, name: string, key?: string) => (
    <p className="ride__plate">
      <span className="ride__plate-label">{label}</span>
      <span className="ride__plate-name" key={key ?? name}>{name}</span>
    </p>
  );

  let body: JSX.Element;
  if (step === 'phone') {
    body = <RidePhoneStep top={top('Поїздка з Маячком')} city={city} routeId={route.routeId} stopId={route.stopId} config={config} onClose={close} />;
  } else if (step === 'denied') {
    body = (
      <>
        {top('Поїздка не почалась', false)}
        <p className="ride__alert" role="alert">{failureText('access')}</p>
        <div className="ride__actions">
          <button type="button" className="ride__btn" onClick={close}>Закрити</button>
        </div>
      </>
    );
  } else if (step === 'consent') {
    const rules = config?.reward ?? DEFAULT_RIDE_RULES;
    const used = config?.points ? dailyUsedText(config.points.todayCredited, rules.dailyLimit) : null;
    body = (
      <>
        {top('Поїздка з Маячком')}
        <p className="ride__lead">Ваш телефон підкаже іншим пасажирам, де зараз автобус.</p>
        <ul className="ride__facts">
          <li><b>Що збираємо.</b> Місце телефона (GPS) від «Почати» до кінця поїздки. Зберігаємо лише шлях автобусом — від посадки до виходу, без дороги до зупинки.</li>
          <li><b>Навіщо.</b> Щоб уточнювати час автобуса на наступних зупинках і перевіряти розклад.</li>
          <li><b>Бали.</b> {rulesText(rules)}</li>
          <li><b>Як їхати.</b> Тримайте цю сторінку відкритою, а екран — увімкненим: інакше браузер не передає місце.</li>
          <li><b>Коли кінець.</b> Запис зупиняється сам, коли ви вийшли, або кнопкою «Завершити поїздку».</li>
        </ul>
        {config && config.points === null ? (
          <p className="ride__note">Цей браузер не повʼязаний із номером телефону — бали за поїздку не нарахуємо.</p>
        ) : null}
        {used ? <p className="ride__note">{used}</p> : null}
        <label className="ride__age" htmlFor={ageId}>
          <input id={ageId} type="checkbox" checked={age14} onChange={(e) => setAge14(e.target.checked)} />
          <span>Мені вже є 14 років</span>
        </label>
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" disabled={!age14} onClick={start}>Почати</button>
          <button type="button" className="ride__btn" onClick={close}>Не зараз</button>
        </div>
      </>
    );
  } else if (step === 'failed') {
    body = (
      <>
        {top('Поїздка не почалась', false)}
        <p className="ride__alert" role="alert">{failureText(state?.failure ?? null)}</p>
        <div className="ride__actions">
          {state?.failure === 'network' ? (
            <button type="button" className="ride__btn ride__btn--primary" onClick={() => void tracker?.retryStart()}>Спробувати ще раз</button>
          ) : null}
          <button type="button" className="ride__btn" onClick={close}>Закрити</button>
        </div>
      </>
    );
  } else if (step === 'moved') {
    body = (
      <>
        {top('Поїздка в іншій вкладці', false)}
        <p className="ride__lead">Маячок веде одна вкладка — та, де табло відкрили останньою. Ця вже нічого не передає.</p>
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" onClick={close}>До розкладу</button>
        </div>
      </>
    );
  } else if (step === 'ended') {
    const from = view?.board?.stopId ? stopName(view.board.stopId) : null;
    const to = view?.lastStopId ? stopName(view.lastStopId) : null;
    const note = state ? endNote(state) : null;
    const points = view && !state?.cancelled ? rewardLines(view.reward, view) : null;
    body = (
      <>
        {top(state ? endTitle(state) : 'Поїздку завершено', false)}
        {note ? <p className="ride__lead">{note}</p> : null}
        {view && !state?.cancelled ? (
          <section className="ride__pass ride__pass--done" style={colors}>
            {plate('Ваша поїздка', from && to && from !== to ? `${from} → ${to}` : `Маршрут №${routeNo(route.routeId)}`)}
            <RideStub view={view} ended />
          </section>
        ) : null}
        {points ? (
          <div className="ride__points" role="status">
            {points.head ? <p className="ride__points-head">{points.head}</p> : null}
            <p className="ride__points-note">{points.note}</p>
          </div>
        ) : null}
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" onClick={close}>До розкладу</button>
        </div>
      </>
    );
  } else {
    const waiting = !view || view.phase === 'waiting';
    // питання про вихід, на який людина ще не відповіла «ні»; поки завершуємо — уже не питаємо
    const alighting = step === 'active' && !state?.ending && view?.alighting && view.alighting.at !== state?.deniedAlightAt ? view.alighting : null;
    const gps = gpsText(state?.gps ?? 'asking');
    const next = view?.nextStopId ? stopName(view.nextStopId) : null;
    const nextAt = windowStops.findIndex((s) => s.state === 'next');
    // маячок — між останньою пройденою зупинкою й наступною; пройденої у віконці немає — на самій наступній
    const beaconAt = nextAt > 0 ? nextAt - 1 : nextAt;
    const more = windowStops.length > 0 && line.length > 0 && windowStops[windowStops.length - 1].id !== line[line.length - 1].id;
    body = (
      <>
        {top(state?.ending ? 'Завершуємо поїздку…' : step === 'starting' ? 'Починаємо…' : alighting ? 'Схоже, ви вийшли' : waiting ? 'Чекаємо автобус' : 'Їдемо')}
        <section className={`ride__pass ride__pass--${gps.tone}${state?.ending ? ' ride__pass--ending' : ''}${alighting ? ' ride__pass--ask' : ''}`} style={colors}>
          {alighting
            ? plate('Ви вийшли на зупинці?', stopName(alighting.stopId), `ask-${alighting.at}`)
            : waiting
            ? route.stopId
              ? plate('Ваша зупинка', stopName(route.stopId))
              : plate('Маячок увімкнено', 'Шукаємо ваш автобус')
            : next
              ? plate('Наступна зупинка', next, view?.nextStopId ?? undefined)
              : plate('Далі', 'Їдемо до кінцевої')}
          {alighting ? (
            <p className="ride__ask" role="status">
              {alightAskText(alighting)}
            </p>
          ) : waiting ? (
            <>
              <div className="ride__radar" aria-hidden>
                <i />
                <i />
                <i />
                <b />
              </div>
              <p className="ride__wait">Щойно автобус рушить, ми це побачимо. Телефон сховати можна — екран лишіть увімкненим.</p>
            </>
          ) : windowStops.length > 1 ? (
            <ol className={`ride__line${more ? ' ride__line--more' : ''}`} aria-label="Зупинки попереду">
              {windowStops.map((s, i) => (
                <li key={s.id} className={`ride__stop ride__stop--${s.state}${i === beaconAt ? ' ride__stop--here' : ''}`} style={{ '--ride-i': i } as CSSProperties}>
                  <span className="ride__rail" aria-hidden>
                    <span className="ride__stop-dot" />
                    {i === beaconAt ? <span className={`ride__beacon ride__beacon--${s.state === 'passed' ? 'between' : 'at'}`} /> : null}
                  </span>
                  <span className="ride__stop-name">{s.name}</span>
                  {s.state === 'next' ? <span className="ride__stop-tag">наступна</span> : null}
                </li>
              ))}
            </ol>
          ) : null}
          {view ? <RideStub view={view} /> : null}
        </section>
        <ul className="ride__status" aria-live="polite">
          <li className={`ride__status-item ride__status-item--${gps.tone}`}>{gps.text}</li>
          {state?.offline ? <li className="ride__status-item ride__status-item--warn">Немає мережі — точки збережено, надішлемо, щойно зʼявиться</li> : null}
          {state && state.pending > 12 ? <li className="ride__status-item ride__status-item--warn">{state.pending} точок чекають на мережу</li> : null}
          {riding && !awake ? <li className="ride__status-item ride__status-item--warn">Не дайте екрану згаснути: браузер тоді перестає передавати місце</li> : null}
          {backTried ? <li className="ride__status-item ride__status-item--warn">Щоб вийти, спершу натисніть «Завершити поїздку»</li> : null}
        </ul>
        <div className="ride__actions">
          <button type="button" className="ride__btn ride__btn--primary" disabled={!!state?.ending} onClick={() => void tracker?.end()}>
            {step === 'starting' ? 'Скасувати' : state?.ending ? 'Завершуємо…' : alighting ? 'Так, завершити поїздку' : 'Завершити поїздку'}
          </button>
          {alighting ? (
            <button type="button" className="ride__btn" onClick={() => void tracker?.stillRiding()}>
              Ні, я ще їду
            </button>
          ) : null}
        </div>
      </>
    );
  }

  return createPortal(
    // номер → згода: новий екран починається згори, а не там, де людина догорнула форму
    <div key={step === 'phone' ? 'phone' : 'ride'} className={`ride ride--${step}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="ride__card">{body}</div>
    </div>,
    document.body,
  );
}
