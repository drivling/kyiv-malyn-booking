/** Чисті помічники шаблонів «✉️ Написати клієнту» (BookingMessagesPanel); підстановки — як у backend/src/booking-client-message.ts */

const PLACEHOLDER_RE = /\{([^{}\s]{1,20})\}/g;

/** Приклад броні для перегляду — вигадані дані */
const SAMPLE: Record<string, string> = {
  клієнт: 'Коваль Олена',
  маршрут: 'Малин → Київ',
  дата: '01.12.2026',
  час: '08:30',
  місць: '1',
  бронь: '#301',
  телефон: '093 192 00 08',
};

export const previewBookingMessage = (text: string): string => text.replace(PLACEHOLDER_RE, (all, key: string) => SAMPLE[key] ?? all);

/** Невідомі підстановки в тексті (сервер їх теж не прийме) */
export const unknownPlaceholders = (text: string, known: Record<string, string>): string[] =>
  [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).filter((k) => !(k in known));
