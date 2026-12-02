"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LVIV_MAX_TIMEPOINTS = exports.LVIV_MODE_UK = exports.LVIV_MIN_ROUTES = exports.LVIV_DEFAULT_SEC = exports.LVIV_STOP_BASE = exports.LVIV_CENTER = exports.LVIV_GTFS_URL = exports.LVIV_CITY = void 0;
exports.gtfsSeconds = gtfsSeconds;
exports.cleanLvivName = cleanLvivName;
exports.lvivRouteId = lvivRouteId;
exports.lvivMode = lvivMode;
exports.lvivStopId = lvivStopId;
exports.timesByAnchors = timesByAnchors;
exports.lvivTimepoints = lvivTimepoints;
exports.buildLvivDataset = buildLvivDataset;
exports.renderLvivReport = renderLvivReport;
exports.gtfsFilesFromZip = gtfsFilesFromZip;
/**
 * Міський транспорт Львова з GTFS Static власника (Docs/lviv-transport-2026-12.md): архів
 * https://track.ua-gis.com/gtfs/lviv/static.zip (видавець фіду — «Львівавтодор») → датасет у форматі
 * PUT /transport/dataset?city=Lviv і звіт «що наближено». Чиста функція: файли архіву → датасет; мережі й бази не
 * торкається (це робить lviv-gtfs-sync.ts).
 *
 * Модель сайту простіша за GTFS, тому:
 * - напрямок маршруту = найчастіший ланцюжок зупинок GTFS-напрямку (direction_id 0 → «туди», 1 → «назад»);
 *   рейс, що проходить частину цього ланцюжка, — скорочений (startStopId / endStopId); інший ланцюжок — варіант шляху;
 * - час між зупинками — медіана всіх рейсів маршруту на перегоні; рейс, у якого кінцева за GTFS відрізняється від суми
 *   медіан на хвилину й більше, отримує опорний час на кінцевій (timepoints) — проміжні зупинки ділять його за медіанами;
 * - календар сайту знає лише «будні» й «вихідні»: будні = сервіс, що їздить хоча б 3 дні з пн–пт; вихідні = субота
 *   (у маршруту без суботніх рейсів — неділя). Рейси лише неділі (коли є субота) у датасет не йдуть — у звіті.
 *
 * Id зупинок: `st_` + (5 000 000 + stop_id GTFS) — не перетинаються з іншими містами (Малин st_0…, Коростень st_10NN,
 * Житомир st_2NNNN / st_3NNNNN), хоча ключі в базі й так складені з містом. Id маршруту — номер латиницею
 * («А01» → «a01», «Тр22» → «tr22»); номер для показу — як у GTFS.
 */
