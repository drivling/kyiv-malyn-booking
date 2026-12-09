/**
 * «Маячок»: поїздка у браузері — GPS → буфер → пакети на сервер (Docs/transport-rides-roadmap.md, фаза 2б).
 *
 * Без React і без глобальних обʼєктів: геолокація, API, годинник і сховище приходять параметрами, а час рухає
 * `tick()` (екран кличе його щосекунди), тож у тестах усе детерміновано.
 *
 * Правила сервера, яких тут дотримано (backend routes/transport-rides.ts):
 * - у пакеті не більше `RIDE_BATCH_MAX` точок, найстаріші першими; точки не частіше ніж раз на `MIN_FIX_GAP_MS`;
 * - `ride.status === 'ended'` у будь-якій відповіді — поїздку завершено, далі нічого не шлемо;
 * - 404 і 5xx — не кінець: пакет лишається в буфері й піде знову (після деплою сервер може мить не знати поїздки);
 *   лише кілька 404 поспіль означають, що поїздки на сервері немає;
 * - порожній пакет поїздку не тримає — ним ми лише зрідка питаємо, чи сервер її не завершив;
 * - «Ні, я ще їду» на «Схоже, ви вийшли» (`view.alighting`) — поле `stillRidingAt` наступного пакета (мить натискання);
 *   лежить у сховищі й повторюється з пакетами, доки сервер не відповів.
 *
 * Сховище (rideSession.ts) отримує поїздку лише після того, як сервер прийняв старт: старт, що так і не дійшов,
 * не повинен сам починатися знову при наступному відкритті табло. Поїздку веде одна вкладка — `owner` у сховищі:
 * нова вкладка з табло забирає поїздку собі, а стара, побачивши чужого власника (чи порожнє сховище — поїздку
 * завершили там), знімає GPS і переходить у `moved`. Так дві вкладки не шлють точки однієї поїздки.
 *
 * Координати нікуди, крім цих запитів, не йдуть: ні в GA, ні в адресу сторінки, ні в лог.
 */
import type { RideEndReason, RideFix, RideView } from '@/types';
import { RIDE_BUFFER_MAX, RIDE_CONSENT_VERSION, newClientRideId, type RideSession, type RideStore } from './rideSession';

export const RIDE_BATCH_MAX = 240;
/** Розбір сервера не слухає точки частіше ніж раз на 4 с (`minStepSec`), а сирих точок на поїздку — до 3000 */
export const MIN_FIX_GAP_MS = 3000;
/** Точність гірша за це — «слабкий сигнал» (сервер такі точки в розбір не бере) */
export const WEAK_ACCURACY_M = 60;
/** Стільки без жодної точки — «GPS мовчить» */
export const GPS_SILENT_MS = 30_000;
/** Як часто питати сервер порожнім пакетом, коли точок немає */
export const EMPTY_BATCH_EVERY_MS = 60_000;
/** Стільки 404 поспіль — поїздки на сервері немає */
export const NOT_FOUND_LIMIT = 5;
/** Стільки невдалих спроб старту через мережу — показуємо «спробувати ще раз» */
export const START_ATTEMPTS = 6;
const DEFAULT_SEND_EVERY_SEC = 15;

export type GpsState = 'asking' | 'ok' | 'weak' | 'denied' | 'unavailable' | 'silent';
/** `moved` — поїздку тепер веде інша вкладка (або там її вже завершили): ця нічого не шле */
export type RideStep = 'starting' | 'active' | 'ended' | 'failed' | 'moved';
/** Чому поїздка не почалась: немає доступу, маршруту, забагато стартів, немає мережі, запит відхилено */
/** `consent` — сервер чекає новіший текст згоди (409): сторінка застаріла */
export type RideFailure = 'access' | 'route' | 'limit' | 'network' | 'consent' | 'invalid';

export interface RideState {
  step: RideStep;
  view: RideView | null;
  gps: GpsState;
  /** точок у буфері, що ще не дійшли до сервера */
  pending: number;
  /** останній запит не дійшов (немає мережі або сервер не відповів) */
  offline: boolean;
  /** натиснули «Завершити поїздку», чекаємо підсумку сервера */
  ending: boolean;
  failure: RideFailure | null;
  /** сервер більше не знає цієї поїздки (підсумку немає) */
  lost: boolean;
  /** людина скасувала ще до старту */
  cancelled: boolean;
  /** вихід (`view.alighting.at`), на який людина відповіла «Ні, я ще їду» — питання про нього не показується */
  deniedAlightAt: string | null;
}

