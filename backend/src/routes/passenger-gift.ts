/**
 * Подарунок пасажирові з наклейок із круглим номером (src/passenger-gift.ts). Публічні, без адмін-токена — хто
 * пасажир, вирішує сервер за анонімним id браузера; іншим браузерам відповідь `{ gift: null }`, нічого не видаючи.
 * - POST /transport/passenger-gift `{ clientId, city? }` — візит на табло: `{ gift: { number, offer, claimed, uah, rides } | null }`.
 *   Перший показ пропозиції — повідомлення власнику в адмін-чат.
 * - POST /transport/passenger-gift/later `{ clientId, city? }` — «Спершу розклад».
 * - POST /transport/passenger-gift/phone `{ clientId, city?, phone, meet?, consent: true }` — номер для поповнення;
 *   повідомлення власнику з номером. 400 — не той номер чи без згоди; 404 — не пасажир із подарунком; 429 — забагато спроб.
 */
import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { checkGift, claimGift, giftOfferAlertHtml, giftPhoneAlertHtml, parseGiftClaim, postponeGift } from '../passenger-gift';
import { createAttemptLimiter, siteClientId } from '../people/site-phone';
import { clientKey } from '../sticker-scans';
import { parseTransportCity } from '../transport-city';

export type PassengerGiftRouterDeps = {
  prisma: PrismaClient;
  /** Повідомлення власнику в адмін-чат бота (HTML); тести підставляють свій */
  notifyAdmin: (html: string) => Promise<boolean>;
  now?: () => Date;
};

export function createPassengerGiftRouter(deps: PassengerGiftRouterDeps): Router {
  const r = Router();
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());
  const perAddress = createAttemptLimiter(20, 3600_000, () => now().getTime());
  const perBrowser = createAttemptLimiter(5, 24 * 3600_000, () => now().getTime());

  /** Повідомлення не ламає відповідь: шлемо після неї, помилку лише логуємо */
  const notify = (build: () => Promise<string>) => {
    void build()
      .then((html) => deps.notifyAdmin(html))
      .catch((e: unknown) => console.error('[passenger-gift] admin alert', e instanceof Error ? e.message : e));
  };

  r.post('/transport/passenger-gift', async (req, res) => {
    const clientId = siteClientId(req.body?.clientId);
    const cityCode = parseTransportCity(req.body?.city);
    if (!clientId || !cityCode) {
      res.status(400).json({ error: 'Invalid request' });
      return;
    }
    try {
      const found = await checkGift(prisma, { cityCode, clientId }, now());
      res.json({ gift: found?.state ?? null });
      if (found?.firstOffer) notify(() => giftOfferAlertHtml(prisma, found.row));
    } catch (e) {
      console.error('[POST /transport/passenger-gift]', e);
      res.status(500).json({ error: 'Failed' });
    }
  });

  r.post('/transport/passenger-gift/later', async (req, res) => {
    const clientId = siteClientId(req.body?.clientId);
    const cityCode = parseTransportCity(req.body?.city);
    if (!clientId || !cityCode) {
      res.status(400).json({ error: 'Invalid request' });
      return;
    }
    try {
      res.json({ ok: await postponeGift(prisma, { cityCode, clientId }, now()) });
    } catch (e) {
      console.error('[POST /transport/passenger-gift/later]', e);
      res.status(500).json({ error: 'Failed' });
    }
  });

  r.post('/transport/passenger-gift/phone', async (req, res) => {
    const claim = parseGiftClaim(req.body);
    const cityCode = parseTransportCity(req.body?.city);
    if (!claim || !cityCode) {
      res.status(400).json({ error: 'Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67' });
      return;
    }
    if (!perAddress.take(clientKey(req.headers, req.ip)) || !perBrowser.take(claim.clientId)) {
      res.status(429).json({ error: 'Забагато спроб. Спробуйте пізніше.' });
      return;
    }
    try {
      const done = await claimGift(prisma, { ...claim, cityCode }, now());
      if (!done) {
        res.status(404).json({ error: 'Подарунок не знайдено' });
        return;
      }
      res.status(201).json({ ok: true });
      if (done.changed) notify(() => giftPhoneAlertHtml(prisma, done.row, done.previousPhone));
    } catch (e) {
      console.error('[POST /transport/passenger-gift/phone]', e);
      res.status(500).json({ error: 'Не вдалося зберегти номер. Спробуйте ще раз.' });
    }
  });

  return r;
}
