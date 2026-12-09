/**
 * Кожен сотий пасажир із наклейок (Docs/stop-stickers.md, «Кожен сотий»): № 100, 200 … свого міста (номер —
 * `passengerNumber`, sticker-people.ts). Сервер позначає його подією бази людей `passenger_hundredth` у мить, коли людина
 * зʼявилась (перший скан чи повернення); браузер сам шле піксель `HundredthPassenger`, стіна святкує за появою в «Людях».
 *
 * Команда вечірки — сотні наступної тисячі після першої: № 1100, 1200 … 2000 (десятеро), далі 2100 … 3000 і так само.
 * У події — місце людини в команді, щоб у «Людях» її було видно одразу.
 */
import type { PrismaClient } from '@prisma/client';
import { recordPeopleEvents } from './people/store';

export const isHundredth = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n % 100 === 0;

/** Команда вечірки для сотого з номером `n`: «1100–2000», місце 1…10; до 1000 включно — без команди */
export function partyTeam(n: number | null | undefined): { from: number; to: number; place: number; size: number } | null {
  if (!isHundredth(n) || n <= 1000) return null;
  const to = Math.ceil(n / 1000) * 1000;
  const from = to - 900;
  return { from, to, place: (n - from) / 100 + 1, size: 10 };
}

/** Подія «сотий пасажир» у базі людей; id події сталий, тож повтор нічого не дублює */
export async function markHundredth(
  db: PrismaClient,
  p: { cityCode: string; clientId: string; number: number; stopId: string; at: Date },
): Promise<boolean> {
  if (!isHundredth(p.number)) return false;
  const team = partyTeam(p.number);
  await recordPeopleEvents(db, [
    {
      identity: { source: 'web', externalId: p.clientId },
      source: 'web',
      kind: 'passenger_hundredth',
      externalEventId: `passenger_hundredth:${p.cityCode}:${p.number}`,
      occurredAt: p.at,
      cityCode: p.cityCode,
      placeType: 'stop',
      placeId: p.stopId,
      detail: { passenger: p.number, ...(team ? { team: `${team.from}–${team.to}`, teamPlace: team.place } : {}) },
    },
  ]);
  return true;
}
