/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): поїздки в базі — старт, пакети точок, перерахунок,
 * завершення й сторож. Таблиці `TransportRide`, `TransportRideFix`, точки пасажира в `TransportVehiclePosition`
 * (`source: 'rider'`). Кожен запит обмежений містом (`cityCode`).
 *
 * **Без стану в памʼяті.** Пакет точок дописується в сирі точки (повтор за `(rideId, deviceAt)` пропускається),
 * після чого стан поїздки рахується цілком з усіх її точок (`session.ts` → `track.ts`) і пишеться умовним записом
 * за `version`. Хто програв (інший контейнер під час деплою, повтор запиту) — читає наново й рахує ще раз, тож
 * запис ніколи не затирає новіший стан старішим, а порядок і повтори пакетів результату не міняють.
 *
 * **Дірка в треку.** Пакети, що копились без мережі, можуть прийти не по порядку: новіший — раніше за старший.
 * Тоді в треку на мить зʼявляється розрив, довший за `silentSec`, і розбір каже «кінець». Такий кінець не
 * остаточний, поки точкам з-за дірки менше `HOLE_GRACE_MS` на сервері: старший пакет ще може її закрити.
 *
 * **«Схоже, ви вийшли».** Вихід (`alighted`) поїздку одразу не завершує: ще `session.alightHoldSec` від миті, коли
 * сервер уперше його побачив (`alight.seenAt` у підсумку — не мить точки GPS: пакет міг прийти із запізненням, а
 * людина має встигнути відповісти), вона жива — автобус міг повзти від зупинки в заторі зі швидкістю пішохода. Нові точки
 * зі швидкістю транспорту повертають «їде» самі; людина може відповісти «Так» («Завершити») або «Ні, я ще їду»
 * (`stillRidingAt` у пакеті → `TransportRide.stillRidingAt`: вихід, підтверджений не пізніше, розбір не бере). Без
 * відповіді поїздка завершується наступним перерахунком після строку — пакетом або сторожем.
 *
 * **Поїздка, яку не розібрати** (план іншої версії після деплою, зіпсований рядок, помилка розбору) не лишається
 * активною назавжди: вона завершується як `expired` з тим, що вже зараховано, без треку.
 *
 * **Завершення** — із захопленням і повторюване: `active` → `finalizing` тим самим умовним записом (разом із
 * замороженим підсумком і прорідженим треком) → точки пасажира в `TransportVehiclePosition` (повтор пропускається)
 * → `ended` → видалення сирих точок. Що б не впало посередині, сторож (`watch`) доробить із того самого рядка.
 * Після захоплення поїздка не міняється: пізній пакет отримує підсумок і нічого не пише. Між точками й `ended` —
 * нагорода (`rides/rewards.ts`, рядок на поїздку, повтор нічого не міняє) і подія `ride` у базі людей (ключ — номер
 * поїздки); після `ended` той, хто його записав, надсилає `RideCompleted` у Meta (лише хеш номера, без місця).
 *
 * Сирі точки живуть лише під час поїздки. У базі лишається проріджений трек від посадки до місця, куди доїхали
 * транспортом, — дорога до зупинки й від неї не зберігається (так рахує `matchRide`).
 */
import { randomBytes } from 'crypto';
import { Prisma, type PrismaClient, type TransportRide, type TransportRidePayout, type TransportRideReward } from '@prisma/client';
import { loadTransportDataset, type TransportDataset } from '../local-transport';
import { safeEqual } from '../middleware/require-admin';
import { sendSiteEvent, siteMetaEvent, type MetaSender } from '../people/meta-capi';
import { recordPeopleEvents } from '../people/store';
import { ERASED_RIDE_CLIENT } from '../person-erase';
import { PRIMARY_SITE, siteForCityCode, transportCityCodes } from '../site-domains';
import type { RidesConfig } from './config';
import type { RideMatch } from './track';
import type { RideLiveSource } from './live';
import { buildRidePlan, readRidePlan, type RidePlan } from './plan';
import {
  RIDE_BATCH_MAX,
  RIDE_CONSENT_VERSION,
  compactTrack,
  computeRide,
  finalReason,
  isServerEndCause,
  readRideSummary,
  serverMomentMs,
  type RawFix,
  type RideBatchInput,
  type RideFinalReason,
  type RideKey,
  type RideStartInput,
  type RideSummary,
  type ServerEndCause,
  type TrackPoint,
} from './session';
import { createRideRewards, payoutAlertHtml } from './rewards';
import type { RidesSettings } from './settings';

export type RideRow = TransportRide;

/** скільки разів перерахунок читає поїздку наново, коли його запис випередили */
const RECOMPUTE_TRIES = 4;
/** завершення, захоплене давніше за це й не дороблене, доробляє сторож, мс */
export const FINALIZING_STALE_MS = 2 * 60_000;
/** чищення старих точок пасажирів — не частіше за це, мс */
const RETENTION_EVERY_MS = 60 * 60_000;
/** стільки сервер чекає пакет, що запізнився й закрив би дірку в треку, перш ніж завершити поїздку на ній, мс */
export const HOLE_GRACE_MS = 2 * 60_000;

