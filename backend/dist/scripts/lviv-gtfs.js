"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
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
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const local_transport_1 = require("../local-transport");
const lviv_gtfs_1 = require("../lviv-gtfs");
const zip_1 = require("../zip");
const ROOT = node_path_1.default.resolve(__dirname, '../../../data/lviv-transport');
const arg = (flag) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] ?? null : null;
};
async function loadZip() {
    const file = arg('--file');
    if (file)
        return { zip: node_fs_1.default.readFileSync(node_path_1.default.resolve(file)), from: node_path_1.default.basename(file) };
    const url = process.env.LVIV_GTFS_URL || lviv_gtfs_1.LVIV_GTFS_URL;
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!res.ok)
        throw new Error(`GET ${url}: HTTP ${res.status}`);
    return { zip: Buffer.from(await res.arrayBuffer()), from: url };
}
async function main() {
    const { zip, from } = await loadZip();
    const result = (0, lviv_gtfs_1.buildLvivDataset)((0, lviv_gtfs_1.gtfsFilesFromZip)((0, zip_1.readZip)(zip)), { sourceUrl: process.env.LVIV_GTFS_URL || lviv_gtfs_1.LVIV_GTFS_URL });
    const { errors } = (0, local_transport_1.validateTransportDataset)(JSON.parse(JSON.stringify(result.dataset)));
    if (errors.length)
        throw new Error(`датасет не проходить валідацію PUT:\n${errors.slice(0, 20).join('\n')}`);
    node_fs_1.default.mkdirSync(ROOT, { recursive: true });
    node_fs_1.default.writeFileSync(node_path_1.default.join(ROOT, 'REPORT.md'), `${result.report}\n`);
    const s = result.stats;
    console.log(`${from}: зупинок ${s.stops}, маршрутів ${s.routes}, рейсів ${s.trips}, перегонів ${s.segments}; відбиток ${result.fingerprint.slice(0, 12)}`);
    console.log(`розмір датасету: ${(JSON.stringify(result.dataset).length / 1024 / 1024).toFixed(2)} МБ`);
    const out = arg('--json');
    if (out) {
        node_fs_1.default.writeFileSync(node_path_1.default.resolve(out), JSON.stringify(result.dataset));
        console.log(`датасет: ${out}`);
    }
    console.log('data/lviv-transport/REPORT.md записано');
}
main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
