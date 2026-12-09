import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  DEFAULT_TRANSPORT_CITY,
  TRANSPORT_CITY_PARAM,
  canonicalTransportCity,
  isDefaultTransportCity,
  transportProfile,
} from '@/site/transportCity';
import { apiClient } from '@/api/client';
import { usePageSeo } from '@/hooks';
import type { TransportDataset } from '@/api/transportDataset';
import type { AdWallSnapshot, PeopleWallSnapshot, RideWallSnapshot, StickerWallSnapshot } from '@/types';
import { routeNo } from '@/utils/routeNames';
import { WallBoard } from './WallBoard';
import { WallCelebration } from './WallCelebration';
import {
  CELEBRATION_MS,
  TAB_PAUSE_MS,
  TAB_ROTATE_MS,
  chooseTabRotation,
  firstTabRotation,
  nextTabRotation,
  type TabRotation,
  WALL_POLL_MS,
  buildCelebrations,
  buildCountdownCelebrations,
  buildNewcomerCelebrations,
  buildTicketCelebrations,
  buildRideCelebrations,
  freshCountdownPeople,
  freshNewcomers,
  freshTickets,
  freshRides,
  newcomerHeadline,
  passengerCountdown,
  isHundredthPassenger,
  isNightHour,
  isQuietHour,
  loadWallSettings,
  saveWallSettings,
  stopDirectory,
  storeWallKey,
  storedWallKey,
  topStops,
  wallStops,
  wallTicket,
  withNewcomers,
  withoutCountdownViews,
  type Celebration,
  type WallSettings,
} from './stickerWall';
import { playWallSound, resumeWallSound, unlockWallSound, type WallSound } from './wallSound';
import { enterWallFullscreen, keepScreenAwake } from './wallDevice';
import './StickerWall.css';

const SOUND_BY_KIND: Record<Celebration['kind'], WallSound> = {
  scan: 'scan',
  first: 'milestone',
  milestone: 'milestone',
  record: 'record',
  summary: 'scan',
  newcomer: 'newcomer',
  ticket: 'ticket',
  ride: 'ride',
};
/** Звук святкування: новенький № 981–1000 — з «клац» табло-лічильника, тисячний — з переносом і мелодією рубежу */
function soundOf(c: Celebration): WallSound {
  const countdown = c.kind === 'newcomer' ? passengerCountdown(c.passenger) : null;
  if (countdown) return countdown.left === 0 ? 'thousand' : 'countdown';
  // кожен сотий — мелодія рубежу
  if (c.kind === 'newcomer' && isHundredthPassenger(c.passenger)) return 'milestone';
  return SOUND_BY_KIND[c.kind];
}
const CONTROLS_MS = 8_000;

/**
 * Віджет «Відкриття з QR» на стіну (`/admin/wall?key=…`): телефон горизонтально, екран не гасне,
 * кожні 30 с — свіжий знімок сьогоднішніх сканів; нове відкриття — мелодія й святкування з
 * назвою зупинки й лічильником за сьогодні, потім знову табло. Без меню, підвалу й кнопки «Назад»:
 * дотик до екрана показує кілька налаштувань і ховає їх сам.
 */
