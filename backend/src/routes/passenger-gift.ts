/**
 * Подарунок пасажирові з наклейок із круглим номером (src/passenger-gift.ts). Публічні, без адмін-токена — хто
 * пасажир, вирішує сервер за анонімним id браузера; іншим браузерам відповідь `{ gift: null }`, нічого не видаючи.
 * Перші три приймають `where: 'site'` — людина відкрила не табло, а будь-яку іншу сторінку сайту: візит не рахується,
 *   пропозицію покажемо там лише раз (src/passenger-gift.ts `siteGiftDecision`).
 * - POST /transport/passenger-gift `{ clientId, city?, where? }` — візит на табло: `{ gift: { number, offer, claimed, uah, rides } | null }`.
 *   Показ тут не рахується: відповідь могла не дійти до браузера.
 * - POST /transport/passenger-gift/shown `{ clientId, city?, watched? }` — сторінка подарунка зʼявилась на екрані: показ
 *   зараховано (раз на візит). Перший показ — повідомлення власнику в адмін-чат; `watched` — чи досмотрено ролик.
 * - POST /transport/passenger-gift/later `{ clientId, city? }` — «Спершу розклад» (якщо `shown` не дійшов — показ рахується тут).
 * - POST /transport/passenger-gift/phone `{ clientId, city?, phone, meet?, consent: true }` — номер для поповнення;
 *   повідомлення власнику з номером. 400 — не той номер чи без згоди; 404 — не пасажир із подарунком; 429 — забагато спроб.
 *   Після відповіді — подія `GiftPhone` у Meta з хешем номера (people/meta-capi.ts `siteMetaEvent`, потрібен
 *   `META_CAPI_TOKEN`; тіло може нести мітки пікселя `fbp` / `fbc`): під полем номера сказано, що він і для наших акцій.
 *   Заблокований номер у Meta не йде.
 */
import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { checkGift, claimGift, parseGiftWhere, giftOfferAlertHtml, giftPhoneAlertHtml, giftPhoneMetaEventId, parseGiftClaim, postponeGift, showGift } from '../passenger-gift';
import { metaSenderFromEnv, sendSiteEvent, siteBrowserOf, siteMetaEvent, type MetaSender } from '../people/meta-capi';
import { createAttemptLimiter, siteClientId } from '../people/site-phone';
import { clientKey } from '../sticker-scans';
import { parseTransportCity } from '../transport-city';

export type PassengerGiftRouterDeps = {
  prisma: PrismaClient;
  /** Повідомлення власнику в адмін-чат бота (HTML); тести підставляють свій */
  notifyAdmin: (html: string) => Promise<boolean>;
  now?: () => Date;
  /** Відправник подій у Meta; не задано — з `META_CAPI_TOKEN`, null — вимкнено (тести підставляють свій) */
  metaSend?: MetaSender | null;
};

export function createPassengerGiftRouter(deps: PassengerGiftRouterDeps): Router {
  const r = Router();
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());
  const metaSend = deps.metaSend !== undefined ? deps.metaSend : metaSenderFromEnv();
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
      const found = await checkGift(prisma, { cityCode, clientId, where: parseGiftWhere(req.body?.where) }, now());
      res.json({ gift: found?.state ?? null });
    } catch (e) {
      console.error('[POST /transport/passenger-gift]', e);
      res.status(500).json({ error: 'Failed' });
    }
  });

  r.post('/transport/passenger-gift/shown', async (req, res) => {
    const clientId = siteClientId(req.body?.clientId);
    const cityCode = parseTransportCity(req.body?.city);
    if (!clientId || !cityCode) {
      res.status(400).json({ error: 'Invalid request' });
      return;
    }
    const watched = typeof req.body?.watched === 'boolean' ? (req.body.watched as boolean) : undefined;
    try {
      const shown = await showGift(prisma, { cityCode, clientId, where: parseGiftWhere(req.body?.where) }, now());
      res.json({ ok: !!shown });
      if (shown?.firstOffer) notify(() => giftOfferAlertHtml(prisma, shown.row, watched));
    } catch (e) {
      console.error('[POST /transport/passenger-gift/shown]', e);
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
      const later = await postponeGift(prisma, { cityCode, clientId, where: parseGiftWhere(req.body?.where) }, now());
      res.json({ ok: !!later });
      // підтвердження показу не дійшло, а людина вже відклала — власник дізнається про показ звідси
      if (later?.firstOffer) notify(() => giftOfferAlertHtml(prisma, later.row));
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
      const at = now();
      const done = await claimGift(prisma, { ...claim, cityCode }, at);
      if (!done) {
        res.status(404).json({ error: 'Подарунок не знайдено' });
        return;
      }
      res.status(201).json({ ok: true });
      if (done.changed) notify(() => giftPhoneAlertHtml(prisma, done.row, done.previousPhone));
      // людина сама назвала номер під текстом «для подарунка й наших акцій» — у Meta подія з хешем номера
      // (заблокований номер не йде нікуди; з браузера ця подія не йде, щоб у Meta не лишилась копія без номера)
      if (done.changed && done.linked) {
        sendSiteEvent(metaSend, () =>
          siteMetaEvent({
            name: 'GiftPhone',
            eventId: giftPhoneMetaEventId(done.row),
            at,
            phone: claim.phone,
            clientId: claim.clientId,
            browser: siteBrowserOf(req.headers, req.body),
            custom: { content_name: 'passenger_gift', passenger: done.row.number, meet: claim.meet ? 1 : 0 },
          }),
        );
      }
    } catch (e) {
      console.error('[POST /transport/passenger-gift/phone]', e);
      res.status(500).json({ error: 'Не вдалося зберегти номер. Спробуйте ще раз.' });
    }
  });

  return r;
}
