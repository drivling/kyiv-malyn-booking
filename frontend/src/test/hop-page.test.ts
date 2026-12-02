import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { visitorId } from '@/analytics/visitorId';

/**
 * public/hop.html — склейка гостя QR-меню LiveShop з відвідувачем сайту (Docs/people.md, етап 4):
 * повертає в меню з тим самим id браузера, що й visitorId(), і лише на адреси меню the-live.shop.
 */
const html = fs.readFileSync(path.resolve(__dirname, '../../public/hop.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

type HopWindow = {
  HOP_TEST?: boolean;
  localStorage: Pick<Storage, 'getItem' | 'setItem'>;
  crypto?: { randomUUID?: () => string };
  location: { href: string; replace: (url: string) => void };
  hopTarget?: (href: string) => string | null;
};

function load(win: Partial<HopWindow>): HopWindow {
  const w = { HOP_TEST: true, localStorage: window.localStorage, crypto: window.crypto, location: { href: '', replace: () => {} }, ...win };
  new Function('window', script)(w);
  return w as HopWindow;
}

const hopHref = (ret: string) => `https://malin.kiev.ua/hop.html?ret=${encodeURIComponent(ret)}`;
const MENU = 'https://the-live.shop/m/shablya?t=5&_hop=1764670000.abcdefghijklmnopqrstuv';

describe('hop.html', () => {
  beforeEach(() => localStorage.clear());

  it('повертає в меню з id браузера сайту, тим самим, що рахує наклейки', () => {
    const target = new URL(load({}).hopTarget!(hopHref(MENU))!);
    expect(target.origin + target.pathname).toBe('https://the-live.shop/m/shablya');
    expect(target.searchParams.get('t')).toBe('5');
    expect(target.searchParams.get('_hop')).toBe('1764670000.abcdefghijklmnopqrstuv');
    expect(target.searchParams.get('_w')).toBe(visitorId());
  });

  it('бере вже виданий id, не створює новий', () => {
    localStorage.setItem('arrival-report-client', '0f4c2a8e-aaaa-bbbb-cccc-111122223333');
    const target = new URL(load({}).hopTarget!(hopHref(MENU))!);
    expect(target.searchParams.get('_w')).toBe('0f4c2a8e-aaaa-bbbb-cccc-111122223333');
  });

  it('без сховища повертає в меню без id', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
    };
    const target = new URL(load({ localStorage: broken }).hopTarget!(hopHref(`${MENU}&_w=stale-id-123`))!);
    expect(target.searchParams.has('_w')).toBe(false);
    expect(target.searchParams.get('_hop')).toBeTruthy();
  });

  it('не веде нікуди, крім меню the-live.shop з підписом', () => {
    const hop = load({}).hopTarget!;
    for (const ret of [
      'https://evil.test/m/shablya?_hop=1.x',
      'https://the-live.shop.evil.test/m/shablya?_hop=1.x',
      'http://the-live.shop/m/shablya?_hop=1.x',
      'https://the-live.shop:8443/m/shablya?_hop=1.x',
      'https://user@the-live.shop/m/shablya?_hop=1.x',
      'https://the-live.shop/admin?_hop=1.x',
      'https://the-live.shop/m/shablya',
      'javascript:alert(1)',
      'not a url',
    ]) {
      expect(hop(hopHref(ret)), ret).toBeNull();
    }
    expect(hop('https://malin.kiev.ua/hop.html')).toBeNull();
    expect(hop(hopHref('https://shop.the-live.shop/m/x?_hop=1.x'))).toMatch(/^https:\/\/shop\.the-live\.shop\/m\/x\?/);
  });

  it('сама переходить без запису в історії, а з чужим ret — на головну', () => {
    const replace = vi.fn();
    load({ HOP_TEST: false, location: { href: hopHref(MENU), replace } });
    expect(replace).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/the-live\.shop\/m\/shablya\?t=5&_hop=.+&_w=/));
    const home = vi.fn();
    load({ HOP_TEST: false, location: { href: hopHref('https://evil.test/m/x?_hop=1.x'), replace: home } });
    expect(home).toHaveBeenCalledWith('/');
  });

  it('не індексується і не віддає адресу далі', () => {
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
  });
});
