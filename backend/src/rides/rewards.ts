/**
 * «Маячок», фаза 4 (Docs/transport-rides-roadmap.md, «Бали й накрутки»): що поїздка дала в балах і виплати за них.
 * Таблиці `TransportRideReward` (рядок на завершену поїздку людини з номером) і `TransportRidePayout`.
 *
 * **Коли.** Нарахування пишеться при завершенні поїздки (`rides/store.ts` `finishFinalizing`), до `ended`, і повтор
 * нічого не міняє: рядок поїздки один (`cityCode, rideId`). Власник з адмін-токеном без номера рядка не має.
 *
 * **Порядок перевірок:** замало зупинок (`short`) → людину відключено (`blocked`) → межа оплачуваних поїздок на рейс
 * (`trip`) → бюджет місяця (`budget`) → денний ліміт (`daily`). Денний ліміт тримає база: зарахована поїздка займає
 * слот (людина, київська доба старту, номер 1…dailyLimit), тож дві поїздки, що завершуються одночасно в різних
 * контейнерах, одного слота не візьмуть. Межа на рейс і бюджет — підрахунок перед записом: у гонці їх можна
 * перевищити на одну поїздку, і це допустимо (власник бачить усе в адмінці).
 *
 * **Баланс** людини в місті = бали `credited` − бали виплат `due` і `paid`. Дійшов до `payoutPoints` — зʼявляється
 * виплата `due` (одна за раз; `seq` не дає двом поїздкам створити дві виплати за ті самі бали) і повідомлення власникові.
 * Анульована поїздка (`void`) і скасована виплата (`cancelled`) баланс не зменшують і не тримають.
 */
import type { PrismaClient, TransportRidePayout, TransportRideReward } from '@prisma/client';
import { kyivClock } from '../kyiv-time';
import { DEFAULT_REWARD, type RideRewardConfig, type RidesConfig } from './config';
import { ridePoints } from './reward';
import { readRideSummary, type RideSummary } from './session';

export type RewardStatus = 'credited' | 'short' | 'daily' | 'budget' | 'trip' | 'blocked' | 'void';
export type PayoutStatus = 'due' | 'paid' | 'cancelled';

