/**
 * «Написати клієнту» з адмін-чату бота: під повідомленням «🎫 Нове бронювання #N» кнопка відкриває шаблони
 * (вони ж редагуються в адмінці «Сповіщення»), бот показує текст для цієї броні, «Надіслати» шле клієнту.
 *
 * Шаблони — `SiteSetting` з ключем `booking.clientMessages` (`{ templates }`; `{}` — типові з коду), без міграції.
 * Доставка: бот (якщо клієнт у боті) → особистий Telegram-акаунт (за @username / номером) → платний SMS
 * (лише головний вимикач SMS і ліміти — адмін натиснув кнопку сам, окремого сценарію немає).
 * Тексти — звичайний текст без розмітки: однаковий для бота, акаунта (там екрануємо HTML) і SMS.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

export interface BookingMessageTemplate {
  /** стабільний ключ для кнопки (латиниця/цифри, до 12 знаків) */
  id: string;
  /** підпис кнопки в боті */
  title: string;
  /** текст з підстановками `{клієнт}` тощо */
  text: string;
}

export const BOOKING_MESSAGES_KEY = 'booking.clientMessages';
export const BOOKING_MESSAGES_MAX = 6;
export const BOOKING_MESSAGE_TITLE_MAX = 24;
export const BOOKING_MESSAGE_TEXT_MAX = 600;

/** Підстановки: назва → опис для адмінки */
export const BOOKING_MESSAGE_PLACEHOLDERS: Readonly<Record<string, string>> = {
  клієнт: "ім'я клієнта",
  маршрут: 'маршрут, напр. «Малин → Київ»',
  дата: 'дата поїздки, 01.12.2026',
  час: 'час відправлення',
  місць: 'скільки місць',
  бронь: 'номер бронювання',
  телефон: 'телефон диспетчера рейсу (або перший номер «Зубастика»)',
};

export const BOOKING_MESSAGES_DEFAULT: readonly BookingMessageTemplate[] = [
  {
    id: 'nocall',
    title: 'Не додзвонились',
    text:
      '{клієнт}, добрий день! Це диспетчер маршруток {маршрут}. Не змогли до вас додзвонитися щодо бронювання ' +
      'на {дата} о {час}. Передзвоніть, будь ласка: {телефон}.',
  },
  {
    id: 'ok',
    title: 'Місце є',
    text:
      '{клієнт}, ваше місце на {дата} о {час} ({маршрут}) підтверджено, місць: {місць}. ' +
      'Будь ласка, підходьте на посадку за 10 хвилин. Гарної дороги!',
  },
  {
    id: 'full',
    title: 'Місць немає',
    text:
      '{клієнт}, на жаль, на {дата} о {час} ({маршрут}) вільних місць уже немає. ' +
      'Зателефонуйте {телефон} — підберемо інший рейс.',
  },
];

const PLACEHOLDER_RE = /\{([^{}\s]{1,20})\}/g;
const ID_RE = /^[a-z0-9_-]{1,12}$/;

/**
 * Список з адмінки → шаблони. Кидає RangeError з поясненням.
 * Приймає `[{ id?, title, text }]`; id без правильного значення чи повторений отримує новий (`t1`, `t2`…).
 */
export function parseBookingMessageTemplates(v: unknown): BookingMessageTemplate[] {
  if (!Array.isArray(v) || !v.length || v.length > BOOKING_MESSAGES_MAX) {
    throw new RangeError(`від 1 до ${BOOKING_MESSAGES_MAX} шаблонів`);
  }
  const out: BookingMessageTemplate[] = [];
  const used = new Set<string>();
  for (const [i, item] of v.entries()) {
    const o = (item ?? {}) as { id?: unknown; title?: unknown; text?: unknown };
    const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim() : '';
    const text = typeof o.text === 'string' ? o.text.replace(/\r\n?/g, '\n').trim() : '';
    if (!title) throw new RangeError(`шаблон ${i + 1}: потрібна назва кнопки`);
    if (title.length > BOOKING_MESSAGE_TITLE_MAX) throw new RangeError(`шаблон ${i + 1}: назва до ${BOOKING_MESSAGE_TITLE_MAX} знаків`);
    if (!text) throw new RangeError(`шаблон «${title}»: потрібен текст`);
    if (text.length > BOOKING_MESSAGE_TEXT_MAX) throw new RangeError(`шаблон «${title}»: текст до ${BOOKING_MESSAGE_TEXT_MAX} знаків`);
    for (const m of text.matchAll(PLACEHOLDER_RE)) {
      if (!(m[1] in BOOKING_MESSAGE_PLACEHOLDERS)) {
        throw new RangeError(
          `шаблон «${title}»: невідома підстановка {${m[1]}}; є ${Object.keys(BOOKING_MESSAGE_PLACEHOLDERS).map((k) => `{${k}}`).join(' ')}`,
        );
      }
    }
    let id = typeof o.id === 'string' && ID_RE.test(o.id) && !used.has(o.id) ? o.id : '';
    if (!id) {
      let n = 1;
      while (used.has(`t${n}`)) n++;
      id = `t${n}`;
    }
    used.add(id);
    out.push({ id, title, text });
  }
  return out;
}

