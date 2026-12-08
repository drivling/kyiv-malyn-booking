/**
 * Дії гостей закладів → Meta (Conversions API). Події закладів приходять до нас сервер-сервер (`POST /people/events`
 * від LiveShop), браузера гостя на нашому сайті в цю мить нема, тож піксель у браузері їх не побачить. Сюди йде
 * серверний канал того самого пікселя: подія з ключем, за яким Meta впізнає людину.
 *
 * - Працює лише тоді, коли на сервері є `META_CAPI_TOKEN` (токен Conversions API з Events Manager; у репозиторій не
 *   кладемо). Без токена нічого нікуди не йде.
 * - Ключів два, і подія йде, коли є хоч один:
 *   - номер людини — SHA-256 номера (`user_data.ph`);
 *   - браузер, що пройшов склейку (`hop.html`), — SHA-256 id браузера сайту (`user_data.external_id`). Той самий хеш
 *     сторінка склейки віддала Meta з браузера (`ud[external_id]` маячка `MenuHop` чи `StoreHop`); якщо Meta тоді
 *     впізнала людину, вона впізнає її й тут. Так у Meta потрапляють дії гостей, які номера не лишали.
 *   Гість без номера, який склейку не проходив, Meta нічого не дасть — його подій не шлемо.
 * - У Meta йде: назва події, час, код і назва закладу, сума замовлення (якщо є) і хеші. Не йде: сам номер, сам id
 *   браузера, імʼя, стіл, текст відгуку, наш id людини.
 * - Заблокований номер і технічні номери-заглушки не надсилаються ніколи; людина із заблокованим номером — узагалі.
 * - Збій Meta не ламає приймання подій: помилка лише в журналі.
 *
 * Тим самим каналом ідуть три події сайту, в яких людина сама назвала номер: бронювання маршрутки (`Schedule`,
 * `POST /bookings`), номер у слоті акцій на табло (`Lead`, `POST /people/phone`) і номер для подарунка пасажирові
 * № 1000 (`GiftPhone`, `POST /transport/passenger-gift/phone`) — `siteMetaEvent`. Вони йдуть із
 * сервера, а не з пікселя в браузері, бо лише так подія несе хеш номера: рекламний кабінет Meta сам збирає аудиторію
 * «бронювали» / «лишили номер» і впізнає людину навіть там, де браузер пікселю нічого не каже. Разом із хешем номера —
 * хеш id браузера сайту (той самий `external_id`, що в подіях закладів), назва браузера (`User-Agent`, без неї Meta
 * подію сайту не бере) і власні мітки пікселя з кук `_fbp` / `_fbc`, якщо браузер їх має. Адреса сторінки — лише
 * домен сайту; IP-адреси не шлемо. Піксель у браузері цих двох подій не шле, щоб не рахувати їх двічі.
 */
import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { PRIMARY_SITE, SITES } from '../site-domains';
import { isTechnicalPlaceholderPhone } from '../telegram-contact';
import type { IngestItem } from './ingest';

/** Піксель власника (той самий, що у фронтенда: frontend/src/analytics/metaPixel.ts) */
export const META_PIXEL_ID = '1526194683906022';
const DEFAULT_GRAPH_VERSION = 'v23.0';
/** Meta відкидає всю пачку, якщо в ній подія давніша за 7 діб, — такі не шлемо */
const MAX_EVENT_AGE_MS = 6.5 * 24 * 3600_000;
const SEND_TIMEOUT_MS = 5000;
/** Скільки браузерів однієї людини називаємо Meta в одній події (найновіші за склейкою) */
const MAX_BROWSERS = 5;

export type MetaCapiConfig = { pixelId: string; token: string; version: string; testCode?: string };

/** Налаштування з оточення; без `META_CAPI_TOKEN` — null (канал вимкнено) */
export function metaCapiConfig(env: NodeJS.ProcessEnv = process.env): MetaCapiConfig | null {
  const token = env.META_CAPI_TOKEN?.trim();
  if (!token) return null;
  const pixel = env.META_PIXEL_ID?.trim();
  const version = env.META_GRAPH_VERSION?.trim();
  const testCode = env.META_CAPI_TEST_CODE?.trim();
  return {
    token,
    pixelId: pixel && /^\d{5,20}$/.test(pixel) ? pixel : META_PIXEL_ID,
    version: version && /^v\d{1,3}\.\d$/.test(version) ? version : DEFAULT_GRAPH_VERSION,
    ...(testCode ? { testCode } : {}),
  };
}

