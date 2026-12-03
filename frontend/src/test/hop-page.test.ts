import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_PIXEL_ID } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';

/**
 * public/hop.html — склейка гостя QR-меню LiveShop з відвідувачем сайту (Docs/people.md, етап 4):
 * повертає в меню з тим самим id браузера, що й visitorId(), і лише на адреси меню the-live.shop. Дорогою шле
 * пікселю Meta подію MenuHop з хешем id браузера — за ним сервер потім передає дії цього гостя в закладі.
 */
const html = fs.readFileSync(path.resolve(__dirname, '../../public/hop.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

type Digest = (algorithm: string, data: Uint8Array) => Promise<ArrayBuffer>;

type HopWindow = {
  HOP_TEST?: boolean;
  localStorage: Pick<Storage, 'getItem' | 'setItem'>;
  crypto?: { randomUUID?: () => string; subtle?: { digest: Digest } };
  location: { href: string; replace: (url: string) => void };
  fetch?: (url: string, init?: Record<string, unknown>) => Promise<unknown>;
  hopTarget?: (href: string) => string | null;
  metaBeaconUrl?: (target: string, idHash?: string | null) => string | null;
};

/** Браузер, що вміє рахувати SHA-256 (усі сучасні), і старий, що не вміє */
const CRYPTO = { randomUUID: () => webcrypto.randomUUID(), subtle: { digest: (a: string, d: Uint8Array) => webcrypto.subtle.digest(a, d) } };
const NO_HASH = { randomUUID: () => webcrypto.randomUUID() };

function load(win: Partial<HopWindow>): HopWindow {
  const w = { HOP_TEST: true, localStorage: window.localStorage, crypto: CRYPTO, location: { href: '', replace: () => {} }, ...win };
  new Function('window', script)(w);
  return w as HopWindow;
}

/** Той самий приклад тримає backend/src/people-meta-capi.test.ts: сторінка склейки й сервер мають дати Meta один рядок */
const WEB_ID = '0f4c2a8e-aaaa-bbbb-cccc-111122223333';
const WEB_ID_HASH = '16965852a3a4ad5533f5523068f55d1c4e3a239c507ec8273916b969a9da9ba3';
const BEACON = `https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=MenuHop&noscript=1&cd%5Bstore%5D=shablya`;
const BEACON_INIT = { method: 'GET', mode: 'no-cors', credentials: 'include', keepalive: true, referrerPolicy: 'no-referrer' };

const hopHref = (ret: string) => `https://malin.kiev.ua/hop.html?ret=${encodeURIComponent(ret)}`;
const MENU = 'https://the-live.shop/m/shablya?t=5&_hop=1764670000.abcdefghijklmnopqrstuv';

describe('hop.html', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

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

  it('несе якір меню назад: QR «Оцініть нас» з чека відкриває форму відгуку й на переході', () => {
    const hop = load({}).hopTarget!;
    // Браузер доносить `#feedback` сюди сам (302 меню якоря не має), назад дописуємо ми.
    const back = new URL(hop(`${hopHref(MENU)}#feedback`)!);
    expect(back.hash).toBe('#feedback');
    expect(back.origin + back.pathname).toBe('https://the-live.shop/m/shablya');
    expect(back.searchParams.get('_hop')).toBe('1764670000.abcdefghijklmnopqrstuv');
    expect(back.searchParams.get('_w')).toBe(visitorId());
    expect(new URL(hop(`${hopHref(MENU)}#d-1234`)!).hash).toBe('#d-1234');
    expect(new URL(hop(`${hopHref(MENU)}#fav`)!).hash).toBe('#fav');
    // Без якоря адреса як була; якір не з короткого слова не несемо зовсім
    expect(hop(hopHref(MENU))).not.toContain('#');
    for (const hash of ['#', '#a b', '#<script>', '#https://evil.test/', `#${'a'.repeat(41)}`, '#a=1&b=2', '#%23x']) {
      expect(hop(`${hopHref(MENU)}${hash}`), hash).not.toContain('#');
    }
    // Якір, зашитий у сам `ret`, теж не проходить: несемо лише той, з яким прийшов браузер
    expect(hop(hopHref(`${MENU}#smuggled`))).not.toContain('#');
    expect(new URL(hop(`${hopHref(`${MENU}#smuggled`)}#feedback`)!).hash).toBe('#feedback');
  });

  it('сама переходить без запису в історії, а з чужим ret — на головну', async () => {
    const replace = vi.fn();
    load({ HOP_TEST: false, location: { href: hopHref(MENU), replace } });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/the-live\.shop\/m\/shablya\?t=5&_hop=.+&_w=/)));
    expect(replace).toHaveBeenCalledTimes(1);
    const home = vi.fn();
    load({ HOP_TEST: false, location: { href: hopHref('https://evil.test/m/x?_hop=1.x'), replace: home } });
    expect(home).toHaveBeenCalledWith('/');
  });

  it('піксель Meta: адреса маячка — подія MenuHop, код закладу й хеш id браузера, якщо він справжній', () => {
    const url = load({}).metaBeaconUrl!;
    expect(url(MENU)).toBe(BEACON);
    expect(url(MENU, WEB_ID_HASH)).toBe(`${BEACON}&ud%5Bexternal_id%5D=${WEB_ID_HASH}`);
    // не хеш (сам id, сміття) в адресу не потрапляє
    expect(url(MENU, WEB_ID)).toBe(BEACON);
    expect(url(MENU, 'ABCDEF')).toBe(BEACON);
    expect(url('not a url', WEB_ID_HASH)).toBeNull();
  });

  it('піксель Meta: на переході з меню — один маячок із хешем id браузера (тим самим, що рахує сервер), потім повернення', async () => {
    localStorage.setItem('arrival-report-client', WEB_ID);
    const order: string[] = [];
    const fetchSpy = vi.fn(async () => {
      order.push('beacon');
    });
    const replace = vi.fn(() => {
      order.push('replace');
    });
    load({ HOP_TEST: false, fetch: fetchSpy, location: { href: hopHref(MENU), replace } });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(`${BEACON}&ud%5Bexternal_id%5D=${WEB_ID_HASH}`, BEACON_INIT);
    // підпис переходу й сам id браузера в Meta не йдуть — лише хеш
    const sent = String((fetchSpy.mock.calls[0] as unknown[])[0]);
    expect(sent).not.toMatch(/_hop|_w=|ret=/);
    expect(sent).not.toContain(WEB_ID);
    expect(replace).toHaveBeenCalledWith(expect.stringContaining(`_w=${WEB_ID}`));
    expect(order).toEqual(['beacon', 'replace']);
  });

  it('піксель Meta: браузер не вміє рахувати хеш або сховище закрите — маячок без нього й повернення в ту саму мить', () => {
    const fetchSpy = vi.fn(async () => undefined);
    const replace = vi.fn();
    load({ HOP_TEST: false, crypto: NO_HASH, fetch: fetchSpy, location: { href: hopHref(MENU), replace } });
    expect(fetchSpy).toHaveBeenCalledWith(BEACON, BEACON_INIT);
    expect(replace).toHaveBeenCalledTimes(1);

    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
    };
    const noId = vi.fn();
    const digest = vi.fn<Digest>();
    load({ HOP_TEST: false, localStorage: broken, crypto: { subtle: { digest } }, fetch: fetchSpy, location: { href: hopHref(MENU), replace: noId } });
    expect(digest).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenLastCalledWith(BEACON, BEACON_INIT);
    expect(noId).toHaveBeenCalledWith(expect.not.stringContaining('_w='));
  });

  it('піксель Meta: хеш завис — гість повертається в меню за мить, маячок іде без хешу й лише раз', async () => {
    vi.useFakeTimers();
    let finish!: (buf: ArrayBuffer) => void;
    const digest: Digest = () => new Promise<ArrayBuffer>((r) => (finish = r));
    const fetchSpy = vi.fn(async () => undefined);
    const replace = vi.fn();
    load({ HOP_TEST: false, crypto: { subtle: { digest } }, fetch: fetchSpy, location: { href: hopHref(MENU), replace } });
    expect(replace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(fetchSpy).toHaveBeenCalledWith(BEACON, BEACON_INIT);
    expect(replace).toHaveBeenCalledTimes(1);
    // запізнілий хеш нічого не повторює
    finish(new Uint8Array(32).buffer);
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('піксель Meta: хеш упав — маячок без нього, повернення в меню не зупиняється', async () => {
    const fetchSpy = vi.fn(async () => undefined);
    const replace = vi.fn();
    load({ HOP_TEST: false, crypto: { subtle: { digest: () => Promise.reject(new Error('no')) } }, fetch: fetchSpy, location: { href: hopHref(MENU), replace } });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledWith(BEACON, BEACON_INIT);

    const thrown = vi.fn();
    load({
      HOP_TEST: false,
      crypto: {
        subtle: {
          digest: () => {
            throw new Error('no');
          },
        },
      },
      fetch: fetchSpy,
      location: { href: hopHref(MENU), replace: thrown },
    });
    expect(thrown).toHaveBeenCalledTimes(1);
  });

  it('піксель Meta: чужий ret — без маячка; зламаний fetch повернення в меню не зупиняє', async () => {
    const fetchSpy = vi.fn(async () => undefined);
    load({ HOP_TEST: false, fetch: fetchSpy, location: { href: hopHref('https://evil.test/m/x?_hop=1.x'), replace: () => {} } });
    expect(fetchSpy).not.toHaveBeenCalled();

    const replace = vi.fn();
    load({
      HOP_TEST: false,
      fetch: () => {
        throw new Error('blocked');
      },
      location: { href: hopHref(MENU), replace },
    });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/the-live\.shop\/m\/shablya\?/)));
  });

  it('піксель один на всіх: сторінка переходу, сайт і сервер тримають той самий id', () => {
    expect(html).toContain(`var META_PIXEL = '${META_PIXEL_ID}';`);
    const backend = fs.readFileSync(path.resolve(__dirname, '../../../backend/src/people/meta-capi.ts'), 'utf8');
    expect(backend).toContain(`export const META_PIXEL_ID = '${META_PIXEL_ID}';`);
  });

  it('не індексується і не віддає адресу далі', () => {
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
  });
});
