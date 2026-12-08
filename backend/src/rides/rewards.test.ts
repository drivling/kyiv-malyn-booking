/**
 * «Маячок», фаза 4: бали за поїздку — чисті правила й записи в базі (`transport-test-store.ts`): денний ліміт слотом,
 * гонка двох завершень, бюджет місяця, межа на рейс, поріг виплати, анулювання й журнал адмінки.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_REWARD, DEFAULT_RIDES_CONFIG, type RidesConfig } from './config';
import { balanceFrom, createRideRewards, payoutAlertHtml, rewardDay, rewardDecision, rewardsOverview, rideTripKey, type RewardRide } from './rewards';
import type { RideSummary } from './session';
import { createTransportTestStore } from '../transport-test-store';

const DAY = new Date('2026-12-08T08:00:00Z');
const cfgWith = (reward: Partial<RidesConfig['reward']> = {}, blocked: string[] = []) => ({ reward: { ...DEFAULT_REWARD, ...reward }, blocked });

/** Підсумок із відрізками: [рейс або null, зарахованих зупинок] */
function summary(legs: Array<[string | null, number]>): RideSummary {
  return {
    v: 1,
    legs: legs.map(([tripId, stops]) => ({
      key: 'there',
      passes: Array.from({ length: stops + 1 }, (_, i) => ({ counted: i > 0 })),
      binding: { trip: tripId ? { tripId, serviceDate: '2026-12-08' } : null },
    })),
  } as unknown as RideSummary;
}

let nextRide = 100;
const ride = (personId: number | null, stops: number, patch: Partial<RewardRide> = {}): RewardRide => ({
  cityCode: 'Malyn',
  id: nextRide++,
  personId,
  startedAt: DAY,
  stopsCounted: stops,
  summary: summary([['11-07', stops]]),
  ...patch,
});

function db() {
  const store = createTransportTestStore({
    person: [
      { id: 7, phoneNormalized: '380671112233', fullName: 'Оля <тест>' },
      { id: 8, phoneNormalized: '380509998877', fullName: null },
    ],
  });
  return { store, rewards: createRideRewards(store.prisma), rows: () => store.tables.transportRideReward, payouts: () => store.tables.transportRidePayout };
}

