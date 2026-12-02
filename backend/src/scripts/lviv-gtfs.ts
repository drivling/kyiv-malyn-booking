/**
 * Львів: GTFS «Львівавтодору» → датасет сайту (Docs/lviv-transport-2026-12.md). Сервер оновлює базу сам
 * (фонова задача lviv-gtfs, LVIV_GTFS_INTERVAL_MIN); цей скрипт — подивитись, що вийде, без бази:
 *
 * npm run lviv:gtfs                          — завантажити архів (LVIV_GTFS_URL або типова адреса) і записати
 *                                              data/lviv-transport/REPORT.md (перевірка тим самим валідатором, що й PUT)
 * npm run lviv:gtfs -- --file <static.zip>   — те саме з файла (архів лише читається)
 * npm run lviv:gtfs -- --json <out.json>     — ще й записати датасет у файл (для «Імпорт датасету з файлу…» в адмінці)
 *
 * Оновити базу на сервері зараз, не чекаючи таймера: POST /admin/transport/gtfs-sync { city: 'Lviv' } з токеном адміна.
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateTransportDataset } from '../local-transport';
import { LVIV_GTFS_URL, buildLvivDataset, gtfsFilesFromZip } from '../lviv-gtfs';
import { readZip } from '../zip';

const ROOT = path.resolve(__dirname, '../../../data/lviv-transport');
const arg = (flag: string): string | null => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] ?? null : null;
};

async function loadZip(): Promise<{ zip: Buffer; from: string }> {
  const file = arg('--file');
  if (file) return { zip: fs.readFileSync(path.resolve(file)), from: path.basename(file) };
  const url = process.env.LVIV_GTFS_URL || LVIV_GTFS_URL;
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return { zip: Buffer.from(await res.arrayBuffer()), from: url };
}

async function main(): Promise<void> {
  const { zip, from } = await loadZip();
  const result = buildLvivDataset(gtfsFilesFromZip(readZip(zip)), { sourceUrl: process.env.LVIV_GTFS_URL || LVIV_GTFS_URL });
  const { errors } = validateTransportDataset(JSON.parse(JSON.stringify(result.dataset)));
  if (errors.length) throw new Error(`датасет не проходить валідацію PUT:\n${errors.slice(0, 20).join('\n')}`);
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'REPORT.md'), `${result.report}\n`);
  const s = result.stats;
  console.log(`${from}: зупинок ${s.stops}, маршрутів ${s.routes}, рейсів ${s.trips}, перегонів ${s.segments}; відбиток ${result.fingerprint.slice(0, 12)}`);
  console.log(`розмір датасету: ${(JSON.stringify(result.dataset).length / 1024 / 1024).toFixed(2)} МБ`);
  const out = arg('--json');
  if (out) {
    fs.writeFileSync(path.resolve(out), JSON.stringify(result.dataset));
    console.log(`датасет: ${out}`);
  }
  console.log('data/lviv-transport/REPORT.md записано');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