export interface BookingMessageTemplatesView {
  templates: readonly BookingMessageTemplate[];
  /** змінено в адмінці; інакше — типові з коду */
  changed: boolean;
  updatedAt: string | null;
  defaults: readonly BookingMessageTemplate[];
  placeholders: Readonly<Record<string, string>>;
}

/** Шаблони, що діють зараз (з бази або типові); збій читання — типові */
export async function getBookingMessageTemplates(prisma: PrismaClient): Promise<BookingMessageTemplatesView> {
  const base = { defaults: BOOKING_MESSAGES_DEFAULT, placeholders: BOOKING_MESSAGE_PLACEHOLDERS };
  try {
    const row = await prisma.siteSetting.findUnique({ where: { key: BOOKING_MESSAGES_KEY } });
    const stored = (row?.value as { templates?: unknown } | null)?.templates;
    if (row && stored !== undefined) {
      try {
        return { ...base, templates: parseBookingMessageTemplates(stored), changed: true, updatedAt: row.updatedAt.toISOString() };
      } catch {
        /* зіпсований запис — типові */
      }
    }
    return { ...base, templates: BOOKING_MESSAGES_DEFAULT, changed: false, updatedAt: row?.updatedAt.toISOString() ?? null };
  } catch (e) {
    console.error('❌ booking-client-message: шаблони не прочитано:', e instanceof Error ? e.message : e);
    return { ...base, templates: BOOKING_MESSAGES_DEFAULT, changed: false, updatedAt: null };
  }
}

/** Задати шаблони (`null` — повернути типові з коду); кидає RangeError */
export async function setBookingMessageTemplates(prisma: PrismaClient, list: unknown | null): Promise<BookingMessageTemplatesView> {
  const templates = list === null ? null : parseBookingMessageTemplates(list);
  const value = (templates ? { templates } : {}) as unknown as Prisma.InputJsonValue;
  await prisma.siteSetting.upsert({ where: { key: BOOKING_MESSAGES_KEY }, create: { key: BOOKING_MESSAGES_KEY, value }, update: { value } });
  return getBookingMessageTemplates(prisma);
}

export interface BookingMessageFields {
  id: number;
  name: string;
  /** уже людська назва маршруту */
  route: string;
  /** уже відформатована дата */
  date: string;
  time: string;
  seats: number;
  /** телефон для зворотного дзвінка, як його пишуть людям */
  supportPhone: string;
}

/** Підставити поля броні в шаблон */
export function renderBookingMessage(text: string, b: BookingMessageFields): string {
  const values: Record<string, string> = {
    клієнт: b.name.trim() || 'Добрий день',
    маршрут: b.route,
    дата: b.date,
    час: b.time,
    місць: String(b.seats),
    бронь: `#${b.id}`,
    телефон: b.supportPhone,
  };
  return text.replace(PLACEHOLDER_RE, (all, key: string) => values[key] ?? all);
}

// ---------- callback_data кнопок у боті (≤ 64 байт) ----------

export const BOOKING_MESSAGE_CALLBACK_PREFIX = 'bkm:';

export type BookingMessageAction =
  | { kind: 'menu'; bookingId: number }
  | { kind: 'preview'; bookingId: number; templateId: string }
  | { kind: 'send'; bookingId: number; templateId: string }
  | { kind: 'custom'; bookingId: number }
  | { kind: 'close' };

