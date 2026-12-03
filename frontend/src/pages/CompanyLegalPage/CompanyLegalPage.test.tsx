import { describe, expect, test, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CompanyLegalPage } from './CompanyLegalPage';
import { OPEN_DATA_LICENSE, OWN_NET_CASE_URL } from '@/pages/LocalTransportPage/openData';

function renderOn(hostname: string) {
  vi.spyOn(window, 'location', 'get').mockReturnValue({
    ...window.location,
    hostname,
    protocol: 'https:',
    port: '',
    search: '',
    pathname: '/about',
    hash: '',
  } as Location);
  return render(
    <MemoryRouter initialEntries={['/about']}>
      <CompanyLegalPage />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('/about на різних доменах', () => {
  test('на malin.kiev.ua заголовок і текст називають цей домен', () => {
    renderOn('malin.kiev.ua');
    expect(document.title).toBe('Про нас | malin.kiev.ua');
    expect(screen.getAllByText('malin.kiev.ua').length).toBeGreaterThan(0);
  });

  test('на korosten.kiev.ua сторінка працює і показує свій домен', () => {
    renderOn('korosten.kiev.ua');
    expect(document.title).toBe('Про нас | korosten.kiev.ua');
    // реквізити компанії лишаються тими самими на будь-якому домені
    expect(screen.getByText('46288273')).toBeTruthy();
    expect(screen.getAllByText('korosten.kiev.ua').length).toBeGreaterThan(0);
    // юридичні формулювання перелічують усі домени сервісу
    expect(screen.getAllByText('malin.kiev.ua і korosten.kiev.ua').length).toBeGreaterThan(0);
  });

  test('канонікал завжди веде на головний домен', () => {
    renderOn('korosten.kiev.ua');
    const canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    expect(canonical?.href).toBe('https://malin.kiev.ua/about');
  });

  test('посилання на дошку — відносне, тож працює на будь-якому домені', () => {
    const { container } = renderOn('korosten.kiev.ua');
    // блок умов акції згорнутий (aria-hidden), тому шукаємо у DOM, а не через роль
    const link = Array.from(container.querySelectorAll('a')).find((a) =>
      a.textContent?.includes('/mizhgorodski'),
    );
    expect(link?.getAttribute('href')).toBe('/mizhgorodski');
    expect(link?.textContent).toBe('korosten.kiev.ua/mizhgorodski');
    // жодних абсолютних посилань на чужий домен зі сторінки
    const crossDomain = Array.from(container.querySelectorAll('a')).filter((a) =>
      (a.getAttribute('href') || '').startsWith('https://malin.kiev.ua'),
    );
    expect(crossDomain).toHaveLength(0);
  });

  test('політика: свої дані можна забрати файлом і видалити самому — на /user і в боті, пошта лишається запасним шляхом', () => {
    const { container } = renderOn('malin.kiev.ua');
    const rights = container.querySelector('#privacy-rights')?.parentElement;
    expect(rights?.textContent).toContain('«Завантажити мої дані»');
    expect(rights?.textContent).toContain('/mydata');
    expect(rights?.textContent).toContain('/deleteme');
    const profileLinks = Array.from(rights?.querySelectorAll('a') ?? []).filter((a) => a.getAttribute('href') === '/user');
    expect(profileLinks.length).toBeGreaterThan(0);
    expect(rights?.textContent).toContain('якщо входу через Telegram у вас нема');
    const retention = container.querySelector('#privacy-retention')?.parentElement;
    expect(retention?.textContent).toContain('стираються одразу');
    expect(retention?.textContent).toContain('до 30 днів');
  });

  test('політика каже те, що сайт робить: піксель Meta, номер із сайту і хеш номера разом із бронюванням', () => {
    // Сайт шле події в Meta (analytics/metaPixel.ts, backend people/meta-capi.ts) і привʼязує номер до браузера
    // (people/site-phone.ts). Поки це так, ці абзаци мають бути на сторінці — файл уже раз замінили старою версією.
    const { container } = renderOn('malin.kiev.ua');
    const text = (id: string) => container.querySelector(`#${id}`)?.textContent ?? '';
    expect(text('privacy-ads')).toContain('піксель Meta');
    expect(text('privacy-ads')).toContain('SHA-256');
    expect(text('privacy-ads-booking')).toContain('бронюєте маршрутку');
    expect(text('privacy-ads-booking')).toContain('хешем (SHA-256) вашого номера');
    expect(text('privacy-ads-venue')).toContain('меню закладу-партнера');
    expect(text('privacy-visitor-phone')).toContain('коли ви самі лишаєте номер телефону');
    expect(text('privacy-promo-optout')).toContain('/deleteme');
    // і жодного твердження, що анонімний ідентифікатор ніколи не повʼязаний з номером
    expect(container.textContent).not.toContain('Він не повʼязаний з вашим імʼям, телефоном чи акаунтом');
  });

  test('абзац «працює без мережі»: дані — відносно, кейс і ліцензія — на own-net.com', () => {
    const { container } = renderOn('korosten.kiev.ua');
    const paragraph = screen.getByText(/працює без мережі/).closest('p');
    expect(paragraph?.textContent).toContain('табло зупинок, розклади маршрутів, схема і планер');
    expect(paragraph?.textContent).toContain('потребують з\'єднання');
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.find((a) => a.textContent === 'GTFS і JSON')?.getAttribute('href')).toBe('/transport/scheme#open-data');
    expect(links.find((a) => a.textContent === OPEN_DATA_LICENSE.name)?.getAttribute('href')).toBe(
      OPEN_DATA_LICENSE.url,
    );
    expect(links.find((a) => a.textContent?.includes('кейсі на own-net.com'))?.getAttribute('href')).toBe(
      OWN_NET_CASE_URL,
    );
  });

  test('рядок «що саме у вас відкрито»: збірка, воркер, дані, адреси для звірки — відносні', () => {
    const { container } = renderOn('malin.kiev.ua');
    const stamp = screen.getByTestId('build-stamp');
    expect(stamp.id).toBe('build');
    expect(stamp.textContent).toContain('збірка');
    expect(stamp.textContent).toContain('service worker');
    expect(stamp.textContent).toContain('BUILD_ID');
    expect(container.querySelector('#build a[href="/transport-sw.js"]')).not.toBeNull();
    expect(container.querySelector('#build a[href="/transport/revisions"]')).not.toBeNull();
    expect(stamp.innerHTML).not.toMatch(/https?:\/\//);
  });
});
