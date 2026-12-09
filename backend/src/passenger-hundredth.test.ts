/**
 * Кожен сотий пасажир (passenger-hundredth.ts): хто сотий, команда вечірки 1100–2000 (десятеро), подія бази людей зі
 * сталим id — повтор не дублює.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { isHundredth, markHundredth, partyTeam } from './passenger-hundredth';

test('сотий — № 100, 200 …; команда вечірки — сотні наступної тисячі після першої, десятеро', () => {
  assert.equal(isHundredth(100), true);
  assert.equal(isHundredth(1100), true);
  assert.equal(isHundredth(1150), false);
  assert.equal(isHundredth(0), false);
  assert.equal(isHundredth(null), false);
  assert.equal(partyTeam(1000), null);
  assert.equal(partyTeam(500), null);
  assert.deepEqual(partyTeam(1100), { from: 1100, to: 2000, place: 1, size: 10 });
  assert.deepEqual(partyTeam(1500), { from: 1100, to: 2000, place: 5, size: 10 });
  assert.deepEqual(partyTeam(2000), { from: 1100, to: 2000, place: 10, size: 10 });
  assert.deepEqual(partyTeam(2100), { from: 2100, to: 3000, place: 1, size: 10 });
  assert.equal(partyTeam(1101), null);
});

test('мітка в базі людей: подія `passenger_hundredth` з номером і місцем у команді; не сотий — нічого', async () => {
  const events: Array<Record<string, unknown>> = [];
  const db = {
    peopleIdentity: { findUnique: async () => ({ visitorId: 9 }), create: async () => ({}) },
    peopleVisitor: { findUnique: async () => ({ personId: null }), create: async () => ({ id: 9 }), update: async () => ({}) },
    peopleEvent: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        const fresh = data.filter((e) => !events.some((x) => x.externalEventId === e.externalEventId));
        events.push(...fresh);
        return { count: fresh.length };
      },
    },
    $executeRaw: async () => 0,
  } as unknown as PrismaClient;
  const at = new Date('2026-12-09T10:00:00Z');
  assert.equal(await markHundredth(db, { cityCode: 'Malyn', clientId: 'aa11', number: 1099, stopId: 'st_0019', at }), false);
  assert.equal(await markHundredth(db, { cityCode: 'Malyn', clientId: 'aa11', number: 1300, stopId: 'st_0019', at }), true);
  await markHundredth(db, { cityCode: 'Malyn', clientId: 'aa11', number: 1300, stopId: 'st_0019', at });
  assert.equal(events.length, 1);
  assert.deepEqual(
    { kind: events[0].kind, id: events[0].externalEventId, city: events[0].cityCode, place: events[0].placeId, detail: events[0].detail },
    { kind: 'passenger_hundredth', id: 'passenger_hundredth:Malyn:1300', city: 'Malyn', place: 'st_0019', detail: { passenger: 1300, team: '1100–2000', teamPlace: 3 } },
  );
  await markHundredth(db, { cityCode: 'Korosten', clientId: 'bb22', number: 300, stopId: 'st_1001', at });
  assert.deepEqual(events[1].detail, { passenger: 300 });
});
