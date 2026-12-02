/**
 * Єдина база людей (Docs/people.md):
 * - POST /people/events — події від інших сервісів (LiveShop), підписані PEOPLE_INGEST_SECRET (people/ingest.ts).
 *   Без секрету на сервері — 503; підпис не той чи прострочений — 401; тіло не те (чи жодна подія не має правильного формату) — 400; окремі погані події пропускаються й повертаються в `rejected`. Повтор події (той самий id)
 *   не пишеться. Подія може нести `webId` (склейка з анонімним id сайту транспорту) і `phone`/`name` (номер людини).
 */
import { Router, type Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import { parsePeopleBatch, verifyPeopleSignature } from '../people/ingest';
import { linkIdentities, linkPhone, recordPeopleEvents } from '../people/store';

export type PeopleRouterDeps = { prisma: PrismaClient; ingestSecret?: () => string | undefined };

export const rawBodyOf = (req: Request): Buffer | undefined => (req as Request & { rawBody?: Buffer }).rawBody;

export function createPeopleRouter(deps: PeopleRouterDeps): Router {
  const r = Router();
  const secretOf = deps.ingestSecret ?? (() => process.env.PEOPLE_INGEST_SECRET?.trim());

  r.post('/people/events', async (req, res, next) => {
    try {
      const secret = secretOf();
      if (!secret) {
        res.status(503).json({ error: 'People ingest is not configured' });
        return;
      }
      const ok = verifyPeopleSignature(secret, { timestamp: req.get('x-people-timestamp'), signature: req.get('x-people-signature') }, rawBodyOf(req));
      if (!ok) {
        res.status(401).json({ error: 'Bad signature' });
        return;
      }
      const batch = parsePeopleBatch(req.body);
      if (!batch) {
        res.status(400).json({ error: 'Invalid events' });
        return;
      }
      const { items, rejected, stale } = batch;
      const { inserted } = await recordPeopleEvents(deps.prisma, items.map((i) => i.event));
      let linked = 0;
      let phones = 0;
      for (const item of items) {
        if (item.linkWeb) {
          await linkIdentities(deps.prisma, item.event.identity, { source: 'web', externalId: item.linkWeb }, 'hop', item.event.occurredAt);
          linked++;
        }
        if (item.phone && (await linkPhone(deps.prisma, item.event.identity, item.phone, item.name)) !== null) phones++;
      }
      res.json({ ok: true, received: items.length, inserted, linked, phones, ...(rejected.length ? { rejected } : {}), ...(stale ? { stale } : {}) });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