export const bookingMessageCallback = {
  menu: (bookingId: number) => `bkm:m:${bookingId}`,
  preview: (bookingId: number, templateId: string) => `bkm:t:${bookingId}:${templateId}`,
  send: (bookingId: number, templateId: string) => `bkm:s:${bookingId}:${templateId}`,
  custom: (bookingId: number) => `bkm:c:${bookingId}`,
  close: () => 'bkm:x',
};

export function parseBookingMessageCallback(data: string): BookingMessageAction | null {
  if (data === 'bkm:x') return { kind: 'close' };
  const m = /^bkm:([mtsc]):(\d{1,9})(?::([a-z0-9_-]{1,12}))?$/.exec(data);
  if (!m) return null;
  const bookingId = Number(m[2]);
  const templateId = m[3];
  if (m[1] === 'm' && !templateId) return { kind: 'menu', bookingId };
  if (m[1] === 'c' && !templateId) return { kind: 'custom', bookingId };
  if (m[1] === 't' && templateId) return { kind: 'preview', bookingId, templateId };
  if (m[1] === 's' && templateId) return { kind: 'send', bookingId, templateId };
  return null;
}

/** Перший рядок запиту «свого тексту» (force_reply); відповідь адміна на нього шле текст цій броні */
export const CUSTOM_TEXT_PROMPT_HEAD = '✍️ Свій текст клієнту · бронювання #';

/** Відповідь адміна на запит «свого тексту» → номер броні; інакше null */
export function customTextBookingId(repliedText: string | undefined | null): number | null {
  if (!repliedText?.startsWith(CUSTOM_TEXT_PROMPT_HEAD)) return null;
  const m = /^(\d{1,9})/.exec(repliedText.slice(CUSTOM_TEXT_PROMPT_HEAD.length));
  return m ? Number(m[1]) : null;
}

// ---------- доставка ----------

export type ClientMessageVia = 'bot' | 'account' | 'sms' | 'none';

export interface ClientMessageTarget {
  phone: string;
  telegramChatId?: string | null;
  telegramUsername?: string | null;
  telegramUserId?: string | null;
}

export interface ClientMessageDeps {
  sendBot: (chatId: string, text: string) => Promise<boolean>;
  sendAccount: (target: ClientMessageTarget, text: string) => Promise<boolean>;
  sendSms: (phone: string, text: string) => Promise<{ sent: boolean; reason?: string }>;
}

export interface ClientMessageResult {
  via: ClientMessageVia;
  /** чому не пішов SMS (master_off, daily_cap, technical_phone…) */
  smsReason?: string;
}

/** Бот → особистий акаунт → SMS: перший канал, що дійшов */
export async function deliverClientMessage(deps: ClientMessageDeps, target: ClientMessageTarget, text: string): Promise<ClientMessageResult> {
  const chatId = target.telegramChatId?.trim();
  if (chatId && (await deps.sendBot(chatId, text).catch(() => false))) return { via: 'bot' };
  if (await deps.sendAccount(target, text).catch(() => false)) return { via: 'account' };
  const sms = await deps.sendSms(target.phone, text).catch((e: unknown) => ({ sent: false, reason: e instanceof Error ? e.message : 'error' }));
  return sms.sent ? { via: 'sms' } : { via: 'none', smsReason: sms.reason };
}

const SMS_REASON_UK: Record<string, string> = {
  master_off: 'SMS вимкнено в адмінці',
  no_credentials: 'немає реквізитів TurboSMS',
  daily_cap: 'вичерпано добовий ліміт SMS',
  monthly_cap: 'вичерпано місячний ліміт SMS',
  opted_out: 'клієнт відписався від SMS',
  phone_blocked: 'номер заблоковано',
  technical_phone: 'у клієнта немає справжнього номера',
  bad_phone: 'неправильний номер',
  settings_unavailable: 'не прочитано налаштування SMS',
};

/** Підсумок для адмін-чату (HTML-безпечний: без даних клієнта) */
export function describeDelivery(r: ClientMessageResult): string {
  if (r.via === 'bot') return '✅ Надіслано клієнту в боті';
  if (r.via === 'account') return '✅ Надіслано з особистого Telegram-акаунта';
  if (r.via === 'sms') return '✅ Надіслано SMS (платно)';
  const why = r.smsReason ? SMS_REASON_UK[r.smsReason] ?? r.smsReason : '';
  return `❌ Не доставлено: клієнта немає в боті, особистий акаунт не дійшов${why ? `, ${why}` : ''}. Передзвоніть.`;
}
