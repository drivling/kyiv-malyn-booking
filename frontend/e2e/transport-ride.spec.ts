import { test, expect, type Page } from '@playwright/test';
import { dismissCookieNotice, mockBackendApi } from './helpers';

/**
 * «Маячок» (Docs/transport-rides-roadmap.md, фази 2б і 4б): поїздка з табло зупинки з підміненою геолокацією.
 * Сервер поїздок — підставний: перший пакет точок робить поїздку «їдемо», третій — завершує («вийшов»).
 */
const API_HOST = /localhost:3000|127\.0\.0\.1:3000/;

const view = (patch: Record<string, unknown> = {}) => ({
  rideId: 7,
  status: 'active',
  phase: 'waiting',
  endReason: null,
  routeId: '2',
  startedAt: new Date().toISOString(),
  endedAt: null,
  stopsCounted: 0,
  minStops: 3,
  board: null,
  line: null,
  lastStopId: null,
  nextStopId: null,
  trip: null,
  sendEverySec: 5,
  ...patch,
});

interface RideServer {
  config: number;
  starts: Array<Record<string, unknown>>;
  batches: Array<{ fixes: Array<{ t: number; lat: number; lng: number }> }>;
  ends: number;
  phones: Array<Record<string, unknown>>;
}

async function mockRideServer(page: Page, access: 'allowed' | 'after-phone' = 'allowed'): Promise<RideServer> {
  const seen: RideServer = { config: 0, starts: [], batches: [], ends: 0, phones: [] };
  await page.route(
    (url) => API_HOST.test(url.host) && url.pathname === '/people/phone',
    (route) => {
      seen.phones.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    },
  );
  const riding = { phase: 'riding', board: { stopId: 'st_a', at: new Date().toISOString(), seated: true }, line: { key: 'there', direction: 'there', variantId: null } };
  await page.route(
    (url) => API_HOST.test(url.host) && url.pathname.startsWith('/transport/rides'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (path === '/transport/rides/config') {
        seen.config += 1;
        const allowed = access === 'allowed' || seen.phones.length > 0;
        return json(200, { enabled: true, allowed, reason: allowed ? null : 'phone', consentVersion: 'rides-2026-12-points', sendEverySec: 5, minStops: 3 });
      }
      if (path === '/transport/rides') {
        seen.starts.push(req.postDataJSON());
        return json(201, { ride: view(), secret: 's3cret' });
      }
      if (path === '/transport/rides/points') {
        const body = req.postDataJSON() as RideServer['batches'][number];
        if (body.fixes.length) seen.batches.push(body);
        const n = seen.batches.length;
        if (n === 0) return json(200, { ride: view() });
        if (n < 3) return json(200, { ride: view({ ...riding, stopsCounted: n, lastStopId: n === 1 ? 'st_a' : 'st_b', nextStopId: n === 1 ? 'st_b' : 'st_c' }) });
        return json(200, { ride: view({ ...riding, status: 'ended', phase: 'ended', endReason: 'alighted', stopsCounted: 2, lastStopId: 'st_c', endedAt: new Date().toISOString() }) });
      }
      if (path === '/transport/rides/end') {
        seen.ends += 1;
        return json(200, { ride: view({ status: 'ended', phase: 'ended', endReason: 'user', endedAt: new Date().toISOString() }) });
      }
      return json(404, { error: 'not mocked' });
    },
  );
  return seen;
}

/** Браузер, що вже лишав номер на сайті: лише такому сторінка питає сервер про доступ */
async function phoneLeft(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('board-promo:v1', JSON.stringify({ phone: 'left' }));
    } catch {
      /* ignore */
    }
  });
}

