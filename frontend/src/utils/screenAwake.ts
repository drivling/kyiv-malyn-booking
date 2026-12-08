/**
 * Screen Wake Lock: екран не гасне, поки сторінка видима (стіна наклейок, екран поїздки «Маячок»).
 * Будь-яка відмова браузера нічого не ламає — `onChange(false)`.
 */
type WakeLockSentinelLike = { release: () => Promise<void>; addEventListener?: (t: 'release', cb: () => void) => void };
type WakeLockLike = { request: (type: 'screen') => Promise<WakeLockSentinelLike> };

/**
 * Тримає екран увімкненим, поки сторінка видима; браузер знімає блокування, коли вкладку сховали,
 * тож при поверненні просимо знову. `onChange(true|false)` — для індикатора у віджеті.
 */
export function keepScreenAwake(onChange: (active: boolean) => void): () => void {
  const wakeLock = (navigator as Navigator & { wakeLock?: WakeLockLike }).wakeLock;
  if (!wakeLock) {
    onChange(false);
    return () => {};
  }
  let sentinel: WakeLockSentinelLike | null = null;
  let stopped = false;
  const request = async () => {
    if (stopped || document.visibilityState !== 'visible') return;
    try {
      const got = await wakeLock.request('screen');
      // відповідь прийшла, коли блокування вже не потрібне (екран закрито): одразу віддаємо, інакше екран не гасне ніколи
      if (stopped) {
        void got.release().catch(() => {});
        return;
      }
      sentinel = got;
      onChange(true);
      sentinel.addEventListener?.('release', () => onChange(false));
    } catch {
      onChange(false);
    }
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') void request();
  };
  document.addEventListener('visibilitychange', onVisible);
  void request();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisible);
    void sentinel?.release().catch(() => {});
  };
}