/** Рядок поїздки, з якого рахується нагорода */
export interface RewardRide {
  cityCode: string;
  id: number;
  personId: number | null;
  startedAt: Date;
  stopsCounted: number;
  summary: unknown;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/** Київська доба й місяць старту поїздки */
export function rewardDay(startedAt: Date): { day: string; month: string } {
  const day = kyivClock(startedAt).date;
  return { day, month: day.slice(0, 7) };
}

/**
 * Рейс поїздки для межі на рейс: відрізок із найбільшою кількістю зарахованих зупинок, привʼязаний до рейсу
 * (`<serviceDate>|<tripId>`). Поза графіком — null: такий рейс межі не має.
 */
export function rideTripKey(summary: RideSummary | null): string | null {
  let best: { key: string; stops: number } | null = null;
  for (const leg of summary?.legs ?? []) {
    const trip = leg.binding.trip;
    if (!trip) continue;
    const stops = leg.passes.filter((p) => p.counted).length;
    if (!best || stops > best.stops) best = { key: `${trip.serviceDate}|${trip.tripId}`, stops };
  }
  return best?.key ?? null;
}

export interface RewardInput {
  stops: number;
  blocked: boolean;
  /** уже зарахованих поїздок цього рейсу (на всіх) */
  tripRides: number;
  /** уже нараховано балів у місті за місяць */
  monthPoints: number;
}

/**
 * Рішення до денного ліміту (його вирішує слот у базі): `credited` тут — «можна нараховувати, якщо є вільний слот».
 * `points` — бали за рівнями й у тих, кому не нараховано (скільки було б).
 */
export function rewardDecision(input: RewardInput, cfg: RideRewardConfig): { status: Exclude<RewardStatus, 'daily' | 'void'>; points: number } {
  const points = ridePoints(input.stops, cfg).points;
  if (points <= 0) return { status: 'short', points: 0 };
  if (input.blocked) return { status: 'blocked', points };
  if (cfg.perTripLimit !== null && input.tripRides >= cfg.perTripLimit) return { status: 'trip', points };
  if (cfg.monthlyBudget !== null && input.monthPoints + points > cfg.monthlyBudget) return { status: 'budget', points };
  return { status: 'credited', points };
}

/** Що бачить людина після поїздки (і екран згоди перед нею) */
export interface RewardView {
  status: RewardStatus;
  /** бали цієї поїздки (нараховані чи ні) */
  points: number;
  /** баланс людини зараз (на мить запиту), не «одразу після поїздки» */
  balance: number;
  payoutPoints: number;
  payoutUah: number;
  /**
   * Виплата, яку створило саме це нарахування (поїздка дотягла людину до порогу), якщо вона ще чекає або вже
   * поповнена; null — поїздка до порогу не дотягла (або виплату скасовано). Лише за нею екран обіцяє поповнення.
   */
  payout: { points: number; uah: number; status: 'due' | 'paid' } | null;
}

export interface PersonPoints {
  balance: number;
  /** зарахованих поїздок сьогодні (київська доба) */
  todayCredited: number;
}

/** Баланс з рядків: бали `credited` мінус бали виплат `due` і `paid` */
export function balanceFrom(rewards: Array<Pick<TransportRideReward, 'status' | 'points'>>, payouts: Array<Pick<TransportRidePayout, 'status' | 'points'>>): number {
  const earned = rewards.filter((r) => r.status === 'credited').reduce((sum, r) => sum + r.points, 0);
  const spent = payouts.filter((p) => p.status === 'due' || p.status === 'paid').reduce((sum, p) => sum + p.points, 0);
  return earned - spent;
}

export interface AwardResult {
  reward: TransportRideReward;
  /** виплата, яку створило саме це нарахування (людина дійшла до порогу) */
  payout: TransportRidePayout | null;
}

export function createRideRewards(prisma: PrismaClient) {
  const rewardOf = (cityCode: string, rideId: number) => prisma.transportRideReward.findFirst({ where: { cityCode, rideId } });

  async function balanceOf(cityCode: string, personId: number): Promise<number> {
    const [rewards, payouts] = await Promise.all([
      prisma.transportRideReward.findMany({ where: { cityCode, personId, status: 'credited' }, select: { status: true, points: true } }),
      prisma.transportRidePayout.findMany({ where: { cityCode, personId, status: { in: ['due', 'paid'] } }, select: { status: true, points: true } }),
    ]);
    return balanceFrom(rewards, payouts);
  }

  async function pointsOf(cityCode: string, personId: number, now: Date): Promise<PersonPoints> {
    const { day } = rewardDay(now);
    const [balance, todayCredited] = await Promise.all([
      balanceOf(cityCode, personId),
      prisma.transportRideReward.count({ where: { cityCode, personId, day, status: 'credited' } }),
    ]);
    return { balance, todayCredited };
  }

  /**
   * Баланс дійшов до порогу — виплата `due` (одна на виклик); у гонці другий бачить меншу решту й не створює.
   * Спершу номер останньої виплати, потім баланс: виплата, записана між ними, впреться в той самий `seq` (P2002 → ще
   * раз), а записана раніше вже є в балансі. Навпаки (баланс, потім номер) дві поїздки створили б дві виплати.
   * `rideId` — поїздка, чиє нарахування дотягло до порогу: за ним підсумок поїздки обіцяє поповнення (`payoutOf`).
   */
  async function maybePayout(cityCode: string, personId: number, rideId: number, cfg: RideRewardConfig): Promise<TransportRidePayout | null> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const last = await prisma.transportRidePayout.findFirst({ where: { cityCode, personId }, orderBy: { seq: 'desc' }, select: { seq: true } });
      if ((await balanceOf(cityCode, personId)) < cfg.payoutPoints) return null;
      try {
        return await prisma.transportRidePayout.create({
          data: { cityCode, personId, rideId, seq: (last?.seq ?? 0) + 1, points: cfg.payoutPoints, uah: cfg.payoutUah, status: 'due' },
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
    return null;
  }

  /**
   * Нагорода за завершену поїздку. Повтор (той самий рядок поїздки) повертає вже записане й виплати не створює.
   * null — поїздка без людини (власник з адмін-токеном).
   */
  async function award(ride: RewardRide, cfg: Pick<RidesConfig, 'reward' | 'blocked'>, phone: string | null): Promise<AwardResult | null> {
    if (ride.personId == null) return null;
    const known = await rewardOf(ride.cityCode, ride.id);
    if (known) return { reward: known, payout: null };
    const personId = ride.personId;
    const { day, month } = rewardDay(ride.startedAt);
    const tripKey = rideTripKey(readRideSummary(ride.summary));
    const [tripRides, monthRows] = await Promise.all([
      tripKey ? prisma.transportRideReward.count({ where: { cityCode: ride.cityCode, tripKey, status: 'credited' } }) : Promise.resolve(0),
      cfg.reward.monthlyBudget !== null
        ? prisma.transportRideReward.findMany({ where: { cityCode: ride.cityCode, month, status: 'credited' }, select: { points: true } })
        : Promise.resolve([] as Array<{ points: number }>),
    ]);
    const decision = rewardDecision(
      {
        stops: ride.stopsCounted,
        blocked: !!phone && cfg.blocked.includes(phone),
        tripRides,
        monthPoints: monthRows.reduce((sum, r) => sum + r.points, 0),
      },
      cfg.reward,
    );
    const base = { cityCode: ride.cityCode, rideId: ride.id, personId, day, month, points: decision.points, stops: ride.stopsCounted, tripKey };
    /** Записати рядок; `created` — записав саме цей виклик. 'slot' — слот доби зайнято іншою поїздкою людини */
    const write = async (data: typeof base & { status: RewardStatus; slot: number | null }): Promise<{ reward: TransportRideReward; created: boolean } | 'slot'> => {
      try {
        return { reward: await prisma.transportRideReward.create({ data }), created: true };
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        // поїздку вже записав інший контейнер — його рядок і є відповідь; інакше зайнято слот
        const again = await rewardOf(ride.cityCode, ride.id);
        if (again) return { reward: again, created: false };
        if (data.slot === null) throw e;
        return 'slot';
      }
    };
    const final = async (status: RewardStatus): Promise<AwardResult> => {
      const done = await write({ ...base, status, slot: null });
      if (done === 'slot') throw new Error('Маячок: нагорода без слота не може впертися в слот');
      return { reward: done.reward, payout: null };
    };
    if (decision.status !== 'credited') return final(decision.status);
    for (let slot = 1; slot <= cfg.reward.dailyLimit; slot++) {
      const done = await write({ ...base, status: 'credited', slot });
      if (done === 'slot') continue;
      // виплату перевіряє лише той, хто нарахував: повтор завершення другої не створить
      return { reward: done.reward, payout: done.created ? await maybePayout(ride.cityCode, personId, ride.id, cfg.reward) : null };
    }
    return final('daily');
  }

  /**
   * Виплата, яку створило нарахування поїздки (`TransportRidePayout.rideId`, пише `maybePayout`). Нарахування, що не
   * `credited`, поповнення не обіцяє; скасована виплата — теж.
   */
  async function payoutOf(reward: TransportRideReward): Promise<RewardView['payout']> {
    if (reward.status !== 'credited') return null;
    const payout = await prisma.transportRidePayout.findFirst({
      where: { cityCode: reward.cityCode, personId: reward.personId, rideId: reward.rideId, status: { in: ['due', 'paid'] } },
      orderBy: { id: 'asc' },
    });
    return payout ? { points: payout.points, uah: payout.uah, status: payout.status as 'due' | 'paid' } : null;
  }

  /** Що людина бачить після поїздки; null — поїздка без нагороди (власник без номера) */
  async function viewOf(cityCode: string, rideId: number, cfg: Pick<RidesConfig, 'reward'>): Promise<RewardView | null> {
    const reward = await rewardOf(cityCode, rideId);
    if (!reward) return null;
    const [balance, payout] = await Promise.all([balanceOf(cityCode, reward.personId), payoutOf(reward)]);
    return {
      status: reward.status as RewardStatus,
      points: reward.points,
      balance,
      payoutPoints: cfg.reward.payoutPoints,
      payoutUah: cfg.reward.payoutUah,
      payout,
    };
  }

  /**
   * Адмінка: анулювати нарахування поїздки (`void`) або повернути анульоване; інше — null.
   * Анульована поїздка звільняє слот доби (як і будь-який рядок без балів), тож людина бачить у `todayCredited` рівно
   * те, що ще може отримати. Повернення бере вільний слот тієї доби; вільного немає — повертає без слота (рішення
   * власника важить більше за денний ліміт).
   */
  async function setVoid(
    cityCode: string,
    rideId: number,
    action: 'void' | 'restore',
    reason: string | null,
    now: Date,
    dailyLimit: number = DEFAULT_REWARD.dailyLimit,
  ): Promise<TransportRideReward | null> {
    const reward = await rewardOf(cityCode, rideId);
    if (!reward) return null;
    if (action === 'void') {
      if (reward.status !== 'credited') return null;
      await prisma.transportRideReward.updateMany({ where: { cityCode, id: reward.id, status: 'credited' }, data: { status: 'void', slot: null, voidedAt: now, voidReason: reason } });
      return rewardOf(cityCode, rideId);
    }
    if (reward.status !== 'void') return null;
    const restore = (slot: number | null) =>
      prisma.transportRideReward.updateMany({ where: { cityCode, id: reward.id, status: 'void' }, data: { status: 'credited', slot, voidedAt: null, voidReason: null } });
    const day = await prisma.transportRideReward.findMany({ where: { cityCode, personId: reward.personId, day: reward.day }, select: { slot: true } });
    const taken = new Set(day.map((r) => r.slot).filter((s): s is number => s !== null));
    for (let slot = 1; slot <= dailyLimit; slot++) {
      if (taken.has(slot)) continue;
      try {
        await restore(slot);
        return rewardOf(cityCode, rideId);
      } catch (e) {
        // слот щойно зайняла інша поїздка людини — наступний
        if (!isUniqueViolation(e)) throw e;
      }
    }
    await restore(null);
    return rewardOf(cityCode, rideId);
  }

  /** Адмінка: виплату поповнено (`paid`) або скасовано (`cancelled`, бали повертаються в баланс); інше — null */
  async function setPayout(cityCode: string, id: number, action: 'paid' | 'cancel', note: string | null, now: Date): Promise<TransportRidePayout | null> {
    const status: PayoutStatus = action === 'paid' ? 'paid' : 'cancelled';
    const { count } = await prisma.transportRidePayout.updateMany({
      where: { cityCode, id, status: 'due' },
      data: { status, ...(action === 'paid' ? { paidAt: now } : {}), ...(note ? { note } : {}) },
    });
    if (!count) return null;
    return prisma.transportRidePayout.findFirst({ where: { cityCode, id } });
  }

  return { award, rewardOf, viewOf, balanceOf, pointsOf, setVoid, setPayout };
}

export type RideRewards = ReturnType<typeof createRideRewards>;

/** Скільки людей і поїздок у журналі адмінки не більше за це */
const OVERVIEW_REWARDS_MAX = 5000;

export interface RewardsOverview {
  cityCode: string;
  month: string;
  rules: RideRewardConfig;
  /** нараховано балів за місяць у місті й межа (null — без межі) */
  budget: { used: number; limit: number | null };
  people: Array<{
    personId: number;
    phone: string | null;
    name: string | null;
    blocked: boolean;
    rides: number;
    credited: number;
    earned: number;
    paid: number;
    due: number;
    balance: number;
    lastAt: string;
  }>;
  payouts: Array<{ id: number; personId: number; phone: string | null; seq: number; points: number; uah: number; status: string; note: string | null; createdAt: string; paidAt: string | null }>;
  recent: Array<{ rideId: number; personId: number; phone: string | null; day: string; status: string; points: number; stops: number; voidReason: string | null; createdAt: string }>;
  truncated: boolean;
}

/** Адмінка «Бали»: люди з балансом, виплати (спершу ті, що чекають), останні нарахування */
export async function rewardsOverview(prisma: PrismaClient, cityCode: string, cfg: Pick<RidesConfig, 'reward' | 'blocked'>, now: Date): Promise<RewardsOverview> {
  const { month } = rewardDay(now);
  // список і журнал — останні рядки; суми (баланс, бюджет) — завжди з усіх рядків, інакше давні виплати випали б із балансу
  const [rewards, latestPayouts, duePayouts, monthRows] = await Promise.all([
    prisma.transportRideReward.findMany({ where: { cityCode }, orderBy: { id: 'desc' }, take: OVERVIEW_REWARDS_MAX + 1 }),
    prisma.transportRidePayout.findMany({ where: { cityCode }, orderBy: { id: 'desc' }, take: 500 }),
    prisma.transportRidePayout.findMany({ where: { cityCode, status: 'due' }, orderBy: { id: 'desc' } }),
    prisma.transportRideReward.findMany({ where: { cityCode, month, status: 'credited' }, select: { points: true } }),
  ]);
  const truncated = rewards.length > OVERVIEW_REWARDS_MAX;
  const rows = rewards.slice(0, OVERVIEW_REWARDS_MAX);
  // виплати, що чекають, — усі, хоч би якими давніми вони були
  const payouts = [...new Map([...duePayouts, ...latestPayouts].map((p) => [p.id, p])).values()];
  const personIds = [...new Set([...rows.map((r) => r.personId), ...payouts.map((p) => p.personId)])];
  const [persons, personRewards, personPayouts] = personIds.length
    ? await Promise.all([
        prisma.person.findMany({ where: { id: { in: personIds } }, select: { id: true, phoneNormalized: true, fullName: true } }),
        prisma.transportRideReward.findMany({ where: { cityCode, personId: { in: personIds } }, select: { personId: true, status: true, points: true, createdAt: true } }),
        prisma.transportRidePayout.findMany({ where: { cityCode, personId: { in: personIds } }, select: { personId: true, status: true, points: true, createdAt: true } }),
      ])
    : [[], [], []];
  const personOf = new Map(persons.map((p) => [p.id, p]));
  const phoneOf = (id: number) => personOf.get(id)?.phoneNormalized ?? null;
  const people = personIds
    .map((personId) => {
      const own = personRewards.filter((r) => r.personId === personId);
      const ownPayouts = personPayouts.filter((p) => p.personId === personId);
      const credited = own.filter((r) => r.status === 'credited');
      const phone = phoneOf(personId);
      const last = [...own.map((r) => r.createdAt), ...ownPayouts.map((p) => p.createdAt)].reduce((max, d) => (d > max ? d : max), new Date(0));
      return {
        personId,
        phone,
        name: personOf.get(personId)?.fullName ?? null,
        blocked: !!phone && cfg.blocked.includes(phone),
        rides: own.length,
        credited: credited.length,
        earned: credited.reduce((sum, r) => sum + r.points, 0),
        paid: ownPayouts.filter((p) => p.status === 'paid').reduce((sum, p) => sum + p.points, 0),
        due: ownPayouts.filter((p) => p.status === 'due').reduce((sum, p) => sum + p.points, 0),
        balance: balanceFrom(own, ownPayouts),
        lastAt: last.toISOString(),
      };
    })
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  const order: Record<string, number> = { due: 0, paid: 1, cancelled: 2 };
  return {
    cityCode,
    month,
    rules: cfg.reward,
    budget: { used: monthRows.reduce((sum, r) => sum + r.points, 0), limit: cfg.reward.monthlyBudget },
    people,
    payouts: [...payouts]
      .sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || b.id - a.id)
      .map((p) => ({
        id: p.id,
        personId: p.personId,
        phone: phoneOf(p.personId),
        seq: p.seq,
        points: p.points,
        uah: p.uah,
        status: p.status,
        note: p.note,
        createdAt: p.createdAt.toISOString(),
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
      })),
    recent: rows.slice(0, 100).map((r) => ({
      rideId: r.rideId,
      personId: r.personId,
      phone: phoneOf(r.personId),
      day: r.day,
      status: r.status,
      points: r.points,
      stops: r.stops,
      voidReason: r.voidReason,
      createdAt: r.createdAt.toISOString(),
    })),
    truncated,
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** +380 67 123 45 67 */
export function ridePhoneText(phone: string): string {
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${phone}`;
}

/** Повідомлення власникові в адмін-чат: людина набрала поріг — поповнити мобільний */
export function payoutAlertHtml(input: {
  payout: Pick<TransportRidePayout, 'points' | 'uah' | 'seq' | 'cityCode'>;
  personId: number;
  phone: string | null;
  name: string | null;
  credited: number;
  adminUrl: string;
}): string {
  const who = [input.name ? esc(input.name) : null, input.phone ? `<code>${esc(ridePhoneText(input.phone))}</code>` : null].filter(Boolean).join(' · ');
  return [
    `🎯 <b>Маячок: ${input.payout.points} балів — поповнити ${input.payout.uah} ₴</b>`,
    `${who || 'без номера'} (Person #${input.personId}), виплата № ${input.payout.seq}, ${esc(input.payout.cityCode)}`,
    `Зарахованих поїздок: ${input.credited}`,
    `Поповнили — позначте «Виплачено»: ${esc(input.adminUrl)}`,
  ].join('\n');
}
