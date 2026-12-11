/**
 * Стаття зупинки Малина (src/content/stops/st_XXXX.ts) як текст: статичний пререндер (prerender-transport-stops.mjs)
 * не виконує TypeScript, тому читає поля з вихідного файлу. Чиста функція — тест звіряє її з тим, що бачить сайт.
 *
 * Рядок читаємо до тієї самої лапки, якою він відкритий: лапка іншого виду всередині — частина тексту
 * (`'з-д "Прожектор"'` — це вся назва, а не «з-д »).
 */

const ESCAPES = { n: '\n', t: '\t', r: '\r' };

/** Значення рядкового поля `field: '…'` / `"…"` / `` `…` ``; немає такого поля — null */
export function readStringField(text, field) {
  const re = new RegExp(`\\b${field}:\\s*(?:'((?:[^'\\\\]|\\\\[\\s\\S])*)'|"((?:[^"\\\\]|\\\\[\\s\\S])*)"|\`((?:[^\`\\\\]|\\\\[\\s\\S])*)\`)`);
  const m = text.match(re);
  if (!m) return null;
  const raw = m[1] ?? m[2] ?? m[3] ?? '';
  return raw.replace(/\\([\s\S])/g, (_, ch) => ESCAPES[ch] ?? ch);
}

const oneLine = (s) => (s == null ? undefined : s.replace(/\s+/g, ' ').trim());

/**
 * Поля статті, потрібні статичній сторінці: `{ name, place, lead, routeIds, coords }`; стаття без `place` і `lead`
 * сторінці нічого не дає — null.
 */
export function parseStopArticleSource(text, id) {
  const routesM = text.match(/routeIds:\s*\[([^\]]*)\]/);
  const coordsM = text.match(/coords:\s*\[([^\]]+)\]/);
  const routeIds = routesM
    ? routesM[1]
        .split(',')
        .map((s) => s.replace(/['"\s]/g, ''))
        .filter(Boolean)
    : [];
  let coords = null;
  if (coordsM) {
    const parts = coordsM[1].split(',').map((s) => Number(s.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) coords = [parts[0], parts[1]];
  }
  const name = readStringField(text, 'name') || id;
  const place = oneLine(readStringField(text, 'place')) || undefined;
  const lead = oneLine(readStringField(text, 'lead')) || undefined;
  if (!place && !lead) return null;
  return { name, place, lead, routeIds, coords };
}
