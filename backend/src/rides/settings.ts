/**
 * «Маячок»: налаштування `transport.rides` у `SiteSetting` — вимикач, хто має доступ (тестери чи всі з номером),
 * міста й пороги ядра (`rides/config.ts`). Власник міняє його без деплою (`PUT /admin/transport/rides/settings`);
 * кожен контейнер читає значення через короткий кеш, тож зміна доходить до всіх за пів хвилини.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { DEFAULT_RIDES_CONFIG, checkRidesSetting, parseRidesConfig, type RidesConfig } from './config';

export const RIDES_SETTING_KEY = 'transport.rides';
export const RIDES_SETTING_TTL_MS = 30_000;

export interface RidesSettingsView {
  /** значення, як воно лежить у базі (лише змінене; `{}` — усе типове) */
  value: Record<string, unknown>;
  /** що діє зараз: значення поверх типових */
  config: RidesConfig;
  defaults: RidesConfig;
  updatedAt: string | null;
}

export class RidesSettingError extends RangeError {
  constructor(readonly rejected: string[]) {
    super(`transport.rides: не прийнято ${rejected.join(', ')}`);
  }
}

export function createRidesSettings(prisma: PrismaClient, opts: { ttlMs?: number; now?: () => number } = {}) {
  const ttlMs = opts.ttlMs ?? RIDES_SETTING_TTL_MS;
  const now = opts.now ?? Date.now;
  let cached: { at: number; view: RidesSettingsView } | null = null;

  async function read(): Promise<RidesSettingsView> {
    const row = await prisma.siteSetting.findUnique({ where: { key: RIDES_SETTING_KEY } });
    const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? (row.value as Record<string, unknown>) : {};
    return { value, config: parseRidesConfig(value), defaults: DEFAULT_RIDES_CONFIG, updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null };
  }

  /** Налаштування з бази (кеш `ttlMs`); база не відповіла — останнє прочитане, а без нього типове (поїздки вимкнено) */
  async function view(fresh = false): Promise<RidesSettingsView> {
    const t = now();
    if (!fresh && cached && t - cached.at < ttlMs) return cached.view;
    try {
      cached = { at: t, view: await read() };
    } catch (e) {
      console.error('❌ transport.rides: не прочитано, лишаю попереднє:', e instanceof Error ? e.message : e);
      if (!cached) return { value: {}, config: DEFAULT_RIDES_CONFIG, defaults: DEFAULT_RIDES_CONFIG, updatedAt: null };
    }
    return cached.view;
  }

  const get = async (): Promise<RidesConfig> => (await view()).config;

  /** Записати значення (null — усе типове). Ключ, який розбір відкинув би, — `RidesSettingError` */
  async function set(raw: unknown | null): Promise<RidesSettingsView> {
    const value = raw === null ? {} : raw;
    const rejected = checkRidesSetting(value);
    if (rejected.length) throw new RidesSettingError(rejected);
    const json = value as Prisma.InputJsonValue;
    await prisma.siteSetting.upsert({ where: { key: RIDES_SETTING_KEY }, create: { key: RIDES_SETTING_KEY, value: json }, update: { value: json } });
    return view(true);
  }

  return { get, view, set };
}

export type RidesSettings = ReturnType<typeof createRidesSettings>;
