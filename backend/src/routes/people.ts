/**
 * Єдина база людей (Docs/people.md):
 * - POST /people/events — події від інших сервісів, підписані PEOPLE_INGEST_SECRET (people/ingest.ts).
 *   Без секрету на сервері — 503; підпис не той чи прострочений — 401; тіло не те (чи жодна подія не має правильного формату) — 400; окремі погані події пропускаються й повертаються в `rejected`. Повтор події (той самий id)
 *   не пишеться. Подія може нести `webId` (склейка з анонімним id сайту транспорту) і `phone`/`name` (номер людини).
 *   Події гостей з відомим номером або зі склеєним браузером сайту після запису йдуть у Meta (people/meta-capi.ts),
 *   якщо на сервері є `META_CAPI_TOKEN`.
 * - POST /people/phone — відвідувач сайту лишив номер у слоті акцій на табло зупинки (people/site-phone.ts):
 *   `{ clientId, phone, consent: true, stopId?, city?, from? }` (`from: 'ride'` — з екрана «Маячка»). Номер стає номером людини цього браузера, в історії — подія
 *   `phone_left` зі згодою. 400 — без згоди, id браузера чи з не тим номером; 429 — забагато спроб; заблокований
 *   номер відповідає як звичайний, але ніде не зберігається. Збережений номер іде в Meta подією `Lead` з хешем номера
 *   (people/meta-capi.ts, `siteMetaEvent`), якщо на сервері є `META_CAPI_TOKEN`; тіло може нести мітки пікселя `fbp` / `fbc`.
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
import { createAttemptLimiter, leaveSitePhone, parsePhoneLeft, phoneLeftEventId } from '../people/site-phone';
import { browserIdHash, forwardToMeta, metaSenderFromEnv, sendSiteEvent, siteBrowserOf, siteMetaEvent, type MetaSender } from '../people/meta-capi';
import { clientKey } from '../sticker-scans';
import { parseTransportCity } from '../transport-city';

export type PeopleRouterDeps = {
  prisma: PrismaClient;
  ingestSecret?: () => string | undefined;
  /** Годинник обмежувача спроб форми номера; тести підставляють свій */
  now?: () => number;
  /** Відправник подій у Meta (people/meta-capi.ts): дії гостей закладів і «лишив номер»; не задано — з оточення (`META_CAPI_TOKEN`), null — вимкнено */
  metaSend?: MetaSender | null;
};

/** Форма номера: з однієї адреси й з одного браузера — не більше стількох спроб за вікно */
const PHONE_PER_ADDRESS = { limit: 10, windowMs: 3600_000 };
const PHONE_PER_BROWSER = { limit: 3, windowMs: 24 * 3600_000 };

export const rawBodyOf = (req: Request): Buffer | undefined => (req as Request & { rawBody?: Buffer }).rawBody;

export function createPeopleRouter(deps: PeopleRouterDeps): Router {
  const r = Router();
  const secretOf = deps.ingestSecret ?? (() => process.env.PEOPLE_INGEST_SECRET?.trim());
  const metaSend = deps.metaSend !== undefined ? deps.metaSend : metaSenderFromEnv();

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
      // Дії гостей, яких Meta має за чим упізнати (номер або склеєний браузер), — у Meta (Conversions API). Після
      // відповіді й без очікування: збій Meta приймання подій не стосується
      if (metaSend) {
        void forwardToMeta(deps.prisma, items, metaSend)
          .then((n) => {
            if (n) console.log(`[people] Meta: надіслано подій ${n}`);
          })
          .catch((e: unknown) => console.error('[people] Meta Conversions API:', e instanceof Error ? e.message : e));
      }
    } catch (e) {
      next(e);
    }
  });

  const perAddress = createAttemptLimiter(PHONE_PER_ADDRESS.limit, PHONE_PER_ADDRESS.windowMs, deps.now);
  const perBrowser = createAttemptLimiter(PHONE_PER_BROWSER.limit, PHONE_PER_BROWSER.windowMs, deps.now);

  r.post('/people/phone', async (req, res, next) => {
    try {
      const left = parsePhoneLeft(req.body);
      const cityCode = parseTransportCity(req.body?.city);
      if (!left || !cityCode) {
        res.status(400).json({ error: 'Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67' });
        return;
      }
      if (!perAddress.take(clientKey(req.headers, req.ip)) || !perBrowser.take(left.clientId)) {
        res.status(429).json({ error: 'Забагато спроб. Спробуйте пізніше.' });
        return;
      }
      // заблокований номер: відповідь та сама, щоб форма не підказувала, чий номер заблоковано
      const at = new Date();
      const saved = await leaveSitePhone(deps.prisma, { ...left, cityCode }, at);
      res.status(201).json({ ok: true });
      // людина сама лишила номер для акцій — у Meta подія `Lead` з хешем номера (заблокований номер не йде нікуди)
      if (saved !== null) {
        sendSiteEvent(metaSend, () =>
          siteMetaEvent({
            name: 'Lead',
            // id події для Meta — з хешем id браузера (тим самим, що в `external_id`), не з самим id
            eventId: phoneLeftEventId(browserIdHash(left.clientId), at),
            at,
            phone: left.phone,
            clientId: left.clientId,
            browser: siteBrowserOf(req.headers, req.body),
            custom: { content_name: 'board_phone' },
          }),
        );
      }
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