const node_crypto_1 = require("node:crypto");
const zhytomyr_easyway_1 = require("./zhytomyr-easyway");
exports.LVIV_CITY = 'Lviv';
exports.LVIV_GTFS_URL = 'https://track.ua-gis.com/gtfs/lviv/static.zip';
exports.LVIV_CENTER = [49.8419, 24.0315];
exports.LVIV_STOP_BASE = 5000000;
/** Секунд на перегін, коли рейсів на ньому нема (не мало б траплятися) */
exports.LVIV_DEFAULT_SEC = 120;
/** Менше маршрутів — архів зіпсований або порожній, у базу не пишемо */
exports.LVIV_MIN_ROUTES = 10;
// ---------- CSV ----------
/** Рядки CSV як масиви з індексом колонок; рядок без лапок — простий split (stop_times має сотні тисяч рядків) */
function readCsv(text) {
    if (!text)
        return { col: () => -1, rows: [] };
    const lines = text.replace(/^﻿/, '').split(/\r?\n/);
    const head = (0, zhytomyr_easyway_1.parseCsvLine)(lines[0] ?? '').map((h) => h.trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim())
            continue;
        rows.push(line.includes('"') ? (0, zhytomyr_easyway_1.parseCsvLine)(line) : line.split(','));
    }
    return { col: (name) => head.indexOf(name), rows };
}
const cell = (row, i) => (i >= 0 ? (row[i] ?? '').trim() : '');
/** «07:02:00» → секунди від півночі; «25:10:00» теж (після півночі) */
function gtfsSeconds(t) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t.trim());
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null;
}
const clock = (sec) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
// ---------- назви й id ----------
/** «Галицьке перехрестя (593)», «Погулянка (197-01)» → без коду: код зупинки в дужках у кінці — службовий */
function cleanLvivName(name) {
    return name.replace(/\s*\(\d+(?:-\d+)?\)\s*$/, '').replace(/\s+/g, ' ').trim();
}
const TRANSLIT = {
    а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'yi', й: 'y', к: 'k',
    л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
    щ: 'shch', ю: 'yu', я: 'ya',
};
/** Номер маршруту → id [a-z0-9]: «А01» → «a01», «Т01» → «t01», «Тр22» → «tr22», «А08а» → «a08a» */
function lvivRouteId(shortName) {
    return [...shortName.toLowerCase()].map((ch) => (/[a-z0-9]/.test(ch) ? ch : TRANSLIT[ch] ?? '')).join('');
}
/** Вид транспорту: трамвай за route_type 0; тролейбус — номер «Тр…» (у фіді він route_type 3) або route_type 11 */
function lvivMode(routeType, shortName) {
    if (routeType === '0' || routeType === '900')
        return 'tram';
    if (routeType === '11' || /^тр/i.test(shortName.trim()))
        return 'trolleybus';
    return 'bus';
}
exports.LVIV_MODE_UK = { tram: 'Трамвай', trolleybus: 'Тролейбус', bus: 'Автобус' };
/** Кольори ліній: трамваї червоні, тролейбуси сині, автобуси — по колу з палітри (у фіді всі автобуси одного кольору) */
const MODE_COLORS = {
    tram: ['#c62828', '#d84315', '#ad1457', '#b71c1c'],
    trolleybus: ['#1565c0', '#0277bd', '#283593', '#00838f'],
    bus: ['#2e7d32', '#6a1b9a', '#ef6c00', '#00695c', '#5d4037', '#558b2f', '#4527a0', '#9e7700', '#37474f', '#827717', '#00796b', '#7b1fa2'],
};
function lvivStopId(gtfsId) {
    return /^\d+$/.test(gtfsId) ? `st_${exports.LVIV_STOP_BASE + Number(gtfsId)}` : `st_lv_${gtfsId.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
}
// ---------- календар ----------
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_UK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'];
function readCalendar(files) {
    const cal = readCsv(files['calendar.txt']);
    const id = cal.col('service_id');
    const out = new Map();
    for (const row of cal.rows) {
        const on = DAYS.map((d) => cell(row, cal.col(d)) === '1');
        out.set(cell(row, id), {
            weekday: on.slice(0, 5).filter(Boolean).length >= 3,
            sat: on[5],
            sun: on[6],
            label: DAY_UK.filter((_, i) => on[i]).join(' ') || '—',
        });
    }
    return out;
}
/** Як сайт прочитає сервіс GTFS (для звіту) */
function serviceLabel(s) {
    if (s.weekday && s.sat && s.sun)
        return 'щодня';
    if (s.weekday && s.sat)
        return 'щодня (у неділю теж — наближення)';
    if (s.weekday && s.sun)
        return 'будні; неділя — лише в маршруту без суботніх рейсів';
    if (s.weekday)
        return 'будні';
    if (s.sat)
        return 'вихідні';
    if (s.sun)
        return 'вихідні лише в маршруту без суботніх рейсів, інакше не йде';
    return 'не йде';
}
const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)];
};
/** Найбільше опорних часів на рейс (валідатор дозволяє 40; більше — лише вага датасету) */
exports.LVIV_MAX_TIMEPOINTS = 8;
/**
 * Хвилини на зупинках рейсу так, як їх порахує сайт (computeTripTiming): між опорами — пропорційно сумам сегментів,
 * після останньої опори — сегменти як є. anchors[0] — відправлення (k = 0).
 */
function timesByAnchors(cum, anchors) {
    const last = anchors[anchors.length - 1];
    let j = 0;
    return cum.map((c, k) => {
        while (j < anchors.length - 1 && k > anchors[j + 1].k)
            j++;
        if (k >= last.k)
            return last.mins + (c - cum[last.k]) / 60;
        const a = anchors[j];
        const b = anchors[j + 1];
        const span = cum[b.k] - cum[a.k];
        const t = span > 0 ? (c - cum[a.k]) / span : (k - a.k) / (b.k - a.k);
        return a.mins + t * (b.mins - a.mins);
    });
}
/**
 * Опорні часи рейсу: кінцева, коли сума медіан розходиться з GTFS на хвилину й більше, далі — найгірша проміжна
 * зупинка, поки розходження ≥ 2 хв (до LVIV_MAX_TIMEPOINTS). Час опор строго зростає — так вимагає валідатор.
 * `actual` — хвилини GTFS на кожній зупинці (відправлення — actual[0]).
 */
function lvivTimepoints(cum, actual) {
    const anchors = [{ k: 0, mins: actual[0] }];
    const end = actual.length - 1;
    const fits = (k, mins) => {
        const before = [...anchors].reverse().find((a) => a.k < k);
        const after = anchors.find((a) => a.k > k);
        return !!before && mins > before.mins && cum[k] > cum[before.k] && (!after || (mins < after.mins && cum[after.k] > cum[k]));
    };
    const insert = (a) => {
        anchors.push(a);
        anchors.sort((x, y) => x.k - y.k);
    };
    if (end > 0 && Math.round(timesByAnchors(cum, anchors)[end]) !== actual[end] && fits(end, actual[end]))
        insert({ k: end, mins: actual[end] });
    const tried = new Set();
    while (anchors.length - 1 < exports.LVIV_MAX_TIMEPOINTS) {
        const pred = timesByAnchors(cum, anchors);
        let worst = -1;
        let worstDev = 2;
        for (let k = 1; k < end; k++) {
            if (tried.has(k) || anchors.some((a) => a.k === k))
                continue;
            const dev = Math.abs(pred[k] - actual[k]);
            if (dev >= worstDev) {
                worst = k;
                worstDev = dev;
            }
        }
        if (worst < 0)
            break;
        tried.add(worst);
        if (fits(worst, actual[worst]))
            insert({ k: worst, mins: actual[worst] });
    }
    return anchors;
}
/** Позиція, з якої `part` іде поспіль у `chain`; -1 — не йде */
function contiguousAt(part, chain) {
    outer: for (let i = 0; i + part.length <= chain.length; i++) {
        for (let k = 0; k < part.length; k++)
            if (chain[i + k] !== part[k])
                continue outer;
        return i;
    }
    return -1;
}
function buildLvivDataset(files, opts = {}) {
    const sourceUrl = opts.sourceUrl ?? exports.LVIV_GTFS_URL;
    // feed_info
    const fi = readCsv(files['feed_info.txt']);
    const fr = fi.rows[0] ?? [];
    const feed = {
        publisher: cell(fr, fi.col('feed_publisher_name')),
        version: cell(fr, fi.col('feed_version')),
        startDate: cell(fr, fi.col('feed_start_date')),
        endDate: cell(fr, fi.col('feed_end_date')),
    };
    // агенції й маршрути
    const ag = readCsv(files['agency.txt']);
    const agencyUrl = new Map(ag.rows.map((r) => [cell(r, ag.col('agency_id')), cell(r, ag.col('agency_url'))]));
    const rt = readCsv(files['routes.txt']);
    const gtfsRoutes = rt.rows.map((r) => ({
        gtfsId: cell(r, rt.col('route_id')),
        agencyId: cell(r, rt.col('agency_id')),
        shortName: cell(r, rt.col('route_short_name')),
        longName: cell(r, rt.col('route_long_name')),
        type: cell(r, rt.col('route_type')),
    }));
    // зупинки
    const st = readCsv(files['stops.txt']);
    const gtfsStops = new Map();
    for (const r of st.rows) {
        const lat = Number(cell(r, st.col('stop_lat')));
        const lng = Number(cell(r, st.col('stop_lon')));
        const locType = cell(r, st.col('location_type'));
        if (locType && locType !== '0')
            continue;
        if (!Number.isFinite(lat) || !Number.isFinite(lng))
            continue;
        gtfsStops.set(cell(r, st.col('stop_id')), { name: cleanLvivName(cell(r, st.col('stop_name'))), lat, lng });
    }
    // рейси
    const services = readCalendar(files);
    const tr = readCsv(files['trips.txt']);
    const trips = new Map();
    for (const r of tr.rows) {
        const id = cell(r, tr.col('trip_id'));
        trips.set(id, {
            id,
            routeId: cell(r, tr.col('route_id')),
            serviceId: cell(r, tr.col('service_id')),
            direction: cell(r, tr.col('direction_id')) === '1' ? '1' : '0',
            headsign: cleanLvivName(cell(r, tr.col('trip_headsign'))),
            times: [],
        });
    }
    {
        const sti = readCsv(files['stop_times.txt']);
        const [cTrip, cArr, cDep, cStop, cSeq] = ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'].map(sti.col);
        const seqs = new Map();
        for (const r of sti.rows) {
            const trip = trips.get(cell(r, cTrip));
            if (!trip)
                continue;
            const stopId = cell(r, cStop);
            if (!gtfsStops.has(stopId))
                continue;
            const arr = gtfsSeconds(cell(r, cArr)) ?? gtfsSeconds(cell(r, cDep));
            const dep = gtfsSeconds(cell(r, cDep)) ?? arr;
            if (arr == null || dep == null)
                continue;
            trip.times.push({ stopId, arr, dep });
            const s = seqs.get(trip.id) ?? [];
            s.push(Number(cell(r, cSeq)));
            seqs.set(trip.id, s);
        }
        for (const trip of trips.values()) {
            const s = seqs.get(trip.id);
            if (!s)
                continue;
            const order = trip.times.map((t, i) => ({ t, k: s[i] })).sort((a, b) => a.k - b.k);
            // зупинка двічі в рейсі (кільце) — модель сайту такого не знає: рейс закінчується перед повтором
            const seen = new Set();
            const out = [];
            for (const { t } of order) {
                if (seen.has(t.stopId))
                    break;
                seen.add(t.stopId);
                out.push(t);
            }
            trip.times = out;
        }
    }
    const dropped = { otherWeekendDay: 0, noService: 0, tooShort: 0 };
    const stops = new Map();
    const routes = [];
    const routeStops = [];
    const outTrips = [];
    const segments = [];
    const routeColors = {};
    const routeReports = [];
    const usedIds = new Set();
    const colorIndex = { tram: 0, trolleybus: 0, bus: 0 };
    const serviceTrips = new Map();
    let shortTurnTrips = 0;
    let timepointTrips = 0;
    let maxDev = 0;
    let devCount = 0;
    let devBig = 0;
    const useStop = (gtfsId) => {
        const id = lvivStopId(gtfsId);
        if (!stops.has(id)) {
            const s = gtfsStops.get(gtfsId);
            stops.set(id, { id, name: s.name, lat: s.lat, lng: s.lng });
        }
        return id;
    };
    const sortedRoutes = [...gtfsRoutes].sort((a, b) => a.shortName.localeCompare(b.shortName, 'uk', { numeric: true }) || a.gtfsId.localeCompare(b.gtfsId));
    for (const gr of sortedRoutes) {
        const mine = [...trips.values()].filter((t) => t.routeId === gr.gtfsId);
        for (const t of mine)
            serviceTrips.set(t.serviceId, (serviceTrips.get(t.serviceId) ?? 0) + 1);
        const withService = mine.filter((t) => {
            if (t.times.length < 2) {
                dropped.tooShort++;
                return false;
            }
            if (!services.has(t.serviceId)) {
                dropped.noService++;
                return false;
            }
            return true;
        });
        if (!withService.length)
            continue;
        // вихідний день маршруту: субота, коли в нього є суботні рейси, інакше неділя
        const weekendDay = withService.some((t) => services.get(t.serviceId).sat) ? 'sat' : 'sun';
        const kept = [];
        for (const t of withService) {
            const s = services.get(t.serviceId);
            const weekend = weekendDay === 'sat' ? s.sat : s.sun;
            if (s.weekday && weekend)
                kept.push({ ...t, serviceOut: 'everyday' });
            else if (s.weekday)
                kept.push({ ...t, serviceOut: 'weekdays' });
            else if (weekend)
                kept.push({ ...t, serviceOut: 'weekends' });
            else
                dropped.otherWeekendDay++;
        }
        if (!kept.length)
            continue;
        let routeId = lvivRouteId(gr.shortName) || `r${gr.gtfsId}`;
        if (usedIds.has(routeId))
            routeId = `${routeId}-${gr.gtfsId}`;
        usedIds.add(routeId);
        const mode = lvivMode(gr.type, gr.shortName);
        routeColors[routeId] = MODE_COLORS[mode][colorIndex[mode]++ % MODE_COLORS[mode].length];
        // ланцюжки: основний — найчастіший у напрямку (за рівності довший)
        const mainChain = { '0': [], '1': [] };
        const variants = [];
        const variantOf = new Map(); // ключ ланцюжка → id варіанта
        for (const dir of ['0', '1']) {
            const counts = new Map();
            for (const t of kept.filter((x) => x.direction === dir)) {
                const chain = t.times.map((x) => x.stopId);
                const key = chain.join('>');
                const c = counts.get(key) ?? { chain, n: 0 };
                c.n++;
                counts.set(key, c);
            }
            const ranked = [...counts.values()].sort((a, b) => b.n - a.n || b.chain.length - a.chain.length || a.chain.join().localeCompare(b.chain.join()));
            if (!ranked.length)
                continue;
            mainChain[dir] = ranked[0].chain;
            for (const c of ranked.slice(1)) {
                if (contiguousAt(c.chain, mainChain[dir]) >= 0)
                    continue;
                const firstOther = c.chain.find((id) => !mainChain[dir].includes(id));
                const name = firstOther ? `через ${gtfsStops.get(firstOther).name}` : 'інший порядок зупинок';
                const id = `${routeId}-v${variants.length + 1}`;
                variants.push({
                    id,
                    directionId: dir === '0' ? '1' : '0',
                    name: name.length > 80 ? name.slice(0, 80).trim() : name,
                    stops: c.chain.map((g) => ({ stopId: useStop(g) })),
                });
                variantOf.set(`${dir}|${c.chain.join('>')}`, id);
            }
        }
        // зупинки маршруту: GTFS-напрямок 0 → «туди» (orderThere), 1 → «назад» (orderBack)
        const rsByStop = new Map();
        for (const dir of ['0', '1']) {
            mainChain[dir].forEach((g, i) => {
                const stopId = useStop(g);
                const rs = rsByStop.get(stopId) ?? { routeId, stopId, orderThere: -1, orderBack: -1, mapOnly: false };
                if (dir === '0')
                    rs.orderThere = i + 1;
                else
                    rs.orderBack = i + 1;
                rsByStop.set(stopId, rs);
            });
        }
        routeStops.push(...[...rsByStop.values()].sort((a, b) => a.stopId.localeCompare(b.stopId)));
        // перегони: медіана всіх рейсів маршруту
        const hopTimes = new Map();
        for (const t of kept) {
            for (let i = 0; i + 1 < t.times.length; i++) {
                const key = `${t.times[i].stopId}>${t.times[i + 1].stopId}`;
                const list = hopTimes.get(key) ?? [];
                list.push(Math.max(0, t.times[i + 1].arr - t.times[i].dep));
                hopTimes.set(key, list);
            }
        }
        const hopSec = new Map();
        for (const [key, list] of [...hopTimes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
            const sec = Math.round(median(list));
            hopSec.set(key, sec);
            const [from, to] = key.split('>');
            segments.push({ routeId, fromStopId: lvivStopId(from), toStopId: lvivStopId(to), seconds: sec });
        }
        // рейси
        let wd = 0;
        let we = 0;
        let shortTurns = 0;
        for (const t of [...kept].sort((a, b) => a.times[0].dep - b.times[0].dep || a.id.localeCompare(b.id))) {
            const chain = t.times.map((x) => x.stopId);
            const variantId = variantOf.get(`${t.direction}|${chain.join('>')}`) ?? null;
            const base = variantId ? chain : mainChain[t.direction];
            const at = variantId ? 0 : contiguousAt(chain, base);
            const startStopId = !variantId && at > 0 ? lvivStopId(chain[0]) : null;
            const endStopId = !variantId && at + chain.length < base.length ? lvivStopId(chain[chain.length - 1]) : null;
            if (startStopId || endStopId) {
                shortTurns++;
                shortTurnTrips++;
            }
            // час за медіанами проти часу GTFS → опорні часи (timepoints), як їх читає сайт (trip-timing.ts)
            const dep = t.times[0].dep;
            const cum = [0];
            for (let i = 0; i + 1 < chain.length; i++)
                cum.push(cum[i] + (hopSec.get(`${chain[i]}>${chain[i + 1]}`) ?? exports.LVIV_DEFAULT_SEC));
            const actual = t.times.map((x) => Math.floor(x.arr / 60));
            const anchors = lvivTimepoints(cum, actual);
            const predicted = timesByAnchors(cum, anchors);
            for (let i = 1; i + 1 < chain.length; i++) {
                const dev = Math.abs(predicted[i] - t.times[i].arr / 60);
                devCount++;
                if (dev >= 2)
                    devBig++;
                if (dev > maxDev)
                    maxDev = dev;
            }
            if (anchors.length > 1)
                timepointTrips++;
            if (t.serviceOut === 'weekends')
                we++;
            else if (t.serviceOut === 'weekdays')
                wd++;
            else {
                wd++;
                we++;
            }
            outTrips.push({
                id: t.id,
                routeId,
                serviceId: t.serviceOut,
                headsign: t.headsign || gtfsStops.get(chain[chain.length - 1]).name,
                directionId: t.direction === '0' ? '1' : '0',
                departureTime: clock(dep),
                blockId: null,
                wheelchairAccessible: '',
                bikesAllowed: '',
                startStopId,
                endStopId,
                arrivalTime: null,
                variantId,
                timepoints: anchors.length > 1 ? anchors.slice(1).map((a) => ({ stopId: lvivStopId(chain[a.k]), time: clock(a.mins * 60) })) : null,
            });
        }
        const there = mainChain['0'].length ? mainChain['0'] : mainChain['1'];
        routes.push({
            id: routeId,
            shortName: gr.shortName,
            fromName: gtfsStops.get(there[0]).name,
            toName: gtfsStops.get(there[there.length - 1]).name,
            scheme: 'city',
            note: `${exports.LVIV_MODE_UK[mode]} ${gr.shortName}: ${gr.longName}.`,
            sourceUrl: agencyUrl.get(gr.agencyId) ?? '',
            unreliable: false,
            variants,
        });
        routeReports.push({
            id: routeId,
            shortName: gr.shortName,
            mode,
            longName: gr.longName,
            weekdayTrips: wd,
            weekendTrips: we,
            weekendDay,
            variants: variants.length,
            shortTurns,
        });
    }
    const usedGtfs = new Set([...trips.values()].flatMap((t) => t.times.map((x) => x.stopId)));
    const calendarExceptions = readCsv(files['calendar_dates.txt']).rows.length;
    const byId = (a, b) => a.id.localeCompare(b.id);
    const meta = {
        defaultSec: exports.LVIV_DEFAULT_SEC,
        center: exports.LVIV_CENTER,
        routeColors,
        source: `GTFS «${feed.publisher || 'Львівавтодор'}» (track.ua-gis.com)`,
    };
    const dataset = {
        stops: [...stops.values()].sort(byId),
        routes: routes.sort(byId),
        routeStops,
        trips: outTrips.sort(byId),
        segments,
        meta,
    };
    const fingerprint = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(dataset)).digest('hex');
    dataset.meta = { ...meta, gtfs: { url: sourceUrl, fingerprint, ...feed } };
    const stats = {
        stops: dataset.stops.length,
        routes: dataset.routes.length,
        trips: dataset.trips.length,
        segments: dataset.segments.length,
        variants: dataset.routes.reduce((n, r) => n + (r.variants?.length ?? 0), 0),
        shortTurnTrips,
        timepointTrips,
        droppedTrips: dropped,
        maxStopDeviationMin: Math.round(maxDev * 10) / 10,
        stopDeviation2MinShare: devCount ? Math.round((devBig / devCount) * 1000) / 1000 : 0,
        calendarExceptions,
        unusedStops: [...gtfsStops.keys()].filter((id) => !usedGtfs.has(id)).length,
    };
    const serviceList = [...services.entries()]
        .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
        .map(([serviceId, s]) => ({
        serviceId,
        days: s.label,
        trips: serviceTrips.get(serviceId) ?? 0,
        as: serviceLabel(s),
    }));
    const result = { dataset, fingerprint, feed, stats, routes: routeReports, services: serviceList, report: '' };
    result.report = renderLvivReport(result);
    return result;
}
function renderLvivReport(r) {
    const s = r.stats;
    const lines = [
        '# Львів: датасет міського транспорту з GTFS',
        '',
        `Згенеровано \`npm run lviv:gtfs\` (backend) з ${exports.LVIV_GTFS_URL}. Сервер оновлює базу сам (\`lviv-gtfs-sync.ts\`); цей файл —`,
        'знімок для людини: що вийшло і що наближено. Руками не правити.',
        '',
        `Фід: «${r.feed.publisher}», версія ${r.feed.version || '—'}, діє ${r.feed.startDate || '—'} – ${r.feed.endDate || '—'}.`,
        '',
        '## Підсумок',
        '',
        `- зупинок ${s.stops} (у фіді без рейсів — ${s.unusedStops}), маршрутів ${s.routes}, рейсів ${s.trips}, перегонів ${s.segments}`,
        `- варіантів шляху ${s.variants}, скорочених рейсів ${s.shortTurnTrips}`,
        `- рейсів з опорними часами (кінцева або зупинка, де медіани розходяться з GTFS на 2 хв і більше) — ${s.timepointTrips}`,
        `- розходження проміжних зупинок з GTFS: найбільше ${s.maxStopDeviationMin} хв, ≥ 2 хв — ${(s.stopDeviation2MinShare * 100).toFixed(1)} % зупинок`,
        `- не взято рейсів: лише інший вихідний день ${s.droppedTrips.otherWeekendDay}, без календаря ${s.droppedTrips.noService}, коротших за 2 зупинки ${s.droppedTrips.tooShort}`,
        `- винятки календаря (calendar_dates.txt) не враховано: ${s.calendarExceptions}`,
        '',
        '## Календарі',
        '',
        'Сайт знає лише «будні» й «вихідні». Вихідні маршруту — субота (у маршруту без суботніх рейсів — неділя).',
        '',
        '| service_id | дні | рейсів | на сайті |',
        '|---|---|---:|---|',
        ...r.services.map((x) => `| ${x.serviceId} | ${x.days} | ${x.trips} | ${x.as} |`),
        '',
        '## Маршрути',
        '',
        '| id | номер | вид | назва | будні | вихідні | вихідний день | варіанти | скорочені |',
        '|---|---|---|---|---:|---:|---|---:|---:|',
        ...r.routes.map((x) => `| ${x.id} | ${x.shortName} | ${exports.LVIV_MODE_UK[x.mode].toLowerCase()} | ${x.longName.replace(/\|/g, '/')} | ${x.weekdayTrips} | ${x.weekendTrips} | ${x.weekendDay === 'sat' ? 'сб' : 'нд'} | ${x.variants} | ${x.shortTurns} |`),
    ];
    return lines.join('\n');
}
/** Файли архіву GTFS (лише .txt у корені) як текст */
function gtfsFilesFromZip(entries) {
    const out = {};
    for (const e of entries) {
        const name = e.name.split('/').pop() ?? '';
        if (name.endsWith('.txt'))
            out[name] = e.data.toString('utf8');
    }
    return out;
}
