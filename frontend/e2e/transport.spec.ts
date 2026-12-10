import { test, expect, devices, type Locator, type Page } from '@playwright/test';
import { dismissCookieNotice, mockBackendApi } from './helpers';

test.describe('transport', () => {
  test.beforeEach(async ({ page }) => {
    await dismissCookieNotice(page);
    await mockBackendApi(page);
  });

  test('/transport loads planner and routes list', async ({ page }) => {
    await page.goto('/transport');
    await expect(page.getByRole('link', { name: 'Маршрути (Звідки → Куди)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Маршрути Малина' })).toBeVisible({
      timeout: 15_000,
    });
    // Без пари — швидкий старт: чіп вузла схеми ставить «Куди» (Поліклініка належить вузлу «Лікарня · Поліклініка»)
    await expect(page.getByText('Куди їдете?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Знайти', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Лікарня · Поліклініка' }).click();
    await expect(page.getByRole('combobox', { name: 'Куди' })).toHaveValue('Поліклініка');
    await expect(page.getByText('Тепер оберіть «Звідки»')).toBeVisible();
    await expect(page).toHaveURL(/\/transport\?to=st_0072&d=/);
  });

  test('«Схема»: tab opens the metro-style scheme, a chip highlights the line and links to its schedule', async ({ page }) => {
    await page.goto('/transport?d=16.09.26&h=09%3A12');
    await page.getByRole('link', { name: 'Схема' }).click();
    await expect(page).toHaveURL(/\/transport\/scheme\?d=16\.09\.26&h=09(%3A|:)12$/);
    await expect(page.getByRole('heading', { name: 'Схема маршрутів' })).toBeVisible();
    await expect(page.locator('svg.lts-svg')).toBeVisible();
    await expect(page.locator('.lts-route')).toHaveCount(9);

    await page.locator('.lts-chip[aria-label^="Маршрут №3:"]').click();
    await expect(page).toHaveURL(/route=3/);
    await expect(page.getByRole('heading', { level: 2, name: /Лісотехнікум — Залізничний вокзал/ })).toBeVisible();
    await expect(page.locator('.lts-route[data-route="2"]')).toHaveClass(/lts-route--dim/);
    await expect(page.locator('.lts-route[data-route="3"]')).not.toHaveClass(/lts-route--dim/);
    await expect(page.getByRole('link', { name: 'Розклад №3' })).toHaveAttribute('href', /^\/transport\/route\/3\?d=16\.09\.26/);

    // Зупинка на схемі веде на табло
    await page.locator('.lts-stop[data-stop="st_0019"] circle').first().click();
    await expect(page).toHaveURL(/\/transport\/stop\/st_0019/);
  });

  test('mini-scheme: the route page crops to its line, the stop board lights the lines through the stop', async ({ page }) => {
    await page.goto('/transport/route/2?d=16.09.26&h=09%3A12');
    const mini = page.locator('.lts-mini');
    await expect(mini.getByRole('heading', { name: 'На схемі міста' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Відкрити схему маршрутів: маршрут №2' })).toHaveAttribute(
      'href',
      /^\/transport\/scheme\?route=2&d=16\.09\.26&h=09(%3A|:)12$/
    );
    await expect(mini.locator('.lts-route[data-route="3"]')).toHaveClass(/lts-route--dim/);
    await expect(mini.locator('.lts-route[data-route="2"]')).not.toHaveClass(/lts-route--dim/);
    // Кадр обрізано до лінії (getBBox працює лише в браузері, у jsdom кадр лишається повним)
    await expect(mini.locator('svg.lts-svg')).not.toHaveAttribute('viewBox', '0 176 1400 566');

    // Табло: «Базар» (st_a) не є вузлом схеми — нотатка, яскрава лише її лінія №2
    await page.goto('/transport/stop/st_a?d=16.09.26&h=07%3A00');
    await expect(page.locator('.lts-mini-note')).toHaveText(/^Зупинка між вузлами схеми.*№2\.$/);
    await expect(mini.locator('.lts-route[data-route="2"]')).not.toHaveClass(/lts-route--dim/);
    await expect(mini.locator('.lts-route[data-route="3"]')).toHaveClass(/lts-route--dim/);
    await expect(mini.locator('.lts-stop--here')).toHaveCount(0);
    await page.getByRole('link', { name: 'Відкрити схему маршрутів: зупинка «Базар»' }).click();
    await expect(page).toHaveURL(/\/transport\/scheme\?stop=st_a&d=16\.09\.26&h=07(%3A|:)00$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Ви тут: Базар' })).toBeVisible();
    await expect(page.locator('.lts-canvas .lts-route[data-route="2"]')).not.toHaveClass(/lts-route--dim/);
    await expect(page.locator('.lts-canvas .lts-route[data-route="3"]')).toHaveClass(/lts-route--dim/);

    // Вузол схеми: маркер «ви тут» ставиться навіть до приходу датасету
    await page.goto('/transport/scheme?stop=st_0019');
    await expect(page.locator('.lts-canvas .lts-stop[data-stop="st_0019"]')).toHaveClass(/lts-stop--here/);

    // Вузол бачить усі маршрути: Поліклініка (st_0072) — частина вузла «Лікарня · Поліклініка» (st_0035)
    await page.goto('/transport/stop/st_0072?d=16.09.26&h=07%3A00');
    await expect(page.locator('.lts-mini-note')).toHaveText(/^Вузол «Лікарня · Поліклініка» — підсвічено лінії всього вузла: №2\.$/);
    await expect(mini.locator('.lts-stop[data-stop="st_0035"]')).toHaveClass(/lts-stop--here/);
    await page.getByRole('link', { name: 'Відкрити схему маршрутів: зупинка «Поліклініка»' }).click();
    await expect(page).toHaveURL(/\/transport\/scheme\?stop=st_0072/);
    await expect(page.getByRole('heading', { level: 2, name: 'Ви тут: Лікарня · Поліклініка' })).toBeVisible();
    await expect(page.locator('.lts-canvas .lts-stop[data-stop="st_0035"]')).toHaveClass(/lts-stop--here/);
    await expect(page.locator('.lts-canvas .lts-route[data-route="2"]')).not.toHaveClass(/lts-route--dim/);
    await expect(page.locator('.lts-canvas .lts-route[data-route="3"]')).toHaveClass(/lts-route--dim/);
    await expect(page.getByRole('link', { name: 'Табло зупинки' })).toHaveAttribute('href', /\/transport\/stop\/st_0072/);
  });

  test('route page: two taps on the timeline pick «Звідки» and «Куди», the URL and the table follow', async ({ page }) => {
    await page.goto('/transport/route/2?d=16.09.26&h=08%3A00');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/№2/);
    await expect(page.getByRole('button', { name: 'Показати розклад' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Базар' }).click();
    await expect(page).toHaveURL(/stop=st_a&dir=there/);
    await expect(page.locator('.lt-stop-item--from')).toContainText('Базар');
    await page.getByRole('button', { name: 'Лікарня' }).click();
    await expect(page).toHaveURL(/stop=st_a&dir=there&to=st_c/);
    await expect(page.locator('.lt-stop-item--to')).toContainText('Лікарня');
    await expect(page.locator('thead th').nth(1)).toHaveText('Прибуття (Лікарня)');
    // «Табло» веде на табло зупинки з тією самою датою
    await expect(page.getByRole('link', { name: 'Табло зупинки «Вокзал»' })).toHaveAttribute('href', /\/transport\/stop\/st_b\?d=16\.09\.26&h=08(%3A|:)00/);
    await page.getByRole('button', { name: 'Скинути' }).click();
    await expect(page).toHaveURL(/\/transport\/route\/2\?d=16\.09\.26&h=08(%3A|:)00&dir=there$/);
    await expect(page.locator('.lt-stop-item--from')).toHaveCount(0);
  });

  test('route badges carry the scheme colour in the planner, the catalogue and on the stop board', async ({ page }) => {
    // Планувальник: картка результату №2 → колір лінії зі схеми (червоний), каталог ліній теж
    await page.goto('/transport/st_a/st_b?d=16.09.26&h=09%3A12');
    const card = page.locator('.lt-route-num--card').first();
    await expect(card).toHaveText('№2');
    await expect(card).toHaveCSS('background-color', 'rgb(215, 38, 61)');
    await page.goto('/transport');
    const catalogue = page.locator('.lt-aeo-route-num', { hasText: /^3$/ });
    await expect(catalogue).toHaveCSS('background-color', 'rgb(27, 158, 75)');
    await expect(page.getByRole('link', { name: /^№3 / })).toBeVisible();

    // Табло: плашка номера теж у кольорі лінії (перевірений маршрут — суцільна)
    await page.goto('/transport/stop/st_a?d=16.09.26&h=07%3A00');
    const board = page.locator('.lt-board-card__route-num').first();
    await expect(board).toHaveText(/№[23]/);
    await expect(board).toHaveCSS('border-color', /rgb\((215, 38, 61|27, 158, 75)\)/);
  });

  test('planner form: «З» above «До», selected stop names fully visible', async ({ page }) => {
    await page.goto('/transport/st_a/st_b?d=16.09.26&h=09%3A12');
    const from = page.locator('.lt-from-to-cell--from input');
    const to = page.locator('.lt-from-to-cell--to input');
    await expect(from).toHaveValue('Базар');
    await expect(to).toHaveValue('Вокзал');

    // «З» стоїть над «До», по одній лінії зліва; ⇅ праворуч.
    const fromBox = await from.boundingBox();
    const toBox = await to.boundingBox();
    expect(fromBox && toBox).toBeTruthy();
    expect(toBox!.y).toBeGreaterThan(fromBox!.y + fromBox!.height - 1);
    expect(Math.abs(toBox!.x - fromBox!.x)).toBeLessThan(2);
    const swap = page.getByRole('button', { name: 'Поміняти місцями', exact: true });
    await expect(swap).toBeVisible();
    const swapBox = await swap.boundingBox();
    expect(swapBox!.x).toBeGreaterThan(fromBox!.x + fromBox!.width - 1);

    // Довга назва зупинки читається повністю: текст вужчий за видиму частину поля.
    const fits = await from.evaluate((el) => {
      const input = el as HTMLInputElement;
      const cs = getComputedStyle(input);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = cs.font;
      const textWidth = ctx.measureText('з-д "Прожектор"').width;
      const visible = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { textWidth, visible };
    });
    expect(fits.visible).toBeGreaterThan(fits.textWidth);
  });

  test('planner URL follows the form: pick stops, swap, switch to the stop board', async ({ page }) => {
    await page.goto('/transport?d=16.09.26&h=09%3A12');
    const from = page.getByRole('combobox', { name: 'Звідки' });
    const to = page.getByRole('combobox', { name: 'Куди' });
    await from.click();
    await from.pressSequentially('Ба');
    await page.getByRole('option', { name: 'Базар' }).click();
    await to.click();
    await to.pressSequentially('Вок');
    await page.getByRole('option', { name: 'Вокзал' }).click();

    // Без «Знайти»: адресний рядок оновився сам.
    await expect(page).toHaveURL(/\/transport\/st_a\/st_b\?d=16\.09\.26&h=09(%3A|:)12$/);
    await expect(page.getByText(/Маршрути: Базар → Вокзал/)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Базар → Вокзал');
    await expect(page).toHaveTitle(/^Базар → Вокзал — як доїхати у Малині/);

    // Набір тексту у «З» не дає хибного «Не знайшли поїздок», результати лишаються.
    await from.fill('Ба');
    await expect(page.getByText(/Оберіть зупинку зі списку/)).toBeVisible();
    await expect(page.getByText(/Не знайшли поїздок/)).toHaveCount(0);
    await expect(page).toHaveURL(/\/transport\/st_a\/st_b\?/);
    await page.getByRole('option', { name: 'Базар' }).click();

    await page.getByRole('button', { name: 'Поміняти місцями', exact: true }).click();
    await expect(page).toHaveURL(/\/transport\/st_b\/st_a\?/);
    await expect(from).toHaveValue('Вокзал');

    // Перемикання на табло переносить обране «З».
    await page.getByRole('link', { name: 'Зупинка (табло)' }).click();
    await expect(page).toHaveURL(/\/transport\/stop\/st_b\?/);
  });

  test('date is a native picker; «Завтра» updates d= in the URL and the heading names the day', async ({ page }) => {
    // Дата навмисно далеко від сьогодні, щоб «Завтра» не було вибране від початку.
    await page.goto('/transport/st_a/st_b?d=01.03.26&h=09%3A12');
    await expect(page.getByRole('heading', { level: 2, name: /Неділя, 1 березня/ })).toBeVisible();
    const date = page.getByLabel('Дата', { exact: true });
    await expect(date).toHaveAttribute('type', 'date');
    await expect(date).toHaveValue('2026-03-01');

    // «завтра» сайт рахує за Києвом, а не за годинником машини, на якій ідуть тести
    const [yyyy, mm, dd] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' })
      .format(new Date(Date.now() + 24 * 60 * 60 * 1000))
      .split('-');
    const yy = yyyy.slice(-2);
    await page.getByRole('button', { name: 'Завтра', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`d=${dd}\\.${mm}\\.${yy}&h=`));
    await expect(page.getByRole('button', { name: 'Завтра', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // вибір дня — лише день: час скидається на «від першого рейсу»; поле часу завжди на видноті
    await expect(page.getByLabel('Час', { exact: true })).toHaveValue('00:00');
    await expect(page.getByRole('heading', { level: 2, name: /Завтра/ })).toBeVisible();

    // новий час застосовується одразу, без кнопки
    await page.getByLabel('Час', { exact: true }).fill('08:00');
    await expect(page).toHaveURL(new RegExp(`d=${dd}\\.${mm}\\.${yy}&h=08(%3A|:)00`));
    await expect(page.getByRole('button', { name: /Маршрут №2 до Лікарня/ })).toContainText('08:30');
  });

  test('«Завтра» in the evening shows tomorrow from its first trip, not «tomorrow at the current time»', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-10T19:40:00Z')); // 21:40 за Києвом
    await page.goto('/transport/st_a/st_b');
    // сьогодні після 21:40 рейсів уже немає — на екрані завтрашні, і заголовок це каже
    await expect(page.getByText('Сьогодні рейсів уже немає — ось перші завтрашні')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Зараз', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Завтра', exact: true }).click();
    await expect(page).toHaveURL(/d=11\.12\.26&h=00(%3A|:)00/);
    await expect(page.getByRole('heading', { level: 2, name: /Завтра.*пʼятниця, 11 грудня/ })).toBeVisible();
    await expect(page.getByText(/рейсів уже немає/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Маршрут №2 до Лікарня/ })).toContainText('08:30');
    await expect(page.getByRole('button', { name: 'Зараз', exact: true })).toHaveAttribute('aria-pressed', 'false');
  });

  test('result card: departure → arrival · duration, destination, no jargon; after the last trip', async ({ page }) => {
    await page.goto('/transport/st_a/st_b?d=01.03.26&h=08%3A00');
    const card = page.getByRole('button', { name: /Маршрут №2 до Лікарня/ });
    await expect(card).toContainText('08:30 → 08:34 · 4 хв');
    await expect(card).toContainText('→ Лікарня');
    await expect(card).not.toContainText(/лінія|перевірено/);

    // інший день після останнього рейсу: останні рейси цього ж дня, а не мовчки наступний
    await page.goto('/transport/st_a/st_b?d=01.03.26&h=23%3A50');
    await expect(page.getByText('Після 23:50 рейсів цього дня вже немає — ось останні')).toBeVisible();
    await expect(page.getByRole('button', { name: /Маршрут №2/ })).toContainText('08:30');
  });

  test('a neighbouring stop is reached on foot: the journey starts with a short walk', async ({ page }) => {
    await page.goto('/transport/st_a/st_d?d=01.03.26&h=09%3A12');
    const card = page.getByRole('button', { name: /Маршрут №3 до Парк/ });
    // Ринок за ~20 м від Базару: 2 хв пішки (нижня межа пересадки), №3 о 10:00 → Парк о 10:17
    await expect(card).toContainText('09:58 → 10:17 · 19 хв');
    await expect(card).toContainText(/пішки \d+ м/);
    await card.click();
    await expect(page.getByText('Базар → Ринок')).toBeVisible();
  });

  test('transfer with a walk: Вокзал → Парк goes back on №2 to Базар, walks to Ринок and takes №3; the later departure wins', async ({ page }) => {
    await page.goto('/transport/st_b/st_d?d=01.03.26&h=08%3A00');
    // Те саме прибуття 10:17, що й через Лікарню (08:34), але вирушити можна на 31 хв пізніше — тож Парето лишає цей варіант.
    const card = page.getByRole('button', { name: /^Маршрути №2, №3/ });
    await expect(card).toContainText('09:05 → 10:17 · 72 хв · 1 пересадка · пішки 28 м');
    await card.click();
    await expect(page.getByText('Пішки 28 м · 2 хв')).toBeVisible();
    await expect(page.getByText('Базар → Ринок')).toBeVisible();
    await expect(page.getByText('Очікування 49 хв')).toBeVisible();
  });

  test('stop board: typing keeps the URL; pick → planner hand-off; route «Назад» returns to the board', async ({ page }) => {
    await page.goto('/transport/stop/st_a?d=01.03.26&h=07%3A00');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Базар»');
    const field = page.getByRole('combobox', { name: 'Зупинка' });
    await field.fill('Вок');
    await expect(page).toHaveURL(/\/transport\/stop\/st_a\?/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Базар»');
    await expect(page.getByText('Оберіть зупинку зі списку.')).toBeVisible();
    await page.getByRole('option', { name: 'Вокзал' }).click();
    await expect(page).toHaveURL(/\/transport\/stop\/st_b\?d=01\.03\.26&h=07(%3A|:)00/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Вокзал»');

    // Табло → планувальник: обрана зупинка стає «З»
    await page.getByRole('link', { name: 'Маршрути (Звідки → Куди)' }).click();
    await expect(page).toHaveURL(/\/transport\?.*from=st_b/);
    await expect(page.getByRole('combobox', { name: 'Звідки' })).toHaveValue('Вокзал');

    // Назад на табло → картка → сторінка маршруту → «Назад» → знову табло цієї зупинки
    await page.goBack();
    await expect(page).toHaveURL(/\/transport\/stop\/st_b\?/);
    await page.getByRole('link', { name: /Маршрут 2, відправлення 08:34/ }).click();
    await expect(page).toHaveURL(/\/transport\/route\/2\?/);
    await page.getByRole('button', { name: 'Назад до пошуку' }).click();
    await expect(page).toHaveURL(/\/transport\/stop\/st_b\?/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Вокзал»');
  });

  test.describe('stop board on a phone', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 50.7701, longitude: 29.2401 },
      permissions: ['geolocation'],
    });

    test('site header is one row: under 60px, left links scroll, auth is an icon with a name', async ({ page }) => {
      await page.goto('/transport');
      const nav = page.getByRole('navigation', { name: 'Головне меню' });
      const box = await nav.boundingBox();
      expect(box!.height).toBeLessThan(60);
      // Місто сховане ≤480px, «Логін» — іконка з доступною назвою
      await expect(nav.locator('.nav-link-city')).toBeHidden();
      await expect(nav.getByRole('link', { name: /^Транспорт/ })).toHaveText(/^Транспорт$/, { useInnerText: true });
      await expect(nav.getByRole('link', { name: 'Логін' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Логін' }).locator('.nav-link-text')).toBeHidden();
      // Останнє посилання досяжне прокруткою рядка, а не другим рядком
      const help = nav.getByRole('link', { name: 'Допомога' });
      await help.scrollIntoViewIfNeeded();
      await expect(help).toBeVisible();
      const helpBox = await help.boundingBox();
      expect(helpBox!.y + helpBox!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
      // Форма планувальника починається вище, ніж раніше з двома рядками меню (було ≈260px)
      const fromBox = await page.getByRole('combobox', { name: 'Звідки' }).boundingBox();
      expect(fromBox!.y).toBeLessThan(230);
    });

    test('no map strip; «Поруч зі мною» opens the nearest stop; «Завтра» applies without a button', async ({ page }) => {
      await page.goto('/transport/stop?d=01.03.26&h=07%3A00');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Табло зупинок');
      await expect(page.locator('.lt-map-column')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Застосувати' })).toHaveCount(0);

      await page.getByRole('button', { name: 'Знайти найближчі зупинки за геолокацією' }).click();
      await page.getByRole('button', { name: /^Базар — \d+ м$/ }).click();
      await expect(page).toHaveURL(/\/transport\/stop\/st_a\?d=01\.03\.26&h=07(%3A|:)00/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Базар»');

      // «завтра» сайт рахує за Києвом, а не за годинником машини, на якій ідуть тести
      const [yyyy, mm, dd] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' })
        .format(new Date(Date.now() + 24 * 60 * 60 * 1000))
        .split('-');
      const yy = yyyy.slice(-2);
      await page.getByRole('button', { name: 'Завтра', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/transport/stop/st_a\\?d=${dd}\\.${mm}\\.${yy}&h=`));
      await expect(page.getByRole('button', { name: 'Завтра', exact: true })).toHaveAttribute('aria-pressed', 'true');
      // вибір дня — лише день: табло завтрашнього дня від першого відправлення
      await expect(page.getByLabel('Час', { exact: true })).toHaveValue('00:00');
    });
  });

  test('stop board: a line chip under the title filters the cards and lives in ?line=', async ({ page }) => {
    await page.goto('/transport/stop/st_c?d=16.09.26&h=07%3A00');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Зупинка «Лікарня»');
    const chips = page.getByRole('group', { name: 'Маршрути через зупинку' });
    await expect(chips.getByRole('button')).toHaveCount(2);
    await chips.getByRole('button', { name: '№3' }).click();
    await expect(page).toHaveURL(/\/transport\/stop\/st_c\?d=16\.09\.26&h=07(%3A|:)00&line=3$/);
    await expect(chips.getByRole('button', { name: '№3' })).toHaveAttribute('aria-pressed', 'true');
    const nums = page.locator('.lt-board-card__route-num');
    await expect(nums.first()).toHaveText('№3');
    await expect(page.locator('.lt-board-card__route-num', { hasText: '№2' })).toHaveCount(0);
    // Картки йдуть перед статтею й FAQ
    const cardsBox = await page.locator('.lt-board-cards').boundingBox();
    const faqBox = await page.getByRole('heading', { name: 'Часті питання' }).boundingBox();
    expect(cardsBox!.y).toBeLessThan(faqBox!.y);
  });

  test.describe('route page on a computer', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('the footer starts right under the panel and the map: no grey strip; the footer is folded to the developer line', async ({ page }) => {
      await page.goto('/transport/route/2?stop=st_a&to=st_c&d=16.09.26&h=08%3A00');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/№2/);
      await page.getByRole('button', { name: 'Повний розклад' }).click();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const container = await page.locator('.lt-container').boundingBox();
      const page_ = await page.locator('.lt-page').boundingBox();
      const footer = page.getByRole('contentinfo');
      const footerBox = await footer.boundingBox();
      // раніше .lt-page була на весь екран, а панель з картою — на екран мінус шапка: під картою лишалась сіра смуга
      expect(Math.round(page_!.y + page_!.height)).toBe(Math.round(container!.y + container!.height));
      expect(Math.round(footerBox!.y)).toBe(Math.round(container!.y + container!.height));
      await expect(footer.getByRole('link', { name: 'ТОВ «Технології»' })).toBeVisible();
      await expect(footer.getByRole('link', { name: 'Допомога' })).toBeHidden();
      await footer.getByRole('button', { name: 'Більше' }).click();
      await expect(footer.getByRole('link', { name: 'Допомога' })).toBeVisible();
    });
  });

  test.describe('route page on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('departures strip, collapsed full timetable that still prints, «Карта» chip opens the map', async ({ page }) => {
      await page.goto('/transport/route/2?stop=st_a&to=st_c&d=16.09.26&h=08%3A00');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/№2/);
      const strip = page.getByRole('group', { name: 'Відправлення за день' });
      await expect(strip.getByRole('button', { pressed: true })).toHaveText(/08:30/);
      const toggle = page.getByRole('button', { name: 'Повний розклад' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#lt-timetable-full')).toBeHidden();
      await page.emulateMedia({ media: 'print' });
      await expect(page.locator('#lt-timetable-full')).toBeVisible();
      await page.emulateMedia({ media: 'screen' });
      await toggle.click();
      await expect(page.locator('#lt-timetable-full')).toBeVisible();
      await expect(page.locator('.lt-map-column')).toBeHidden();
      await page.getByRole('button', { name: 'Карта', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Карта' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Готово' }).click();
      await expect(dialog).toBeHidden();
    });
  });

  test.describe('map on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('«Карта» opens a full-screen map with the stops, «Готово» returns to the list', async ({ page }) => {
      await page.goto('/transport/st_a/st_b?d=16.09.26&h=09%3A12');
      await expect(page.locator('.lt-route-num--card').first()).toBeVisible();
      // На телефоні немає колонки карти й нижнього аркуша — лише кнопка «Карта»
      await expect(page.locator('.lt-map-column')).toHaveCount(0);
      await page.getByRole('button', { name: 'Карта' }).click();
      const dialog = page.getByRole('dialog', { name: 'Карта' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('Звідки: Базар · Куди: Вокзал')).toBeVisible();
      await expect(dialog.locator('.leaflet-container')).toBeVisible();
      await expect(dialog.locator('.lt-map-marker')).toHaveCount(6);
      // Тап по маркеру (першому, що в кадрі) → картка зупинки з «Звідси / Сюди / Табло», без попапів і радіального пікера
      const markers = dialog.locator('.lt-map-marker');
      const boxes = await markers.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
      const vp = page.viewportSize()!;
      const visibleIdx = boxes.findIndex((b) => b.left > 0 && b.top > 60 && b.right < vp.width && b.bottom < vp.height);
      expect(visibleIdx).toBeGreaterThanOrEqual(0);
      await markers.nth(visibleIdx).click();
      const card = dialog.getByRole('dialog', { name: /^Зупинка / });
      await expect(card).toBeVisible();
      await expect(card.getByRole('button', { name: 'Звідси' })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Сюди' })).toBeVisible();
      await expect(card.getByRole('link', { name: 'Табло' })).toHaveAttribute('href', /^\/transport\/stop\/st_/);
      await expect(page.locator('.leaflet-popup, .lt-radial-picker')).toHaveCount(0);
      await page.getByRole('button', { name: 'Готово' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('.lt-route-num--card').first()).toBeVisible();
    });
  });

  test.describe('long press with a finger on an Android phone', () => {
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
    test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, timezoneId: 'Europe/Kyiv' });

    /** Утримання пальцем (CDP touch): після touchend Chrome на Android ще й «клацає» в те саме місце */
    async function hold(page: Page, target: Locator, ms = 900) {
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (!box) throw new Error('target is not visible');
      const cdp = await page.context().newCDPSession(page);
      const pt = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
      await page.waitForTimeout(ms);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(400);
    }

    test('the sheet stays open after the finger is lifted and nothing is sent by itself', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-16T05:33:00Z')); // 08:33 за Києвом
      const reports: unknown[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith('/transport/arrival-reports') && r.method() === 'POST') reports.push(r.postDataJSON());
      });
      await page.goto('/transport/route/2?stop=st_a&dir=there&d=16.09.26&h=08%3A00');
      const chip = page.getByRole('group', { name: 'Відправлення за день' }).getByRole('button').first();
      await expect(chip).toContainText('08:30');
      await hold(page, chip, 150);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await hold(page, chip);
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('№2 · 08:30 за розкладом');

      await page.goto('/transport/stop/st_a?d=16.09.26&h=08%3A00');
      await hold(page, page.locator('.lt-board-card').first());
      await expect(dialog).toContainText('08:30 за розкладом');
      expect(reports).toEqual([]);
      await dialog.getByRole('button', { name: 'Автобус тут — зараз 08:33' }).tap();
      await expect(dialog).toContainText('Дякуємо!');
      expect(reports).toHaveLength(1);
    });
  });

  test('QR sticker: counted once, then the mark becomes utm_source=reload; GA counts no extra page_view', async ({ page }) => {
    const scans: unknown[] = [];
    await page.route(/\/transport\/sticker-scans$/, async (route) => {
      scans.push(route.request().postDataJSON());
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true,"counted":true}' });
    });
    await page.goto('/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-a');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    await expect(page).toHaveURL(/\/transport\/stop\/st_a\?utm_source=reload&utm_medium=qr&utm_campaign=st_a-a$/);
    expect(scans).toEqual([{ stopId: 'st_a', side: 'a', clientId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/), occurredAt: expect.any(String), sentAt: expect.any(String) }]);
    const views = await page.evaluate(() =>
      ((window as unknown as { dataLayer: unknown[] }).dataLayer ?? [])
        .map((x) => Array.from(x as ArrayLike<unknown>))
        .filter((a) => a[0] === 'event' && a[1] === 'page_view')
        .map((a) => (a[2] as { page_location: string }).page_location)
    );
    // dev-сервер у StrictMode шле page_view двічі; головне — немає перегляду без мітки після її зняття
    expect(views.length).toBeGreaterThan(0);
    expect(views.every((v) => v.includes('utm_campaign=st_a-a'))).toBe(true);
    // відновлена вкладка відкриває адресу з reload — новий скан не рахується
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    expect(scans).toHaveLength(1);
  });

  test('QR sticker: an old tab that kept utm_source=sticker and is reloaded in a new session is a return, not a scan', async ({ page }) => {
    const scans: unknown[] = [];
    const returns: unknown[] = [];
    await page.route(/\/transport\/sticker-(scans|returns)$/, async (route) => {
      (route.request().url().endsWith('scans') ? scans : returns).push(route.request().postDataJSON());
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true,"counted":true}' });
    });
    const sticker = '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-a';
    await page.goto(sticker);
    await expect(page).toHaveURL(/utm_source=reload/);
    expect(scans).toHaveLength(1);
    // браузер зберіг першу адресу вкладки, а за кілька днів відновив її вже в новій сесії (sessionStorage порожній)
    await page.evaluate((url) => {
      history.replaceState(null, '', url);
      sessionStorage.clear();
    }, sticker);
    // людина пішла з вкладки давно: перезавантаження в тесті саме оновлює час візиту, тож відсуваємо його назад
    await page.addInitScript(() => {
      const raw = localStorage.getItem('sticker-origin');
      if (!raw) return;
      const origin = JSON.parse(raw) as { lastSeenAt: number };
      localStorage.setItem('sticker-origin', JSON.stringify({ ...origin, lastSeenAt: origin.lastSeenAt - 13 * 60 * 60 * 1000 }));
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    await expect(page).toHaveURL(/utm_source=reload/);
    await expect.poll(() => returns.length).toBe(1);
    expect(returns[0]).toMatchObject({ stopId: 'st_a', side: 'a', via: 'reload' });
    expect(scans).toHaveLength(1);
  });

  test('QR sticker: a reload before the first scan was recorded still counts as the scan', async ({ page }) => {
    const scans: unknown[] = [];
    const returns: unknown[] = [];
    await page.route(/\/transport\/sticker-(scans|returns)$/, async (route) => {
      (route.request().url().endsWith('scans') ? scans : returns).push(route.request().postDataJSON());
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true,"counted":true}' });
    });
    // слабка мережа на зупинці: сторінка з наклейки не встигла завантажитись, людина оновила її — у браузері це
    // перезавантаження адреси з міткою наклейки, а паспорт цієї зупинки ще не знає
    await page.goto('/transport/stop/st_a');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    await page.evaluate(() => history.replaceState(null, '', '/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-a'));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    await expect(page).toHaveURL(/utm_source=reload/);
    await expect.poll(() => scans.length).toBe(1);
    expect(scans[0]).toMatchObject({ stopId: 'st_a', side: 'a' });
    expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.toJSON().type)).toBe('reload');
    expect(returns).toHaveLength(0);
  });

  test('QR sticker: the tab restored an hour later is a «reload» return of that person, not a new scan', async ({ page, context }) => {
    const scans: unknown[] = [];
    const returns: unknown[] = [];
    const capture = (p: Page) =>
      p.route(/\/transport\/sticker-(scans|returns)$/, async (route) => {
        (route.request().url().endsWith('scans') ? scans : returns).push(route.request().postDataJSON());
        await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true,"counted":true}' });
      });
    await capture(page);
    await page.clock.install({ time: new Date('2026-10-10T07:00:00Z') });
    await page.goto('/transport/stop/st_a?utm_source=sticker&utm_medium=qr&utm_campaign=st_a-b');
    await expect(page).toHaveURL(/utm_source=reload/);
    const restoredUrl = page.url();
    // той самий візит (перезавантаження) — не повернення
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    expect(returns).toEqual([]);
    // людина закрила вкладку, а через годину браузер її відновив
    await page.close();
    await context.clock.fastForward('01:00:00');
    const restored = await context.newPage();
    await mockBackendApi(restored);
    await capture(restored);
    await restored.goto(restoredUrl);
    await expect(restored.getByRole('heading', { level: 1 })).toContainText('Базар');
    await expect.poll(() => returns.length).toBe(1);
    expect(returns[0]).toMatchObject({ stopId: 'st_a', side: 'b', via: 'reload', page: 'transport' });
    expect((returns[0] as { clientId: string }).clientId).toBe((scans[0] as { clientId: string }).clientId);
    expect(scans).toHaveLength(1);
  });

  test.describe('today by the Kyiv clock', () => {
    test.use({ timezoneId: 'Europe/Kyiv' });

    test('result card counts down from now', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-16T05:18:00Z')); // 08:18 за Києвом
      await page.goto('/transport/st_a/st_b?d=16.09.26&h=08%3A00');
      await expect(page.getByRole('button', { name: /Маршрут №2/ })).toContainText('через 12 хв');
    });

    test('long press on a departure chip records the actual arrival', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.clock.setFixedTime(new Date('2026-09-16T05:33:00Z')); // 08:33 за Києвом
      await page.goto('/transport/route/2?stop=st_a&dir=there&d=16.09.26&h=08%3A00');
      const strip = page.getByRole('group', { name: 'Відправлення за день' });
      const chip = strip.getByRole('button').first();
      await expect(chip).toContainText('08:30');
      const url = page.url();
      const box = await chip.boundingBox();
      if (!box) throw new Error('chip is not visible');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(800);
      await page.mouse.up();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('№2 · 08:30 за розкладом');
      expect(page.url()).toBe(url);
      const posted = page.waitForRequest((r) => r.url().endsWith('/transport/arrival-reports') && r.method() === 'POST');
      await dialog.getByRole('button', { name: 'Автобус тут — зараз 08:33' }).click();
      expect((await posted).postDataJSON()).toMatchObject({ kind: 'arrived', tripId: expect.any(String), stopId: 'st_a', scheduledTime: '08:30', source: 'route' });
      await expect(dialog).toContainText('Записали: автобус приїхав о 08:33 — запізнення 3 хв.');
    });

    test('live board: a passenger report shifts only that trip on the next stop', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-16T05:38:00Z')); // 08:38 за Києвом
      // рейс 08:30 з «Базару» був там о 08:36 — запізнюється на 6 хв
      await page.route(
        (url) => /\/transport\/live$/.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              asOf: '2026-09-16T05:38:00.000Z',
              trips: [
                {
                  serviceDate: '2026-09-16',
                  tripId: 't1',
                  routeId: '2',
                  delaySec: 360,
                  lastStopId: 'st_a',
                  lastStopScheduled: '08:30',
                  lastStopAt: '2026-09-16T05:36:00.000Z',
                  lastSeenAt: '2026-09-16T05:36:00.000Z',
                  source: 'report',
                },
              ],
              warnings: [],
              extra: [],
            }),
          })
      );
      await page.goto('/transport/stop/st_b?d=16.09.26');
      const card = page.getByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:40/ });
      await expect(card).toBeVisible();
      await expect(card).toContainText('запізнюється на 6 хв · за словами пасажира 2 хв тому');
      await expect(card.locator('s')).toHaveText('08:34');
    });

    test('«Маячок»: GPS пасажира зсуває свій рейс, автобус поза графіком — окрема картка «≈»; під картками — звідки час', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-09-16T05:36:00Z')); // 08:36 за Києвом
      await page.route(
        (url) => /\/transport\/live$/.test(url.pathname),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              asOf: '2026-09-16T05:36:00.000Z',
              // рейс 08:30 за GPS проїхав «Базар» о 08:35 — запізнюється на 5 хв
              trips: [
                {
                  serviceDate: '2026-09-16',
                  tripId: 't1',
                  routeId: '2',
                  delaySec: 300,
                  lastStopId: 'st_a',
                  lastStopScheduled: '08:30',
                  lastStopAt: '2026-09-16T05:35:00.000Z',
                  lastSeenAt: '2026-09-16T05:35:45.000Z',
                  source: 'rider',
                  freshness: 'live',
                  riders: 1,
                  passed: [{ stopId: 'st_a', at: '2026-09-16T05:35:00.000Z' }],
                },
              ],
              warnings: [],
              // ще один №2, якого немає в розкладі: «Вокзал» ≈ 08:41, кінцева «Лікарня» ≈ 08:46
              extra: [
                {
                  id: 'abc123def456',
                  routeId: '2',
                  direction: 'there',
                  variantId: null,
                  lastStopId: 'st_a',
                  lastStopAt: '2026-09-16T05:36:00.000Z',
                  lastSeenAt: '2026-09-16T05:36:00.000Z',
                  freshness: 'live',
                  riders: 1,
                  toStopId: 'st_c',
                  ahead: [
                    { stopId: 'st_b', at: '2026-09-16T05:41:00.000Z' },
                    { stopId: 'st_c', at: '2026-09-16T05:46:00.000Z' },
                  ],
                  source: 'rider',
                },
              ],
              ridesOpen: false,
            }),
          })
      );
      await page.goto('/transport/stop/st_b?d=16.09.26');
      const gps = page.getByRole('link', { name: /Маршрут 2, за розкладом 08:34, очікується 08:39/ });
      await expect(gps).toContainText('запізнюється на 5 хв · за GPS пасажира щойно');
      const extra = page.getByRole('link', { name: /Маршрут 2, поза графіком, очікується приблизно о 08:41, Лікарня/ });
      await expect(extra).toContainText('≈ 08:41');
      await expect(extra).toContainText('поза графіком · за GPS пасажира щойно');
      await expect(page.getByText('Час із позначкою «за GPS» уточнює пасажир із «Маячком» у цьому автобусі.')).toBeVisible();
      // на кінцевій лінії рейс поза графіком не «відправляється»
      await page.goto('/transport/stop/st_c?d=16.09.26');
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Лікарня');
      await expect(page.getByText(/поза графіком/)).toHaveCount(0);
    });
  });
});

test.describe('transport: без бекенду (Docs/transport-pwa-2026-10.md, фаза 2)', () => {
  test.beforeEach(async ({ page }) => {
    await dismissCookieNotice(page);
    await mockBackendApi(page);
  });

  test('бекенд мовчить: табло відкривається зі збереженої копії і каже, що сервер не відповідає', async ({ page }) => {
    await page.goto('/transport/stop/st_a?d=16.09.26&h=07%3A00');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    await expect(page.locator('.lt-status-bar')).toHaveCount(0);

    // Копія вже в localStorage. Тепер API падає — як після збою бекенду при живому фронтенді.
    await page.route((url) => /\/transport\/dataset$/.test(url.pathname), (route) => route.abort('failed'));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Базар');
    const bar = page.locator('.lt-status-bar');
    await expect(bar).toContainText('Сервер не відповідає — показуємо збережений розклад');
    await expect(bar.getByRole('button', { name: 'Оновити' })).toBeVisible();
    await expect(page.locator('.lt-error')).toHaveCount(0);
  });
});
