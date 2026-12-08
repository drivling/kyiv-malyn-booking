import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { coverRoot } from './coverRoot';

describe('coverRoot', () => {
  let root: HTMLDivElement;
  beforeEach(() => {
    root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
  });
  afterEach(() => root.remove());

  it('дві сторінки поверх сайту: перша закрилась — #root ще закритий, друга — відкритий', () => {
    const ride = coverRoot();
    const ad = coverRoot();
    expect(root.inert).toBe(true);
    ride();
    expect(root.inert).toBe(true);
    expect(root.getAttribute('aria-hidden')).toBe('true');
    ad();
    expect(root.inert).toBe(false);
    expect(root.hasAttribute('aria-hidden')).toBe(false);
  });

  it('повторне зняття того самого замка не відкриває чужий', () => {
    const a = coverRoot();
    const b = coverRoot();
    a();
    a();
    expect(root.inert).toBe(true);
    b();
    expect(root.inert).toBe(false);
  });
});
