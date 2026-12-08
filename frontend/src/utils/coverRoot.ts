/**
 * Сторінка поверх сайту (екран поїздки, тизер на табло, подарунок тисячному) робить `#root` недоступним для фокусу
 * й читача екрана. Таких сторінок може бути кілька одночасно (поновлена поїздка відкривається разом із тизером
 * після скану), тож `#root` знову доступний лише тоді, коли закрилась остання з них.
 */
let covers = 0;

/** Закрити `#root`; повертає функцію, що знімає саме цей замок (повторний виклик нічого не робить) */
export function coverRoot(): () => void {
  const root = typeof document === 'undefined' ? null : document.getElementById('root');
  if (!root) return () => {};
  covers += 1;
  root.inert = true;
  root.setAttribute('aria-hidden', 'true');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    covers = Math.max(0, covers - 1);
    if (covers > 0) return;
    root.inert = false;
    root.removeAttribute('aria-hidden');
  };
}