export interface RideApi {
  start(body: { clientId: string; clientRideId: string; routeId: string; tripId?: string; stopId?: string; consent: true; age14: true; consentVersion: string; city?: string }): Promise<{ ride: RideView; secret: string }>;
  points(body: { rideId: number; secret: string; sentAt: number; fixes: RideFix[]; stillRidingAt?: number; city?: string }): Promise<{ ride: RideView }>;
  end(body: { rideId: number; secret: string; pressedAt?: number; sentAt?: number; fixes?: RideFix[]; city?: string }): Promise<{ ride: RideView }>;
}

/** Потрібна частина `navigator.geolocation` */
export interface GeoLike {
  watchPosition(
    ok: (p: { coords: { latitude: number; longitude: number; accuracy?: number | null }; timestamp: number }) => void,
    fail?: (e: { code: number }) => void,
    options?: { enableHighAccuracy?: boolean; maximumAge?: number; timeout?: number },
  ): number;
  clearWatch(id: number): void;
}

export type RideEvent =
  | { action: 'start'; routeId: string; picked: boolean }
  | { action: 'end'; routeId: string; reason: RideEndReason | 'lost' | 'cancelled'; stops: number }
  | { action: 'fail'; routeId: string; reason: RideFailure };

export interface RideTrackerDeps {
  api: RideApi;
  geo: GeoLike | null;
  store: RideStore;
  now: () => number;
  /** поле `city` у тілі запитів: порожнє для типового міста (як у решти транспорту) */
  cityField: (city: string) => { city?: string };
  onEvent?: (e: RideEvent) => void;
  /** id цієї вкладки як власника поїздки у сховищі; типово — випадковий на кожен трекер */
  ownerId?: string;
}

export interface RideTracker {
  getState(): RideState;
  subscribe(listener: () => void): () => void;
  /** увімкнути GPS для нової або збереженої поїздки; запити піде слати перший `tick()` */
  begin(): void;
  /** крок часу: старт, відправка пакета чи завершення — що настав час робити */
  tick(): Promise<void>;
  /** надіслати зараз (сторінка повернулась на екран, зʼявилась мережа) */
  kick(): Promise<void>;
  /** «Завершити поїздку» (до старту — скасувати); на «Схоже, ви вийшли» — «Так, я вийшов» */
  end(): Promise<void>;
  /** «Ні, я ще їду» на «Схоже, ви вийшли»: сервер не завершить поїздку цим виходом */
  stillRiding(): Promise<void>;
  /** ще одна спроба старту після `failure: 'network'` */
  retryStart(): Promise<void>;
  /** зняти GPS, нічого не завершуючи (екран розмонтовано) */
  detach(): void;
}

type SendResult = 'ok' | 'retry' | 'ended';

const statusOf = (e: unknown): number | undefined => {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : undefined;
};
/** Мережа, таймаут чи збій сервера — запит варто повторити */
const isTransient = (status: number | undefined) => status === undefined || status >= 500 || status === 408 || status === 429;
const round = (v: number, digits: number) => Number(v.toFixed(digits));