test.describe('transport ride («Маячок»)', () => {
  // Табло бере дату за годинником браузера, а «сьогодні» — за Києвом: у браузері в UTC між 22:00 і 24:00 це різні дні,
  // і вхід у поїздку (лише сьогодні) зникав. Пасажири — в київському часі.
  test.use({ timezoneId: 'Europe/Kyiv' });

  test.beforeEach(async ({ page, context }) => {
    await dismissCookieNotice(page);
    await mockBackendApi(page);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 50.77, longitude: 29.24, accuracy: 8 });
  });

  test('rides open to everyone: a visitor without a phone sees the entry, leaves the number on the ride screen and goes on to the consent', async ({ page }) => {
    const server = await mockRideServer(page, 'after-phone');
    await page.route(
      (url) => API_HOST.test(url.host) && url.pathname === '/transport/live',
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ asOf: new Date().toISOString(), trips: [], warnings: [], extra: [], ridesOpen: true }) }),
    );
    await page.goto('/transport/stop/st_a');
    const entry = page.getByRole('button', { name: 'Я їду маршрутом 2' });
    await expect(entry).toBeVisible({ timeout: 15_000 });
    expect(server.config).toBe(0);
    await entry.click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Ваш номер телефону').fill('067 000 00 01');
    await dialog.getByRole('button', { name: 'Залишити номер' }).click();
    await expect(dialog.getByRole('checkbox', { name: 'Мені вже є 14 років' })).toBeVisible();
    expect(server.phones).toHaveLength(1);
    expect(server.phones[0]).toMatchObject({ phone: '380670000001', consent: true, from: 'ride' });
    expect(server.starts).toHaveLength(0);
  });

  test('rides not open to everyone: a visitor who never left a phone sees no ride entry and asks the server nothing', async ({ page }) => {
    const server = await mockRideServer(page);
    await page.goto('/transport/stop/st_a');
    await expect(page.getByRole('heading', { level: 1, name: 'Зупинка «Базар»' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Сідаєте в інший автобус?')).toHaveCount(0);
    await expect(page.getByText('Сідаєте в автобус?')).toHaveCount(0);
    expect(server.config).toBe(0);
  });

  test('ride along the line: consent → waiting → riding → the server ends it; a reload brings the screen back', async ({ page, context }) => {
    test.setTimeout(90_000);
    const server = await mockRideServer(page);
    await phoneLeft(page);
    await page.goto('/transport/stop/st_a');
    await page.getByRole('button', { name: 'Я їду маршрутом 2' }).click({ timeout: 15_000 });

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Поїздка з Маячком' })).toBeVisible();
    expect(server.starts).toHaveLength(0);
    await expect(dialog.getByRole('button', { name: 'Почати' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Мені вже є 14 років' }).check();
    await dialog.getByRole('button', { name: 'Почати' }).click();
    await expect(dialog.getByRole('heading', { name: 'Чекаємо автобус' })).toBeVisible();
    expect(server.starts[0]).toMatchObject({ routeId: '2', stopId: 'st_a', consent: true, age14: true, consentVersion: 'rides-2026-12-points' });

    // автобус їде лінією: точка кожні ~3 с
    const track: Array<[number, number]> = [[50.771, 29.241], [50.774, 29.244], [50.777, 29.247], [50.78, 29.25]];
    const drive = async (until: () => boolean) => {
      for (let i = 0; i < 12 && !until(); i += 1) {
        const [latitude, longitude] = track[i % track.length];
        await context.setGeolocation({ latitude, longitude, accuracy: 8 });
        await page.waitForTimeout(3200);
      }
    };
    await drive(() => server.batches.length >= 1);
    await expect(dialog.getByRole('heading', { name: 'Їдемо' })).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText('Наступна зупинка')).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Зупинки попереду' })).toContainText('Вокзал');
    await expect(dialog.getByText('GPS: сигнал є')).toBeVisible();

    // перезавантаження посеред поїздки: екран повертається сам, без нового старту
    await page.reload();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Їдемо' })).toBeVisible({ timeout: 15_000 });
    expect(server.starts).toHaveLength(1);

    await drive(() => server.batches.length >= 3);
    const done = page.getByRole('dialog');
    await expect(done.getByRole('heading', { name: 'Ви вийшли — поїздку завершено' })).toBeVisible({ timeout: 15_000 });
    await expect(done).toContainText('Базар → Лікарня');
    // пакети — найстаріші першими, а координат в адресі сторінки немає
    for (const batch of server.batches) {
      const times = batch.fixes.map((f) => f.t);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    }
    expect(page.url()).not.toMatch(/50\.7|29\.2/);
    await done.getByRole('button', { name: 'До розкладу' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('transport-ride:v1'))).toBeNull();
  });

  test('«Завершити поїздку» asks the server to end the ride', async ({ page }) => {
    const server = await mockRideServer(page);
    await phoneLeft(page);
    await page.goto('/transport/stop/st_a');
    await page.getByRole('button', { name: 'Я їду маршрутом 2' }).click({ timeout: 15_000 });
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: 'Мені вже є 14 років' }).check();
    await dialog.getByRole('button', { name: 'Почати' }).click();
    await expect(dialog.getByRole('heading', { name: 'Чекаємо автобус' })).toBeVisible();
    // «Назад» посеред поїздки не забирає табло (а з ним і GPS): людина лишається на екрані поїздки
    await page.goBack();
    await expect(dialog.getByText('Щоб вийти, спершу натисніть «Завершити поїздку»')).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Чекаємо автобус' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/transport/stop/st_a');
    await dialog.getByRole('button', { name: 'Завершити поїздку' }).click();
    await expect(dialog.getByRole('heading', { name: 'Поїздку завершено' })).toBeVisible();
    expect(server.ends).toBe(1);
    // поїздка скінчилась — запис-запобіжник прибрано з історії
    await expect.poll(() => page.evaluate(() => (window.history.state as { rideGuard?: boolean } | null)?.rideGuard ?? false)).toBe(false);
  });
});
