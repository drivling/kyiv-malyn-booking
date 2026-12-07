import { vi } from 'vitest';

/**
 * Підмінити тип завантаження сторінки (`PerformanceNavigationTiming.type`), який читає `isFreshPageLoad`:
 * `reload` / `back_forward` — вкладку відновив чи перезавантажив браузер. Повертає шпигуна (`mockRestore`).
 */
export function mockNavigationType(type: 'navigate' | 'reload' | 'back_forward') {
  return vi
    .spyOn(performance, 'getEntriesByType')
    .mockImplementation((kind: string) => (kind === 'navigation' ? [{ type } as unknown as PerformanceEntry] : []));
}