export type MetaEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: 'physical_store' | 'website' | 'other';
  /** Лише в подій сайту: домен сайту без шляху */
  event_source_url?: string;
  user_data: { ph?: string[]; external_id?: string[]; client_user_agent?: string; fbp?: string; fbc?: string };
  custom_data: Record<string, string | number>;
};

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** `menu_open` → `MenuOpen`: власна подія Meta з назви події закладу */
const pascal = (kind: string) =>
  kind
    .split('_')
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join('');

const ORDER_KINDS = new Set(['guest_order', 'online_order', 'pos_sale']);
/** Онлайн-магазин (замовлення, відкриття вітрини, перегляд товару) — не в закладі, а на вітрині shop.the-live.shop */
const ONLINE_KINDS = new Set(['online_order', 'store_open', 'product_open']);
/** Вітрина магазинів LiveShop: одна адреса на всі магазини, магазин — перший сегмент шляху (як у hop.html) */
const SHOP_ORIGIN = 'https://shop.the-live.shop/';
const SHOP_CODE_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

/** За чим Meta впізнає гостя: номер людини (380XXXXXXXXX) і id браузерів сайту, склеєних із гостем */
export type GuestKeys = { phone: string | null; webIds: string[] };

/** Хеш id браузера для Meta — той самий рядок рахує `hop.html` (`sha256Hex`); тести обох боків тримають один приклад */
export const browserIdHash = (webId: string) => sha256(webId);

/**
 * Подія закладу для Meta. Замовлення з сумою — стандартна `Purchase` (сума в гривнях), перегляд страви в меню чи
 * товару на вітрині магазину — `ViewContent`, решта — власні події з назви (`MenuOpen`, `StoreOpen`, `Review`…).
 * `keys` — номер і/або браузери гостя.
 *
 * Дії вітрини (`ONLINE_KINDS`) — це вебсайт: коли LiveShop передав `User-Agent` покупця (`ua`), подія йде як
 * `website` з `client_user_agent` і `event_source_url` = адреса магазину на вітрині (`https://shop.the-live.shop/<код>/`,
 * без сторінки й запиту). Без `ua` — `other`: подію `website` без назви браузера Meta відкидає, а з нею всю пачку.
 */
export function metaEventFor(item: Pick<IngestItem, 'event' | 'userAgent'>, keys: GuestKeys): MetaEvent {
  const e = item.event;
  const cents = typeof e.detail?.total_cents === 'number' && Number.isFinite(e.detail.total_cents) ? e.detail.total_cents : null;
  const isOrder = ORDER_KINDS.has(e.kind);
  const event_name = isOrder ? (cents !== null && cents > 0 ? 'Purchase' : 'Order') : e.kind === 'dish_open' || e.kind === 'product_open' ? 'ViewContent' : pascal(e.kind);
  const online = ONLINE_KINDS.has(e.kind);
  const ua = online ? (item.userAgent ?? null) : null;
  const custom_data: Record<string, string | number> = { kind: e.kind };
  if (e.placeId) custom_data.store = e.placeId;
  if (e.placeName) custom_data.store_name = e.placeName;
  if (event_name === 'Purchase' && cents !== null) {
    custom_data.value = Math.round(cents) / 100;
    custom_data.currency = 'UAH';
  }
  return {
    event_name,
    event_time: Math.floor(e.occurredAt.getTime() / 1000),
    event_id: e.externalEventId,
    ...(!online
      ? { action_source: 'physical_store' as const }
      : ua
        ? { action_source: 'website' as const, event_source_url: shopUrl(e.placeId) }
        : { action_source: 'other' as const }),
    user_data: {
      ...(keys.phone ? { ph: [sha256(keys.phone)] } : {}),
      ...(keys.webIds.length ? { external_id: keys.webIds.map(browserIdHash) } : {}),
      ...(ua ? { client_user_agent: ua } : {}),
    },
    custom_data,
  };
}

/** Адреса магазину на вітрині для `event_source_url`: лише код магазину, без сторінки; код не такий — сама вітрина */
const shopUrl = (code: string | null | undefined) => (code && SHOP_CODE_RE.test(code) ? `${SHOP_ORIGIN}${code}/` : SHOP_ORIGIN);

