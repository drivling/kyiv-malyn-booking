/**
 * «Доведе» · крок між розбором питання і відповіддю (Docs/dovede-geo-roadmap.md, Г1): «звідки» не названо, а місце
 * людини відоме — підставляємо його. Слова завжди мають перевагу; «Аргентина» (`far`) — не підставляємо; координати не
 * йдуть ні в Claude, ні в Google, ні в адресу сторінки: розбір Claude вже готовий, сюди приходить лише намір.
 */
import { resolvePlace } from '../nlu/places';
import type { PlaceRef, TripIntent } from '../nlu/types';
import { HERE_DETAIL, HERE_ID, type HereFix } from './here';

export type HereOutcome =
  /** підставили: `from` — місце людини */
  | { kind: 'used'; imprecise: boolean }
  /** людина далеко від міст, які знає сторінка */
  | { kind: 'far' }
  /** місце не потрібне чи не підходить: стара поведінка */
  | { kind: 'skip' };

export interface ApplyHereOptions {
  /** місто, відкрите на сторінці */
  pageCity: 'Malyn' | 'Korosten' | 'Lviv';
  /** чи знайдуться ці слова про місто сторінки в наших даних (`korostenSpot`, `lvivSpot`) — інакше їх питали б у сервера, а там Google */
  isLocal?: (words: string) => boolean;
}

const TRIP_INTENTS = new Set<TripIntent['intent']>(['trip', 'schedule']);

/** Чи взагалі потрібне місце людини: поїздка, «куди» є, «звідки» нема. Інакше геолокацію навіть не питаємо */
export function needsHere(intent: TripIntent): boolean {
  return !intent.from && !!intent.to && TRIP_INTENTS.has(intent.intent);
}

export function applyHere(intent: TripIntent, fix: HereFix | null, opts: ApplyHereOptions): { intent: TripIntent; outcome: HereOutcome } {
  const skip = { intent, outcome: { kind: 'skip' } as HereOutcome };
  if (!fix || !needsHere(intent) || !intent.to) return skip;
  if (fix.city === 'far') return { intent, outcome: { kind: 'far' } };
  const to = resolvePlace(intent.to.id);
  if (!to) return skip;
  const local = opts.isLocal ?? (() => false);
  const used = (from: PlaceRef) => ({ intent: { ...intent, from }, outcome: { kind: 'used', imprecise: fix.imprecise } as HereOutcome });
  const here: PlaceRef = { id: HERE_ID, text: 'де я зараз' };

  switch (fix.city) {
    case 'Malyn':
      // людина в Малині, а сторінка — Коростеня чи Львова: місто сторінка вибирає раніше (`run`); тут — стара поведінка
      if (opts.pageCity !== 'Malyn') return skip;
      // «до Малина», а людина вже в Малині — питання не про це
      if (to.isCity && to.city === 'Malyn') return skip;
      return used(here);
    case 'Korosten': {
      if (opts.pageCity === 'Korosten') {
        // інший кінець — слова, яких нема в наших даних: їх питали б у сервера разом із «звідки» — не підставляємо
        const words = intent.to.id === 'city.Korosten' ? (intent.to.detail ?? '').trim() : '';
        if (words && !local(words)) return skip;
        return used(here);
      }
      // сторінка Малина, людина в Коростені, куди — у Малин чи Київ: дорога від точки людини (коростенським планувальником)
      if (to.city !== 'Malyn' && to.city !== 'Kyiv') return skip;
      return used({ id: 'city.Korosten', text: 'Коростень (де я зараз)', detail: HERE_DETAIL });
    }
    case 'Lviv': {
      // лише на сторінці Львова; інший кінець — слова, яких нема в наших даних (вулиці, орієнтири): їх питали б у сервера
      // разом із «звідки» — не підставляємо
      if (opts.pageCity !== 'Lviv') return skip;
      const words = intent.to.id === 'city.Lviv' ? (intent.to.detail ?? '').trim() : '';
      if (intent.to.id === 'city.Lviv' && (!words || !local(words))) return skip;
      return used(here);
    }
    case 'Kyiv':
    case 'Zhytomyr':
      // координат станцій метро нема — «місто без місця», як «з Києва до Малина»; в межах того самого міста — ні
      if (to.city === fix.city) return skip;
      return used({ id: `city.${fix.city}`, text: fix.city === 'Kyiv' ? 'Київ (де я зараз)' : 'Житомир (де я зараз)' });
  }
}
