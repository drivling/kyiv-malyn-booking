/**
 * Облік реклами «Доведе» (Docs/dovede-roadmap.md, «Облік реклами»): події перегляду йдуть на POST /ads/events через
 * чергу outbox (без мережі на зупинці — дійдуть пізніше). viewId — один перегляд, clientId — той самий анонімний id
 * браузера, що в сканах наклейок. Помилки не заважають рекламі: облік — лише статистика.
 *
 * Та сама подія йде й у рекламні кабінети (Docs/people.md, «Події сайту в рекламних кабінетах»): у піксель Meta —
 * `AdShown` / `AdStarted` / `AdCompleted` / `AdPage` / `AdPunched` (як вид події в базі людей: `ad_shown`…), у Google
 * Analytics — `transport_ad_view` для ролика на табло зупинки. З «Доведе» в Meta йде лише назва події без адреси
 * сторінки, у Google Analytics — нічого (metaPixel.ts, gaShouldTrackPath).
 */
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaTrackEvent } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';
import { sendOrQueue } from '@/pwa/outbox';
import type { AdEventBody } from '@/types';

export function newViewId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* немає crypto — нижче */
  }
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const META_AD_EVENT: Record<AdEventBody['event'], string> = {
  shown: 'AdShown',
  started: 'AdStarted',
  completed: 'AdCompleted',
  page: 'AdPage',
  punched: 'AdPunched',
};

/** Що вже пішло в кабінети: один крок одного перегляду — одна подія (сервер відсіює повтор так само, за ключем черги) */
const reported = new Set<string>();

/** Подія перегляду — в рекламні кабінети: лише назва ролика, місце показу й id зупинки */
function reportToAdTools(body: Omit<AdEventBody, 'clientId' | 'city'>): void {
  const step = `${body.viewId}:${body.event}`;
  if (reported.has(step)) return;
  reported.add(step);
  const where = { ...(body.video ? { video: body.video } : {}), ...(body.stopId ? { stop: body.stopId } : {}) };
  if (body.placement === 'sticker') gaTrackEvent('transport_ad_view', { action: body.event, ...where });
  metaTrackEvent(META_AD_EVENT[body.event], { placement: body.placement, ...where }, true);
}

export function trackAd(body: Omit<AdEventBody, 'clientId' | 'city'>): void {
  reportToAdTools(body);
  const clientId = visitorId() ?? undefined;
  void sendOrQueue('ad-event', { ...body, ...(clientId ? { clientId } : {}) }, `ad:${body.viewId}:${body.event}`).catch(() => {
    /* облік — не головне: 4xx чи немає сховища — подію просто втрачено */
  });
}
