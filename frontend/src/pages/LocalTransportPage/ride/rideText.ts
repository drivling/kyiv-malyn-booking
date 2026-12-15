/**
 * «Маячок»: тексти екрана поїздки й вікно зупинок лінії — чисті функції (RideScreen.tsx).
 */
import type { RideConfig, RideEndReason, RideReward, RideRewardRules, RideView } from '@/types';
import type { GpsState, RideFailure, RideState } from './rideTracker';

/** Правила балів, поки сервер не відповів (ті самі, що `DEFAULT_REWARD` у backend/src/rides/config.ts; тест звіряє) */
export const DEFAULT_RIDE_RULES: RideRewardRules = {
  tiers: [
    { minStops: 3, points: 1 },
    { minStops: 6, points: 2 },
  ],
  dailyLimit: 2,
  payoutPoints: 10,
  payoutUah: 100,
};

/** Строк питання словами: «10 с», «пів хвилини», «хвилину», «2 хв» */
function holdWords(sec: number): string {
  if (sec < 25) return `${Math.max(1, Math.round(sec))} с`;
  if (sec <= 45) return 'пів хвилини';
  if (sec < 90) return 'хвилину';
  return `${Math.round(sec / 60)} хв`;
}

/**
 * Пояснення під «Схоже, ви вийшли»: що буде без відповіді. Строк — `until − since` з відповіді сервера
 * (`view.alighting`; `since` — коли сервер уперше побачив вихід, старий сервер його не має — тоді від `at`), словами,
 * а не годинником: він короткий (типово 30 с), а годинник телефона може розходитися з серверним.
 */
export function alightAskText(alighting: { at: string; since?: string; until: string }): string {
  const sec = (Date.parse(alighting.until) - Date.parse(alighting.since ?? alighting.at)) / 1000;
  const when = Number.isFinite(sec) && sec > 0 ? `за ${holdWords(sec)}` : 'невдовзі';
  return `Якщо автобус просто повільно їде чи стоїть у заторі — натисніть «Ні, я ще їду». Інакше поїздка завершиться сама ${when}.`;
}

/** «1 бал», «2 бали», «5 балів» */
export function pointsWord(n: number): string {
  const d = Math.abs(n) % 10;
  const dd = Math.abs(n) % 100;
  if (d === 1 && dd !== 11) return 'бал';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'бали';
  return 'балів';
}

export function pointsCount(n: number): string {
  return `${n} ${pointsWord(n)}`;
}

/** Родовий після «від» / «до»: «від 1 зупинки», «від 3 зупинок», «до 21 поїздки» */
function fromWord(n: number, one: string, many: string): string {
  return Math.abs(n) % 10 === 1 && Math.abs(n) % 100 !== 11 ? one : many;
}

/** «поїздки» після числа: «2 поїздки», «5 поїздок» */
function ridesWord(n: number): string {
  const d = Math.abs(n) % 10;
  const dd = Math.abs(n) % 100;
  if (d === 1 && dd !== 11) return 'поїздку';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'поїздки';
  return 'поїздок';
}

/**
 * Правила балів одним абзацом для екрана згоди: «Від 3 зупинок — 1 бал, від 6 — 2. Зараховуємо до 2 поїздок на добу.
 * 10 балів — поповнення мобільного на 100 ₴ на ваш номер.»
 */
export function rulesText(rules: RideRewardRules): string {
  const tiers = rules.tiers
    .filter((t) => t.points > 0)
    .map((t, i) => (i === 0 ? `Від ${t.minStops} ${fromWord(t.minStops, 'зупинки', 'зупинок')} — ${pointsCount(t.points)}` : `від ${t.minStops} — ${t.points}`))
    .join(', ');
  const daily = rules.dailyLimit > 0 ? ` Зараховуємо до ${rules.dailyLimit} ${fromWord(rules.dailyLimit, 'поїздки', 'поїздок')} на добу.` : '';
  return `${tiers}.${daily} ${payoutText(rules)} на ваш номер.`;
}

/** «10 балів — поповнення мобільного на 100 ₴» */
export function payoutText(rules: RideRewardRules): string {
  return `${pointsCount(rules.payoutPoints)} — поповнення мобільного на ${rules.payoutUah} ₴`;
}

/** Номер лишили, а сервер однаково не пускає (номер заблоковано, участь щойно закрили) */
export function phoneRefusedText(reason: RideConfig['reason']): string {
  return reason === 'phone' || reason === 'blocked'
    ? 'З цим номером увімкнути «Маячок» не вдалося. Перевірте його або залиште інший.'
    : failureText('access');
}

