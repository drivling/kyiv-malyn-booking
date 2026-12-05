/**
 * Чи сторінку відкрито свіжим переходом — посилання, QR-код, адресний рядок, — а не перезавантаженням і не
 * відновленням вкладки: вкладка, яку браузер вивантажив із памʼяті чи відновив після перезапуску, і «назад»
 * мають `PerformanceNavigationTiming.type` `reload` / `back_forward`.
 *
 * Потрібно обліку наклейок (LocalTransportPage/stickerScan.ts): стара вкладка, що зберегла адресу з
 * `utm_source=sticker`, відкривається в новій сесії браузера без жодної позначки «вже рахували» — 6.12.2026
 * одна людина так «відсканувала» три зупинки за 20 секунд. Скан QR завжди свіжий перехід.
 *
 * Тип не вдалося дізнатися (старий браузер, jsdom) — вважаємо перехід свіжим: краще зайвий скан, ніж загублений.
 */
export function isFreshPageLoad(): boolean {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return nav?.type !== 'reload' && nav?.type !== 'back_forward';
  } catch {
    return true;
  }
}