export interface RidesDeps {
  prisma: PrismaClient;
  settings: RidesSettings;
  /** датасет міста для плану поїздки; тести підставляють свій */
  loadDataset?: (cityCode: string) => Promise<TransportDataset>;
  newSecret?: () => string;
  /** скільки діб тримати точки пасажирів у `TransportVehiclePosition` (як точки фіду) */
  retentionDays?: number;
  /** міста, які обходить сторож; типово — усі міста з транспортом (site-domains.ts) */
  cities?: () => string[];
  /** повідомлення власникові в адмін-чат (людина набрала поріг виплати); немає — не надсилається */
  notifyAdmin?: (html: string) => Promise<unknown>;
  /** відправник подій у Meta (people/meta-capi.ts); null чи немає — `RideCompleted` не надсилається */
  metaSend?: MetaSender | null;
}

export interface RideStartArgs extends RideStartInput {
  cityCode: string;
  /** Person.id людини з номером; null — власник з адмін-токеном без номера */
  personId: number | null;
}

export interface WatchResult {
  /** поїздок, які сторож перерахував (мовчать, задовгі, зайві в людини) */
  recomputed: number;
  /** з них завершено */
  ended: number;
  /** застряглих завершень дороблено */
  finished: number;
  /** сирих точок завершених поїздок прибрано */
  purgedFixes: number;
  /** старих точок пасажирів видалено */
  expiredPositions: number;
  /** кроків, що впали з помилкою (поїздка чи місто); решту сторож доробив */
  failed: number;
}

/** Один крок сторожа: що б у ньому не впало, наступні кроки виконуються; false — крок упав */
type WatchStep = (what: string, run: () => Promise<void>) => Promise<boolean>;

