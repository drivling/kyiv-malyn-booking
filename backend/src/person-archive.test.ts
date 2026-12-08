/**
 * archivePersonData (person-archive.ts), «Маячок» (фаза 4): поїздки, бали й виплати людини — у знімок, потім трек
 * телефона геть, поїздки без людини, виплата, що чекала, — скасована; бали лишаються. Заглушка записує кожен виклик.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { archivePersonData } from './person-archive';
import { ERASED_RIDE_CLIENT } from './person-erase';
import { transportCityCodes } from './site-domains';

type Call = { model: string; op: string; args: Record<string, unknown> };

function makeStub(rows: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const model = (name: string) => ({
    findUnique: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'findUnique', args });
      return (rows[name] ?? [])[0] ?? null;
    },
    findMany: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'findMany', args });
      const where = (args.where ?? {}) as Record<string, unknown>;
      // місто — як у базі: рядки іншого міста не повертаються
      return (rows[name] ?? []).filter((r) => typeof where.cityCode !== 'string' || (r as { cityCode?: string }).cityCode === where.cityCode);
    },
    create: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'create', args });
      return { id: 1, ...(args.data as object) };
    },
    update: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'update', args });
      return {};
    },
    updateMany: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'updateMany', args });
      return { count: 1 };
    },
    deleteMany: async (args: Record<string, unknown>) => {
      calls.push({ model: name, op: 'deleteMany', args });
      return { count: 2 };
    },
  });
  const tx = new Proxy({}, { get: (_t, prop: string) => (prop === 'then' ? undefined : model(prop)) });
  const prisma = { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  return { prisma, calls };
}

test('«Маячок»: поїздки, бали й виплати — у знімку; трек геть, поїздки без людини, виплата, що чекала, скасована', async () => {
  const { prisma, calls } = makeStub({
    person: [{ id: 42, phoneNormalized: '380671234567', fullName: 'Іван', telegramUsername: null, telegramChatId: null, phoneBlockedAt: null, phoneBlockReason: null }],
    transportRide: [{ cityCode: 'Malyn', id: 5, status: 'ended', routeNo: '11/1', stopsCounted: 6, summary: { lastStopId: 'st_0024' } }],
    transportRideReward: [{ cityCode: 'Malyn', id: 1, rideId: 5, personId: 42, status: 'credited', points: 2 }],
    transportRidePayout: [{ cityCode: 'Malyn', id: 3, personId: 42, status: 'due', points: 10, uah: 100 }],
  });
  const r = await archivePersonData(prisma, { personId: 42, reason: 'спам' });
  assert.ok(r);
  const archive = calls.find((c) => c.model === 'personDataArchive' && c.op === 'create');
  const payload = (archive?.args.data as { payload: { rides: unknown[]; rideRewards: unknown[]; ridePayouts: unknown[] } }).payload;
  assert.equal(payload.rides.length, 1);
  assert.equal(payload.rideRewards.length, 1);
  assert.equal(payload.ridePayouts.length, 1);
  // поїздку читали без плану й треку
  const rideRead = calls.find((c) => c.model === 'transportRide' && c.op === 'findMany');
  assert.equal((rideRead?.args.select as Record<string, unknown>).plan, undefined);

  const cities = transportCityCodes();
  assert.equal(r.counts.rides, 1);
  assert.equal(r.counts.ridePositions, 2);
  assert.equal(r.counts.ridePayoutsCancelled, cities.length);
  const rideUpdate = calls.find((c) => c.model === 'transportRide' && c.op === 'updateMany');
  assert.deepEqual(rideUpdate?.args.data, { personId: null, clientId: ERASED_RIDE_CLIENT });
  const payoutUpdate = calls.find((c) => c.model === 'transportRidePayout' && c.op === 'updateMany');
  assert.deepEqual(payoutUpdate?.args.data, { status: 'cancelled', note: 'Дані заархівовано: спам' });
  // транспортні таблиці — лише з містом; бали не видаляються й не міняються
  for (const c of calls.filter((x) => x.model.startsWith('transport'))) {
    assert.equal(typeof (c.args.where as Record<string, unknown>).cityCode, 'string', `${c.model}.${c.op} без міста`);
  }
  assert.equal(calls.filter((c) => c.model === 'transportRideReward' && c.op !== 'findMany').length, 0);
});
