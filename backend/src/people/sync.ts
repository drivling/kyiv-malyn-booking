/**
 * Перенесення подій сайту транспорту в єдину базу людей (Docs/people.md): скани наклейок (StickerScan), повернення
 * (StickerReturn), реклама «Доведе» (AdEvent) і «Факт прибуття» (TransportArrivalReport) — усі рядки з анонімним id
 * браузера. Фонова задача PEOPLE_SYNC_INTERVAL_MIN (index.ts) бере рядки з id, більшим за курсор PeopleSyncCursor,
 * пачками; перший запуск так само переносить усю історію (бекфіл). Маршрути, що пишуть ці таблиці, не змінюються.
 */
import type { PrismaClient } from '@prisma/client';
import { recordPeopleEvents, type PeopleEventInput } from './store';

const BATCH = 1000;
/** Рядок молодший за стільки мс ще може мати «сусіда» з меншим id, що не закомітився, — курсор за нього не йде */
export const SETTLE_MS = 30_000;

type ScanRow = { id: number; cityCode: string; stopId: string; side: string; clientId: string | null; createdAt: Date };
type ReturnRow = { id: number; cityCode: string; stopId: string; side: string; clientId: string; via: string; page: string; createdAt: Date };
type AdRow = {
  id: number;
  cityCode: string;
  placement: string;
  event: string;
  viewId: string;
  clientId: string | null;
  video: string | null;
  stopId: string | null;
  access: string | null;
  device: string | null;
  createdAt: Date;
};
type ArrivalRow = {
  id: number;
  cityCode: string;
  kind: string;
  routeId: string;
  direction: string;
  stopId: string;
  scheduledTime: string;
  delayMin: number | null;
  source: string;
  clientId: string | null;
  createdAt: Date;
};

const web = (clientId: string) => ({ source: 'web' as const, externalId: clientId });
const stop = (stopId: string | null) => (stopId ? { placeType: 'stop' as const, placeId: stopId } : {});

export function scanEvent(r: ScanRow): PeopleEventInput | null {
  if (!r.clientId) return null;
  return {
    identity: web(r.clientId),
    source: 'web',
    kind: 'sticker_scan',
    externalEventId: `sticker_scan:${r.id}`,
    occurredAt: r.createdAt,
    cityCode: r.cityCode,
    ...stop(r.stopId),
    detail: { side: r.side },
  };
}

export function returnEvent(r: ReturnRow): PeopleEventInput | null {
  if (!r.clientId) return null;
  return {
    identity: web(r.clientId),
    source: 'web',
    kind: 'sticker_return',
    externalEventId: `sticker_return:${r.id}`,
    occurredAt: r.createdAt,
    cityCode: r.cityCode,
    ...stop(r.stopId),
    detail: { side: r.side, via: r.via, page: r.page },
  };
}

/** Реклама: ad_shown / ad_started / ad_completed / ad_page / ad_punched; placement sticker — тизер перед табло */
export function adEvent(r: AdRow): PeopleEventInput | null {
  if (!r.clientId) return null;
  return {
    identity: web(r.clientId),
    source: 'web',
    kind: `ad_${r.event}`,
    externalEventId: `ad:${r.id}`,
    occurredAt: r.createdAt,
    cityCode: r.cityCode,
    ...stop(r.stopId),
    detail: { placement: r.placement, viewId: r.viewId, video: r.video, access: r.access, device: r.device },
  };
}

export function arrivalEvent(r: ArrivalRow): PeopleEventInput | null {
  if (!r.clientId) return null;
  return {
    identity: web(r.clientId),
    source: 'web',
    kind: 'arrival_report',
    externalEventId: `arrival:${r.id}`,
    occurredAt: r.createdAt,
    cityCode: r.cityCode,
    ...stop(r.stopId),
    detail: { report: r.kind, routeId: r.routeId, direction: r.direction, scheduledTime: r.scheduledTime, delayMin: r.delayMin, from: r.source },
  };
}

type Table<Row extends { id: number; createdAt: Date }> = {
  name: string;
  fetch: (prisma: PrismaClient, afterId: number) => Promise<Row[]>;
  toEvent: (row: Row) => PeopleEventInput | null;
};

type SyncRow = { id: number; createdAt: Date };

const after = (afterId: number) => ({ where: { id: { gt: afterId }, clientId: { not: null } }, orderBy: { id: 'asc' as const }, take: BATCH });

export const PEOPLE_SYNC_TABLES: Table<SyncRow>[] = [
  { name: 'sticker_scan', fetch: (p, a) => p.stickerScan.findMany(after(a)), toEvent: scanEvent } as Table<ScanRow>,
  {
    name: 'sticker_return',
    fetch: (p, a) => p.stickerReturn.findMany({ where: { id: { gt: a } }, orderBy: { id: 'asc' }, take: BATCH }),
    toEvent: returnEvent,
  } as Table<ReturnRow>,
  { name: 'ad_event', fetch: (p, a) => p.adEvent.findMany(after(a)), toEvent: adEvent } as Table<AdRow>,
  { name: 'arrival_report', fetch: (p, a) => p.transportArrivalReport.findMany(after(a)), toEvent: arrivalEvent } as Table<ArrivalRow>,
] as unknown as Table<SyncRow>[];

/**
 * Один тік: кожна таблиця — до `maxBatches` пачок від свого курсора. Повертає, скільки подій записано по таблицях.
 * Курсор рухається лише після запису пачки, тож збій посередині повторить пачку (повтори відсіює externalEventId).
 * Serial-id видаються до коміту: рядок із меншим id може зʼявитися пізніше за рядок із більшим. Тому пачка
 * обрізається на першому рядку молодшому за `settleMs` (за замовч. SETTLE_MS) — курсор не перестрибує нестиглі.
 */
export async function syncPeopleFromSite(
  prisma: PrismaClient,
  opts: { maxBatches?: number; tables?: Table<SyncRow>[]; settleMs?: number } = {},
): Promise<Record<string, number>> {
  const maxBatches = opts.maxBatches ?? 20;
  const settleMs = opts.settleMs ?? SETTLE_MS;
  const result: Record<string, number> = {};
  for (const table of opts.tables ?? PEOPLE_SYNC_TABLES) {
    const cursor = await prisma.peopleSyncCursor.findUnique({ where: { name: table.name } });
    let lastId = cursor?.lastId ?? 0;
    let written = 0;
    for (let i = 0; i < maxBatches; i++) {
      const fetched = await table.fetch(prisma, lastId);
      const cutoff = new Date(Date.now() - settleMs);
      const unsettled = fetched.findIndex((r) => r.createdAt > cutoff);
      const rows = unsettled < 0 ? fetched : fetched.slice(0, unsettled);
      if (!rows.length) break;
      const events = rows.map(table.toEvent).filter((e): e is PeopleEventInput => e !== null);
      written += (await recordPeopleEvents(prisma, events)).inserted;
      lastId = rows[rows.length - 1].id;
      await prisma.peopleSyncCursor.upsert({ where: { name: table.name }, create: { name: table.name, lastId }, update: { lastId } });
      if (rows.length < fetched.length || fetched.length < BATCH) break;
    }
    result[table.name] = written;
  }
  return result;
}