const usablePhone = (p: string | null | undefined): p is string => !!p && /^380\d{9}$/.test(p) && !isTechnicalPlaceholderPhone(p);

/**
 * Ключі гостей пачки: гість → номер його людини в базі й id браузерів сайту, склеєних із ним (після запису подій,
 * склейок і номерів цієї ж пачки). Заблоковані (архів Person) і технічні номери не повертаються; людина із
 * заблокованим номером не повертається зовсім, гість без жодного ключа — теж.
 */
export async function keysOfGuests(db: PrismaClient, guestIds: string[]): Promise<Map<string, GuestKeys>> {
  const ids = [...new Set(guestIds)];
  const out = new Map<string, GuestKeys>();
  if (!ids.length) return out;
  const rows = await db.peopleIdentity.findMany({
    where: { source: 'liveshop', externalId: { in: ids } },
    select: {
      externalId: true,
      visitor: {
        select: {
          person: { select: { phoneNormalized: true, phoneBlockedAt: true } },
          identities: { where: { source: 'web' }, select: { externalId: true }, orderBy: { id: 'desc' }, take: MAX_BROWSERS },
        },
      },
    },
  });
  for (const r of rows) {
    const person = r.visitor?.person;
    if (person?.phoneBlockedAt) continue;
    const phone = person && usablePhone(person.phoneNormalized) ? person.phoneNormalized : null;
    const webIds = (r.visitor?.identities ?? []).map((i) => i.externalId);
    if (phone || webIds.length) out.set(r.externalId, { phone, webIds });
  }
  return out;
}

/** Події пачки для Meta: лише гостей, яких Meta має за чим упізнати, і не давніші за 7 діб */
export function metaEventsOf(items: IngestItem[], keys: Map<string, GuestKeys>, now = new Date()): MetaEvent[] {
  const out: MetaEvent[] = [];
  for (const item of items) {
    const guest = keys.get(item.event.identity.externalId);
    if (!guest || now.getTime() - item.event.occurredAt.getTime() > MAX_EVENT_AGE_MS) continue;
    out.push(metaEventFor(item, guest));
  }
  return out;
}

/** Що сервер знає про браузер, з якого прийшов запит сайту (бронювання, номер у слоті акцій) */
export type SiteBrowser = {
  /** Домен сайту, з якого прийшов запит, зі слешем: `https://malin.kiev.ua/`. Шляху й запиту сторінки нема ніколи */
  sourceUrl: string;
  userAgent: string | null;
  /** Мітки пікселя Meta з кук цього ж сайту (`_fbp` — браузер, `_fbc` — перехід з реклами); нема — null */
  fbp: string | null;
  fbc: string | null;
};

const MAX_USER_AGENT = 512;
/** `fb.1.1700000000000.1234567890` — так піксель Meta сам пише свої куки; інше в Meta не йде */
const FBP_RE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,100}$/;
const FBC_RE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,500}$/;

const header = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? '')).trim();

/**
 * Домен нашого сайту з заголовка `Origin` / `Referer` — для `event_source_url`. Лише домен: у шляху сторінки може
 * бути текст питання («Доведе»). Чужий чи порожній заголовок — головний сайт.
 */
export function siteSourceUrl(origin: string): string {
  let host = '';
  try {
    host = origin ? new URL(origin).hostname.toLowerCase() : '';
  } catch {
    /* не адреса */
  }
  const site = Object.values(SITES).find((s) => s.active && (host === s.domain || host === `www.${s.domain}`));
  return `https://${(site ?? PRIMARY_SITE).domain}/`;
}

/** Браузер запиту сайту: заголовки й мітки пікселя з тіла запиту (`fbp`, `fbc` — їх читає фронтенд, metaPixel.ts) */
export function siteBrowserOf(headers: Record<string, string | string[] | undefined>, body: unknown): SiteBrowser {
  const b = (body ?? {}) as { fbp?: unknown; fbc?: unknown };
  const userAgent = header(headers['user-agent']).slice(0, MAX_USER_AGENT);
  return {
    sourceUrl: siteSourceUrl(header(headers.origin) || header(headers.referer)),
    userAgent: userAgent || null,
    fbp: typeof b.fbp === 'string' && FBP_RE.test(b.fbp) ? b.fbp : null,
    fbc: typeof b.fbc === 'string' && FBC_RE.test(b.fbc) ? b.fbc : null,
  };
}