export function createRideTracker(deps: RideTrackerDeps, initial: RideSession): RideTracker {
  const { api, geo, store, now } = deps;
  const me = deps.ownerId ?? newClientRideId();
  const session: RideSession = { ...initial };
  const city = deps.cityField(session.city);
  let buffer: RideFix[] = store.loadBuffer();
  let state: RideState = {
    step: session.rideId ? 'active' : 'starting',
    view: session.view ?? null,
    gps: 'asking',
    pending: buffer.length,
    offline: false,
    ending: session.endPressedAt != null,
    failure: null,
    lost: false,
    cancelled: false,
    deniedAlightAt: session.deniedAlightAt ?? null,
  };
  const listeners = new Set<() => void>();
  let watchId: number | null = null;
  let detached = false;
  let busy = false;
  let lastFixT = buffer.length ? buffer[buffer.length - 1].t : 0;
  let lastSeenAt = 0;
  let nextSendAt = 0;
  let nextStartAt = 0;
  let nextEndAt = 0;
  let lastAnswerAt = 0;
  let notFound = 0;
  let startAttempts = 0;
  /** сховище справжнє (записане читається назад); ні — власника не перевірити, і поїздка просто триває тут */
  let storeWorks = true;

  function set(patch: Partial<RideState>): void {
    const next = { ...state, ...patch, pending: buffer.length };
    const same = (Object.keys(next) as Array<keyof RideState>).every((k) => next[k] === state[k]);
    if (same) return;
    state = next;
    listeners.forEach((l) => l());
  }

  const live = () => !detached && (state.step === 'starting' || state.step === 'active');
  const sendEveryMs = () => Math.max(5, state.view?.sendEverySec ?? DEFAULT_SEND_EVERY_SEC) * 1000;

  function stopWatch(): void {
    if (watchId !== null && geo) {
      try {
        geo.clearWatch(watchId);
      } catch {
        /* браузер уже сам зняв спостереження */
      }
    }
    watchId = null;
  }

  function startWatch(): void {
    if (watchId !== null) return;
    if (!geo) {
      set({ gps: 'unavailable' });
      return;
    }
    lastSeenAt = now();
    set({ gps: 'asking' });
    watchId = geo.watchPosition(
      (p) => {
        if (!live() || state.ending) return;
        const { latitude: lat, longitude: lng } = p.coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const at = now();
        // годинник точки й годинник сторінки — один телефон; якщо розійшлися, браузер дав не «зараз»
        const t = Number.isFinite(p.timestamp) && Math.abs(p.timestamp - at) < 5 * 60_000 ? Math.round(p.timestamp) : at;
        const acc = typeof p.coords.accuracy === 'number' && Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : undefined;
        lastSeenAt = at;
        if (t - lastFixT >= MIN_FIX_GAP_MS) {
          lastFixT = t;
          buffer.push({ t, lat: round(lat, 6), lng: round(lng, 6), ...(acc !== undefined ? { acc } : {}) });
          if (buffer.length > RIDE_BUFFER_MAX) buffer = buffer.slice(buffer.length - RIDE_BUFFER_MAX);
          store.saveBuffer(buffer);
        }
        set({ gps: acc !== undefined && acc > WEAK_ACCURACY_M ? 'weak' : 'ok' });
      },
      (e) => {
        if (!live()) return;
        // 1 — людина чи браузер заборонили; 2 — місце невідоме; 3 — не встиг за timeout (чекаємо далі)
        set({ gps: e.code === 1 ? 'denied' : e.code === 2 ? 'unavailable' : 'silent' });
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
  }

  /** Записати поїздку у сховище як свою (сервер прийняв старт або вкладка поновила її) */
  function claim(): void {
    session.owner = me;
    store.save(session);
    const cur = store.load(now());
    storeWorks = !!cur && cur.clientRideId === session.clientRideId && cur.owner === me;
  }

  /** У сховищі досі ця поїздка, і веде її ця вкладка */
  function mine(): boolean {
    if (!storeWorks) return true;
    const cur = store.load(now());
    return !!cur && cur.clientRideId === session.clientRideId && cur.owner === me;
  }

  /** Поїздку забрала інша вкладка (або там її завершили): GPS геть, свої недослані точки — теж */
  function yieldRide(): void {
    stopWatch();
    buffer = [];
    store.saveBuffer(buffer);
    set({ step: 'moved', ending: false, offline: false });
  }

  /** Зберегти поїздку, якщо її досі веде ця вкладка; ні — віддати */
  function keep(): boolean {
    if (!mine()) {
      yieldRide();
      return false;
    }
    store.save(session);
    return true;
  }

  /** Поїздка скінчилась: GPS геть, сховище чисте (чужої поїздки в ньому не чіпаємо) */
  function finish(patch: Partial<RideState>, reason: RideEndReason | 'lost' | 'cancelled'): void {
    stopWatch();
    buffer = [];
    const cur = store.load(now());
    if (!cur || cur.clientRideId === session.clientRideId) store.clear();
    else store.saveBuffer(buffer);
    const stops = patch.view?.stopsCounted ?? state.view?.stopsCounted ?? 0;
    set({ step: 'ended', ending: false, offline: false, ...patch });
    deps.onEvent?.({ action: 'end', routeId: session.routeId, reason, stops });
  }

  function applyView(view: RideView): void {
    lastAnswerAt = now();
    notFound = 0;
    if (view.status === 'ended') {
      finish({ view }, view.endReason ?? 'user');
      return;
    }
    session.view = view;
    if (!keep()) return;
    set({ view, offline: false });
  }

  /** Збій запиту поїздки, що вже є на сервері: `retry` — повторити пізніше, `ended` — поїздки там немає */
  function onRideError(e: unknown): SendResult | 'drop' {
    const status = statusOf(e);
    if (isTransient(status)) {
      set({ offline: true });
      return 'retry';
    }
    if (status === 404) {
      notFound += 1;
      if (notFound >= NOT_FOUND_LIMIT) {
        finish({ lost: true }, 'lost');
        return 'ended';
      }
      return 'retry';
    }
    return 'drop';
  }

  async function sendBatch(batch: RideFix[]): Promise<SendResult> {
    if (session.rideId == null || !session.secret) return 'retry';
    const sent = new Set(batch);
    const drop = () => {
      buffer = buffer.filter((f) => !sent.has(f));
      store.saveBuffer(buffer);
    };
    const still = session.stillRidingAt;
    /** відповідь «Ні, я ще їду» цього пакета ще та сама (людина за цей час не натиснула знову) */
    const sameAnswer = () => still !== undefined && session.stillRidingAt === still;
    const answered = () => {
      // відповідь дійшла: більше її не шлемо; нове натискання за цей час — лишаємо
      if (sameAnswer()) delete session.stillRidingAt;
    };
    try {
      const { ride } = await api.points({ rideId: session.rideId, secret: session.secret, sentAt: now(), fixes: batch, ...(still !== undefined ? { stillRidingAt: still } : {}), ...city });
      drop();
      answered();
      applyView(ride);
      set({});
      return state.step === 'ended' ? 'ended' : 'ok';
    } catch (e) {
      const r = onRideError(e);
      if (r !== 'drop') return r;
      // сервер відхилив сам пакет (400): повтор нічого не змінить — далі без нього
      drop();
      if (sameAnswer()) {
        // разом із пакетом відхилено й відповідь: сервер її не знає, тож питання повертається на екран
        delete session.stillRidingAt;
        delete session.deniedAlightAt;
        if (keep()) set({ deniedAlightAt: null });
      }
      set({});
      return 'ok';
    }
  }

  async function flush(): Promise<void> {
    let first = true;
    // відповідь «Ні, я ще їду», натиснута, поки пакет був у дорозі, не чекає наступного разу — іде одразу за ним
    while (live() && !state.ending && (first || buffer.length || session.stillRidingAt !== undefined)) {
      first = false;
      const batch = buffer.slice(0, RIDE_BATCH_MAX);
      // порожній пакет — рідко, хіба що в ньому відповідь «Ні, я ще їду»
      if (!batch.length && now() - lastAnswerAt < EMPTY_BATCH_EVERY_MS && session.stillRidingAt === undefined) break;
      if ((await sendBatch(batch)) !== 'ok') break;
    }
    nextSendAt = now() + sendEveryMs();
  }

  async function tryStart(): Promise<void> {
    try {
      const { ride, secret } = await api.start({
        clientId: session.clientId,
        clientRideId: session.clientRideId,
        routeId: session.routeId,
        ...(session.tripId ? { tripId: session.tripId } : {}),
        ...(session.stopId ? { stopId: session.stopId } : {}),
        // поїздка є лише після екрана згоди з «Мені вже є 14 років» (RideScreen.tsx)
        consent: true,
        age14: true,
        consentVersion: RIDE_CONSENT_VERSION,
        ...city,
      });
      // скасували або екран розмонтовано, поки запит ішов: поїздку поверне повтор старту з тим самим clientRideId,
      // а покинуту сервер завершить сам («тиша»)
      if (detached || state.step !== 'starting') return;
      session.rideId = ride.rideId;
      session.secret = secret;
      claim();
      set({ step: 'active', offline: false });
      deps.onEvent?.({ action: 'start', routeId: session.routeId, picked: !!session.tripId });
      applyView(ride);
      nextSendAt = now() + sendEveryMs();
    } catch (e) {
      if (detached || state.step !== 'starting') return;
      const status = statusOf(e);
      if (isTransient(status) && status !== 429) {
        startAttempts += 1;
        if (startAttempts < START_ATTEMPTS) {
          nextStartAt = now() + Math.min(3000 * startAttempts, 15_000);
          set({ offline: true });
          return;
        }
      }
      const failure: RideFailure = status === 403 ? 'access' : status === 404 ? 'route' : status === 409 ? 'consent' : status === 429 ? 'limit' : isTransient(status) ? 'network' : 'invalid';
      stopWatch();
      // без мережі людина може спробувати ще раз — точки, зібрані поки чекали, лишаємо; решта відмов остаточні.
      // У сховищі поїздки немає (вона потрапляє туди лише після старту): закрили вкладку — нічого не почнеться саме
      if (failure !== 'network') {
        buffer = [];
        store.saveBuffer(buffer);
      }
      set({ step: 'failed', failure, offline: failure === 'network' });
      deps.onEvent?.({ action: 'fail', routeId: session.routeId, reason: failure });
    }
  }

  async function tryEnd(): Promise<void> {
    if (session.rideId == null || !session.secret) return;
    // сервер бере в одному запиті не більше RIDE_BATCH_MAX точок: решту спершу досилаємо звичайними пакетами
    while (buffer.length > RIDE_BATCH_MAX) {
      if ((await sendBatch(buffer.slice(0, RIDE_BATCH_MAX))) !== 'ok') {
        nextEndAt = now() + 3000;
        return;
      }
    }
    try {
      const fixes = buffer.slice();
      const { ride } = await api.end({
        rideId: session.rideId,
        secret: session.secret,
        pressedAt: session.endPressedAt,
        sentAt: now(),
        ...(fixes.length ? { fixes } : {}),
        ...city,
      });
      // сервер прийняв «Завершити» — для сторінки це кінець, навіть якщо підсумок він ще дописує
      const view: RideView = ride.status === 'ended' ? ride : { ...ride, status: 'ended', phase: 'ended', endReason: ride.endReason ?? 'user' };
      finish({ view }, view.endReason ?? 'user');
    } catch (e) {
      const r = onRideError(e);
      if (r === 'drop') finish({ lost: true }, 'lost');
      else if (r === 'retry') nextEndAt = now() + 3000;
    }
  }

  async function tick(): Promise<void> {
    if (!live()) return;
    if (session.rideId != null && !mine()) {
      yieldRide();
      return;
    }
    if (watchId !== null && (state.gps === 'ok' || state.gps === 'weak') && now() - lastSeenAt > GPS_SILENT_MS) set({ gps: 'silent' });
    if (busy) return;
    busy = true;
    try {
      if (session.rideId == null) {
        if (now() >= nextStartAt) await tryStart();
        return;
      }
      if (session.endPressedAt != null) {
        if (now() >= nextEndAt) await tryEnd();
        return;
      }
      if (now() >= nextSendAt) await flush();
    } finally {
      busy = false;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    begin() {
      detached = false;
      // поїздку, яку сервер уже прийняв, ця вкладка забирає собі; нова чекає на відповідь старту
      if (session.rideId != null) claim();
      if (session.endPressedAt == null) startWatch();
    },
    tick,
    async kick() {
      nextSendAt = 0;
      nextStartAt = 0;
      nextEndAt = 0;
      await tick();
    },
    async end() {
      if (!live()) return;
      if (session.rideId == null) {
        finish({ cancelled: true }, 'cancelled');
        return;
      }
      if (session.endPressedAt == null) {
        session.endPressedAt = now();
        if (!keep()) return;
      }
      stopWatch();
      set({ ending: true });
      nextEndAt = 0;
      await tick();
    },
    async stillRiding() {
      const alighting = state.view?.alighting;
      if (!live() || state.ending || session.rideId == null || !alighting) return;
      session.stillRidingAt = now();
      session.deniedAlightAt = alighting.at;
      if (!keep()) return;
      set({ deniedAlightAt: alighting.at });
      nextSendAt = 0;
      await tick();
    },
    async retryStart() {
      if (state.step !== 'failed' || state.failure !== 'network') return;
      startAttempts = 0;
      nextStartAt = 0;
      set({ step: 'starting', failure: null, offline: false });
      startWatch();
      await tick();
    },
    detach() {
      detached = true;
      stopWatch();
      // поїздки без старту на сервері вже не поновити: недослані точки цієї вкладки не лишаємо
      if (session.rideId == null) {
        buffer = [];
        store.saveBuffer(buffer);
      }
    },
  };
}
