import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseStopArticleSource, readStringField } from '../../scripts/stop-article-source.mjs';
import { stopArticleDescription, stopPageTitle, stopRoutesFaq } from '../../scripts/stop-page-copy.mjs';
import { listStopArticles } from '@/content/stops';

/**
 * Статична сторінка зупинки читає статтю з тексту .ts-файлу (scripts/stop-article-source.mjs). Назва з лапками
 * всередині — `'з-д "Прожектор"'` — колись обривалась на першій лапці, і сторінка зупинки мала заголовок «з-д ».
 */
const stopsDir = path.resolve(__dirname, '../content/stops');
const sourceOf = (id: string) => fs.readFileSync(path.join(stopsDir, `${id}.ts`), 'utf8');
const oneLine = (s: string | undefined) => s?.replace(/\s+/g, ' ').trim() || undefined;

describe('stop-article-source (static stop pages read the article files as text)', () => {
  it('a name with quotes inside is read whole', () => {
    const text = `export const article: StopArticle = {
  id: 'st_x',
  name: 'з-д "Прожектор"',
  place:
    'біля ПрАТ «Прожектор» на вул. Володимирській, 36',
  routeIds: ['5', '11'],
  coords: [50.77062, 29.25598],
};`;
    const article = parseStopArticleSource(text, 'st_x');
    expect(article).toEqual({
      name: 'з-д "Прожектор"',
      place: 'біля ПрАТ «Прожектор» на вул. Володимирській, 36',
      lead: undefined,
      routeIds: ['5', '11'],
      coords: [50.77062, 29.25598],
    });
    // те, що з назви складає сторінка: заголовок (title, og:title), опис і питання FAQ
    const name = article!.name;
    expect(stopPageTitle(name)).toBe('Зупинка «з-д "Прожектор"» — розклад маршруток Малина | malin.kiev.ua');
    expect(stopRoutesFaq(name, ['5', '11/1'], 'st_x').q).toBe('Які маршрутки зупиняються на «з-д "Прожектор"»?');
    expect(stopArticleDescription({ ...article!, id: 'st_x' })).toContain('Зупинка «з-д "Прожектор"» у Малині — біля ПрАТ');
  });

  it('reads every kind of string literal up to its own closing quote', () => {
    expect(readStringField(`name: "кафе 'Затишок'",`, 'name')).toBe("кафе 'Затишок'");
    expect(readStringField(`name: 'м-н \\'Корона\\'',`, 'name')).toBe("м-н 'Корона'");
    expect(readStringField('lead: `перший рядок\n  "другий" рядок`,', 'lead')).toBe('перший рядок\n  "другий" рядок');
    expect(readStringField(`place:\n    'текст з "лапками" і далі',`, 'place')).toBe('текст з "лапками" і далі');
    expect(readStringField(`id: 'st_x',`, 'name')).toBeNull();
  });

  it('an article with neither place nor lead gives the page nothing', () => {
    expect(parseStopArticleSource(`{ id: 'st_x', name: 'Базар' }`, 'st_x')).toBeNull();
    expect(parseStopArticleSource(`{ id: 'st_x', lead: 'Кінцева.' }`, 'st_x')).toMatchObject({ name: 'st_x', lead: 'Кінцева.' });
  });

  it('every Malyn article reads the same as the site sees it', () => {
    const articles = listStopArticles();
    expect(articles.length).toBeGreaterThan(100);
    for (const article of articles) {
      const read = parseStopArticleSource(sourceOf(article.id), article.id);
      expect(read, article.id).not.toBeNull();
      expect(read!.name, article.id).toBe(article.name);
      expect(read!.place, article.id).toBe(oneLine(article.place));
      expect(read!.lead, article.id).toBe(oneLine(article.lead));
      expect(read!.routeIds, article.id).toEqual(article.routeIds ?? []);
      expect(read!.coords, article.id).toEqual(article.coords ?? null);
    }
  });
});