/** Чим завершується поїздка: розбір треку дав підсумок (`result`) або розібрати її не вдалося */
interface RideFinal {
  endReason: RideFinalReason;
  endedAt: number;
  fixCount: number;
  result: { stopsCounted: number; summary: RideSummary; track: TrackPoint[] } | null;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const json = (v: unknown) => v as unknown as Prisma.InputJsonValue;

/** Номер, під яким точки поїздки лежать серед точок автобусів */
export const rideVehicleId = (rideId: number) => `ride:${rideId}`;

/**
 * той самий вихід у двох перерахунках: та сама зупинка, а мить підтвердження зсунулась не більше ніж на це (час точок
 * уточнюється з кожним пакетом — `clockOffsetMs`), мс
 */
export const SAME_ALIGHT_MS = 30_000;

/**
 * Коли сервер уперше побачив цей вихід: мить із попереднього підсумку поїздки, якщо там той самий вихід, інакше
 * «зараз». Від неї рахується строк питання «Схоже, ви вийшли»: пакет із точкою, що підтвердила вихід, міг прийти
 * із запізненням (без мережі, вкладка у фоні), а питання людина бачить лише після нього.
 */
export function alightSeenAt(alight: { stopId: string; at: number }, prevSummaryRaw: unknown, now: Date): number {
  const prev = readRideSummary(prevSummaryRaw)?.alight;
  const same = prev && prev.stopId === alight.stopId && Math.abs(prev.at - alight.at) <= SAME_ALIGHT_MS;
  return same && prev.seenAt != null ? Math.min(prev.seenAt, now.getTime()) : now.getTime();
}

/**
 * «Схоже, ви вийшли»: розбір бачить вихід, але поїздку ще тримаємо — людина не просила завершити, а відколи сервер
 * уперше побачив цей вихід (`seenAt`), минуло менше `session.alightHoldSec`.
 */
export function alightHeld(
  match: Pick<RideMatch, 'phase' | 'endReason' | 'alight'>,
  row: Pick<RideRow, 'endRequestedAt'>,
  seenAt: number | null,
  now: Date,
  cfg: Pick<RidesConfig, 'session'>
): boolean {
  if (match.phase !== 'ended' || match.endReason !== 'alighted' || !match.alight || seenAt === null || row.endRequestedAt) return false;
  return now.getTime() - seenAt < cfg.session.alightHoldSec * 1000;
}

/** Активна поїздка, що чекала відповіді на «схоже, ви вийшли», а строк уже минув (сторожу — перерахувати) */
export function alightOverdue(summaryRaw: unknown, now: Date, cfg: Pick<RidesConfig, 'session'>): boolean {
  const summary = readRideSummary(summaryRaw);
  if (summary?.endReason !== 'alighted' || !summary.alight) return false;
  return now.getTime() - (summary.alight.seenAt ?? summary.alight.at) >= cfg.session.alightHoldSec * 1000;
}

export function createRides(deps: RidesDeps) {
  const { prisma, settings } = deps;
  const loadDataset = deps.loadDataset ?? ((cityCode: string) => loadTransportDataset(prisma, cityCode));
  const newSecret = deps.newSecret ?? (() => randomBytes(16).toString('hex'));
  const retentionMs = (deps.retentionDays ?? 30) * 86_400_000;
  const cities = deps.cities ?? transportCityCodes;
  const rewards = createRideRewards(prisma);
  let retentionAt = 0;

  const findRide = (cityCode: string, id: number): Promise<RideRow | null> => prisma.transportRide.findFirst({ where: { cityCode, id } });

  /** Поїздка за номером і секретом; інша — null (відповідь 404, не кажучи, чого саме бракує) */
  async function authorize(cityCode: string, key: RideKey): Promise<RideRow | null> {
    const row = await findRide(cityCode, key.rideId);
    return row && safeEqual(key.secret, row.secret) ? row : null;
  }

  async function loadFixes(cityCode: string, rideId: number, cfg: RidesConfig): Promise<RawFix[]> {
    return prisma.transportRideFix.findMany({
      where: { cityCode, rideId },
      orderBy: { deviceAt: 'asc' },
      take: cfg.session.maxFixes + RIDE_BATCH_MAX,
      select: { deviceAt: true, lat: true, lng: true, accuracy: true, sentAt: true, receivedAt: true },
    });
  }

  /** Дописати пакет у сирі точки; повтор точки (той самий час телефона) пропускається. Повертає, скільки записано */
  async function insertFixes(ride: RideRow, batch: RideBatchInput, receivedAt: Date, cfg: RidesConfig): Promise<number> {
    const room = cfg.session.maxFixes - ride.fixCount;
    if (!batch.fixes.length || room <= 0) return 0;
    const { count } = await prisma.transportRideFix.createMany({
      data: batch.fixes.slice(0, room).map((f) => ({
        cityCode: ride.cityCode,
        rideId: ride.id,
        deviceAt: new Date(f.deviceAt),
        lat: f.lat,
        lng: f.lng,
        accuracy: f.accuracy,
        sentAt: batch.sentAt === null ? null : new Date(batch.sentAt),
        receivedAt,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  /** Попросити завершити: мить і (для рішень сервера) причина; пишеться один раз — перший, хто попросив */
  async function requestEnd(ride: Pick<RideRow, 'cityCode' | 'id'>, at: Date, cause: ServerEndCause | null): Promise<void> {
    await prisma.transportRide.updateMany({
      where: { cityCode: ride.cityCode, id: ride.id, status: 'active', endRequestedAt: null },
      data: { endRequestedAt: at, ...(cause ? { endReason: cause } : {}) },
    });
  }

  /**
   * «Ні, я ще їду»: мить відповіді за годинником сервера (не раніше старту й не пізніше «зараз»); пишеться лише
   * пізніша за ту, що вже є, тож повтор і пакети не по порядку її не відкочують. Запис міняє `version`, як і
   * перерахунок: перерахунок, що прочитав поїздку до відповіді (сторож після строку), свій кінець уже не запише й
   * перечитає рядок.
   */
  async function markStillRiding(ride: RideRow, at: number, now: Date): Promise<void> {
    const moment = new Date(Math.min(now.getTime(), Math.max(at, ride.startedAt.getTime())));
    let row: RideRow | null = ride;
    for (let attempt = 0; attempt < RECOMPUTE_TRIES; attempt++) {
      if (!row || row.status !== 'active' || (row.stillRidingAt && row.stillRidingAt >= moment)) return;
      const { count } = await prisma.transportRide.updateMany({
        where: { cityCode: row.cityCode, id: row.id, status: 'active', version: row.version },
        data: { stillRidingAt: moment, version: row.version + 1 },
      });
      if (count) return;
      row = await findRide(ride.cityCode, ride.id);
    }
  }

  /** Сирі точки поїздки геть (поїздку завершено) */
  async function purgeRaw(cityCode: string, rideId: number, now: Date): Promise<number> {
    const { count } = await prisma.transportRideFix.deleteMany({ where: { cityCode, rideId } });
    await prisma.transportRide.updateMany({ where: { cityCode, id: rideId, rawPurgedAt: null }, data: { rawPurgedAt: now } });
    return count;
  }

  /**
   * Захопити завершення: поїздка стає `finalizing` разом із замороженим підсумком і треком. Поїздка, яку не
   * розібрати (`final.result` немає), лишає вже зараховане й треку не має. false — запис випередили (інший
   * контейнер уже дописав стан або сам завершив) — той, хто викликав, читає наново.
   */
  async function claimFinalizing(row: RideRow, final: RideFinal, now: Date): Promise<boolean> {
    const { count } = await prisma.transportRide.updateMany({
      where: { cityCode: row.cityCode, id: row.id, status: 'active', version: row.version },
      data: {
        status: 'finalizing',
        finalizingAt: now,
        phase: 'ended',
        endReason: final.endReason,
        endedAt: new Date(final.endedAt),
        ...(final.result ? { stopsCounted: final.result.stopsCounted, summary: json(final.result.summary), track: json(final.result.track) } : {}),
        fixCount: final.fixCount,
        version: row.version + 1,
      },
    });
    return count > 0;
  }

  const personOf = (personId: number | null) =>
    personId == null ? Promise.resolve(null) : prisma.person.findUnique({ where: { id: personId }, select: { phoneNormalized: true, fullName: true } });

  /** Людина дійшла до порогу виплати — повідомлення власникові; збій лише в лог */
  function alertPayout(payout: TransportRidePayout, person: { phoneNormalized: string; fullName: string | null } | null): void {
    const notify = deps.notifyAdmin;
    if (!notify) return;
    void (async () => {
      const credited = await prisma.transportRideReward.count({ where: { cityCode: payout.cityCode, personId: payout.personId, status: 'credited' } });
      await notify(
        payoutAlertHtml({
          payout,
          personId: payout.personId,
          phone: person?.phoneNormalized ?? null,
          name: person?.fullName ?? null,
          credited,
          adminUrl: `https://${PRIMARY_SITE.domain}/admin/route-schedule/rides?city=${encodeURIComponent(payout.cityCode)}#rewards`,
        }),
      );
    })().catch((e) => console.error('❌ Маячок: повідомлення про виплату не надіслано:', errorText(e)));
  }

  /**
   * Подія `ride` в історії людини (база людей): зупинка посадки, маршрут, зупинок і бали. Ключ — номер поїздки, тож
   * повтор не дублює. Збій лише в лог: історія не варта того, щоб поїздка застрягла в `finalizing`.
   */
  async function recordRideEvent(row: RideRow, reward: TransportRideReward | null, now: Date): Promise<void> {
    // людина видалила дані (person-erase.ts): ні її, ні браузера в поїздки вже немає — і в історії її теж не буде
    if (row.clientId === ERASED_RIDE_CLIENT) return;
    const stopId = readRideSummary(row.summary)?.boarding?.stopId ?? row.boardStopId;
    try {
      await recordPeopleEvents(prisma, [
        {
          identity: { source: 'web', externalId: row.clientId },
          source: 'web',
          kind: 'ride',
          externalEventId: `ride:${row.cityCode}:${row.id}`,
          occurredAt: row.endedAt ?? now,
          cityCode: row.cityCode,
          ...(stopId ? { placeType: 'stop' as const, placeId: stopId } : {}),
          detail: { route: row.routeNo, stops: row.stopsCounted, end: row.endReason, ...(reward ? { points: reward.points, reward: reward.status } : {}) },
        },
      ]);
    } catch (e) {
      console.error(`❌ Маячок: поїздку ${row.cityCode}/${row.id} не записано в базу людей:`, errorText(e));
    }
  }

  /**
   * Завершена поїздка, що дала бали (нараховані чи ні через ліміт), — `RideCompleted` у Meta: хеш номера й хеш id
   * браузера, без маршруту, зупинок і часу (рішення власника, 2026-12-08). Запиту браузера тут немає (завершує й
   * сторож), тож подія йде як `other`.
   */
  function sendRideToMeta(row: RideRow, phone: string | null, now: Date): void {
    sendSiteEvent(deps.metaSend ?? null, () =>
      siteMetaEvent({
        name: 'RideCompleted',
        eventId: `ride:${row.cityCode}:${row.id}`,
        at: row.endedAt ?? now,
        phone,
        clientId: row.clientId,
        browser: { sourceUrl: `https://${siteForCityCode(row.cityCode).domain}/`, userAgent: null, fbp: null, fbc: null },
      }),
    );
  }

  /**
   * Доробити захоплене завершення; кожен крок можна повторити. Викликає той, хто захопив, а якщо він упав —
   * сторож. Завершену поїздку лише звільняє від сирих точок, що могли дописатися в останню мить.
   */
  async function finishFinalizing(cityCode: string, id: number, now: Date): Promise<RideRow | null> {
    const row = await findRide(cityCode, id);
    if (!row || row.status === 'active') return row;
    if (row.status === 'finalizing') {
      const track = Array.isArray(row.track) ? (row.track as unknown as TrackPoint[]) : [];
      if (track.length) {
        await prisma.transportVehiclePosition.createMany({
          data: track.map(([t, lat, lng, speed, accuracy]) => ({
            cityCode,
            vehicleId: rideVehicleId(id),
            plate: '',
            routeNo: row.routeNo,
            at: new Date(t),
            lat,
            lng,
            speed,
            satellites: null,
            source: 'rider',
            rideId: id,
            accuracy,
          })),
          skipDuplicates: true,
        });
      }
      const cfg = await settings.get();
      const person = await personOf(row.personId);
      const phone = person?.phoneNormalized ?? null;
      // нагорода й подія — до `ended` і з ключем поїздки: повтор завершення (сторож) нічого не задвоює
      const awarded = await rewards.award(row, cfg, phone);
      if (awarded?.payout) alertPayout(awarded.payout, person);
      await recordRideEvent(row, awarded?.reward ?? null, now);
      const { count } = await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'finalizing' }, data: { status: 'ended', track: Prisma.DbNull } });
      const earned = awarded && awarded.reward.points > 0 && awarded.reward.status !== 'blocked' && awarded.reward.status !== 'void';
      if (count && earned) sendRideToMeta(row, phone, now);
    }
    await purgeRaw(cityCode, id, now);
    return findRide(cityCode, id);
  }

  /**
   * Розбір поїздки з її сирих точок. null — розібрати її не можна: плану цієї версії в рядку немає (`readRidePlan`)
   * або розбір упав. Розбір — чиста функція від плану й точок, тож упаде й наступного разу; у лог іде лише номер
   * поїздки й текст помилки, без координат.
   */
  function compute(row: RideRow, rows: RawFix[], now: Date, cfg: RidesConfig, flushing?: boolean) {
    const plan = readRidePlan(row.plan);
    if (!plan) {
      console.error(`❌ Маячок: у поїздки ${row.cityCode}/${row.id} немає плану, який читає розбір`);
      return null;
    }
    try {
      return computeRide(plan, rows, {
        boardStopId: row.boardStopId,
        now: now.getTime(),
        startedAt: row.startedAt.getTime(),
        endedAt: row.endRequestedAt ? row.endRequestedAt.getTime() : null,
        stillRidingAt: row.stillRidingAt ? row.stillRidingAt.getTime() : null,
        flushing,
        cfg,
      });
    } catch (e) {
      console.error(`❌ Маячок: поїздку ${row.cityCode}/${row.id} не розібрано:`, errorText(e));
      return null;
    }
  }

  /**
   * Перерахувати поїздку з усіх її точок і записати стан; якщо розбір каже «кінець» — завершити. `batchAt` — мить
   * пакета, що щойно прийшов; `flushing` — у ньому були точки (`ComputeRideOptions.flushing`). Повертає рядок після
   * запису (або чужого запису, якщо нас випередили).
   */
  async function recompute(cityCode: string, id: number, now: Date, batch: { batchAt?: Date; flushing?: boolean } = {}): Promise<RideRow | null> {
    for (let attempt = 0; attempt < RECOMPUTE_TRIES; attempt++) {
      const row = await findRide(cityCode, id);
      if (!row || row.status !== 'active') return row;
      const cfg = await settings.get();
      if (!row.endRequestedAt && now.getTime() - row.startedAt.getTime() >= cfg.session.maxRideSec * 1000) {
        await requestEnd(row, now, 'expired');
        continue;
      }
      const rows = await loadFixes(cityCode, id, cfg);
      const computed = compute(row, rows, now, cfg, batch.flushing);
      if (!computed) {
        // розбір цієї поїздки не читає й не прочитає: вона завершується з тим, що вже зараховано
        const final: RideFinal = {
          endReason: isServerEndCause(row.endReason) ? row.endReason : 'expired',
          endedAt: (row.endRequestedAt ?? now).getTime(),
          fixCount: rows.length,
          result: null,
        };
        if (await claimFinalizing(row, final, now)) return finishFinalizing(cityCode, id, now);
        continue;
      }
      const { match, hole } = computed;
      // вихід: коли сервер уперше його побачив — із попереднього підсумку або «зараз»
      const seenAt = match.alight ? alightSeenAt(match.alight, row.summary, now) : null;
      const summary = computed.summary.alight && seenAt !== null ? { ...computed.summary, alight: { ...computed.summary.alight, seenAt } } : computed.summary;
      // кінець через дірку в треку, яку ще може закрити пакет, що запізнився, — поки не остаточний
      const held = match.phase === 'ended' && hole !== null && now.getTime() - hole.heardAt < HOLE_GRACE_MS;
      // «схоже, ви вийшли»: вихід ще не остаточний, поки людина могла б відповісти; «Завершити» його не чекає
      const alighting = alightHeld(match, row, seenAt, now, cfg);
      if (match.phase === 'ended' && !held && !alighting) {
        const final: RideFinal = {
          endReason: finalReason(match.endReason, row.endReason),
          endedAt: match.endedAt ?? row.endRequestedAt?.getTime() ?? now.getTime(),
          fixCount: rows.length,
          result: { stopsCounted: match.stopsCounted, summary, track: compactTrack(match.track) },
        };
        if (await claimFinalizing(row, final, now)) return finishFinalizing(cityCode, id, now);
        continue;
      }
      const data = {
        // поки чекаємо на дірку, людина бачить те, що було зараховано до неї; поки чекаємо відповіді на «схоже, ви
        // вийшли», поїздка «їде», а підсумок уже з виходом (з нього `rideView` бере зупинку й строк)
        ...(held ? {} : { phase: alighting ? 'riding' : match.phase, stopsCounted: match.stopsCounted, summary: json(summary) }),
        fixCount: rows.length,
        version: row.version + 1,
        // пакети двох контейнерів можуть записатись не в тому порядку, в якому прийшли: час останнього не йде назад
        ...(batch.batchAt ? { lastBatchAt: row.lastBatchAt && row.lastBatchAt > batch.batchAt ? row.lastBatchAt : batch.batchAt } : {}),
      };
      const { count } = await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'active', version: row.version }, data });
      if (count) return { ...row, ...data, summary: held ? row.summary : (summary as unknown as Prisma.JsonValue) };
    }
    return findRide(cityCode, id);
  }

  /** Одна активна поїздка на людину й на браузер: давніші за цю завершуються (`replaced`) */
  async function supersede(ride: RideRow, now: Date): Promise<void> {
    const where = { cityCode: ride.cityCode, status: 'active' };
    const select = { id: true } as const;
    const same = await prisma.transportRide.findMany({ where: { ...where, clientId: ride.clientId }, select });
    const person = ride.personId == null ? [] : await prisma.transportRide.findMany({ where: { ...where, personId: ride.personId }, select });
    const older = [...new Set([...same, ...person].map((r) => r.id))].filter((id) => id < ride.id);
    for (const id of older) {
      await requestEnd({ cityCode: ride.cityCode, id }, now, 'replaced');
      await recompute(ride.cityCode, id, now);
    }
  }

  /** Поїздка, яку цей браузер уже почав під цим `clientRideId` (сторінка після перезавантаження питає саме так) */
  function findStarted(cityCode: string, clientId: string, clientRideId: string): Promise<RideRow | null> {
    return prisma.transportRide.findFirst({ where: { cityCode, clientId, clientRideId } });
  }

  /**
   * Почати поїздку. Ідемпотентно за `(місто, браузер, clientRideId)`: повтор запиту повертає ту саму поїздку з тим
   * самим секретом. `route` — маршруту немає або в нього немає лінії з координатами.
   */
  async function start(args: RideStartArgs, now: Date): Promise<{ ride: RideRow; created: boolean } | { error: 'route' }> {
    const where = { cityCode: args.cityCode, clientId: args.clientId, clientRideId: args.clientRideId };
    const known = await findStarted(args.cityCode, args.clientId, args.clientRideId);
    if (known) return { ride: known, created: false };
    const dataset = await loadDataset(args.cityCode);
    const route = dataset.routes.find((r) => r.id === args.routeId);
    const plan = route ? buildRidePlan(dataset, { routeId: route.id, at: now, pickedTripId: args.tripId }) : null;
    if (!route || !plan) return { error: 'route' };
    const boardStopId = args.stopId && plan.chains.some((c) => c.ids.some((id, i) => id === args.stopId && !c.technical[i])) ? args.stopId : null;
    let ride: RideRow;
    try {
      ride = await prisma.transportRide.create({
        data: {
          ...where,
          personId: args.personId,
          secret: newSecret(),
          routeId: route.id,
          routeNo: route.shortName?.trim() || route.id,
          pickedTripId: plan.picked?.tripId ?? null,
          boardStopId,
          datasetRevision: plan.revision,
          plan: json(plan),
          consentVersion: RIDE_CONSENT_VERSION,
          startedAt: now,
        },
      });
    } catch (e) {
      // той самий старт двічі одночасно: другий бере рядок першого
      if (!isUniqueViolation(e)) throw e;
      const again = await prisma.transportRide.findFirst({ where });
      if (!again) throw e;
      return { ride: again, created: false };
    }
    await supersede(ride, now);
    return { ride, created: true };
  }

  /** Пакет точок. null — немає такої поїздки з таким секретом. Завершена поїздка: підсумок, нічого не пишеться */
  async function addPoints(cityCode: string, key: RideKey, batch: RideBatchInput, now: Date): Promise<RideRow | null> {
    const ride = await authorize(cityCode, key);
    if (!ride || ride.status !== 'active') return ride;
    const cfg = await settings.get();
    const inserted = await insertFixes(ride, batch, now, cfg);
    // місце для точок скінчилось: далі поїздку не видно, тож вона завершується тут, із тим, що вже зараховано
    if (batch.fixes.length && ride.fixCount + inserted >= cfg.session.maxFixes) await requestEnd(ride, now, 'expired');
    if (batch.stillRidingAt != null) await markStillRiding(ride, serverMomentMs(batch.stillRidingAt, batch.sentAt, now.getTime()), now);
    const after = await recompute(cityCode, ride.id, now, { batchAt: now, flushing: batch.fixes.length > 0 });
    // поїздку завершили, поки пакет писався: його точки вже нікому не потрібні
    if (inserted && after?.status === 'ended') await purgeRaw(cityCode, ride.id, now);
    return after;
  }

  /**
   * «Завершити поїздку»: `pressedAt` — мить натискання за годинником сервера; разом можна надіслати останні точки.
   * Повтор і запит після завершення повертають той самий підсумок.
   */
  async function end(cityCode: string, key: RideKey, pressedAt: number, batch: RideBatchInput | null, now: Date): Promise<RideRow | null> {
    const ride = await authorize(cityCode, key);
    if (!ride || ride.status !== 'active') return ride;
    const inserted = batch ? await insertFixes(ride, batch, now, await settings.get()) : 0;
    const at = Math.min(now.getTime(), Math.max(pressedAt, ride.startedAt.getTime()));
    await requestEnd(ride, new Date(at), null);
    const after = await recompute(cityCode, ride.id, now, inserted ? { batchAt: now } : {});
    if (inserted && after?.status === 'ended') await purgeRaw(cityCode, ride.id, now);
    return after;
  }

  /**
   * Сторож (щохвилини, `index.ts`): доробляє застряглі завершення; перераховує поїздки, від яких давно немає
   * пакетів (тиша, «так і не сів»), які задовгі або які попросили завершити, а перерахунок тоді впав; лишає людині
   * й браузеру одну активну поїздку; прибирає сирі точки поїздок, що вже не тривають, і точки пасажирів, старші за
   * термін зберігання. Помилка на одній поїздці чи в одному місті решту не зупиняє (`failed`).
   */
  async function watch(now: Date): Promise<WatchResult> {
    const cfg = await settings.get();
    const result: WatchResult = { recomputed: 0, ended: 0, finished: 0, purgedFixes: 0, expiredPositions: 0, failed: 0 };
    const sweepRetention = now.getTime() - retentionAt >= RETENTION_EVERY_MS;
    let retentionDone = sweepRetention;
    const step: WatchStep = async (what, run) => {
      try {
        await run();
        return true;
      } catch (e) {
        result.failed += 1;
        console.error(`❌ Маячок, сторож (${what}):`, errorText(e));
        return false;
      }
    };
    for (const cityCode of cities()) {
      await step(`місто ${cityCode}`, () => watchCity(cityCode, now, cfg, result, step));
      if (sweepRetention) {
        const swept = await step(`старі точки, ${cityCode}`, async () => {
          const gone = await prisma.transportVehiclePosition.deleteMany({ where: { cityCode, source: 'rider', at: { lt: new Date(now.getTime() - retentionMs) } } });
          result.expiredPositions += gone.count;
        });
        if (!swept) retentionDone = false;
      }
    }
    // чищення, що впало хоч в одному місті, повториться наступного разу, а не за годину
    if (retentionDone) retentionAt = now.getTime();
    return result;
  }

  async function watchCity(cityCode: string, now: Date, cfg: RidesConfig, result: WatchResult, step: WatchStep): Promise<void> {
    const quietMs = (cfg.match.silentSec + cfg.session.lateBatchSec) * 1000;
    const open = await prisma.transportRide.findMany({
      where: { cityCode, status: { in: ['active', 'finalizing'] } },
      orderBy: { id: 'asc' },
      select: { id: true, status: true, clientId: true, personId: true, startedAt: true, lastBatchAt: true, finalizingAt: true, endRequestedAt: true, summary: true },
    });
    for (const ride of open) {
      if (ride.status !== 'finalizing') continue;
      if (now.getTime() - (ride.finalizingAt ?? ride.startedAt).getTime() < FINALIZING_STALE_MS) continue;
      await step(`завершення ${cityCode}/${ride.id}`, async () => {
        await finishFinalizing(cityCode, ride.id, now);
        result.finished += 1;
      });
    }
    const active = open.filter((r) => r.status === 'active');
    // новіша поїздка тієї самої людини чи браузера — давніша зайва
    const newest = new Map<string, number>();
    for (const ride of active) {
      newest.set(`c:${ride.clientId}`, ride.id);
      if (ride.personId != null) newest.set(`p:${ride.personId}`, ride.id);
    }
    for (const ride of active) {
      const replaced = newest.get(`c:${ride.clientId}`) !== ride.id || (ride.personId != null && newest.get(`p:${ride.personId}`) !== ride.id);
      const quiet = now.getTime() - (ride.lastBatchAt ?? ride.startedAt).getTime() >= quietMs;
      const tooLong = now.getTime() - ride.startedAt.getTime() >= cfg.session.maxRideSec * 1000;
      // завершити вже попросили («Завершити», рішення сервера), а поїздка досі активна: перерахунок тоді не дійшов кінця
      const asked = ride.endRequestedAt != null;
      // «схоже, ви вийшли» без відповіді, а сторінку закрили: строк минув — завершити, не чекаючи тиші
      const alightDue = alightOverdue(ride.summary, now, cfg);
      if (!replaced && !quiet && !tooLong && !asked && !alightDue) continue;
      await step(`поїздка ${cityCode}/${ride.id}`, async () => {
        if (replaced) await requestEnd({ cityCode, id: ride.id }, now, 'replaced');
        const after = await recompute(cityCode, ride.id, now);
        result.recomputed += 1;
        if (after && after.status !== 'active') result.ended += 1;
      });
    }
    // сирі точки є лише в поїздок, що тривають: решта — слід пакета, який дописався після завершення
    const withRaw = await prisma.transportRideFix.groupBy({ by: ['rideId'], where: { cityCode }, _count: { _all: true } });
    if (withRaw.length) {
      const live = new Set((await prisma.transportRide.findMany({ where: { cityCode, status: { in: ['active', 'finalizing'] } }, select: { id: true } })).map((r) => r.id));
      for (const group of withRaw) {
        if (live.has(group.rideId)) continue;
        await step(`сирі точки ${cityCode}/${group.rideId}`, async () => {
          result.purgedFixes += await purgeRaw(cityCode, group.rideId, now);
        });
      }
    }
  }

  /** Нагороди поїздок для адмінки: номер поїздки → статус і бали */
  async function rewardsOf(cityCode: string, ids: number[]): Promise<Map<number, RideAdminReward>> {
    if (!ids.length) return new Map();
    const rows = await prisma.transportRideReward.findMany({ where: { cityCode, rideId: { in: ids } }, select: { rideId: true, status: true, points: true, voidReason: true } });
    return new Map(rows.map((r) => [r.rideId, { status: r.status, points: r.points, voidReason: r.voidReason }]));
  }

  /** Адмінка: останні поїздки міста, без плану, треку й секрету */
  async function list(cityCode: string, opts: { limit?: number; status?: string } = {}) {
    const rows = await prisma.transportRide.findMany({
      where: { cityCode, ...(opts.status ? { status: opts.status } : {}) },
      orderBy: { id: 'desc' },
      take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
      select: RIDE_ADMIN_SELECT,
    });
    const reward = await rewardsOf(cityCode, rows.map((r) => r.id));
    return rows.map((row) => rideAdminRow(row, reward.get(row.id) ?? null));
  }

  /**
   * Адмінка: одна поїздка з планом (лінії, якими рахував розбір) і треком. Трек завершеної — її точки серед точок
   * автобусів (поки не минув термін зберігання); активної — рахується із сирих точок і нікуди не пишеться; тієї, чиє
   * завершення ще не дороблено (`finalizing`), — заморожений трек із рядка: серед точок автобусів його ще може не бути.
   */
  async function detail(cityCode: string, id: number, now: Date) {
    const row = await findRide(cityCode, id);
    if (!row) return null;
    let track: Array<{ at: string; lat: number; lng: number; speed: number; accuracy: number | null }>;
    if (row.status === 'active') {
      const cfg = await settings.get();
      const computed = compute(row, await loadFixes(cityCode, id, cfg), now, cfg);
      track = (computed?.match.track ?? []).map((p) => ({ at: new Date(p.t).toISOString(), lat: p.lat, lng: p.lng, speed: p.speedKmh, accuracy: p.accuracy }));
    } else if (row.status === 'finalizing') {
      const frozen = Array.isArray(row.track) ? (row.track as unknown as TrackPoint[]) : [];
      track = frozen.map(([t, lat, lng, speed, accuracy]) => ({ at: new Date(t).toISOString(), lat, lng, speed, accuracy }));
    } else {
      const points = await prisma.transportVehiclePosition.findMany({
        where: { cityCode, rideId: id, source: 'rider' },
        orderBy: { at: 'asc' },
        select: { at: true, lat: true, lng: true, speed: true, accuracy: true },
      });
      track = points.map((p) => ({ at: p.at.toISOString(), lat: p.lat, lng: p.lng, speed: p.speed, accuracy: p.accuracy }));
    }
    const reward = await rewardsOf(cityCode, [row.id]);
    return { ride: rideAdminRow(row, reward.get(row.id) ?? null), summary: row.summary, plan: row.plan, track };
  }

  return { start, findStarted, addPoints, end, recompute, watch, list, detail, finishFinalizing, rewards };
}

export type Rides = ReturnType<typeof createRides>;

/** завершених поїздок у звіті не більше за це (план — 12–24 КБ) */
export const RIDE_HISTORY_MAX = 1000;

export interface RideHistoryRow {
  rideId: number;
  routeId: string;
  startedAt: Date;
  summary: RideSummary;
  /** лише якщо просили (`plan: true`); null — план іншої версії */
  plan: RidePlan | null;
}

/**
 * Завершені поїздки міста, почати не раніше за `since`, найновіші першими (фаза 3: калібрування, точність,
 * знахідки графіка). Поїздки з підсумком іншої версії пропускаються. `truncated` — їх більше за `take`.
 */
export async function listRideHistory(
  prisma: PrismaClient,
  cityCode: string,
  since: Date,
  opts: { plan?: boolean; take?: number } = {}
): Promise<{ rides: RideHistoryRow[]; truncated: boolean }> {
  const take = Math.min(Math.max(opts.take ?? RIDE_HISTORY_MAX, 1), RIDE_HISTORY_MAX);
  const rows = await prisma.transportRide.findMany({
    where: { cityCode, status: 'ended', startedAt: { gte: since } },
    orderBy: { id: 'desc' },
    take: take + 1,
    select: { id: true, routeId: true, startedAt: true, summary: true, ...(opts.plan ? { plan: true } : {}) },
  });
  const rides: RideHistoryRow[] = [];
  for (const row of rows.slice(0, take)) {
    const summary = readRideSummary(row.summary);
    if (!summary) continue;
    const plan = opts.plan ? readRidePlan((row as { plan?: unknown }).plan) : null;
    if (opts.plan && !plan) continue;
    rides.push({ rideId: row.id, routeId: row.routeId, startedAt: row.startedAt, summary, plan });
  }
  return { rides, truncated: rows.length > take };
}

/**
 * Поїздки, що зараз дають живий час (фаза 3, «у тіні»): активні й ті, що завершились не давніше за `recentSec` —
 * людина вийшла, а табло ще кілька хвилин показує «за GPS N хв тому».
 */
export async function listRidesOnLine(prisma: PrismaClient, cityCode: string, now: Date, recentSec: number): Promise<RideLiveSource[]> {
  const rows = await prisma.transportRide.findMany({
    where: {
      cityCode,
      OR: [{ status: 'active' }, { status: { in: ['finalizing', 'ended'] }, endedAt: { gte: new Date(now.getTime() - recentSec * 1000) } }],
    },
    // понад межу лишаються найновіші: давні рядки, що застрягли в `active`, табло вже не дають
    orderBy: { id: 'desc' },
    take: 500,
    select: { id: true, routeId: true, plan: true, summary: true },
  });
  const out: RideLiveSource[] = [];
  for (const row of rows) {
    const plan = readRidePlan(row.plan);
    const summary = readRideSummary(row.summary);
    if (plan && summary) out.push({ rideId: row.id, routeId: row.routeId, plan, summary });
  }
  return out;
}

const RIDE_ADMIN_SELECT = {
  cityCode: true,
  id: true,
  clientId: true,
  personId: true,
  routeId: true,
  routeNo: true,
  pickedTripId: true,
  boardStopId: true,
  datasetRevision: true,
  consentVersion: true,
  status: true,
  phase: true,
  endReason: true,
  startedAt: true,
  lastBatchAt: true,
  endRequestedAt: true,
  stillRidingAt: true,
  endedAt: true,
  rawPurgedAt: true,
  fixCount: true,
  stopsCounted: true,
  summary: true,
} as const;

type RideAdminSource = Pick<RideRow, keyof typeof RIDE_ADMIN_SELECT>;

/** Що поїздка дала в балах (фаза 4); null — без нагороди (власник без номера або ще не завершено) */
export interface RideAdminReward {
  status: string;
  points: number;
  voidReason: string | null;
}

/** Рядок поїздки для адмінки: підсумок коротко — звідки й куди, до якого рейсу привʼязано, що дала в балах */
export function rideAdminRow(row: RideAdminSource, reward: RideAdminReward | null = null) {
  const summary = (row.summary && typeof row.summary === 'object' && !Array.isArray(row.summary) ? row.summary : null) as RideSummary | null;
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    cityCode: row.cityCode,
    id: row.id,
    clientId: row.clientId,
    personId: row.personId,
    routeId: row.routeId,
    routeNo: row.routeNo,
    pickedTripId: row.pickedTripId,
    boardStopId: row.boardStopId,
    datasetRevision: row.datasetRevision,
    consentVersion: row.consentVersion,
    status: row.status,
    phase: row.phase,
    endReason: row.endReason,
    startedAt: row.startedAt.toISOString(),
    lastBatchAt: iso(row.lastBatchAt),
    endRequestedAt: iso(row.endRequestedAt),
    stillRidingAt: iso(row.stillRidingAt),
    // «схоже, вийшов»: поїздка ще жива, а розбір уже бачить вихід (зупинка й мить підтвердження)
    alighting: row.status === 'active' && summary?.endReason === 'alighted' && summary.alight ? { stopId: summary.alight.stopId, at: new Date(summary.alight.at).toISOString() } : null,
    endedAt: iso(row.endedAt),
    rawPurgedAt: iso(row.rawPurgedAt),
    fixCount: row.fixCount,
    stopsCounted: row.stopsCounted,
    reward,
    fromStopId: summary?.boarding?.stopId ?? null,
    toStopId: summary?.lastStopId ?? null,
    legs: (summary?.legs ?? []).map((leg) => ({
      key: leg.key,
      direction: leg.direction,
      variantId: leg.variantId,
      startAt: new Date(leg.startAt).toISOString(),
      endAt: new Date(leg.endAt).toISOString(),
      stops: leg.passes.filter((p) => p.counted).length,
      binding: leg.binding.status,
      tripId: leg.binding.trip?.tripId ?? null,
      serviceDate: leg.binding.trip?.serviceDate ?? null,
      lateMin: leg.binding.lateMin,
    })),
  };
}
