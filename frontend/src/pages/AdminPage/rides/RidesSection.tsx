import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient } from '@/api/client';
import type { AdminRideDetail, AdminRideRow, RideRewardSetting, RideSettingsView, RideUnscheduledConfidence } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { ChipGroup, EmptyState, StatusPill } from '../kit';
import { alightHoldHint, alightHoldSaved, alightHoldValue, alightNote, durationText, kyivClock, kyivStamp, legBindingText, parseTesters, ridePart, ridePasses, rideStatus, rewardStatusText, ruleInt, showPhone } from './ridesText';
import { RidesAccuracyPanel } from './RidesAccuracyPanel';
import { RidesFindingsPanel } from './RidesFindingsPanel';
import { RidesLivePanel } from './RidesLivePanel';
import { RidesRewardsPanel, type RideSettingsHandle, type RideSettingsPatch } from './RidesRewardsPanel';
import { THRESHOLD_LABEL, verdict } from './shadowText';
import './RidesSection.css';

const RideTrackMap = lazy(() => import('./RideTrackMap'));

type StatusFilter = '' | 'active' | 'ended';
const FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: '', label: 'Усі' },
  { value: 'active', label: 'Тривають' },
  { value: 'ended', label: 'Завершені' },
];

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * Налаштування `transport.rides` одне на розділ: його читають і блок налаштувань, і «Бали й виплати». Записи йдуть
 * по черзі, і кожен будується з того, що сервер віддав останнім (`latest`), а не з того, що було на екрані в мить
 * натискання: два збереження поспіль із різних блоків не затирають одне одного.
 */
function useRideSettings(): RideSettingsHandle & { error: string } {
  const [view, setView] = useState<RideSettingsView | null>(null);
  const [error, setError] = useState('');
  const latest = useRef<RideSettingsView | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let alive = true;
    apiClient.getRideSettings().then(
      (v) => {
        if (!alive) return;
        latest.current = v;
        setView(v);
      },
      (e) => alive && setError(message(e, 'Не вдалося прочитати налаштування')),
    );
    return () => {
      alive = false;
    };
  }, []);
  const save = useCallback((patch: RideSettingsPatch) => {
    const run = async () => {
      const current = latest.current;
      if (!current) throw new Error('Налаштування ще не прочитано');
      const next = await apiClient.putRideSettings({ ...current.value, ...(typeof patch === 'function' ? patch(current) : patch) });
      latest.current = next;
      setView(next);
      return next;
    };
    const done = queue.current.then(run, run);
    queue.current = done.catch(() => undefined);
    return done;
  }, []);
  return { view, error, save };
}

/** Поля правил балів як рядки форми */
type RulesForm = Record<'s1' | 'p1' | 's2' | 'p2' | 'daily' | 'trip' | 'budget' | 'payoutPoints' | 'payoutUah', string>;

function rulesForm(r: RideRewardSetting): RulesForm {
  const [t1, t2] = r.tiers;
  return {
    s1: t1 ? String(t1.minStops) : '',
    p1: t1 ? String(t1.points) : '',
    s2: t2 ? String(t2.minStops) : '',
    p2: t2 ? String(t2.points) : '',
    daily: String(r.dailyLimit),
    trip: r.perTripLimit === null ? '' : String(r.perTripLimit),
    budget: r.monthlyBudget === null ? '' : String(r.monthlyBudget),
    payoutPoints: String(r.payoutPoints),
    payoutUah: String(r.payoutUah),
  };
}

const RULE_FIELDS: ReadonlyArray<{ key: keyof RulesForm; label: string; hint?: string }> = [
  { key: 's1', label: 'Від зупинок' },
  { key: 'p1', label: 'Балів' },
  { key: 's2', label: 'Від зупинок (2-й рівень)', hint: 'порожньо — без другого рівня' },
  { key: 'p2', label: 'Балів (2-й рівень)' },
  { key: 'daily', label: 'Поїздок на добу' },
  { key: 'trip', label: 'Поїздок на один рейс', hint: 'порожньо — без межі' },
  { key: 'budget', label: 'Балів на місяць (місто)', hint: 'порожньо — без межі' },
  { key: 'payoutPoints', label: 'Поріг виплати, балів' },
  { key: 'payoutUah', label: 'Поповнення, ₴' },
];

