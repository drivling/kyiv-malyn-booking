import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChristmasCountdown } from './ChristmasCountdown';

it('відлік завершується 25 грудня о 00:25 у Львові незалежно від часового поясу браузера', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-24T22:24:58Z'));
    render(<ChristmasCountdown />);
    expect(screen.getByRole('timer')).toHaveTextContent('00:00:02');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('00:00:01');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole('timer')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