describe('правила (чисті)', () => {
  it('порядок перевірок: замало зупинок → відключено → межа на рейс → бюджет; інакше — нараховувати', () => {
    const base = { stops: 6, blocked: false, tripRides: 0, monthPoints: 0 };
    expect(rewardDecision(base, DEFAULT_REWARD)).toEqual({ status: 'credited', points: 2 });
    expect(rewardDecision({ ...base, stops: 4 }, DEFAULT_REWARD)).toEqual({ status: 'credited', points: 1 });
    expect(rewardDecision({ ...base, stops: 2, blocked: true }, DEFAULT_REWARD)).toEqual({ status: 'short', points: 0 });
    expect(rewardDecision({ ...base, blocked: true, tripRides: 9 }, DEFAULT_REWARD)).toEqual({ status: 'blocked', points: 2 });
    expect(rewardDecision({ ...base, tripRides: 3, monthPoints: 999 }, DEFAULT_REWARD)).toEqual({ status: 'trip', points: 2 });
    expect(rewardDecision({ ...base, tripRides: 2, monthPoints: 299 }, DEFAULT_REWARD)).toEqual({ status: 'budget', points: 2 });
    expect(rewardDecision({ ...base, monthPoints: 298 }, DEFAULT_REWARD)).toEqual({ status: 'credited', points: 2 });
    // без меж
    expect(rewardDecision({ ...base, tripRides: 99, monthPoints: 1e6 }, { ...DEFAULT_REWARD, perTripLimit: null, monthlyBudget: null }).status).toBe('credited');
  });

  it('рейс поїздки — відрізок із найбільшою кількістю зупинок, привʼязаний до рейсу; поза графіком — без рейсу', () => {
    expect(rideTripKey(summary([['11-07', 2], ['11-08', 5]]))).toBe('2026-12-08|11-08');
    expect(rideTripKey(summary([[null, 6], ['11-07', 1]]))).toBe('2026-12-08|11-07');
    expect(rideTripKey(summary([[null, 6]]))).toBeNull();
    expect(rideTripKey(null)).toBeNull();
  });

  it('доба й місяць — київські', () => {
    expect(rewardDay(new Date('2026-12-08T21:59:00Z'))).toEqual({ day: '2026-12-08', month: '2026-12' });
    expect(rewardDay(new Date('2026-12-31T22:30:00Z'))).toEqual({ day: '2027-01-01', month: '2027-01' });
  });

  it('баланс: нараховане мінус виплати, що чекають і виплачені; анульоване й скасоване не рахуються', () => {
    const rewards = [
      { status: 'credited', points: 2 },
      { status: 'credited', points: 1 },
      { status: 'void', points: 2 },
      { status: 'daily', points: 2 },
    ];
    expect(balanceFrom(rewards, [{ status: 'paid', points: 1 }, { status: 'cancelled', points: 3 }])).toBe(2);
    expect(balanceFrom(rewards, [{ status: 'due', points: 3 }])).toBe(0);
  });

  it('повідомлення власникові: бали, сума, номер; імʼя екрановане', () => {
    const html = payoutAlertHtml({
      payout: { points: 10, uah: 100, seq: 2, cityCode: 'Malyn' },
      personId: 7,
      phone: '380671112233',
      name: 'Оля <тест>',
      credited: 8,
      adminUrl: 'https://malin.kiev.ua/admin/route-schedule/rides?city=Malyn#rewards',
    });
    expect(html).toContain('10 балів — поповнити 100 ₴');
    expect(html).toContain('+380 67 111 22 33');
    expect(html).toContain('Оля &lt;тест&gt;');
    expect(html).toContain('виплата № 2');
    expect(html).not.toContain('<тест>');
  });
});