/**
 * Форма → `reward` налаштування; помилка — текст для людини. Форма править два перші рівні; рівні з третього (сервер
 * приймає до шести, `REWARD_TIERS_MAX`) — `extra` — зберігаються як були, після другого.
 */
function rulesValue(f: RulesForm, extra: ReadonlyArray<{ minStops: number; points: number }> = []): { reward: Record<string, unknown> } | { error: string } {
  const s1 = ruleInt(f.s1, 1, 100);
  const p1 = ruleInt(f.p1, 0, 100);
  const s2 = ruleInt(f.s2, 1, 100, true);
  const p2 = ruleInt(f.p2, 0, 100, true);
  // межі ті самі, що на сервері (backend rides/config.ts `REWARD_INTS`)
  const daily = ruleInt(f.daily, 0, 50);
  const trip = ruleInt(f.trip, 1, 100, true);
  const budget = ruleInt(f.budget, 0, 1_000_000, true);
  const payoutPoints = ruleInt(f.payoutPoints, 1, 10_000);
  const payoutUah = ruleInt(f.payoutUah, 1, 100_000);
  if (s1 == null || p1 == null || daily == null || payoutPoints == null || payoutUah == null || s2 === undefined || p2 === undefined || trip === undefined || budget === undefined) {
    return { error: 'Перевірте числа: усі поля — цілі, порожніми можуть бути лише другий рівень, межа рейсу й бюджет місяця' };
  }
  if ((s2 === null) !== (p2 === null)) return { error: 'Другий рівень — і зупинки, і бали, або обидва порожні' };
  const tiers = [{ minStops: s1, points: p1 }];
  if (s2 !== null && p2 !== null) {
    if (s2 <= s1 || p2 < p1) return { error: 'Другий рівень — більше зупинок і не менше балів, ніж перший' };
    tiers.push({ minStops: s2, points: p2 });
  }
  if (extra.length) {
    if (s2 === null) return { error: `Є ще ${extra.length} вищих рівнів — другий рівень порожнім лишити не можна` };
    for (const t of extra) {
      const prev = tiers[tiers.length - 1];
      if (t.minStops <= prev.minStops || t.points < prev.points) return { error: 'Вищі рівні мають іти після другого: більше зупинок і не менше балів' };
      tiers.push({ minStops: t.minStops, points: t.points });
    }
  }
  return { reward: { tiers, dailyLimit: daily, perTripLimit: trip, monthlyBudget: budget, payoutPoints, payoutUah } };
}

/**
 * Налаштування «Маячка» (`transport.rides`): вимикач, хто може їхати (лише тестові номери чи всі, хто лишив номер),
 * тестові й відключені номери, правила балів, строк питання «Схоже, ви вийшли» (`session.alightHoldSec`). Пишемо поверх
 * того, що вже записано (`value`), тож решта ключів — пороги розбору, міста, інші числа сесії — лишається як була.
 */