/**
 * Бали на підсумку поїздки: головний рядок («+1 бал») і пояснення. null — показувати нічого (поїздка без людини з
 * номером і без зарахованих зупинок).
 */
export function rewardLines(reward: RideReward | null | undefined, view: Pick<RideView, 'stopsCounted' | 'minStops'>): { head: string | null; note: string } | null {
  const { stopsCounted, minStops } = view;
  if (!reward) {
    return stopsCounted > 0 ? { head: null, note: 'Дякуємо! Бали нараховуються на номер телефону, який ви залишали на сайті, — цей браузер із ним не повʼязаний.' } : null;
  }
  // баланс буває від’ємним (анулювали бали, що вже пішли у виплату) — людині це показуємо як нуль
  const total = `Балів у вас: ${Math.max(0, reward.balance)} з ${reward.payoutPoints}.`;
  const goal = `За ${pointsCount(reward.payoutPoints)} поповнимо мобільний на ${reward.payoutUah} ₴.`;
  switch (reward.status) {
    case 'credited': {
      const head = `+${pointsCount(reward.points)}`;
      // поповнення обіцяємо лише за виплатою, яку створила саме ця поїздка (сервер каже `payout`), — не за балансом
      if (reward.payout) {
        const { points, uah } = reward.payout;
        const left = reward.balance > 0 ? ` Ще ${pointsCount(reward.balance)} лишилось на наступне.` : '';
        const when = reward.payout.status === 'paid' ? 'мобільний уже поповнено' : 'поповнимо мобільний';
        return { head, note: `Набрали ${pointsCount(points)} — ${when} на ${uah} ₴ на ваш номер${reward.payout.status === 'paid' ? '.' : ', зазвичай протягом 14 робочих днів.'}${left}` };
      }
      // поріг уже позаду, а виплати ще немає (її вирішить власник) — без «з 10», щоб не писати «11 балів з 10»
      if (reward.balance >= reward.payoutPoints) return { head, note: `Дякуємо! Тепер у вас ${pointsCount(reward.balance)}.` };
      return { head, note: `Дякуємо! Тепер у вас ${pointsCount(Math.max(0, reward.balance))} з ${reward.payoutPoints}. ${goal}` };
    }
    case 'short':
      return stopsCounted > 0 ? { head: null, note: `Дякуємо! Бали — від ${minStops} ${fromWord(minStops, 'зупинки', 'зупинок')}, ця поїздка була коротшою.` } : null;
    case 'daily':
      return { head: null, note: `Дякуємо! Сьогодні вже зараховано найбільше поїздок — за цю балів немає. Завтра — знову. ${total}` };
    case 'trip':
      return { head: null, note: `Дякуємо! Цей рейс уже провезли інші пасажири, тож за нього балів немає. ${total}` };
    case 'budget':
      return { head: null, note: 'Дякуємо! Бали цього місяця вже роздано — нові з 1-го числа.' };
    case 'blocked':
      return { head: null, note: 'Бали за поїздки для цього номера призупинено.' };
    case 'void':
      return { head: null, note: 'Бали за цю поїздку анульовано.' };
    default:
      return null;
  }
}

/** Скільки поїздок сьогодні вже зараховано — на екрані згоди, коли денний ліміт вичерпано */
export function dailyUsedText(todayCredited: number, dailyLimit: number): string | null {
  if (dailyLimit <= 0 || todayCredited < dailyLimit) return null;
  return `Сьогодні вже зараховано ${todayCredited} ${ridesWord(todayCredited)} — за нові балів до кінця доби не буде, але допомогти іншим пасажирам можна.`;
}

/** «1 зупинка», «2 зупинки», «5 зупинок» */
export function stopsWord(n: number): string {
  const d = Math.abs(n) % 10;
  const dd = Math.abs(n) % 100;
  if (d === 1 && dd !== 11) return 'зупинка';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'зупинки';
  return 'зупинок';
}

export function stopsCount(n: number): string {
  return `${n} ${stopsWord(n)}`;
}

/** Заголовок підсумку: чим скінчилась поїздка */
export function endTitle(state: Pick<RideState, 'view' | 'lost' | 'cancelled'>): string {
  if (state.cancelled) return 'Поїздку скасовано';
  if (state.lost) return 'Поїздку втрачено';
  const reason: RideEndReason | null = state.view?.endReason ?? null;
  if (reason === 'alighted') return 'Ви вийшли — поїздку завершено';
  if (reason === 'no_boarding') return 'Посадки не побачили';
  return 'Поїздку завершено';
}

