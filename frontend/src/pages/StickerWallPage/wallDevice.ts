/**
 * Телефон на стіні: екран не гасне (Screen Wake Lock), сторінка на весь екран і в горизонтальному
 * положенні, де браузер це дозволяє (Android Chrome — так; iOS Safari — лише wake lock).
 * Усе з дотику «Почати»; будь-яка відмова браузера не ламає віджет.
 */
// «Екран не гасне» — спільний модуль (ним користується й екран поїздки «Маячок»)
export { keepScreenAwake } from '@/utils/screenAwake';

/** На весь екран і горизонтально — лише з дотику; помилки (iOS, десктоп) мовчки ігноруємо */
export async function enterWallFullscreen(): Promise<void> {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  try {
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else await el.webkitRequestFullscreen?.();
    }
  } catch {
    /* без повного екрана віджет теж працює */
  }
  try {
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await orientation?.lock?.('landscape');
  } catch {
    /* браузер не дає блокувати орієнтацію — поверне користувач */
  }
}
