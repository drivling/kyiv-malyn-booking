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
 * **Завершення** — із захопленням і повторюване: `active` → `finalizing` тим самим умовним записом (разом із
 * замороженим підсумком і прорідженим треком) → точки пасажира в `TransportVehiclePosition` (повтор пропускається)
 * → `ended` → видалення сирих точок. Що б не впало посередині, сторож (`watch`) доробить із того самого рядка.
 * Після захоплення поїздка не міняється: пізній пакет отримує підсумок і нічого не пише. Подія в базі людей і
 * слот нагороди стануть між точками й `ended` у фазі 4.
 *
 * Сирі точки живуть лише під час поїздки. У базі лишається проріджений трек від посадки до місця, куди доїхали
 * транспортом, — дорога до зупинки й від неї не зберігається (так рахує `matchRide`).
 */
import { randomBytes } from 'crypto';
import { Prisma, type PrismaClient, type TransportRide } from '@prisma/client';
import { loadTransportDataset, type TransportDataset } from '../local-transport';
import { safeEqual } from '../middleware/require-admin';
import { SITES } from '../site-domains';
import type { RidesConfig } from './config';
import { buildRidePlan, type RidePlan } from './plan';
import {
  RIDE_BATCH_MAX,
  RIDE_CONSENT_VERSION,
  compactTrack,
  computeRide,
  finalReason,
  type RawFix,
  type RideBatchInput,
  type RideKey,
  type RideStartInput,
  type RideSummary,
  type ServerEndCause,
  type TrackPoint,
} from './session';
import type { RidesSettings } from './settings';
import type { RideMatch } from './track';

export type RideRow = TransportRide;

/** скільки разів перерахунок читає поїздку наново, коли його запис випередили */
const RECOMPUTE_TRIES = 4;
/** завершення, захоплене давніше за це й не дороблене, доробляє сторож, мс */
export const FINALIZING_STALE_MS = 2 * 60_000;
/** чищення старих точок пасажирів — не частіше за це, мс */
const RETENTION_EVERY_MS = 60 * 60_000;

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
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';
const json = (v: unknown) => v as unknown as Prisma.InputJsonValue;
const transportCities = () => Object.values(SITES).filter((s) => s.transport).map((s) => s.cityCode);

/** Номер, під яким точки поїздки лежать серед точок автобусів */
export const rideVehicleId = (rideId: number) => `ride:${rideId}`;

