import type { StickerSide } from '@/types';

/**
 * QR наклейки на зупинці (адмінка «Наклейки зупинок») веде на табло з
 * `?utm_source=sticker&utm_medium=qr&utm_campaign=<stopId>-<a|b|s>` → { stopId, side }.
 */
export function parseStickerCampaign(search: string): { stopId: string; side: StickerSide } | null {
  const p = new URLSearchParams(search);
  if (p.get('utm_source') !== 'sticker') return null;
  const m = /^([A-Za-z0-9_-]{1,40})-([abs])$/.exec(p.get('utm_campaign') ?? '');
  return m ? { stopId: m[1], side: m[2] as StickerSide } : null;
}
