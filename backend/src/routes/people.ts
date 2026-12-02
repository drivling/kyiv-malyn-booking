/**
 * Єдина база людей (Docs/people.md):
 * - POST /people/events — події від інших сервісів, підписані PEOPLE_INGEST_SECRET (people/ingest.ts).
 *   Без секрету на сервері — 503; підпис не той чи прострочений — 401; тіло не те (чи жодна подія не має правильного формату) — 400; окремі погані події пропускаються й повертаються в `rejected`. Повтор події (той самий id)
 *   не пишеться. Подія може нести `webId` (склейка з анонімним id сайту транспорту) і `phone`/`name` (номер людини).
 * - вкладка «Люди» (лише адмін, people/admin.ts): GET /admin/people (список), /admin/people/overview (плитки й розподіли
 *   першого візиту), /admin/people/places (усі місця бази з назвами — список фільтра «Місце»), /admin/people/:id
 *   (картка з історією), /admin/people/audience.csv?format=google|meta (хешовані номери відфільтрованих людей).
 *   Фільтр — однаковий рядок запиту для списку, плиток і вивантаження. Зупинки всюди — назвами з датасету міста.
 */
import { Router, type Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import { parsePeopleBatch, verifyPeopleSignature } from '../people/ingest';
import { linkIdentities, linkPhone, recordPeopleEvents } from '../people/store';
import { audienceCsv, audiencePhones, listPeople, parsePeopleFilter, parsePeopleSort, peopleOverview, peoplePlaces, personHistory } from '../people/admin';
import { requireAdmin } from '../middleware/require-admin';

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

  const filterOf = (req: Request) => parsePeopleFilter(req.query as Record<string, unknown>);

  r.get('/admin/people', requireAdmin, async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 50;
      const offset = Number(req.query.offset) || 0;
      res.json(await listPeople(deps.prisma, filterOf(req), { sort: parsePeopleSort(req.query.sort), limit, offset }));
    } catch (e) {
      next(e);
    }
  });

  r.get('/admin/people/overview', requireAdmin, async (req, res, next) => {
    try {
      res.json(await peopleOverview(deps.prisma, filterOf(req)));
    } catch (e) {
      next(e);
    }
  });

  r.get('/admin/people/places', requireAdmin, async (_req, res, next) => {
    try {
      res.json({ places: await peoplePlaces(deps.prisma) });
    } catch (e) {
      next(e);
    }
  });

  r.get('/admin/people/audience.csv', requireAdmin, async (req, res, next) => {
    try {
      const format = req.query.format === 'meta' ? 'meta' : 'google';
      const csv = audienceCsv(await audiencePhones(deps.prisma, filterOf(req)), format);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="people-${format}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(csv);
    } catch (e) {
      next(e);
    }
  });

  r.get('/admin/people/:id', requireAdmin, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const card = Number.isInteger(id) && id > 0 ? await personHistory(deps.prisma, id) : null;
      if (!card) {
        res.status(404).json({ error: 'Людину не знайдено' });
        return;
      }
      res.json(card);
    } catch (e) {
      next(e);
    }
  });

  return r;
}