export function createRides(deps: RidesDeps) {
  const { prisma, settings } = deps;
  const loadDataset = deps.loadDataset ?? ((cityCode: string) => loadTransportDataset(prisma, cityCode));
  const newSecret = deps.newSecret ?? (() => randomBytes(16).toString('hex'));
  const retentionMs = (deps.retentionDays ?? 30) * 86_400_000;
  const cities = deps.cities ?? transportCities;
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

  /** Сирі точки поїздки геть (поїздку завершено) */
  async function purgeRaw(cityCode: string, rideId: number, now: Date): Promise<number> {
    const { count } = await prisma.transportRideFix.deleteMany({ where: { cityCode, rideId } });
    await prisma.transportRide.updateMany({ where: { cityCode, id: rideId, rawPurgedAt: null }, data: { rawPurgedAt: now } });
    return count;
  }

  /**
   * Захопити завершення: поїздка стає `finalizing` разом із замороженим підсумком і треком. false — запис
   * випередили (інший контейнер уже дописав стан або сам завершив) — той, хто викликав, читає наново.
   */
  async function claimFinalizing(row: RideRow, match: RideMatch, summary: RideSummary, fixCount: number, now: Date): Promise<boolean> {
    const endedAt = new Date(match.endedAt ?? row.endRequestedAt?.getTime() ?? now.getTime());
    const { count } = await prisma.transportRide.updateMany({
      where: { cityCode: row.cityCode, id: row.id, status: 'active', version: row.version },
      data: {
        status: 'finalizing',
        finalizingAt: now,
        phase: 'ended',
        endReason: finalReason(match.endReason, row.endReason),
        endedAt,
        stopsCounted: match.stopsCounted,
        summary: json(summary),
        track: json(compactTrack(match.track)),
        fixCount,
        version: row.version + 1,
      },
    });
    return count > 0;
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
      // фаза 4: подія в базі людей і слот нагороди — тут, перед `ended` (обидва з ключем, що не дає повтору)
      await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'finalizing' }, data: { status: 'ended', track: Prisma.DbNull } });
    }
    await purgeRaw(cityCode, id, now);
    return findRide(cityCode, id);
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
      const { match, summary } = computeRide(row.plan as unknown as RidePlan, rows, {
        boardStopId: row.boardStopId,
        now: now.getTime(),
        startedAt: row.startedAt.getTime(),
        endedAt: row.endRequestedAt ? row.endRequestedAt.getTime() : null,
        flushing: batch.flushing,
        cfg,
      });
      if (match.phase === 'ended') {
        if (await claimFinalizing(row, match, summary, rows.length, now)) return finishFinalizing(cityCode, id, now);
        continue;
      }
      const data = {
        phase: match.phase,
        stopsCounted: match.stopsCounted,
        summary: json(summary),
        fixCount: rows.length,
        version: row.version + 1,
        // пакети двох контейнерів можуть записатись не в тому порядку, в якому прийшли: час останнього не йде назад
        ...(batch.batchAt ? { lastBatchAt: row.lastBatchAt && row.lastBatchAt > batch.batchAt ? row.lastBatchAt : batch.batchAt } : {}),
      };
      const { count } = await prisma.transportRide.updateMany({ where: { cityCode, id, status: 'active', version: row.version }, data });
      if (count) return { ...row, ...data, summary: summary as unknown as Prisma.JsonValue };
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

  /**
   * Почати поїздку. Ідемпотентно за `(місто, браузер, clientRideId)`: повтор запиту повертає ту саму поїздку з тим
   * самим секретом. `route` — маршруту немає або в нього немає лінії з координатами.
   */
  async function start(args: RideStartArgs, now: Date): Promise<{ ride: RideRow; created: boolean } | { error: 'route' }> {
    const where = { cityCode: args.cityCode, clientId: args.clientId, clientRideId: args.clientRideId };
    const known = await prisma.transportRide.findFirst({ where });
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
   * пакетів (тиша, «так і не сів») або які задовгі; лишає людині й браузеру одну активну поїздку; прибирає сирі
   * точки поїздок, що вже не тривають, і точки пасажирів, старші за термін зберігання.
   */
  async function watch(now: Date): Promise<WatchResult> {
    const cfg = await settings.get();
    const result: WatchResult = { recomputed: 0, ended: 0, finished: 0, purgedFixes: 0, expiredPositions: 0 };
    const quietMs = (cfg.match.silentSec + cfg.session.lateBatchSec) * 1000;
    const sweepRetention = now.getTime() - retentionAt >= RETENTION_EVERY_MS;
    for (const cityCode of cities()) {
      const open = await prisma.transportRide.findMany({
        where: { cityCode, status: { in: ['active', 'finalizing'] } },
        orderBy: { id: 'asc' },
        select: { id: true, status: true, clientId: true, personId: true, startedAt: true, lastBatchAt: true, finalizingAt: true },
      });
      for (const ride of open) {
        if (ride.status !== 'finalizing') continue;
        if (now.getTime() - (ride.finalizingAt ?? ride.startedAt).getTime() < FINALIZING_STALE_MS) continue;
        await finishFinalizing(cityCode, ride.id, now);
        result.finished += 1;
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
        if (!replaced && !quiet && !tooLong) continue;
        if (replaced) await requestEnd({ cityCode, id: ride.id }, now, 'replaced');
        const after = await recompute(cityCode, ride.id, now);
        result.recomputed += 1;
        if (after && after.status !== 'active') result.ended += 1;
      }
      // сирі точки є лише в поїздок, що тривають: решта — слід пакета, який дописався після завершення
      const withRaw = await prisma.transportRideFix.groupBy({ by: ['rideId'], where: { cityCode }, _count: { _all: true } });
      if (withRaw.length) {
        const live = new Set((await prisma.transportRide.findMany({ where: { cityCode, status: { in: ['active', 'finalizing'] } }, select: { id: true } })).map((r) => r.id));
        for (const group of withRaw) if (!live.has(group.rideId)) result.purgedFixes += await purgeRaw(cityCode, group.rideId, now);
      }
      if (sweepRetention) {
        const gone = await prisma.transportVehiclePosition.deleteMany({ where: { cityCode, source: 'rider', at: { lt: new Date(now.getTime() - retentionMs) } } });
        result.expiredPositions += gone.count;
      }
    }
    if (sweepRetention) retentionAt = now.getTime();
    return result;
  }

  /** Адмінка: останні поїздки міста, без плану, треку й секрету */
  async function list(cityCode: string, opts: { limit?: number; status?: string } = {}) {
    const rows = await prisma.transportRide.findMany({
      where: { cityCode, ...(opts.status ? { status: opts.status } : {}) },
      orderBy: { id: 'desc' },
      take: Math.min(Math.max(opts.limit ?? 50, 1), 200),
      select: RIDE_ADMIN_SELECT,
    });
    return rows.map(rideAdminRow);
  }

  /**
   * Адмінка: одна поїздка з планом (лінії, якими рахував розбір) і треком. Трек завершеної — її точки серед точок
   * автобусів (поки не минув термін зберігання); активної — рахується із сирих точок і нікуди не пишеться.
   */
  async function detail(cityCode: string, id: number, now: Date) {
    const row = await findRide(cityCode, id);
    if (!row) return null;
    let track: Array<{ at: string; lat: number; lng: number; speed: number; accuracy: number | null }>;
    if (row.status === 'active') {
      const cfg = await settings.get();
      const { match } = computeRide(row.plan as unknown as RidePlan, await loadFixes(cityCode, id, cfg), {
        boardStopId: row.boardStopId,
        now: now.getTime(),
        startedAt: row.startedAt.getTime(),
        endedAt: row.endRequestedAt ? row.endRequestedAt.getTime() : null,
        cfg,
      });
      track = match.track.map((p) => ({ at: new Date(p.t).toISOString(), lat: p.lat, lng: p.lng, speed: p.speedKmh, accuracy: p.accuracy }));
    } else {
      const points = await prisma.transportVehiclePosition.findMany({
        where: { cityCode, rideId: id, source: 'rider' },
        orderBy: { at: 'asc' },
        select: { at: true, lat: true, lng: true, speed: true, accuracy: true },
      });
      track = points.map((p) => ({ at: p.at.toISOString(), lat: p.lat, lng: p.lng, speed: p.speed, accuracy: p.accuracy }));
    }
    return { ride: rideAdminRow(row), summary: row.summary, plan: row.plan, track };
  }

  return { start, addPoints, end, recompute, watch, list, detail, finishFinalizing };
}

export type Rides = ReturnType<typeof createRides>;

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
  endedAt: true,
  rawPurgedAt: true,
  fixCount: true,
  stopsCounted: true,
  summary: true,
} as const;

type RideAdminSource = Pick<RideRow, keyof typeof RIDE_ADMIN_SELECT>;

/** Рядок поїздки для адмінки: підсумок коротко — звідки й куди, до якого рейсу привʼязано */
export function rideAdminRow(row: RideAdminSource) {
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
    endedAt: iso(row.endedAt),
    rawPurgedAt: iso(row.rawPurgedAt),
    fixCount: row.fixCount,
    stopsCounted: row.stopsCounted,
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