export function StickerWallPage({
  pollMs = WALL_POLL_MS,
  tabMs = TAB_ROTATE_MS,
  tabPauseMs = TAB_PAUSE_MS,
}: {
  pollMs?: number;
  /** Скільки триматися вкладці при автоперемиканні й після ручного вибору (тести скорочують) */
  tabMs?: number;
  tabPauseMs?: number;
}) {
  usePageSeo({
    title: 'Віджет · Відкриття з QR | malin.kiev.ua',
    canonicalUrl: 'https://malin.kiev.ua/admin/wall',
    robots: 'noindex, nofollow',
  });
  const [params, setParams] = useSearchParams();
  const urlKey = params.get('key');
  // Місто наклейок (?city=, як у адмінці); без нього — Малин
  const city = canonicalTransportCity(params.get(TRANSPORT_CITY_PARAM)) ?? DEFAULT_TRANSPORT_CITY;
  // назва в шапці — місто наклейок, а не завжди «Малин»
  const cityName = transportProfile(city).name.toLocaleUpperCase('uk-UA');
  const [key, setKey] = useState<string | null>(() => urlKey || storedWallKey());
  const [keyProblem, setKeyProblem] = useState('');
  const [dataset, setDataset] = useState<TransportDataset | null>(null);
  const [snapshot, setSnapshot] = useState<StickerWallSnapshot | null>(null);
  // вкладка «Реклама»: перегляди тизера перед табло й ролика «Доведе»
  const [ads, setAds] = useState<AdWallSnapshot | null>(null);
  // вкладка «Люди»: пасажири з наклейок (номери, нові, ті, що повернулись)
  const [people, setPeople] = useState<PeopleWallSnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [started, setStarted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const [awake, setAwake] = useState(false);
  const [settings, setSettings] = useState<WallSettings>(loadWallSettings);
  const [queue, setQueue] = useState<Celebration[]>([]);
  const [rotation, setRotation] = useState<TabRotation>(() => firstTabRotation(tabMs));
  const [controls, setControls] = useState(false);

  const cursor = useRef<number | null>(null);
  // досмотрені тизери, які стіна вже бачила (null — ще жодного знімка «Реклами»)
  const seenNewcomers = useRef<Set<string> | null>(null);
  const seenTickets = useRef<Set<string> | null>(null);
  // зараховані поїздки «Маячка», які стіна вже бачила (null — ще жодного знімка поїздок)
  const seenRides = useRef<Set<number> | null>(null);
  // зарахованих поїздок сьогодні — для перевірки святкування
  const ridesToday = useRef(0);
  // скільки людей стіна вже бачила у знімку «Людей» (null — ще жодного): відлік до тисячі
  const seenPeople = useRef<number | null>(null);
  const day = useRef<string | null>(null);
  const startedRef = useRef(false);
  // опитування триває кілька запитів; сторінку могли закрити, поки відповідь ішла, — тоді стан уже не чіпаємо
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const dir = useMemo(() => stopDirectory(dataset), [dataset]);
  const dirRef = useRef(dir);
  dirRef.current = dir;
  const stops = useMemo(() => wallStops(snapshot, dir), [snapshot, dir]);

  // Ключ: з адреси (і запам'ятати), інакше збережений, інакше — для адміна з його сесії
  useEffect(() => {
    if (urlKey) {
      storeWallKey(urlKey);
      setKey(urlKey);
    }
  }, [urlKey]);
  useEffect(() => {
    if (key || !apiClient.getAuthToken()) return;
    let cancelled = false;
    apiClient
      .getStickerWallKey()
      .then(({ key: k }) => {
        if (cancelled) return;
        storeWallKey(k);
        setKey(k);
        setParams(isDefaultTransportCity(city) ? { key: k } : { key: k, [TRANSPORT_CITY_PARAM]: city }, { replace: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key, setParams, city]);

  // Назви й кольори ліній — з публічного датасету; оновлюємо раз на годину
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      apiClient
        .getTransportDataset({ city })
        .then((d) => !cancelled && setDataset(d))
        .catch(() => {});
    void load();
    const t = window.setInterval(load, 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [city]);

  const poll = useCallback(async () => {
    if (!key) return;
    // реклама й люди — окремими запитами паралельно: їхній збій не заважає стіні
    const adsRequest = apiClient.getAdWall(key, city).catch(() => null);
    const peopleRequest = apiClient.getPeopleWall(key, city).catch(() => null);
    const ridesRequest = apiClient.getRideWall(key, city).catch(() => null);
    let scans: Celebration[] = [];
    try {
      const snap = await apiClient.getStickerWall(key, cursor.current ?? 0, city);
      if (!mounted.current) return;
      setOffline(false);
      setKeyProblem('');
      const fresh = cursor.current === null || day.current !== snap.day;
      if (!fresh && snap.events.length && startedRef.current) scans = buildCelebrations(snap, wallStops(snap, dirRef.current));
      cursor.current = snap.lastId;
      day.current = snap.day;
      setSnapshot(snap);
    } catch (e) {
      if (!mounted.current) return;
      const status = (e as { status?: number }).status;
      if (status === 403 || /403|Invalid wall key/i.test(String((e as Error).message))) {
        setKeyProblem('Посилання застаріло — відкрийте нове в адмінці («Наклейки зупинок» → «Віджет на стіну»).');
      } else setOffline(true);
    }
    // новенькі (досмотріли тизер) — особливе святкування; їхній скан у тому ж опитуванні звичайного не отримує.
    // Квитки — на malin.kiev.ua/dovede подивилися ролик і прокомпостували талон
    let newcomers: Celebration[] = [];
    let tickets: Celebration[] = [];
    const [ads, peopleSnap, ridesSnap] = await Promise.all([adsRequest, peopleRequest, ridesRequest]);
    if (!mounted.current) return;
    // відлік до тисячі (№ 981–1000) — за появою людини, тизера не чекаємо: тисячний може його й не досмотріти
    let countdown: Celebration[] = [];
    if (peopleSnap) {
      setPeople(peopleSnap);
      const counted = freshCountdownPeople(seenPeople.current, peopleSnap);
      seenPeople.current = counted.total;
      if (startedRef.current) countdown = buildCountdownCelebrations(counted.fresh, peopleSnap, dirRef.current);
    }
    if (ads) {
      setAds(ads);
      const found = freshNewcomers(seenNewcomers.current, ads);
      seenNewcomers.current = found.seen;
      const punched = freshTickets(seenTickets.current, ads);
      seenTickets.current = punched.seen;
      if (startedRef.current) {
        newcomers = buildNewcomerCelebrations(withoutCountdownViews(found.fresh, seenPeople.current !== null), ads, dirRef.current);
        tickets = buildTicketCelebrations(punched.fresh, ads);
      }
    }
    // «Маячок»: поїздку зараховано
    let rides: Celebration[] = [];
    if (ridesSnap) {
      const found = freshRides(seenRides.current, ridesSnap);
      seenRides.current = found.seen;
      ridesToday.current = ridesSnap.today.counted;
      if (startedRef.current) rides = buildRideCelebrations(found.fresh, ridesSnap, dirRef.current);
    }
    const items = [...withNewcomers(scans, [...countdown, ...newcomers]), ...tickets, ...rides];
    if (items.length) setQueue((q) => [...q, ...items]);
  }, [key, city]);

  useEffect(() => {
    if (!key) return;
    void poll();
    const t = window.setInterval(() => void poll(), pollMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        resumeWallSound();
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key, poll, pollMs]);

  // Годинник і «N хв тому»
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(t);
  }, []);

  // Автоперемикання вкладок: один таймер на кожну вкладку (після ручного вибору — хвилина), смужка — той самий час
  useEffect(() => {
    const t = window.setTimeout(() => setRotation((r) => nextTabRotation(r, tabMs)), rotation.holdMs);
    return () => window.clearTimeout(t);
  }, [rotation, tabMs]);

  const quiet = settings.quietNights && isQuietHour(now);
  const soundOn = settings.sound && soundReady && !quiet;
  const current = queue[0] ?? null;
  // зміна налаштування звуку не має перезапускати святкування, тому — через ref
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;

  // Черга святкувань: мелодія на початку кожного, через CELEBRATION_MS — наступне або табло
  useEffect(() => {
    if (!current) return;
    if (soundOnRef.current) playWallSound(soundOf(current));
    const t = window.setTimeout(() => setQueue((q) => q.slice(1)), CELEBRATION_MS);
    return () => window.clearTimeout(t);
  }, [current]);

  useEffect(() => {
    if (!controls) return;
    const t = window.setTimeout(() => setControls(false), CONTROLS_MS);
    return () => window.clearTimeout(t);
  }, [controls, settings]);

  useEffect(() => {
    document.body.classList.add('wall-mode');
    const meta = document.querySelector('meta[name="theme-color"]');
    const prev = meta?.getAttribute('content') ?? null;
    meta?.setAttribute('content', '#0f1420');
    return () => {
      document.body.classList.remove('wall-mode');
      if (meta && prev) meta.setAttribute('content', prev);
    };
  }, []);

  const releaseAwake = useRef<() => void>(() => {});
  useEffect(() => () => releaseAwake.current(), []);

  const start = () => {
    const ok = unlockWallSound();
    setSoundReady(ok);
    if (ok && settings.sound) playWallSound('hello');
    void enterWallFullscreen();
    releaseAwake.current = keepScreenAwake(setAwake);
    startedRef.current = true;
    setStarted(true);
  };

  const update = (patch: Partial<WallSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveWallSettings(next);
  };

  const testCelebration = (kind: 'scan' | 'newcomer' | 'ticket' | 'ride', number?: number) => {
    if (kind === 'ride') {
      // поїздка «Маячка» маршрутом найпопулярнішої сьогодні зупинки, звідти — 6 зупинок, 2 бали
      const top = topStops(stops, 1)[0];
      const routeId = top?.lines[0]?.routeId ?? dataset?.routes[0]?.id ?? '1';
      const snap: RideWallSnapshot = { day: '', minStops: 3, today: { started: 1, riding: 0, counted: ridesToday.current + 1 }, counted: [] };
      const ride = { id: -Date.now(), routeId, routeNo: routeNo(routeId), fromStopId: top?.stopId ?? null, toStopId: null, stops: 6, points: 2, endedAt: new Date().toISOString() };
      const [c] = buildRideCelebrations([ride], snap, dir);
      setQueue((q) => [...q, { ...c, key: `test-${Date.now()}`, headline: `${c.headline} (перевірка)` }]);
      setControls(false);
      return;
    }
    if (kind === 'ticket') {
      const key = `test-${Date.now()}`;
      const today = (ads?.dovede.today.punched ?? 0) + 1;
      setQueue((q) => [
        ...q,
        {
          key,
          kind,
          headline: 'Квиток прокомпостовано! (перевірка)',
          stopId: null,
          name: 'Доведе.',
          lines: [],
          color: '#00aff5',
          added: 1,
          stopToday: 0,
          rank: 0,
          totalAfter: 0,
          ticket: wallTicket(key, { watched: true, device: 'ios', access: null, passenger: people?.total || null, today }),
        },
      ]);
      setControls(false);
      return;
    }
    const top = topStops(stops, 1)[0];
    const total = snapshot?.total ?? 0;
    // наступний номер пасажира — як було б зараз (або заданий: перевірка лічильника до тисячі)
    const passenger = kind === 'newcomer' ? number ?? (people?.total ?? 0) + 1 : null;
    setQueue((q) => [
      ...q,
      {
        key: `test-${Date.now()}`,
        kind,
        headline: kind === 'newcomer' ? `${newcomerHeadline(passenger).headline} (перевірка)` : 'Перевірка святкування',
        stopId: top?.stopId ?? 'test',
        name: top?.name ?? 'Тестова зупинка',
        lines: top?.lines ?? [],
        color: top?.color ?? '#2a78d6',
        added: 1,
        stopToday: top?.today ?? 0,
        rank: top ? 1 : 0,
        totalAfter: total,
        newToday: Math.max(1, ads?.sticker.today.completed ?? 0),
        passenger,
      },
    ]);
    setControls(false);
  };

  if (!key) {
    return (
      <div className="wall wall--message">
        <div className="wall-card">
          <p className="wall-brand-name">{cityName}</p>
          <h1>Віджет «Відкриття з QR»</h1>
          <p>Відкрийте посилання з адмінки: «Наклейки зупинок» → «Віджет на стіну» (QR-код для телефона).</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`wall${isNightHour(now) ? ' wall--night' : ''}`}
      onClick={() => started && !current && setControls((v) => !v)}
    >
      <WallBoard
        snapshot={snapshot}
        stops={stops}
        now={now}
        tab={rotation.tab}
        onTab={(t) => setRotation((r) => chooseTabRotation(r, t, tabPauseMs))}
        tabCycle={rotation.cycle}
        tabHoldMs={rotation.holdMs}
        awake={awake}
        offline={offline}
        soundOn={soundOn}
        ads={ads}
        people={people}
        stopName={(id) => dir.get(id)?.name ?? id}
        cityName={cityName}
      />
      {keyProblem && <p className="wall-problem">{keyProblem}</p>}
      {current && <WallCelebration key={current.key} celebration={current} />}
      {controls && !current && (
        <div className="wall-controls" onClick={(e) => e.stopPropagation()} role="group" aria-label="Налаштування віджета">
          <button type="button" aria-pressed={settings.sound} onClick={() => update({ sound: !settings.sound })}>
            {settings.sound ? '♪ Звук увімкнено' : '🔇 Без звуку'}
          </button>
          <button type="button" aria-pressed={settings.quietNights} onClick={() => update({ quietNights: !settings.quietNights })}>
            🌙 Тихо вночі (22–08): {settings.quietNights ? 'так' : 'ні'}
          </button>
          <button type="button" onClick={() => testCelebration('scan')}>
            ✨ Перевірити
          </button>
          <button type="button" onClick={() => testCelebration('newcomer')}>
            🔵 Новий пасажир
          </button>
          <button type="button" onClick={() => testCelebration('newcomer', 987)}>
            🔢 Лічильник: № 987
          </button>
          <button type="button" onClick={() => testCelebration('newcomer', 1000)}>
            🎉 № 1000
          </button>
          <button type="button" onClick={() => testCelebration('newcomer', 1100)}>
            🥳 № 1100
          </button>
          <button type="button" onClick={() => testCelebration('ticket')}>
            🎫 Квиток «Доведе»
          </button>
          <button type="button" onClick={() => testCelebration('ride')}>
            📡 Маячок
          </button>
          <button type="button" onClick={() => void enterWallFullscreen()}>
            ⛶ На весь екран
          </button>
        </div>
      )}
      {!started && (
        <div className="wall-start" onClick={(e) => e.stopPropagation()}>
          <div className="wall-card">
            <p className="wall-brand-name">{cityName}</p>
            <h1>Віджет «Відкриття з QR»</h1>
            <p>
              Поверніть телефон горизонтально й торкніться «Почати»: екран не гаситиметься, а кожне нове відкриття
              наклейки віджет покаже й зіграє мелодію.
            </p>
            <button type="button" className="wall-start-btn" onClick={start}>
              Почати
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