describe('нарахування в базі', () => {
  it('рядок на поїздку: повтор нічого не міняє; поїздка без людини — без рядка', async () => {
    const { rewards, rows } = db();
    const r = ride(7, 6);
    const first = await rewards.award(r, cfgWith(), '380671112233');
    expect(first?.reward).toMatchObject({ cityCode: 'Malyn', rideId: r.id, personId: 7, day: '2026-12-08', month: '2026-12', slot: 1, status: 'credited', points: 2, stops: 6, tripKey: '2026-12-08|11-07' });
    const again = await rewards.award(r, cfgWith(), '380671112233');
    expect(again?.reward.id).toBe(first?.reward.id);
    expect(rows()).toHaveLength(1);
    expect(await rewards.award(ride(null, 6), cfgWith(), null)).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('денний ліміт: дві поїздки за добу з балами, третя — `daily`; наступна доба — знову слот 1', async () => {
    const { rewards } = db();
    const cfg = cfgWith({ perTripLimit: null });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await rewards.award(ride(7, 4), cfg, null))!.reward);
    expect(statuses.map((r) => [r.status, r.slot, r.points])).toEqual([
      ['credited', 1, 1],
      ['credited', 2, 1],
      ['daily', null, 1],
    ]);
    const tomorrow = await rewards.award(ride(7, 4, { startedAt: new Date('2026-12-09T06:00:00Z') }), cfg, null);
    expect(tomorrow?.reward).toMatchObject({ status: 'credited', slot: 1, day: '2026-12-09' });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(3);
  });

  it('три поїздки однієї людини завершуються одночасно: слотів два, а не один і не три', async () => {
    const { rewards, rows } = db();
    const cfg = cfgWith({ perTripLimit: null });
    const done = await Promise.all([ride(7, 4), ride(7, 4), ride(7, 4)].map((r) => rewards.award(r, cfg, null)));
    expect(done.map((d) => d!.reward.status).sort()).toEqual(['credited', 'credited', 'daily']);
    expect(rows().filter((r) => r.status === 'credited').map((r) => r.slot).sort()).toEqual([1, 2]);
  });

  it('замало зупинок — `short` без балів; відключений номер — `blocked` і баланс не росте', async () => {
    const { rewards } = db();
    expect((await rewards.award(ride(7, 2), cfgWith(), '380671112233'))!.reward).toMatchObject({ status: 'short', points: 0, slot: null });
    expect((await rewards.award(ride(7, 6), cfgWith({}, ['380671112233']), '380671112233'))!.reward).toMatchObject({ status: 'blocked', points: 2, slot: null });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(0);
  });

  it('бюджет місяця на всіх і межа оплачуваних поїздок на рейс', async () => {
    const { rewards } = db();
    const budget = cfgWith({ monthlyBudget: 3, perTripLimit: null });
    expect((await rewards.award(ride(7, 6), budget, null))!.reward.status).toBe('credited');
    expect((await rewards.award(ride(8, 6), budget, null))!.reward.status).toBe('budget');
    // наступний місяць — бюджет знову повний
    expect((await rewards.award(ride(8, 6, { startedAt: new Date('2027-01-02T08:00:00Z') }), budget, null))!.reward.status).toBe('credited');

    const { rewards: r2 } = db();
    const perTrip = cfgWith({ perTripLimit: 1 });
    expect((await r2.award(ride(7, 6), perTrip, null))!.reward.status).toBe('credited');
    expect((await r2.award(ride(8, 6), perTrip, null))!.reward.status).toBe('trip');
    // рейс поза графіком межі не має
    expect((await r2.award(ride(8, 6, { summary: summary([[null, 6]]) }), perTrip, null))!.reward.status).toBe('credited');
  });

  it('поріг виплати: виплата `due` з тим, хто нарахував; дві поїздки, що перейшли поріг одночасно, — одна виплата', async () => {
    const { rewards, payouts } = db();
    const cfg = cfgWith({ payoutPoints: 3, payoutUah: 30, perTripLimit: null });
    expect((await rewards.award(ride(7, 6), cfg, null))!.payout).toBeNull();
    const second = await rewards.award(ride(7, 6), cfg, null);
    expect(second?.payout).toMatchObject({ cityCode: 'Malyn', personId: 7, seq: 1, points: 3, uah: 30, status: 'due' });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(1);
    // повтор завершення тієї самої поїздки виплати не створює
    expect((await rewards.award({ ...ride(7, 6), id: second!.reward.rideId }, cfg, null))!.payout).toBeNull();

    const race = db();
    const both = await Promise.all([ride(8, 6), ride(8, 6)].map((r) => race.rewards.award(r, cfg, null)));
    expect(both.filter((b) => b?.payout)).toHaveLength(1);
    expect(race.payouts()).toHaveLength(1);
    expect(await race.rewards.balanceOf('Malyn', 8)).toBe(1);
    expect(payouts()).toHaveLength(1);
  });

  it('гонка: інша поїздка записала виплату, поки ця читала баланс і номер, — друга виплата за ті самі бали не зʼявляється', async () => {
    const { store, payouts } = db();
    const raw = store.prisma.transportRidePayout;
    let hooked = false;
    // перший погляд на номер останньої виплати: саме перед ним інша поїздка тієї людини встигла записати свою
    const payoutModel = {
      ...raw,
      findFirst: async (args: Parameters<typeof raw.findFirst>[0]) => {
        if (!hooked) {
          hooked = true;
          await raw.create({ data: { cityCode: 'Malyn', personId: 8, seq: 1, points: 2, uah: 20, status: 'due' } });
        }
        return raw.findFirst(args);
      },
    };
    const prisma = new Proxy(store.prisma, { get: (target, key) => (key === 'transportRidePayout' ? payoutModel : Reflect.get(target, key)) });
    const rewards = createRideRewards(prisma);
    const done = await rewards.award(ride(8, 6), cfgWith({ payoutPoints: 2, payoutUah: 20, perTripLimit: null }), null);
    expect(done?.reward).toMatchObject({ status: 'credited', points: 2 });
    expect(done?.payout).toBeNull();
    expect(payouts()).toHaveLength(1);
  });

  it('анульована поїздка звільняє слот доби; повернення бере вільний, а без вільного — повертає без слота', async () => {
    const { rewards, rows } = db();
    const cfg = cfgWith({ perTripLimit: null, payoutPoints: 100 });
    const first = await rewards.award(ride(7, 6), cfg, null);
    await rewards.award(ride(7, 6), cfg, null);
    expect(await rewards.pointsOf('Malyn', 7, DAY)).toMatchObject({ todayCredited: 2 });
    await rewards.setVoid('Malyn', first!.reward.rideId, 'void', 'машина', DAY);
    expect(rows().find((r) => r.rideId === first!.reward.rideId)).toMatchObject({ status: 'void', slot: null });
    expect(await rewards.pointsOf('Malyn', 7, DAY)).toMatchObject({ todayCredited: 1 });
    // слот, який звільнила анульована, — знову доступний
    const third = await rewards.award(ride(7, 6), cfg, null);
    expect(third?.reward).toMatchObject({ status: 'credited', slot: 1 });
    // обидва слоти зайняті — повернення без слота (рішення власника, не ліміт)
    expect(await rewards.setVoid('Malyn', first!.reward.rideId, 'restore', null, DAY, 2)).toMatchObject({ status: 'credited', slot: null });
    expect(await rewards.pointsOf('Malyn', 7, DAY)).toMatchObject({ todayCredited: 3 });
  });

  it('адмінка: анулювати й повернути бали; виплату — поповнено або скасовано (бали повертаються)', async () => {
    const { rewards } = db();
    const cfg = cfgWith({ payoutPoints: 2, perTripLimit: null });
    const done = await rewards.award(ride(7, 6), cfg, null);
    const payoutId = done!.payout!.id;
    expect(await rewards.balanceOf('Malyn', 7)).toBe(0);
    expect(await rewards.setPayout('Malyn', payoutId, 'cancel', 'помилка', DAY)).toMatchObject({ status: 'cancelled', note: 'помилка' });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(2);
    // виплата, що вже не чекає, — null
    expect(await rewards.setPayout('Malyn', payoutId, 'paid', null, DAY)).toBeNull();
    expect(await rewards.setPayout('Korosten', payoutId, 'paid', null, DAY)).toBeNull();

    const rideId = done!.reward.rideId;
    expect(await rewards.setVoid('Malyn', rideId, 'void', 'машина, не автобус', DAY)).toMatchObject({ status: 'void', voidReason: 'машина, не автобус' });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(0);
    expect(await rewards.setVoid('Malyn', rideId, 'void', null, DAY)).toBeNull();
    expect(await rewards.setVoid('Malyn', rideId, 'restore', null, DAY)).toMatchObject({ status: 'credited', voidReason: null });
    expect(await rewards.balanceOf('Malyn', 7)).toBe(2);

    const next = await rewards.award(ride(7, 6), cfg, null);
    expect(next?.payout?.seq).toBe(2);
    expect(await rewards.setPayout('Malyn', next!.payout!.id, 'paid', null, DAY)).toMatchObject({ status: 'paid', paidAt: DAY });
  });

  it('підсумок поїздки обіцяє поповнення лише тій поїздці, що створила виплату; від’ємний баланс після анулювання — не обіцянка', async () => {
    const { rewards } = db();
    const cfg = cfgWith({ payoutPoints: 2, payoutUah: 20, perTripLimit: null });
    const first = await rewards.award(ride(7, 6), cfg, null);
    expect(first?.payout).toMatchObject({ rideId: first!.reward.rideId, status: 'due' });
    expect(await rewards.viewOf('Malyn', first!.reward.rideId, cfg)).toMatchObject({ status: 'credited', balance: 0, payout: { points: 2, uah: 20, status: 'due' } });
    // бали поїздки, що вже пішли у виплату, анулювали: баланс −2
    await rewards.setVoid('Malyn', first!.reward.rideId, 'void', 'машина', DAY);
    expect(await rewards.viewOf('Malyn', first!.reward.rideId, cfg)).toMatchObject({ status: 'void', payout: null });
    const next = await rewards.award(ride(7, 4), cfgWith({ payoutPoints: 2, payoutUah: 20, perTripLimit: null, tiers: [{ minStops: 3, points: 1 }] }), null);
    expect(next?.payout).toBeNull();
    // баланс (−1) менший за бали поїздки (1), але виплати ця поїздка не створила
    expect(await rewards.viewOf('Malyn', next!.reward.rideId, cfg)).toMatchObject({ status: 'credited', points: 1, balance: -1, payout: null });
    // скасована виплата — теж не обіцянка
    await rewards.setPayout('Malyn', first!.payout!.id, 'cancel', null, DAY);
    await rewards.setVoid('Malyn', first!.reward.rideId, 'restore', null, DAY, 5);
    expect(await rewards.viewOf('Malyn', first!.reward.rideId, cfg)).toMatchObject({ status: 'credited', payout: null });
  });

  it('журнал адмінки: баланс і виплата, що чекає, — з усіх рядків, навіть коли виплат більше за 500', async () => {
    const reward = (id: number, personId: number, points: number) => ({ cityCode: 'Malyn', id, rideId: id, personId, day: '2026-12-01', month: '2026-12', slot: null, status: 'credited', points, stops: 6, tripKey: null, createdAt: DAY });
    const store = createTransportTestStore({
      person: [
        { id: 7, phoneNormalized: '380671112233', fullName: null },
        { id: 8, phoneNormalized: '380509998877', fullName: null },
      ],
      transportRideReward: [reward(1, 7, 10), reward(2, 8, 600)],
      // найдавніша — виплата людини 7, що чекає; за нею 600 виплачених людини 8
      transportRidePayout: [
        { cityCode: 'Malyn', id: 1, personId: 7, seq: 1, points: 10, uah: 100, status: 'due', createdAt: DAY },
        ...Array.from({ length: 600 }, (_, i) => ({ cityCode: 'Malyn', id: i + 2, personId: 8, seq: i + 1, points: 1, uah: 10, status: 'paid', createdAt: DAY })),
      ],
    });
    const view = await rewardsOverview(store.prisma, 'Malyn', { reward: DEFAULT_REWARD, blocked: [] }, DAY);
    expect(view.payouts[0]).toMatchObject({ personId: 7, status: 'due' });
    expect(view.people.find((p) => p.personId === 7)).toMatchObject({ balance: 0, due: 10 });
    expect(view.people.find((p) => p.personId === 8)).toMatchObject({ balance: 0, paid: 600 });
    expect(view.budget.used).toBe(610);
  });

  it('журнал адмінки: люди з балансом і номером, виплати — спершу ті, що чекають, бюджет місяця', async () => {
    const { store, rewards } = db();
    const cfg = { ...cfgWith({ payoutPoints: 2, perTripLimit: null }), ...DEFAULT_RIDES_CONFIG, reward: { ...DEFAULT_REWARD, payoutPoints: 2, perTripLimit: null }, blocked: ['380509998877'] };
    const a = await rewards.award(ride(7, 6), cfg, null);
    await rewards.setPayout('Malyn', a!.payout!.id, 'paid', null, DAY);
    await rewards.award(ride(7, 6), cfg, null);
    await rewards.award(ride(8, 4), cfg, null);
    const view = await rewardsOverview(store.prisma, 'Malyn', cfg, DAY);
    expect(view.month).toBe('2026-12');
    expect(view.budget).toEqual({ used: 5, limit: 300 });
    expect(view.payouts.map((p) => [p.status, p.seq])).toEqual([
      ['due', 2],
      ['paid', 1],
    ]);
    const ola = view.people.find((p) => p.personId === 7);
    expect(ola).toMatchObject({ phone: '380671112233', name: 'Оля <тест>', rides: 2, credited: 2, earned: 4, paid: 2, due: 2, balance: 0, blocked: false });
    expect(view.people.find((p) => p.personId === 8)).toMatchObject({ balance: 1, blocked: true });
    expect(view.recent).toHaveLength(3);
  });
});
