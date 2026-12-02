/**
 * «Доведе», фаза 2: контракт наміру, стабільність промпту, виклик Claude (із заглушкою SDK — без мережі).
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { PLACES } from './gazetteer';
import { INTENT_SCHEMA, IntentShapeError, validateIntent } from './intent';
import { RING_STATIONS } from './kyivRingData';
import { PROMPT_VERSION, buildSystemPrompt, buildUserText, weekdayUk } from './prompt';
import { DEFAULT_DOVEDE_MODEL, createUnderstand, dovedeModelName, understandCity, understandFromEnv, type DovedeMessagesClient } from './understand';
import { dovedeDailyCap, isDovedeEnabled, kyivDayStart } from './guard';
import { KOROSTEN_PROMPT_VERSION, buildKorostenSystemPrompt, korostenPlaceIds } from './korosten-prompt';
import { LVIV_PROMPT_VERSION, buildLvivSystemPrompt, lvivPlaceIds, lvivSpokenRoute } from './lviv-prompt';

const NOW = { date: '2026-11-13', mins: 14 * 60 + 20 };

const STOPS = [
  { id: 'st_0071', name: 'Поворот на Коновальця' },
  { id: 'st_0064', name: 'Паперова фабрика Вайдманн' },
  { id: 'st_0101', name: 'Швейна фабрика' },
  { id: 'st_0102', name: 'Швейна фабрика (навпроти)' },
  { id: 'st_0160', name: '№5 т.3' },
];

const GOOD = {
  intent: 'trip',
  from: { id: 'kyiv.sviatoshyn', text: 'Києва (Святошин)' },
  to: { id: 'malyn.vokzal', text: 'вокзал' },
  when: { day: 'today', time: null, kind: 'depart', part: null },
  modes: [],
  routes: [],
  unknown: [],
  confidence: 'high',
};

const ROUTES = [
  { id: '5', no: '5', fromName: 'Лікарня', toName: 'Залізничний вокзал' },
  { id: '11', no: '11/1', fromName: 'Паперова фабрика', toName: 'Залізничний вокзал' },
];

test('validateIntent: чистий намір проходить, null-поля часу зникають', () => {
  const i = validateIntent(GOOD);
  assert.equal(i.from?.id, 'kyiv.sviatoshyn');
  assert.equal(i.to?.id, 'malyn.vokzal');
  assert.deepEqual(i.when, { day: 'today', kind: 'depart' });
  assert.equal(i.confidence, 'high');
});

test('validateIntent: id, якого немає в словнику, стає null, а текст іде в unknown', () => {
  const i = validateIntent({ ...GOOD, from: { id: 'city.Odesa', text: 'Одеси' } });
  assert.equal(i.from, null);
  assert.deepEqual(i.unknown, ['Одеси']);
  assert.equal(i.confidence, 'medium', 'з невідомим місцем «high» не буває');
});

test('validateIntent: сміття в полях замінюється безпечними значеннями', () => {
  const i = validateIntent({
    intent: 'hack',
    from: 'Київ',
    to: { id: 'malyn.vokzal', text: 'x'.repeat(500) },
    when: { day: 'колись', time: '25:99', kind: 'soon', part: 'night' },
    modes: ['marshrutka', 'teleport', 'marshrutka'],
    unknown: [1, 'Ковалівка', 'Ковалівка'],
    confidence: 'sure',
  });
  assert.equal(i.intent, 'trip');
  assert.equal(i.from, null);
  assert.equal(i.to?.text.length, 80);
  assert.deepEqual(i.when, { day: 'today', kind: 'depart' });
  assert.deepEqual(i.modes, ['marshrutka']);
  assert.deepEqual(i.unknown, ['Ковалівка']);
  assert.equal(i.confidence, 'low');
});

test('validateIntent: detail — місце словами лише з id Києва чи Житомира; з іншим місцем і порожнє відкидається', () => {
  const base = { intent: 'trip', when: { day: 'today', time: null, kind: 'depart', part: null }, modes: [], routes: [], avoidRoutes: [], unknown: [], confidence: 'high' };
  const zt = validateIntent({ ...base, from: { id: 'city.Malyn', text: 'Малина', detail: 'центр' }, to: { id: 'city.Zhytomyr', text: 'в Житомир на Польову 12', detail: ' Польова 12 ' } });
  assert.deepEqual(zt.to, { id: 'city.Zhytomyr', text: 'в Житомир на Польову 12', detail: 'Польова 12' });
  assert.deepEqual(zt.from, { id: 'city.Malyn', text: 'Малина' });
  assert.equal(zt.confidence, 'high');
  const kyiv = validateIntent({ ...base, from: null, to: { id: 'city.Kyiv', text: 'до Охматдиту', detail: 'Охматдит' } });
  assert.equal(kyiv.to?.detail, 'Охматдит');
  const metro = validateIntent({ ...base, from: null, to: { id: 'kyiv.akadem', text: 'Академмістечко', detail: 'Охматдит' } });
  assert.equal(metro.to?.detail, undefined);
  for (const detail of [null, '', ' ', 'я', 7]) {
    assert.equal(validateIntent({ ...base, from: null, to: { id: 'city.Kyiv', text: 'Київ', detail } }).to?.detail, undefined);
  }
  assert.equal(validateIntent({ ...base, from: null, to: { id: 'city.Kyiv', text: 'Київ', detail: 'х'.repeat(300) } }).to?.detail?.length, 80);
});

test('міська електричка Києва: станції без метро — у промпті й дозволені як місця; станції біля метро в промпт не йдуть', () => {
  const prompt = buildSystemPrompt();
  const ringOnly = RING_STATIONS.filter((r) => !r.metro);
  assert.equal(ringOnly.length, 13);
  for (const r of ringOnly) assert.ok(prompt.includes(`- ${r.id} — `), r.id);
  for (const r of RING_STATIONS.filter((x) => x.metro)) assert.ok(!prompt.includes(`- ${r.id} — `), r.id);
  assert.ok(prompt.includes('- kyiv.e.darnytsia — вокзал Дарниця'));
  const base = { intent: 'trip', when: { day: 'today', time: null, kind: 'depart', part: null }, modes: ['elektrichka'], routes: [], avoidRoutes: [], unknown: [], confidence: 'high' };
  const i = validateIntent({ ...base, from: { id: 'kyiv.e.kurenivka', text: 'з Куренівки', detail: null }, to: { id: 'kyiv.e.darnytsia', text: 'на вокзал Дарниця', detail: 'вокзал' } });
  assert.deepEqual([i.from, i.to, i.unknown], [{ id: 'kyiv.e.kurenivka', text: 'з Куренівки' }, { id: 'kyiv.e.darnytsia', text: 'на вокзал Дарниця' }, []]);
  const bad = validateIntent({ ...base, from: null, to: { id: 'kyiv.e.troieshchyna', text: 'Троєщина', detail: null } });
  assert.equal(bad.to, null);
});

test('промпт: «Житомирська» без слова «метро» — станція, вулиця Малина — лише з «вулиця» чи номером (як у словнику браузера)', () => {
  const prompt = buildSystemPrompt();
  const metro = prompt.split('\n').find((l) => l.startsWith('- kyiv.zhytomyrska — метро Житомирська'))!;
  assert.ok(metro.endsWith('— і без слова «метро»: див. правило про «Житомирську» вище'), metro);
  assert.ok(!metro.includes('лише зі словом'));
  const street = prompt.split('\n').find((l) => l.startsWith('- street.zhytomyrska — '))!;
  assert.ok(street.includes('саме «Житомирська» — це метро kyiv.zhytomyrska'), street);
  assert.ok(prompt.includes('«Житомирська» — виняток із правила про слово «метро»'));
  // решта назв, що без слова «метро» означають інше, лишились під правилом
  assert.ok(prompt.split('\n').some((l) => l.startsWith('- kyiv.m.kharkivska — ') && l.endsWith('— лише зі словом «метро / м. / ст.»')));
});

test('validateIntent: не обʼєкт — IntentShapeError', () => {
  assert.throws(() => validateIntent('trip'), IntentShapeError);
  assert.throws(() => validateIntent(null), IntentShapeError);
  assert.throws(() => validateIntent([]), IntentShapeError);
});

test('системний промпт: байт-у-байт однаковий між викликами й містить кожен id словника', () => {
  const a = buildSystemPrompt();
  const b = buildSystemPrompt();
  assert.equal(createHash('sha256').update(a).digest('hex'), createHash('sha256').update(b).digest('hex'));
  assert.ok(a.startsWith(`[${PROMPT_VERSION}]`));
  for (const p of PLACES) assert.ok(a.includes(`- ${p.id} — `), `немає ${p.id}`);
  // у кожному розділі (словник, вулиці, орієнтири) місця йдуть за id — порядок у джерелі на кеш не впливає
  for (const section of a.split(/^## /m)) {
    const ids = [...section.matchAll(/^- ([\w.-]+) — /gm)].map((m) => m[1]);
    assert.deepEqual(ids, [...ids].sort(), `розділ «${section.split('\n')[0]}» не відсортований за id`);
  }
});

test('системний промпт не знає «зараз»: дата й час — лише в повідомленні користувача', () => {
  assert.ok(!/20\d\d-\d\d-\d\d/.test(buildSystemPrompt()));
  const u = buildUserText('з Києва в Малин', NOW);
  assert.ok(u.includes('2026-11-13, пʼятниця, 14:20'));
  assert.ok(u.includes('<question>\nз Києва в Малин\n</question>'));
  assert.equal(weekdayUk('2026-11-15'), 'неділя');
});

test('схема відповіді: усі поля обовʼязкові, зайвих немає (вимога structured outputs)', () => {
  assert.equal(INTENT_SCHEMA.additionalProperties, false);
  assert.deepEqual([...INTENT_SCHEMA.required].sort(), Object.keys(INTENT_SCHEMA.properties).sort());
  assert.deepEqual([...INTENT_SCHEMA.properties.when.required].sort(), Object.keys(INTENT_SCHEMA.properties.when.properties).sort());
});

type CreateArgs = { body: Record<string, unknown>; options: Record<string, unknown> | undefined };

function stubClient(reply: unknown | (() => never)): { client: DovedeMessagesClient; calls: CreateArgs[] } {
  const calls: CreateArgs[] = [];
  const create = async (body: Record<string, unknown>, options?: Record<string, unknown>) => {
    calls.push({ body, options });
    if (typeof reply === 'function') (reply as () => never)();
    return reply;
  };
  return { client: { beta: { messages: { create } } } as unknown as DovedeMessagesClient, calls };
}

const message = (over: Record<string, unknown>) => ({
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: JSON.stringify(GOOD) }],
  usage: { input_tokens: 40, output_tokens: 90, cache_read_input_tokens: 1800, cache_creation_input_tokens: 0 },
  ...over,
});

test('understand: запит — structured output, low effort, кешований системний промпт, серверний fallback', async () => {
  const { client, calls } = stubClient(message({}));
  const r = await createUnderstand({ client })('з Києва (Святошин) на вокзал', NOW);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.intent.to?.id, 'malyn.vokzal');
    assert.deepEqual(r.usage, { inputTokens: 40, outputTokens: 90, cacheReadTokens: 1800, cacheWriteTokens: 0 });
    assert.equal(r.promptVersion, PROMPT_VERSION);
  }
  const { body, options } = calls[0];
  assert.equal(body.model, DEFAULT_DOVEDE_MODEL);
  assert.deepEqual(body.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(body.fallbacks, 'default');
  assert.deepEqual(body.output_config, { effort: 'low', format: { type: 'json_schema', schema: INTENT_SCHEMA } });
  assert.deepEqual(body.system, [{ type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } }]);
  assert.equal('thinking' in body, false);
  assert.deepEqual(body.messages, [{ role: 'user', content: buildUserText('з Києва (Святошин) на вокзал', NOW) }]);
  assert.deepEqual(options, { timeout: 8000, maxRetries: 1 });
});

test('understand: відмова, обрізана відповідь і не-JSON — не виняток, а failure', async () => {
  const run = async (over: Record<string, unknown>) => createUnderstand({ client: stubClient(message(over)).client })('x', NOW);
  const refusal = await run({ stop_reason: 'refusal', content: [] });
  assert.deepEqual([refusal.ok, !refusal.ok && refusal.failure], [false, 'refusal']);
  const cut = await run({ stop_reason: 'max_tokens' });
  assert.deepEqual([cut.ok, !cut.ok && cut.failure], [false, 'max_tokens']);
  const junk = await run({ content: [{ type: 'text', text: 'Ось відповідь: …' }] });
  assert.deepEqual([junk.ok, !junk.ok && junk.failure], [false, 'invalid']);
  assert.equal(junk.usage?.outputTokens, 90, 'токени рахуємо й для невдалої відповіді');
});

test('understand: у журнал іде модель, що справді відповіла (після fallback)', async () => {
  const r = await createUnderstand({ client: stubClient(message({ model: 'claude-opus-5' })).client })('x', NOW);
  assert.equal(r.model, 'claude-opus-5');
});

test('understand: помилки SDK розкладено за типами', async () => {
  const failing = (e: Error) =>
    createUnderstand({
      client: stubClient(() => {
        throw e;
      }).client,
    })('x', NOW);
  const timeout = await failing(new Anthropic.APIConnectionTimeoutError());
  assert.equal(!timeout.ok && timeout.failure, 'timeout');
  const other = await failing(new Error('boom'));
  assert.equal(!other.ok && other.failure, 'api_error');
});

test('модель з env: лише claude-*, інакше типова', () => {
  assert.equal(dovedeModelName('claude-haiku-5-5'), 'claude-haiku-5-5');
  assert.equal(dovedeModelName('gpt-x'), DEFAULT_DOVEDE_MODEL);
  assert.equal(dovedeModelName(undefined), DEFAULT_DOVEDE_MODEL);
});

test('без ANTHROPIC_API_KEY клієнта немає', () => {
  assert.equal(understandFromEnv({}), null);
  assert.equal(understandFromEnv({ ANTHROPIC_API_KEY: '  ' }), null);
  assert.equal(typeof understandFromEnv({ ANTHROPIC_API_KEY: 'sk-ant-test' }), 'function');
});

test('перемикачі: DOVEDE_ENABLED і DOVEDE_DAILY_CAP', () => {
  assert.equal(isDovedeEnabled({}), true);
  assert.equal(isDovedeEnabled({ DOVEDE_ENABLED: '0' }), false);
  assert.equal(isDovedeEnabled({ DOVEDE_ENABLED: 'false' }), false);
  assert.equal(dovedeDailyCap({}), 300);
  assert.equal(dovedeDailyCap({ DOVEDE_DAILY_CAP: '25' }), 25);
  assert.equal(dovedeDailyCap({ DOVEDE_DAILY_CAP: '0' }), 0);
  assert.equal(dovedeDailyCap({ DOVEDE_DAILY_CAP: 'багато' }), 300);
});

test('київська доба починається о 00:00 за Києвом (взимку UTC+2)', () => {
  assert.equal(kyivDayStart(new Date('2026-11-13T12:20:30.000Z')).toISOString(), '2026-11-12T22:00:00.000Z');
});

test('промпт із зупинками міста: кожна пасажирська зупинка названа — своїм id або в місці словника', () => {
  const p = buildSystemPrompt(STOPS);
  assert.ok(p.includes('- st_0071 — Поворот на Коновальця'));
  assert.ok(p.includes('- st_0101 — Швейна фабрика'), 'обидва боки дороги — одне місце');
  assert.ok(!p.includes('st_0102'));
  assert.ok(/- malyn\.paperova — .*зупинки: Паперова фабрика Вайдманн/.test(p), 'зупинка кураторського місця — у його рядку');
  assert.ok(!p.includes('№5 т.3'), 'технічні точки геометрії Claude не потрібні');
  assert.equal(p, buildSystemPrompt([...STOPS].reverse()), 'порядок рядків у базі на промпт не впливає');
  assert.ok(!buildSystemPrompt().includes('## Зупинки міського транспорту'));
});

test('validateIntent: id зупинки з розкладу дозволений лише з переданим списком', () => {
  const raw = { ...GOOD, from: { id: 'st_0071', text: 'поворот на коновальця' } };
  assert.equal(validateIntent(raw, new Set(['st_0071'])).from?.id, 'st_0071');
  assert.equal(validateIntent(raw).from, null);
  assert.equal(validateIntent({ ...GOOD, from: { id: 'st_9999', text: 'десь' } }, new Set(['st_0071'])).from, null);
});

test('understand: зупинки міста йдуть у системний промпт, а їхні id проходять перевірку', async () => {
  const reply = { ...GOOD, from: { id: 'st_0071', text: 'поворот на коновальця' }, to: { id: 'malyn.paperova', text: 'паперова фабрика' } };
  const { client, calls } = stubClient(message({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  const understand = createUnderstand({ client });
  const r = await understand('з поворот на коновальця до паперова фабрика', NOW, STOPS);
  assert.equal(r.ok && r.intent.from?.id, 'st_0071');
  const system = (calls[0].body.system as Array<{ text: string }>)[0].text;
  assert.equal(system, buildSystemPrompt(STOPS));
  await understand('ще раз', NOW, STOPS);
  assert.equal((calls[1].body.system as Array<{ text: string }>)[0].text, system, 'той самий список — той самий промпт (кеш)');
  const without = await understand('без зупинок', NOW);
  assert.equal(without.ok && without.intent.from, null, 'без списку id зупинки відкидається');
});

test('промпт із маршрутами міста: id, номер з борту й кінцеві; порядок у базі не важить', () => {
  const p = buildSystemPrompt(STOPS, ROUTES);
  assert.ok(p.includes('- 11 — автобус №11/1: Паперова фабрика — Залізничний вокзал'));
  assert.ok(p.includes('- 5 — автобус №5: Лікарня — Залізничний вокзал'));
  assert.equal(p, buildSystemPrompt(STOPS, [...ROUTES].reverse()));
  assert.ok(!buildSystemPrompt(STOPS).includes('## Маршрути міських автобусів'));
});

test('validateIntent: маршрути — лише зі списку міста; «route» без маршруту стає звичайним питанням', () => {
  const ids = new Set(['5', '11']);
  const about = validateIntent({ ...GOOD, intent: 'route', from: null, to: null, routes: ['5', '99', '5'] }, undefined, ids);
  assert.deepEqual([about.intent, about.routes, about.confidence], ['route', ['5'], 'high']);
  const none = validateIntent({ ...GOOD, intent: 'route', routes: ['99'] }, undefined, ids);
  assert.deepEqual([none.intent, none.routes], ['trip', undefined]);
  assert.equal(validateIntent({ ...GOOD, routes: ['5'] }).routes, undefined, 'без списку маршрутів id не приймаємо');
});

test('understand: маршрути йдуть у промпт, їхні id проходять перевірку', async () => {
  const reply = { ...GOOD, intent: 'route', from: null, to: null, routes: ['11'] };
  const { client, calls } = stubClient(message({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  const r = await createUnderstand({ client })('розклад 11/1', NOW, STOPS, ROUTES);
  assert.deepEqual(r.ok && [r.intent.intent, r.intent.routes], ['route', ['11']]);
  assert.equal((calls[0].body.system as Array<{ text: string }>)[0].text, buildSystemPrompt(STOPS, ROUTES));
});

test('вулиці: id вулиці (з будинком чи без) дозволений; у промпті — назва й колишні назви', () => {
  assert.equal(validateIntent({ ...GOOD, from: { id: 'street.horodyshchanska', text: 'Городищанської 20' } }).from?.id, 'street.horodyshchanska');
  assert.equal(validateIntent({ ...GOOD, from: { id: 'street.horodyshchanska:22а', text: 'x' } }).from?.id, 'street.horodyshchanska:22а');
  assert.equal(validateIntent({ ...GOOD, from: { id: 'street.nema-takoi', text: 'Вигадана' } }).from, null);
  assert.equal(validateIntent({ ...GOOD, from: { id: 'street.horodyshchanska:20; drop', text: 'x' } }).from, null);
  const p = buildSystemPrompt();
  assert.ok(p.includes('- street.horodyshchanska — вулиця Городищанська'));
  assert.ok(/- street\.ukrainskykh-povstantsiv — вулиця Українських Повстанців \(кол\. .*Чапаєва/.test(p));
});

test('орієнтири: id зі списку дозволений, вигаданий — ні; у промпті — підпис і як ще кажуть', () => {
  assert.equal(validateIntent({ ...GOOD, to: { id: 'lm.atb-market', text: 'атб' } }).to?.id, 'lm.atb-market');
  const bad = validateIntent({ ...GOOD, to: { id: 'lm.epitsentr', text: 'епіцентр' } });
  assert.equal(bad.to, null);
  assert.ok(bad.unknown.includes('епіцентр'));
  const p = buildSystemPrompt();
  assert.ok(p.includes('- lm.atb-market — супермаркет АТБ-Маркет (кажуть: АТБ)'));
  assert.ok(p.includes('## Орієнтири Малина'));
});

test('«крім сімки»: avoidRoutes лише зі списку маршрутів; заборонений маршрут серед бажаних не лишається', () => {
  const ids = new Set(['5', '7']);
  const a = validateIntent({ ...GOOD, routes: ['5', '7'], avoidRoutes: ['7', '99', '7'] }, undefined, ids);
  assert.deepEqual(a.routes, ['5']);
  assert.deepEqual(a.avoidRoutes, ['7']);
  assert.equal(validateIntent({ ...GOOD, routes: [], avoidRoutes: [] }, undefined, ids).avoidRoutes, undefined);
  // питання про маршрут, де єдиний маршрут — заборонений, стає звичайною поїздкою
  assert.equal(validateIntent({ ...GOOD, intent: 'route', routes: ['7'], avoidRoutes: ['7'] }, undefined, ids).intent, 'trip');
  assert.ok(buildSystemPrompt().includes('avoidRoutes'));
});

test('синоніми йдуть у повідомлення з питанням, а системний промпт від них не залежить', () => {
  const plain = buildUserText('до епіцентру', NOW);
  const taught = buildUserText('до епіцентру', NOW, [{ phrase: 'епіцентр', placeId: 'malyn.tsentr' }]);
  assert.ok(!plain.includes('Місцеві назви'));
  assert.ok(taught.includes('- епіцентр → malyn.tsentr'));
  assert.ok(taught.indexOf('Місцеві назви') < taught.indexOf('<question>'));
  assert.ok(!buildSystemPrompt().includes('епіцентр'));
});

// ─── Коростень (етап 2) ───────────────────────────────────────────────────────────────────────

const K_STOPS = [
  { id: 'st_1001', name: 'Залізничний вокзал' },
  { id: 'st_1079', name: 'Міськлікарня' },
  { id: 'st_1087', name: 'Пашини' },
  { id: 'st_1088', name: 'Пашини (навпроти)' },
  { id: 'st_1150', name: '№2 т.4' },
];
const K_ROUTES = [
  { id: '2', no: '2', fromName: 'Залізничний вокзал', toName: 'Пашини' },
  { id: '2b', no: '2-Б', fromName: 'Мельника', toName: 'Пашини' },
];

test('промпт Коростеня: зупинки одним місцем на назву, народні назви, маршрути; стабільний; малинський не змінився', () => {
  const p = buildKorostenSystemPrompt(K_STOPS, K_ROUTES);
  assert.ok(p.startsWith(`[${KOROSTEN_PROMPT_VERSION}]`));
  assert.ok(p.includes('- st_1001 — Залізничний вокзал (кажуть: вокзал, залізничний вокзал, жд вокзал)'));
  assert.ok(p.includes('- st_1087 — Пашини'));
  assert.ok(!p.includes('st_1088'), 'обидва боки дороги — одне місце з найменшим id');
  assert.ok(!p.includes('№2 т.4'), 'технічні точки Claude не потрібні');
  assert.ok(p.includes('- 2b — автобус №2-Б: Мельника — Пашини'));
  assert.ok(p.includes('- city.Malyn — '), 'інші міста — щоб питання про них повертало сторінку до Малина');
  assert.ok(!p.includes('malyn.paperova') && !p.includes('kyiv.m.'), 'малинських місць і метро в коростенському промпті нема');
  assert.equal(p, buildKorostenSystemPrompt([...K_STOPS].reverse(), [...K_ROUTES].reverse()));
  assert.deepEqual([...korostenPlaceIds(K_STOPS)].sort(), ['st_1001', 'st_1079', 'st_1087']);
});

test('understand для Коростеня: свій промпт і версія, id зупинок Коростеня проходять перевірку, малинський кеш окремо', async () => {
  const reply = { ...GOOD, from: { id: 'st_1087', text: 'з Пашин' }, to: { id: 'st_1079', text: 'до міськлікарні' } };
  const { client, calls } = stubClient(message({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  const understand = createUnderstand({ client });
  const r = await understand('з Пашин до міськлікарні', NOW, K_STOPS, K_ROUTES, [], 'Korosten');
  assert.ok(r.ok);
  assert.deepEqual(r.ok && [r.intent.from?.id, r.intent.to?.id, r.promptVersion], ['st_1087', 'st_1079', KOROSTEN_PROMPT_VERSION]);
  assert.equal((calls[0].body.system as Array<{ text: string }>)[0].text, buildKorostenSystemPrompt(K_STOPS, K_ROUTES));
  // той самий намір у малинському промпті: id Коростеня там невідомі
  const malyn = await understand('з Пашин до міськлікарні', NOW, STOPS, ROUTES);
  assert.deepEqual(malyn.ok && [malyn.intent.from, malyn.promptVersion], [null, PROMPT_VERSION]);
  assert.equal((calls[1].body.system as Array<{ text: string }>)[0].text, buildSystemPrompt(STOPS, ROUTES));
});

// ─── Львів (Docs/lviv-transport-2026-12.md, фаза 2) ──────────────────────────────────────────────

const L_STOPS = [
  { id: 'st_5004728', name: 'Залізничний вокзал' },
  { id: 'st_5042799', name: 'Залізничний вокзал' },
  { id: 'st_5004853', name: 'Львівська політехніка' },
  { id: 'st_5042756', name: 'Площа Ринок' },
];
const L_ROUTES = [
  { id: 't01', no: 'Т01', fromName: 'Залізничний вокзал', toName: 'Погулянка' },
  { id: 'tr22', no: 'Тр22', fromName: 'Університет', toName: 'Автовокзал' },
  { id: 'a08a', no: 'А08а', fromName: 'вул. Зернова', toName: 'смт. Брюховичі' },
];

test('номер Львова так, як його кажуть: вид транспорту й без нуля', () => {
  assert.equal(lvivSpokenRoute('Т01'), 'трамвай №1');
  assert.equal(lvivSpokenRoute('Тр22'), 'тролейбус №22');
  assert.equal(lvivSpokenRoute('А08а'), 'автобус №8а');
  assert.equal(lvivSpokenRoute('А46'), 'автобус №46');
  assert.equal(lvivSpokenRoute('Н-1'), 'маршрут №Н-1');
});

test('промпт Львова: зупинки одним місцем на назву, народні назви, вид маршруту; стабільний', () => {
  const p = buildLvivSystemPrompt(L_STOPS, L_ROUTES);
  assert.ok(p.startsWith(`[${LVIV_PROMPT_VERSION}]`));
  assert.ok(p.includes('- st_5004728 — Залізничний вокзал (кажуть: вокзал, головний вокзал, жд вокзал, залізничний вокзал)'));
  assert.ok(!p.includes('st_5042799'), 'обидва боки дороги — одне місце з найменшим id');
  assert.ok(p.includes('- st_5042756 — Площа Ринок (кажуть: ринок, площа ринок, центр, ратуша)'));
  assert.ok(p.includes('- t01 — трамвай №1 (у розкладі Т01): Залізничний вокзал — Погулянка'));
  assert.ok(p.includes('- tr22 — тролейбус №22 (у розкладі Тр22)'));
  assert.ok(p.includes('- city.Lviv — Львів') && p.includes('- city.Malyn — Малин'));
  assert.ok(!p.includes('malyn.paperova') && !p.includes('st_1001'), 'місць Малина й Коростеня в промпті Львова нема');
  assert.equal(p, buildLvivSystemPrompt([...L_STOPS].reverse(), [...L_ROUTES].reverse()));
  assert.deepEqual([...lvivPlaceIds(L_STOPS)].sort(), ['st_5004728', 'st_5004853', 'st_5042756']);
});

test('understand для Львова: свій промпт і версія, id зупинок Львова проходять перевірку; місто з запиту', async () => {
  assert.deepEqual(['Lviv', 'Korosten', 'Kyiv', undefined, 5].map(understandCity), ['Lviv', 'Korosten', 'Malyn', 'Malyn', 'Malyn']);
  const reply = { ...GOOD, from: { id: 'st_5004728', text: 'з вокзалу' }, to: { id: 'st_5004853', text: 'до Політехніки' }, routes: ['t01'] };
  const { client, calls } = stubClient(message({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  const understand = createUnderstand({ client });
  const r = await understand('трамваєм з вокзалу до Політехніки', NOW, L_STOPS, L_ROUTES, [], 'Lviv');
  assert.ok(r.ok);
  assert.deepEqual(r.ok && [r.intent.from?.id, r.intent.to?.id, r.intent.routes, r.promptVersion], ['st_5004728', 'st_5004853', ['t01'], LVIV_PROMPT_VERSION]);
  assert.equal((calls[0].body.system as Array<{ text: string }>)[0].text, buildLvivSystemPrompt(L_STOPS, L_ROUTES));
});
