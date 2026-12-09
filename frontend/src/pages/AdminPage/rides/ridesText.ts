/**
 * «Поїздки» в адмінці (RidesSection.tsx): чисті функції — підписи стану, «частина маршруту A → B», номери
 * тестувальників, зупинки з підсумку розбору.
 */
import type { AdminRideLeg, AdminRideRow, RideEndReason } from '@/types';
import type { StatusTone } from '../kit';

const KYIV_TIME = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' });
const KYIV_DAY = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit' });

/** «07.12 08:15» за Києвом; порожньо — «—» */
export function kyivStamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? `${KYIV_DAY.format(d)} ${KYIV_TIME.format(d)}` : '—';
}

export function kyivClock(at: string | number | null | undefined): string {
  if (at === null || at === undefined) return '—';
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? KYIV_TIME.format(d) : '—';
}

/** «12 хв» між двома митями; немає кінця — порожньо */
export function durationText(fromIso: string, toIso: string | null): string {
  if (!toIso) return '';
  const min = Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60_000);
  return Number.isFinite(min) && min >= 0 ? `${min} хв` : '';
}

const END_LABEL: Record<RideEndReason, string> = {
  alighted: 'вийшов',
  user: 'завершив сам',
  off_route: 'зійшов з маршруту',
  stalled: 'довго стояв',
  silent: 'телефон замовк',
  no_boarding: 'не сів',
  expired: 'надто довга',
  replaced: 'почав іншу',
};

/** Стан поїздки одним словом і тон позначки; «схоже, вийшов» — сервер бачить вихід і чекає відповіді чи строку */
export function rideStatus(row: Pick<AdminRideRow, 'status' | 'phase' | 'endReason' | 'alighting'>): { tone: StatusTone; label: string } {
  if (row.status === 'active' && row.alighting) return { tone: 'busy', label: 'схоже, вийшов' };
  if (row.status === 'active') return row.phase === 'riding' ? { tone: 'busy', label: 'їде' } : { tone: 'busy', label: 'чекає автобус' };
  if (row.status === 'finalizing') return { tone: 'warn', label: 'завершується' };
  const reason = row.endReason;
  if (!reason) return { tone: 'off', label: 'завершено' };
  const tone: StatusTone = reason === 'alighted' || reason === 'user' ? 'ok' : reason === 'no_boarding' || reason === 'replaced' ? 'off' : 'warn';
  return { tone, label: END_LABEL[reason] ?? reason };
}

/**
 * Питання «Схоже, ви вийшли» в картці поїздки: на якій зупинці й коли сервер побачив вихід, і чи людина відповідала
 * «Ні, я ще їду» (остання відповідь). null — нічого з цього не було.
 */