export type SiteEventInput = {
  /**
   * Стандартні події Meta: бронювання маршрутки / номер у слоті акцій; власні — номер для подарунка пасажирові № 1000 і
   * поїздка «Маячка», що дала бали (rides/store.ts: без маршруту, зупинок і часу поїздки)
   */
  name: 'Schedule' | 'Lead' | 'GiftPhone' | 'RideCompleted';
  /** Id події: `booking:<id>`, `phone_left:<хеш id браузера>:<доба>`, `ride:<місто>:<id>` — повтор Meta не порахує двічі. Самого id браузера тут бути не може */
  eventId: string;
  at: Date;
  /** Номер, який людина назвала сама: 380XXXXXXXXX. Не такий чи технічна заглушка — події нема */
  phone: string | null;
  /** Анонімний id браузера сайту (visitorId.ts), якщо запит його ніс */
  clientId?: string | null;
  browser: SiteBrowser;
  custom?: Record<string, string | number>;
};

/**
 * Подія сайту для Meta з хешем номера. Без придатного номера — null: такі події сюди й не мають доходити (номер
 * перевіряє форма), а без номера сервер знає про людину менше, ніж браузер.
 */
export function siteMetaEvent(input: SiteEventInput): MetaEvent | null {
  if (!usablePhone(input.phone)) return null;
  const { browser } = input;
  return {
    event_name: input.name,
    event_time: Math.floor(input.at.getTime() / 1000),
    event_id: input.eventId,
    // без назви браузера Meta подію сайту відкидає — запит не з браузера йде як «інше»
    ...(browser.userAgent ? { action_source: 'website' as const, event_source_url: browser.sourceUrl } : { action_source: 'other' as const }),
    user_data: {
      ph: [sha256(input.phone)],
      ...(input.clientId ? { external_id: [browserIdHash(input.clientId)] } : {}),
      ...(browser.userAgent ? { client_user_agent: browser.userAgent } : {}),
      ...(browser.fbp ? { fbp: browser.fbp } : {}),
      ...(browser.fbc ? { fbc: browser.fbc } : {}),
    },
    custom_data: input.custom ?? {},
  };
}

export type MetaSender = (events: MetaEvent[]) => Promise<{ sent: number }>;

/**
 * Подію сайту — в Meta, після відповіді людині й без очікування: збій Meta ні бронювання, ні форми номера не
 * стосується, будь-яка помилка (і при складанні події теж) — лише рядок у журналі, без номера. Без відправника
 * (нема токена) подію навіть не складаємо.
 */
export function sendSiteEvent(send: MetaSender | null, build: () => MetaEvent | null): void {
  if (!send) return;
  void Promise.resolve()
    .then(async () => {
      const event = build();
      if (!event) return;
      await send([event]);
      console.log(`[people] Meta: подія сайту ${event.event_name}`);
    })
    .catch((e: unknown) => console.error('[people] Meta Conversions API (подія сайту):', e instanceof Error ? e.message : e));
}

/**
 * Відправник подій у Meta. Токен іде в тілі запиту (не в адресі, щоб не лишався в журналах проксі); у журнал
 * помилки потрапляє лише статус і початок відповіді Meta.
 */
export function createMetaSender(config: MetaCapiConfig, fetchImpl: typeof fetch = fetch): MetaSender {
  const url = `https://graph.facebook.com/${config.version}/${config.pixelId}/events`;
  return async (events) => {
    if (!events.length) return { sent: 0 };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: events, access_token: config.token, ...(config.testCode ? { test_event_code: config.testCode } : {}) }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`Meta Conversions API ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
      return { sent: events.length };
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Відправник з оточення сервера; без токена — null */
export function metaSenderFromEnv(env: NodeJS.ProcessEnv = process.env): MetaSender | null {
  const config = metaCapiConfig(env);
  return config ? createMetaSender(config) : null;
}

/**
 * Після запису пачки подій закладів: події гостей з номером або зі склеєним браузером — у Meta. Викликається без
 * очікування з маршруту приймання; будь-яка помилка тут — лише рядок у журналі.
 */
export async function forwardToMeta(db: PrismaClient, items: IngestItem[], send: MetaSender, now = new Date()): Promise<number> {
  const keys = await keysOfGuests(
    db,
    items.map((i) => i.event.identity.externalId),
  );
  const events = metaEventsOf(items, keys, now);
  if (!events.length) return 0;
  return (await send(events)).sent;
}
