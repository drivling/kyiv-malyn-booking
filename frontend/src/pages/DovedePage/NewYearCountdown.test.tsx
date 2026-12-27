import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NewYearCountdown } from './NewYearCountdown';

it('відлік завершується 1 січня о 00:25 за Києвом незалежно від часового поясу браузера', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-27T20:00:00Z'));
    const { unmount } = render(<NewYearCountdown />);
    expect(screen.getByRole('timer')).toHaveTextContent('4 дн. 02:25:00');
    unmount();
    vi.setSystemTime(new Date('2026-12-31T22:24:58Z'));
    render(<NewYearCountdown />);
    expect(screen.getByRole('timer')).toHaveTextContent('00:00:02');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('00:00:01');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('timer')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
