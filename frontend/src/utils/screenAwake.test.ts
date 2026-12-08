import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreenAwake } from './screenAwake';

describe('keepScreenAwake', () => {
  afterEach(() => {
    delete (navigator as Navigator & { wakeLock?: unknown }).wakeLock;
  });

  it('блокування, що прийшло вже після закриття, одразу віддається', async () => {
    let resolve: (s: { release: () => Promise<void> }) => void = () => {};
    const release = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: () => new Promise((r) => { resolve = r; }) },
    });
    const onChange = vi.fn();
    const stop = keepScreenAwake(onChange);
    stop();
    resolve({ release });
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(onChange).not.toHaveBeenCalledWith(true);
  });
});