function RideSettingsBlock({ city, settings }: { city: string; settings: ReturnType<typeof useRideSettings> }) {
  const { view } = settings;
  const [testers, setTesters] = useState('');
  const [blockedText, setBlockedText] = useState('');
  const [rules, setRules] = useState<RulesForm | null>(null);
  /** строк «Схоже, ви вийшли», с — текстом поля; null — сервер без цього числа (поля немає) */
  const [hold, setHold] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  /** «Показати на табло» чекає звіт точності й підтвердження — другий клік за цей час нічого не робить */
  const checking = useRef(false);

  // нове значення з сервера переписує поля одразу, у тому самому рендері (похідний стан, без мигання порожніх полів) —
  // але лише ті поля, чиє значення на сервері справді змінилось: збереження іншого блоку не стирає те, що тут набрано
  const [seen, setSeen] = useState<RideSettingsView | null>(null);
  if (view && view !== seen) {
    const changed = (pick: (v: RideSettingsView) => unknown) => !seen || JSON.stringify(pick(seen)) !== JSON.stringify(pick(view));
    setSeen(view);
    if (changed((v) => v.config.testers)) setTesters(view.config.testers.map(showPhone).join('\n'));
    if (changed((v) => v.config.blocked ?? [])) setBlockedText((view.config.blocked ?? []).map(showPhone).join('\n'));
    // сервер без фази 4 правил не віддає — форми тоді немає
    if (changed((v) => v.config.reward ?? null)) setRules(view.config.reward ? rulesForm(view.config.reward) : null);
    if (changed((v) => v.config.session?.alightHoldSec ?? null)) {
      const sec = view.config.session?.alightHoldSec;
      setHold(typeof sec === 'number' ? String(sec) : null);
    }
  }
  const extraTiers = view?.config.reward?.tiers.slice(2) ?? [];

  const save = async (patch: RideSettingsPatch, done: string) => {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await settings.save(patch);
      setSaved(done);
    } catch (e) {
      setError(message(e, 'Не вдалося зберегти'));
    } finally {
      setBusy(false);
    }
  };

  const savePhones = (key: 'testers' | 'blocked', text: string, done: (n: number) => string) => {
    const { phones, bad } = parseTesters(text);
    if (bad.length) {
      setSaved('');
      setError(`Не схоже на номер: ${bad.join(', ')}`);
      return;
    }
    void save({ [key]: phones }, done(phones.length));
  };

  const saveRules = () => {
    if (!rules || !view) return;
    const r = rulesValue(rules, extraTiers);
    if ('error' in r) {
      setSaved('');
      setError(r.error);
      return;
    }
    // інші ключі `reward` (якщо колись зʼявляться) — з того, що сервер віддав останнім
    const stored = (v: RideSettingsView) => (v.value.reward && typeof v.value.reward === 'object' ? (v.value.reward as Record<string, unknown>) : {});
    void save((current) => ({ reward: { ...stored(current), ...r.reward } }), 'Правила балів збережено');
  };

  const saveHold = () => {
    if (hold === null) return;
    const r = alightHoldValue(hold);
    if ('error' in r) {
      setSaved('');
      setError(r.error);
      return;
    }
    // решта чисел сесії — з того, що сервер віддав останнім
    const stored = (v: RideSettingsView) => (v.value.session && typeof v.value.session === 'object' ? (v.value.session as Record<string, unknown>) : {});
    void save((current) => ({ session: { ...stored(current), alightHoldSec: r.sec } }), alightHoldSaved(r.sec));
  };

  /**
   * Фаза 5: час рейсів за GPS — людям. Доки звіт точності за 30 днів не каже «краще за розклад», вмикаємо лише після
   * підтвердження з його висновком (звіт не завантажився — так і кажемо).
   */
  const setPublicDelays = async (on: boolean) => {
    if (checking.current) return;
    if (on) {
      checking.current = true;
      setBusy(true);
      try {
        let said = 'звіт точності не завантажився';
        let better = false;
        try {
          const report = await apiClient.getRideAccuracy(city, 30);
          better = report.ride.better === true;
          said = `звіт точності за 30 днів: ${verdict(report.ride).label}`;
        } catch {
          /* скажемо, що звіту немає */
        }
        const ask = better
          ? `Показати людям на табло час рейсів за GPS пасажирів (${said})?`
          : `Показати людям на табло час рейсів за GPS пасажирів? Увага: ${said}.`;
        if (!window.confirm(ask)) {
          setBusy(false);
          return;
        }
      } finally {
        checking.current = false;
      }
    }
    void save({ publicDelays: on }, on ? 'Час за GPS — на табло' : 'Час за GPS прибрано з табло');
  };

  const setPublicUnscheduled = (on: boolean) => {
    if (on && !window.confirm('Показувати людям автобуси, яких немає в розкладі, окремими картками «поза графіком»?')) return;
    void save({ publicUnscheduled: on }, on ? 'Рейси поза графіком — на табло' : 'Рейси поза графіком прибрано з табло');
  };

  const setAccess = (access: 'testers' | 'phone') => {
    if (access === 'phone' && !window.confirm('Відкрити Маячок усім, хто лишив номер на сайті? Кнопку «Я їду цим» побачать не лише тестувальники.')) return;
    void save({ access }, access === 'phone' ? 'Доступ: усі, хто лишив номер' : 'Доступ: лише тестові номери');
  };

  if (!view) return settings.error ? <p className="admin-rides-error" role="alert">{settings.error}</p> : <p className="admin-rides-dim">Завантаження налаштувань…</p>;
  const { config } = view;
  const here = config.cities.includes(city);
  /** поїздки потрапляють на табло лише ввімкнені й у місті зі списку (`createRidersLive.forCity`) */
  const onBoard = config.enabled && here;
  const boardTone = (on: boolean | undefined) => (on ? (onBoard ? 'ok' : 'warn') : 'off');

  return (
    <section className="admin-rides-settings" aria-label="Налаштування поїздок">
      <div className="admin-rides-settings-row">
        <StatusPill tone={config.enabled ? (here ? 'ok' : 'warn') : 'off'}>{config.enabled ? 'Поїздки ввімкнено' : 'Поїздки вимкнено'}</StatusPill>
        <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => void save({ enabled: !config.enabled }, config.enabled ? 'Вимкнено' : 'Увімкнено')}>
          {config.enabled ? 'Вимкнути' : 'Увімкнути'}
        </button>
        <label className="admin-rides-inline">
          Хто може їхати:{' '}
          <select value={config.access} disabled={busy} onChange={(e) => setAccess(e.target.value as 'testers' | 'phone')}>
            <option value="testers">лише тестові номери й адмін</option>
            <option value="phone">усі, хто лишив номер</option>
          </select>
        </label>
        <span className="admin-rides-dim">міста: {config.cities.join(', ') || '—'}</span>
      </div>
      {config.enabled && !here ? <p className="admin-rides-dim">У цьому місті поїздок немає: його немає серед міст налаштування.</p> : null}
      <div className="admin-rides-settings-grid">
        <div>
          <label className="admin-rides-label" htmlFor="admin-rides-testers">
            Тестові номери — по одному в рядку. Кнопку «Я їду цим» бачить браузер, що лишив такий номер на сайті (слот акцій на табло або бронювання), і браузер з адмін-входом.
          </label>
          <textarea id="admin-rides-testers" className="admin-rides-testers" rows={4} value={testers} onChange={(e) => setTesters(e.target.value)} placeholder="093 123 45 67" />
          <button type="button" className="admin-rides-btn admin-rides-btn--primary" disabled={busy} onClick={() => savePhones('testers', testers, (n) => `Список збережено: ${n}`)}>
            Зберегти список
          </button>
        </div>
        <div>
          <label className="admin-rides-label" htmlFor="admin-rides-blocked">
            Відключені номери — поїздки не починаються, завершені не дають балів. Відключити можна й кнопкою в «Бали й виплати».
          </label>
          <textarea id="admin-rides-blocked" className="admin-rides-testers" rows={4} value={blockedText} onChange={(e) => setBlockedText(e.target.value)} placeholder="093 123 45 67" />
          <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => savePhones('blocked', blockedText, (n) => `Відключених номерів: ${n}`)}>
            Зберегти відключені
          </button>
        </div>
      </div>
      {rules ? (
        <fieldset className="admin-rides-rules">
          <legend>Правила балів (екран згоди показує саме їх)</legend>
          <div className="admin-rides-rules-grid">
            {RULE_FIELDS.map((f) => (
              <label key={f.key} className="admin-rides-rule">
                <span>{f.label}</span>
                <input inputMode="numeric" value={rules[f.key]} onChange={(e) => setRules({ ...rules, [f.key]: e.target.value })} placeholder={f.hint ? '—' : undefined} title={f.hint} />
              </label>
            ))}
          </div>
          {extraTiers.length ? (
            <p className="admin-rides-dim">
              Вищі рівні, яких тут немає, зберігаються як є: {extraTiers.map((t) => `від ${t.minStops} зупинок — ${t.points}`).join(', ')}.
            </p>
          ) : null}
          <button type="button" className="admin-rides-btn admin-rides-btn--primary" disabled={busy} onClick={saveRules}>
            Зберегти правила
          </button>
        </fieldset>
      ) : null}
      {hold !== null ? (
        <fieldset className="admin-rides-rules">
          <legend>Кінець поїздки: «Схоже, ви вийшли»</legend>
          <label className="admin-rides-rule admin-rides-rule--wide">
            <span>Скільки секунд чекати відповіді, перш ніж завершити поїздку (0 — завершувати одразу, без питання)</span>
            <input inputMode="numeric" value={hold} onChange={(e) => setHold(e.target.value)} />
          </label>
          <p className="admin-rides-dim">
            Коли людина відійшла кроком від місця, де став автобус, екран питає «Схоже, ви вийшли» — «Так, завершити поїздку» / «Ні, я ще
            їду». Строк рахується від миті, коли сервер побачив вихід; автобус, що поїхав далі до строку, сам повертає «Їдемо».{' '}
            {alightHoldHint(config.session, view.defaults?.session)}
          </p>
          <button type="button" className="admin-rides-btn admin-rides-btn--primary" disabled={busy} onClick={saveHold}>
            Зберегти строк
          </button>
        </fieldset>
      ) : null}
      <fieldset className="admin-rides-rules admin-rides-public">
        <legend>Показ на табло — для всіх, хто дивиться табло й сторінку маршруту</legend>
        {(config.publicDelays || config.publicUnscheduled) && !onBoard ? (
          <p className="admin-rides-error" role="note">
            Табло поки нічого з поїздок не покаже: {config.enabled ? `міста ${city} немає серед міст поїздок` : 'поїздки вимкнено'}.
          </p>
        ) : null}
        <div className="admin-rides-settings-row">
          <StatusPill tone={boardTone(config.publicDelays)}>{config.publicDelays ? 'Час за GPS — на табло' : 'Час за GPS — лише в адмінці'}</StatusPill>
          <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => void setPublicDelays(!config.publicDelays)}>
            {config.publicDelays ? 'Прибрати з табло' : 'Показати на табло'}
          </button>
        </div>
        <p className="admin-rides-dim">
          Рейс, до якого поїздку впевнено привʼязано, отримує новий час на наступних зупинках («за GPS пасажира»), а пройдені зупинки —
          «проїхав о …». Вмикайте, коли «Точність» нижче каже «краще за розклад».
        </p>
        <div className="admin-rides-settings-row">
          <StatusPill tone={boardTone(config.publicUnscheduled)}>{config.publicUnscheduled ? 'Поза графіком — на табло' : 'Поза графіком — лише в адмінці'}</StatusPill>
          <button type="button" className="admin-rides-btn" disabled={busy} onClick={() => setPublicUnscheduled(!config.publicUnscheduled)}>
            {config.publicUnscheduled ? 'Прибрати з табло' : 'Показати на табло'}
          </button>
          <label className="admin-rides-inline">
            Коли показувати:{' '}
            <select
              value={config.unscheduledConfidence ?? 'two_stops'}
              disabled={busy}
              onChange={(e) => void save({ unscheduledConfidence: e.target.value as RideUnscheduledConfidence }, `Поріг: ${THRESHOLD_LABEL[e.target.value as RideUnscheduledConfidence]}`)}
            >
              {(Object.keys(THRESHOLD_LABEL) as RideUnscheduledConfidence[]).map((k) => (
                <option key={k} value={k}>
                  {THRESHOLD_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="admin-rides-dim">
          Автобус, якого немає в розкладі, зʼявляється окремою карткою «≈ … · поза графіком» на зупинках попереду до кінця лінії й зникає за 15 хв
          без GPS. Помилка тут дорожча: можна показати автобус, якого немає, тому типовий поріг обережний.
        </p>
      </fieldset>
      <div className="admin-rides-settings-row">
        {saved ? <span className="admin-rides-ok" role="status">{saved}</span> : null}
        {error ? <span className="admin-rides-error" role="alert">{error}</span> : null}
      </div>
    </section>
  );
}

function RideDetail({ id, city, stopName, onClose }: { id: number; city: string; stopName: (stopId: string) => string; onClose: () => void }) {
  const [detail, setDetail] = useState<AdminRideDetail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setError('');
    apiClient.getAdminRide(id, city).then(
      (d) => alive && setDetail(d),
      (e) => alive && setError(message(e, 'Не вдалося завантажити поїздку')),
    );
    return () => {
      alive = false;
    };
  }, [id, city]);

  const passes = useMemo(() => ridePasses(detail?.summary), [detail]);

  return (
    <section className="admin-rides-detail" aria-label={`Поїздка ${id}`}>
      <div className="admin-rides-detail-head">
        <h3>Поїздка № {id}</h3>
        <button type="button" className="admin-rides-btn" onClick={onClose}>Закрити</button>
      </div>
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}
      {!detail && !error ? <p className="admin-rides-dim">Завантаження…</p> : null}
      {detail ? (
        <>
          <p className="admin-rides-part">
            Маршрут № {detail.ride.routeNo || routeNo(detail.ride.routeId)}
            {ridePart(detail.ride, stopName) ? <> · частина маршруту <b>{ridePart(detail.ride, stopName)}</b></> : <> · посадки не зафіксовано</>}
          </p>
          <p className="admin-rides-dim">
            {kyivStamp(detail.ride.startedAt)}
            {detail.ride.endedAt ? ` – ${kyivClock(detail.ride.endedAt)} (${durationText(detail.ride.startedAt, detail.ride.endedAt)})` : ' · триває'}
            {' · '}
            {rideStatus(detail.ride).label} · зараховано зупинок: {detail.ride.stopsCounted} · точок від телефона: {detail.ride.fixCount} · у треку: {detail.track.length}
            {detail.ride.pickedTripId ? ` · обрано рейс ${detail.ride.pickedTripId}` : ' · без рейсу («інший автобус»)'}
            {detail.ride.reward ? ` · бали: ${detail.ride.reward.points} (${rewardStatusText(detail.ride.reward.status).label}${detail.ride.reward.voidReason ? `: ${detail.ride.reward.voidReason}` : ''})` : ''}
          </p>
          {alightNote(detail.ride, stopName) ? <p className="admin-rides-dim">{alightNote(detail.ride, stopName)}</p> : null}
          <Suspense fallback={<p className="admin-rides-dim">Карта вантажиться…</p>}>
            <RideTrackMap detail={detail} passes={passes} stopName={stopName} />
          </Suspense>
          {detail.ride.legs.length ? (
            <ul className="admin-rides-legs" aria-label="Відрізки поїздки">
              {detail.ride.legs.map((leg, i) => (
                <li key={`${leg.key}-${i}`}>
                  {kyivClock(leg.startAt)}–{kyivClock(leg.endAt)} · {leg.direction === 'there' ? 'туди' : 'назад'}
                  {leg.variantId ? ` (шлях ${leg.variantId})` : ''} · зупинок: {leg.stops} · {legBindingText(leg)}
                </li>
              ))}
            </ul>
          ) : null}
          {passes.length ? (
            <ol className="admin-rides-passes" aria-label="Зупинки поїздки">
              {passes.map((p, i) => (
                <li key={`${p.stopId}-${i}`} className={p.counted || p.boarding ? '' : 'admin-rides-dim'}>
                  <span className="admin-rides-num">{kyivClock(p.at)}</span> {stopName(p.stopId)}
                  {p.boarding ? ' — посадка' : p.counted ? '' : ' — не зараховано'}
                  {p.interpolated ? ' (час відновлено)' : ''}
                </li>
              ))}
            </ol>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * «Поїздки» в «Графік транспорту» (`/admin/route-schedule/rides?city=&ride=`; Docs/transport-rides-roadmap.md, фази 2б–4):
 * вимикач, доступ, тестові й відключені номери, правила балів «Маячка»; «Зараз на лінії — у тіні» (що табло показало б
 * із поїздок поруч із позначками); «Бали й виплати» (`#rewards`, RidesRewardsPanel.tsx);
 * останні поїздки міста й одна поїздка з треком на карті та позначкою «частина маршруту A → B»; «Точність прогнозу» і
 * «Знахідки графіка». `stopNames` — назви зупинок міста з датасету, що вже завантажив редактор розкладу.
 */
export const RidesSection: React.FC<{ city: string; stopNames: ReadonlyMap<string, string> }> = ({ city, stopNames }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>('');
  const [rides, setRides] = useState<AdminRideRow[] | null>(null);
  const [error, setError] = useState('');
  const [reloads, setReloads] = useState(0);
  const openId = Number(searchParams.get('ride')) || null;
  const stopName = useCallback((id: string) => stopNames.get(id) ?? id, [stopNames]);
  const settings = useRideSettings();

  useEffect(() => {
    let alive = true;
    setError('');
    apiClient.getAdminRides(city, filter || undefined).then(
      (r) => alive && setRides(r.rides),
      (e) => {
        if (!alive) return;
        setRides([]);
        setError(message(e, 'Не вдалося завантажити поїздки'));
      },
    );
    return () => {
      alive = false;
    };
  }, [city, filter, reloads]);

  const open = (id: number | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('ride', String(id));
    else next.delete('ride');
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="admin-rides">
      <RideSettingsBlock city={city} settings={settings} />

      <RidesLivePanel city={city} stopName={stopName} />

      <div className="admin-rides-toolbar">
        <ChipGroup label="Стан поїздок" options={FILTERS} value={filter} onChange={setFilter} />
        <button type="button" className="admin-rides-btn" onClick={() => setReloads((n) => n + 1)}>Оновити</button>
      </div>
      {error ? <p className="admin-rides-error" role="alert">{error}</p> : null}

      {openId ? <RideDetail id={openId} city={city} stopName={stopName} onClose={() => open(null)} /> : null}

      {rides === null ? (
        <p className="admin-rides-dim">Завантаження…</p>
      ) : rides.length === 0 ? (
        !error && <EmptyState>Поїздок ще немає. Увімкніть поїздки, додайте свій номер у тестові й натисніть «Я їду цим» на табло зупинки.</EmptyState>
      ) : (
        <div className="admin-rides-scroll">
          <table className="admin-rides-table" aria-label="Поїздки">
            <thead>
              <tr>
                <th>Початок</th>
                <th>Маршрут</th>
                <th>Стан</th>
                <th>Частина маршруту</th>
                <th>Зупинок</th>
                <th>Тривалість</th>
                <th>Рейс</th>
                <th>Бали</th>
                <th aria-label="Дії" />
              </tr>
            </thead>
            <tbody>
              {rides.map((r) => {
                const status = rideStatus(r);
                const leg = r.legs[r.legs.length - 1];
                return (
                  <tr key={r.id} className={r.id === openId ? 'is-open' : ''}>
                    <td className="admin-rides-num">{kyivStamp(r.startedAt)}</td>
                    <td>№ {r.routeNo || routeNo(r.routeId)}</td>
                    <td><StatusPill tone={status.tone}>{status.label}</StatusPill></td>
                    <td className="admin-rides-wrap">{ridePart(r, stopName) ?? '—'}</td>
                    <td className="admin-rides-num">{r.stopsCounted}</td>
                    <td className="admin-rides-num">{durationText(r.startedAt, r.endedAt) || '—'}</td>
                    <td className="admin-rides-wrap">{leg ? legBindingText(leg) : r.pickedTripId ? `обрано ${r.pickedTripId}` : '—'}</td>
                    <td className="admin-rides-wrap">{r.reward ? `${r.reward.points} · ${rewardStatusText(r.reward.status).label}` : '—'}</td>
                    <td>
                      <button type="button" className="admin-rides-btn" onClick={() => open(r.id)} aria-label={`Показати трек поїздки ${r.id}`}>
                        Трек
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <RidesRewardsPanel city={city} settings={settings} onOpenRide={(id) => open(id)} />

      <RidesAccuracyPanel city={city} stopName={stopName} />
      <RidesFindingsPanel city={city} />
    </div>
  );
};