/** Пояснення під заголовком підсумку; null — пояснювати нічого */
export function endNote(state: Pick<RideState, 'view' | 'lost' | 'cancelled'>): string | null {
  if (state.cancelled) return null;
  if (state.lost) return 'Сервер не знайшов цієї поїздки. Те, що встигло дійти, збережено.';
  switch (state.view?.endReason) {
    case 'off_route':
      return 'Телефон зійшов з лінії маршруту, тож запис зупинено.';
    case 'stalled':
      return 'Довго без руху — запис зупинено.';
    case 'silent':
      return 'Телефон перестав передавати місце (сторінку згорнули або зник GPS) — запис зупинено.';
    case 'no_boarding':
      return 'Ми так і не побачили, що ви поїхали автобусом цього маршруту.';
    case 'expired':
      return 'Поїздка тривала надто довго — запис зупинено.';
    case 'replaced':
      return 'Ви почали іншу поїздку — цю завершено.';
    default:
      return null;
  }
}

export function failureText(failure: RideFailure | null): string {
  switch (failure) {
    case 'access':
      return 'Поїздки зараз недоступні для цього телефона.';
    case 'route':
      return 'Цього маршруту немає в даних — оновіть сторінку й спробуйте ще раз.';
    case 'limit':
      return 'Забагато поїздок за сьогодні. Спробуйте пізніше.';
    case 'network':
      return 'Немає звʼязку із сервером. Перевірте мережу й спробуйте ще раз.';
    case 'consent':
      return 'Умови поїздок оновились. Оновіть сторінку й почніть ще раз.';
    default:
      return 'Не вдалося почати поїздку.';
  }
}

export function gpsText(gps: GpsState): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  switch (gps) {
    case 'ok':
      return { text: 'GPS: сигнал є', tone: 'ok' };
    case 'weak':
      return { text: 'GPS: слабкий сигнал — тримайте телефон ближче до вікна', tone: 'warn' };
    case 'silent':
      return { text: 'GPS мовчить — тримайте сторінку відкритою, а екран увімкненим', tone: 'warn' };
    case 'denied':
      return { text: 'Браузер не дав доступу до місця. Дозвольте геолокацію для сайту в налаштуваннях і почніть ще раз', tone: 'bad' };
    case 'unavailable':
      return { text: 'Телефон не може визначити місце', tone: 'bad' };
    default:
      return { text: 'Шукаємо сигнал GPS…', tone: 'warn' };
  }
}

/** Рядок про зараховані зупинки: «2 зупинки з 3 · ще одна, і поїздку зараховано» */
export function progressText(view: Pick<RideView, 'stopsCounted' | 'minStops'>): string {
  const { stopsCounted: n, minStops: min } = view;
  if (min <= 0) return `Проїхали: ${stopsCount(n)}`;
  if (n >= min) return `Проїхали: ${stopsCount(n)} — поїздку зараховано`;
  const left = min - n;
  return `${stopsCount(n)} з ${min} · ще ${left === 1 ? 'одна' : left}, і поїздку зараховано`;
}

/** Те саме на корінці завершеної поїздки: «ще одна, і…» там уже не до речі */
export function summaryText(view: Pick<RideView, 'stopsCounted' | 'minStops'>): string {
  const { stopsCounted: n, minStops: min } = view;
  if (min <= 0 || n >= min) return progressText(view);
  return `Проїхали: ${stopsCount(n)} · зараховуємо від ${min}`;
}

export interface LineStop {
  id: string;
  name: string;
}

export interface LineWindowItem extends LineStop {
  state: 'passed' | 'next' | 'ahead';
}

/**
 * Шматок лінії довкола автобуса: остання пройдена зупинка, наступна і ще кілька попереду. `lastStopId` невідомий
 * (щойно сіли) — від зупинки посадки; ні тієї, ні тієї на лінії немає — порожньо.
 */
export function lineWindow(stops: readonly LineStop[], lastStopId: string | null, nextStopId: string | null, ahead = 4): LineWindowItem[] {
  if (!stops.length) return [];
  const nextAt = nextStopId ? stops.findIndex((s) => s.id === nextStopId) : -1;
  let lastAt = lastStopId ? stops.findIndex((s) => s.id === lastStopId) : -1;
  if (lastAt < 0 && nextAt > 0) lastAt = nextAt - 1;
  if (lastAt < 0 && nextAt < 0) return [];
  const from = Math.max(0, lastAt);
  const upcoming = nextAt >= 0 ? nextAt : lastAt + 1;
  return stops.slice(from, Math.max(upcoming, from) + ahead).map((s, i) => {
    const at = from + i;
    return { ...s, state: at < upcoming ? 'passed' : at === upcoming ? 'next' : 'ahead' };
  });
}
