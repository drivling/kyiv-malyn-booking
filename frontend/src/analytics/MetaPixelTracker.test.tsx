/** PageView пікселя Meta — один на сторінку: зміна рядка запиту не рахується, адмінка не відстежується */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { MetaPixelTracker } from './MetaPixelTracker';

const pageViews = () => (window.fbq?.queue ?? []).filter((a) => Array.from(a as ArrayLike<unknown>)[1] === 'PageView').length;

describe('MetaPixelTracker', () => {
  beforeEach(() => {
    delete window.fbq;
    delete window._fbq;
    document.head.querySelectorAll('script[src*="connect.facebook.net"]').forEach((s) => s.remove());
  });
  afterEach(() => vi.unstubAllEnvs());

  const mount = () => {
    const router = createMemoryRouter([{ path: '*', element: <MetaPixelTracker /> }], { initialEntries: ['/transport/stop/st_0019?utm_source=sticker'] });
    render(<RouterProvider router={router} />);
    return router;
  };

  it('перегляд на кожен новий шлях; зміна запиту на тій самій сторінці й адмінка — ні', async () => {
    vi.stubEnv('VITE_META_PIXEL_ID', '123456789012345');
    const router = mount();
    expect(pageViews()).toBe(1);
    await act(() => router.navigate('/transport/stop/st_0019?utm_source=reload', { replace: true }));
    await act(() => router.navigate('/transport/stop/st_0019?line=5'));
    expect(pageViews()).toBe(1);
    await act(() => router.navigate('/transport/route/5'));
    expect(pageViews()).toBe(2);
    await act(() => router.navigate('/admin/people'));
    expect(pageViews()).toBe(2);
  });

  it('без id пікселя нічого не шле', () => {
    mount();
    expect(window.fbq).toBeUndefined();
  });
});