export function alightNote(row: Pick<AdminRideRow, 'alighting' | 'stillRidingAt'>, name: (stopId: string) => string): string | null {
  const parts: string[] = [];
  if (row.alighting) parts.push(`схоже, вийшов на «${name(row.alighting.stopId)}» о ${kyivClock(row.alighting.at)} — чекаємо відповіді чи строку`);
  if (row.stillRidingAt) parts.push(`відповідав «Ні, я ще їду» о ${kyivClock(row.stillRidingAt)}`);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * «Частина маршруту A → B»: від зупинки посадки до останньої пройденої. null — поїздка нікуди не доїхала
 * (посадки не було або обидва кінці — одна зупинка).
 */
export function ridePart(row: Pick<AdminRideRow, 'fromStopId' | 'toStopId'>, name: (stopId: string) => string): string | null {
  if (!row.fromStopId || !row.toStopId || row.fromStopId === row.toStopId) return null;
  return `${name(row.fromStopId)} → ${name(row.toStopId)}`;
}

const BINDING_LABEL: Record<string, string> = { confident: 'рейс', ambiguous: 'рейс (непевно)', unscheduled: 'поза графіком' };

/** До якого рейсу розкладу привʼязано відрізок: «рейс t-9-07 · +3 хв», «поза графіком» */
export function legBindingText(leg: Pick<AdminRideLeg, 'binding' | 'tripId' | 'lateMin'>): string {
  const label = BINDING_LABEL[leg.binding] ?? leg.binding;
  if (!leg.tripId) return label;
  const lateMin = leg.lateMin === null ? null : Math.round(leg.lateMin);
  const late = lateMin === null ? '' : lateMin === 0 ? ' · вчасно' : ` · ${lateMin > 0 ? '+' : '−'}${Math.abs(lateMin)} хв`;
  return `${label} ${leg.tripId}${late}`;
}

export interface CountedStop {
  stopId: string;
  /** мить прибуття (посадка — мить відʼїзду), мс */
  at: number | null;
  boarding: boolean;
  counted: boolean;
  interpolated: boolean;
}

/** Зупинки поїздки з підсумку розбору (`summary.legs[].passes`), у порядку руху; чужий формат — порожньо */
export function ridePasses(summary: unknown): CountedStop[] {
  const legs = (summary as { legs?: unknown } | null)?.legs;
  if (!Array.isArray(legs)) return [];
  const out: CountedStop[] = [];
  for (const leg of legs) {
    const passes = (leg as { passes?: unknown } | null)?.passes;
    if (!Array.isArray(passes)) continue;
    for (const p of passes) {
      if (!p || typeof p !== 'object' || typeof (p as { stopId?: unknown }).stopId !== 'string') continue;
      const x = p as { stopId: string; arrivedAt?: unknown; departedAt?: unknown; boarding?: unknown; counted?: unknown; interpolated?: unknown };
      const at = typeof x.arrivedAt === 'number' ? x.arrivedAt : typeof x.departedAt === 'number' ? x.departedAt : null;
      out.push({ stopId: x.stopId, at, boarding: x.boarding === true, counted: x.counted === true, interpolated: x.interpolated === true });
    }
  }
  return out;
}

/** Номер тестувальника до вигляду сервера: 380XXXXXXXXX; не номер — null */
export function testerPhone(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return `38${d}`;
  return /^380\d{9}$/.test(d) ? d : null;
}

/** Текст поля «по номеру в рядку» → номери без повторів і рядки, які номерами не є */
export function parseTesters(text: string): { phones: string[]; bad: string[] } {
  const phones: string[] = [];
  const bad: string[] = [];
  for (const line of text.split(/[\n,;]+/)) {
    const item = line.trim();
    if (!item) continue;
    const phone = testerPhone(item);
    if (!phone) bad.push(item);
    else if (!phones.includes(phone)) phones.push(phone);
  }
  return { phones, bad };
}

/** 380931234567 → «093 123 45 67» */
export function showPhone(phone: string): string {
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `0${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

/* ── Бали й виплати (фаза 4б) ── */

/** Статус нарахування поїздки — словами й тоном пігулки */
export function rewardStatusText(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case 'credited':
      return { label: 'зараховано', tone: 'ok' };
    case 'short':
      return { label: 'замало зупинок', tone: 'off' };
    case 'daily':
      return { label: 'понад денний ліміт', tone: 'off' };
    case 'trip':
      return { label: 'межа рейсу', tone: 'off' };
    case 'budget':
      return { label: 'бюджет місяця вичерпано', tone: 'warn' };
    case 'blocked':
      return { label: 'номер відключено', tone: 'error' };
    case 'void':
      return { label: 'анульовано', tone: 'error' };
    default:
      return { label: status, tone: 'off' };
  }
}

export function payoutStatusText(status: string): { label: string; tone: StatusTone } {
  if (status === 'due') return { label: 'чекає поповнення', tone: 'warn' };
  if (status === 'paid') return { label: 'поповнено', tone: 'ok' };
  if (status === 'cancelled') return { label: 'скасовано', tone: 'off' };
  return { label: status, tone: 'off' };
}

/** «використано 120 з 300 балів» / «120 балів, без межі» */
export function budgetText(budget: { used: number; limit: number | null }): string {
  return budget.limit === null ? `${budget.used} балів, без межі` : `${budget.used} з ${budget.limit} балів`;
}

/** Межі строку «Схоже, ви вийшли», с — ті самі, що на сервері (backend rides/config.ts `SESSION_LIMITS.alightHoldSec`) */
export const ALIGHT_HOLD_MAX_SEC = 900;

/**
 * Строк питання «Схоже, ви вийшли» з поля адмінки: ціле число секунд 0…900 (0 — вихід завершує поїздку одразу, без
 * питання); інакше — текст помилки.
 */
export function alightHoldValue(raw: string): { sec: number } | { error: string } {
  const sec = ruleInt(raw, 0, ALIGHT_HOLD_MAX_SEC);
  return sec == null ? { error: `Строк — ціле число секунд від 0 до ${ALIGHT_HOLD_MAX_SEC}` } : { sec };
}

/** Що сказати після збереження строку */
export function alightHoldSaved(sec: number): string {
  return sec ? `Питання «Схоже, ви вийшли»: ${sec} с` : 'Без питання: вихід завершує поїздку одразу';
}

/**
 * Що сказати під полем строку: сервер перевіряє строк лише з новим пакетом точок (раз на `sendEverySec`; закрита вкладка —
 * сторож раз на хвилину), тож поїздка закінчується з першою перевіркою після строку; типове значення — з того, що віддав сервер.
 */
export function alightHoldHint(session: { sendEverySec?: number } | undefined, defaults: { alightHoldSec?: number } | undefined): string {
  const every = session?.sendEverySec;
  const check = every
    ? `Поїздка закінчується з першим пакетом точок після строку — телефон шле їх раз на ${every} с, тож менший строк діє як ≈ ${every} с; якщо вкладку закрили — до хвилини.`
    : 'Поїздка закінчується з першим пакетом точок після строку; якщо вкладку закрили — до хвилини.';
  const def = defaults?.alightHoldSec;
  return typeof def === 'number' ? `${check} Типово ${def} с.` : check;
}

/** Поле правил: ціле в межах; порожнє — `null`, якщо межа необовʼязкова; інакше — `undefined` (помилка) */
export function ruleInt(raw: string, min: number, max: number, nullable = false): number | null | undefined {
  const t = raw.trim();
  if (!t) return nullable ? null : undefined;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= max ? n : undefined;
}
