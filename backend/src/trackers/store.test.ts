import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { kyiv, malynDataset, planOf, pointAt } from '../rides/testkit';
import { findPlanTrip, planLines, tripTimeAt } from '../rides/plan';
import { createTrackersLive } from './store';

const DATE = '2026-12-08';

/** Точки автобуса рейсу 11-09 (09:20 «туди») із запізненням 3 хв, раз на 5 хв */
function rows() {
  const plan = planOf('11', `${DATE} 09:00`);
  const trip = findPlanTrip(plan, '11-09', DATE)!;
  const line = planLines(plan)[trip.chain];
  const out: Array<{ vehicleId: string; plate: string; routeNo: string; at: Date; lat: number; lng: number; speed: number }> = [];
  for (let at = kyiv(`${DATE} 09:15`); at <= kyiv(`${DATE} 09:40`); at += 300_000) {
    let lo = line.at[trip.from];
    let hi = line.at[trip.to];
    for (let k = 0; k < 50; k++) {
      const mid = (lo + hi) / 2;
      if (tripTimeAt(plan, trip, mid) < at - 180_000) lo = mid;
      else hi = mid;
    }
    out.push({ vehicleId: 'imei-1', plate: 'AM 1234 XX', routeNo: '11', at: new Date(at), ...pointAt(line, lo), speed: 20 });
  }
  return out;
}

function fakePrisma(data: ReturnType<typeof rows>) {
  const findMany = vi.fn(async (args: { where: { cityCode: string; source: string; at: { gte: Date } } }) => {
    expect(args.where.cityCode).toBe('Malyn');
    expect(args.where.source).toBe('feed');
    return data.filter((r) => r.at >= args.where.at.gte);
  });
  return { prisma: { transportVehiclePosition: { findMany } } as unknown as PrismaClient, findMany };
}

describe('trackers/store — читання для адмінки', () => {
  it('живий шар: держномер лише тут, кеш на 15 с, датасет на 5 хв', async () => {
    const { prisma, findMany } = fakePrisma(rows());
    const loadDataset = vi.fn(async () => malynDataset());
    const trackers = createTrackersLive({ prisma, loadDataset });
    const now = new Date(kyiv(`${DATE} 09:42`));
    const view = await trackers.forCity('Malyn', now);
    expect(view.vehicles).toEqual([expect.objectContaining({ vehicleId: 'imei-1', plate: 'AM 1234 XX', state: 'trip', tripId: '11-09' })]);
    expect(view.trips).toEqual([expect.objectContaining({ tripId: '11-09', source: 'vehicle' })]);
    expect(view.trips[0]).not.toHaveProperty('plate');
    await trackers.forCity('Malyn', new Date(now.getTime() + 10_000));
    expect(findMany).toHaveBeenCalledTimes(1);
    await trackers.forCity('Malyn', new Date(now.getTime() + 20_000));
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(loadDataset).toHaveBeenCalledTimes(1);
  });

  it('збій бази не кешується', async () => {
    const findMany = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue([]);
    const trackers = createTrackersLive({ prisma: { transportVehiclePosition: { findMany } } as unknown as PrismaClient, loadDataset: async () => malynDataset() });
    const now = new Date(kyiv(`${DATE} 09:42`));
    await expect(trackers.forCity('Malyn', now)).rejects.toThrow('db down');
    expect((await trackers.forCity('Malyn', now)).vehicles).toEqual([]);
  });

  it('звіт точності: межі записаних точок і ревізія датасету', async () => {
    const data = rows();
    const { prisma } = fakePrisma(data);
    const trackers = createTrackersLive({ prisma, loadDataset: async () => malynDataset() });
    const report = await trackers.accuracy('Malyn', 7, new Date(kyiv(`${DATE} 12:00`)));
    expect(report).toMatchObject({ days: 7, points: data.length, vehicles: 1, from: data[0].at.toISOString(), to: data[data.length - 1].at.toISOString() });
    expect(report.states.trip).toBeGreaterThan(0);
    expect(report.routes.map((r) => r.routeId)).toEqual(['11']);
  });
});
