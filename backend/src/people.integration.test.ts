/**
 * Єдина база людей (Docs/people.md) на справжньому Postgres: запис подій і повтори, підсумки людини за київськими
 * добами, склейка двох людей, номер телефону (Person), перенесення подій сайту з курсором і POST /people/events.
 * Лише з RUN_INTEGRATION_TESTS=1 і DATABASE_URL / INTEGRATION_DATABASE_URL бази з накоченими міграціями
 * (`npm run test:integration-db`). Свої рядки тест прибирає за унікальним префіксом.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { linkIdentities, linkPhone, recordPeopleEvents, type PeopleEventInput } from './people/store';
import { syncPeopleFromSite, PEOPLE_SYNC_TABLES } from './people/sync';
import { peopleSignature } from './people/ingest';
import { audiencePhones, listPeople, peopleForPhone, peopleOverview, peoplePlaces, personHistory } from './people/admin';
import { linkBookingVisitor } from './people/site-phone';
import { browserIdHash, forwardToMeta, keysOfGuests, type MetaEvent } from './people/meta-capi';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';

const url = process.env.INTEGRATION_DATABASE_URL || process.env.DATABASE_URL;
const enabled = process.env.RUN_INTEGRATION_TESTS === '1' && !!url;
const P = `it${Date.now().toString(36)}`;
const PHONE = `38099${String(Date.now()).slice(-7)}`;
const SITE_PHONE = `38098${String(Date.now()).slice(-7)}`;

const web = (id: string, kind: string, at: string, extra: Partial<PeopleEventInput> = {}): PeopleEventInput => ({
  identity: { source: 'web', externalId: `${P}-${id}` },
  source: 'web',
  kind,
  externalEventId: `${P}:${kind}:${at}`,
  occurredAt: new Date(at),
  cityCode: 'Malyn',
  placeType: 'stop',
  placeId: 'st_0015',
  ...extra,
});

async function cleanup(prisma: PrismaClient) {
  const ids = await prisma.peopleIdentity.findMany({ where: { externalId: { startsWith: P } }, select: { visitorId: true } });
  const phoneIds = await prisma.peopleIdentity.findMany({ where: { source: 'phone', externalId: { in: [PHONE, SITE_PHONE] } }, select: { visitorId: true } });
  await prisma.peopleVisitor.deleteMany({ where: { id: { in: [...ids, ...phoneIds].map((i) => i.visitorId) } } });
  await prisma.person.deleteMany({ where: { phoneNormalized: { in: [PHONE, SITE_PHONE] } } });
  await prisma.stickerScan.deleteMany({ where: { clientId: { startsWith: P } } });
  await prisma.transportStop.deleteMany({ where: { cityCode: 'Malyn', id: { startsWith: P } } });
}

test.skipIf(!enabled)('Postgres: події, повтори, підсумки, склейка, номер', async () => {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await cleanup(prisma);
    // 23:30 і 00:30 за Києвом — дві різні доби; повтор тієї самої події не пишеться
    const first = await recordPeopleEvents(prisma, [
      web('a', 'sticker_scan', '2026-11-30T21:30:00Z'),
      web('a', 'ad_completed', '2026-11-30T22:30:00Z', { placeId: null, placeType: null }),
    ]);
    assert.equal(first.inserted, 2);
    const again = await recordPeopleEvents(prisma, [web('a', 'sticker_scan', '2026-11-30T21:30:00Z')]);
    assert.equal(again.inserted, 0);
    const a = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: first.visitorIds[0] } });
    assert.equal(a.events, 2);
    assert.equal(a.activeDays, 2);
    assert.equal(a.firstKind, 'sticker_scan');
    assert.equal(a.firstPlaceId, 'st_0015');
    assert.deepEqual(a.kinds, ['ad_completed', 'sticker_scan']);
    assert.deepEqual(a.sources, ['web']);
    assert.equal(a.lastSeenAt.toISOString(), '2026-11-30T22:30:00.000Z');

    // гість кафе, що зʼявився пізніше, з подією, що сталася РАНІШЕ за все, що є в людини a
    const cafe: PeopleEventInput = {
      identity: { source: 'liveshop', externalId: `${P}-g1` },
      source: 'liveshop',
      kind: 'menu_open',
      externalEventId: `${P}:menu:1`,
      occurredAt: new Date('2026-11-29T10:00:00Z'),
      cityCode: 'Malyn',
      placeType: 'store',
      placeId: 'shablya',
      placeName: 'Шабля',
    };
    const b = await recordPeopleEvents(prisma, [cafe]);
    assert.notEqual(b.visitorIds[0], a.id);

    // склейка: лишається людина з меншим id, перша подія тепер — меню кафе
    const merged = await linkIdentities(prisma, cafe.identity, { source: 'web', externalId: `${P}-a` }, 'hop');
    assert.equal(merged, a.id);
    assert.equal(await prisma.peopleVisitor.count({ where: { id: b.visitorIds[0] } }), 0);
    const m = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: a.id }, include: { identities: true } });
    assert.equal(m.events, 3);
    assert.equal(m.activeDays, 3);
    assert.equal(m.firstKind, 'menu_open');
    assert.equal(m.firstPlaceName, 'Шабля');
    assert.deepEqual(m.sources, ['liveshop', 'web']);
    assert.deepEqual(m.identities.map((i) => `${i.source}:${i.linkedVia}`).sort(), ['liveshop:hop', 'web:first']);
    // повторна склейка тих самих — нічого не міняє
    assert.equal(await linkIdentities(prisma, cafe.identity, { source: 'web', externalId: `${P}-a` }, 'hop'), a.id);

    // номер: Person створюється з іменем; інша людина з тим самим номером зливається
    assert.equal(await linkPhone(prisma, cafe.identity, `+${PHONE}`, 'Олена'), a.id);
    const person = await prisma.person.findUniqueOrThrow({ where: { phoneNormalized: PHONE } });
    assert.equal(person.fullName, 'Олена');
    assert.equal((await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: a.id } })).personId, person.id);
    const c = await recordPeopleEvents(prisma, [web('c', 'sticker_scan', '2026-12-01T08:00:00Z')]);
    assert.equal(await linkPhone(prisma, { source: 'web', externalId: `${P}-c` }, PHONE, 'Інше імʼя'), a.id);
    assert.equal(await prisma.peopleVisitor.count({ where: { id: c.visitorIds[0] } }), 0);
    assert.equal((await prisma.person.findUniqueOrThrow({ where: { id: person.id } })).fullName, 'Олена');
    assert.equal(await linkPhone(prisma, cafe.identity, '12345'), null);

    // Meta (Conversions API): номер гостя закладу береться з Person його людини, браузери — зі склейок (найновіший
    // перший); події гостя з номером або зі склеєним браузером ідуть, чужі — ні
    assert.deepEqual([...(await keysOfGuests(prisma, [cafe.identity.externalId, `${P}-nobody`]))], [
      [cafe.identity.externalId, { phone: PHONE, webIds: [`${P}-c`, `${P}-a`] }],
    ]);
    const toMeta: MetaEvent[][] = [];
    const now = new Date();
    const sentCount = await forwardToMeta(
      prisma,
      [
        { event: { ...cafe, kind: 'guest_order', externalEventId: `${P}:order:meta`, occurredAt: now, detail: { total_cents: 25000 } }, linkWeb: null, phone: null, name: null },
        { event: { ...cafe, identity: { source: 'liveshop', externalId: `${P}-nobody` }, externalEventId: `${P}:visit:meta`, occurredAt: now }, linkWeb: null, phone: null, name: null },
      ],
      async (events) => {
        toMeta.push(events);
        return { sent: events.length };
      },
      now,
    );
    assert.equal(sentCount, 1);
    assert.deepEqual(toMeta[0]!.map((e) => `${e.event_name}:${e.event_id}:${e.custom_data.value}`), [`Purchase:${P}:order:meta:250`]);
    assert.deepEqual(toMeta[0]![0]!.user_data.external_id, [`${P}-c`, `${P}-a`].map(browserIdHash));
    // людина із заблокованим номером у Meta не йде зовсім — ні номером, ні браузером
    await prisma.person.update({ where: { phoneNormalized: PHONE }, data: { phoneBlockedAt: new Date() } });
    assert.equal((await keysOfGuests(prisma, [cafe.identity.externalId])).size, 0);
    await prisma.person.update({ where: { phoneNormalized: PHONE }, data: { phoneBlockedAt: null } });
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
});

test.skipIf(!enabled)('Postgres: перенесення сканів сайту з курсором і POST /people/events', async () => {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const scanTable = PEOPLE_SYNC_TABLES.filter((t) => t.name === 'sticker_scan');
  try {
    await cleanup(prisma);
    await prisma.peopleSyncCursor.deleteMany({ where: { name: 'sticker_scan' } });
    await prisma.stickerScan.createMany({
      data: [
        { cityCode: 'Malyn', stopId: 'st_0015', side: 'a', clientId: `${P}-s1` },
        { cityCode: 'Malyn', stopId: 'st_0019', side: 'b', clientId: `${P}-s1` },
        { cityCode: 'Malyn', stopId: 'st_0019', side: 'b', clientId: null },
      ],
    });
    const r1 = await syncPeopleFromSite(prisma, { tables: scanTable, settleMs: 0 });
    assert.ok(r1.sticker_scan >= 2);
    const ident = await prisma.peopleIdentity.findUniqueOrThrow({ where: { source_externalId: { source: 'web', externalId: `${P}-s1` } } });
    const v = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: ident.visitorId } });
    assert.equal(v.events, 2);
    // другий прохід — курсор уже далі, нічого нового
    assert.deepEqual(await syncPeopleFromSite(prisma, { tables: scanTable, settleMs: 0 }), { sticker_scan: 0 });

    const secret = 'it-secret';
    const server = await listenLocal(createApp({ prisma, adminPassword: 'people-it', peopleIngestSecret: () => secret }));
    const body = JSON.stringify({
      events: [
        { id: `${P}:visit:1`, guestId: `${P}-g2`, kind: 'menu_open', at: new Date().toISOString(), place: { id: 'shablya', name: 'Шабля', city: 'Malyn' }, webId: `${P}-s1` },
        { id: `${P}:order:1`, guestId: `${P}-g2`, kind: 'guest_order', at: new Date().toISOString(), place: { id: 'shablya' }, phone: PHONE, detail: { total_cents: 25000 } },
      ],
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await request(server)
      .post('/people/events')
      .set('Content-Type', 'application/json')
      .set('X-People-Timestamp', ts)
      .set('X-People-Signature', peopleSignature(secret, ts, body))
      .send(body)
      .expect(200);
    assert.deepEqual(res.body, { ok: true, received: 2, inserted: 2, linked: 1, phones: 1 });
    const after = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: v.id }, include: { identities: true } });
    assert.equal(after.events, 4);
    assert.deepEqual(after.identities.map((i) => i.source).sort(), ['liveshop', 'phone', 'web']);
    assert.ok(after.personId);
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
});

test.skipIf(!enabled)('Postgres: вкладка «Люди» — фільтри першого візиту, плитки, картка, аудиторія, пошук за номером', async () => {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await cleanup(prisma);
    // a: перший візит у суботу 28.11 о 23:30 за Києвом (21:30Z), скан; потім реклама; номер є
    // b: перший візит у понеділок 30.11 о 09:00 за Києвом (07:00Z), реклама
    const a = await recordPeopleEvents(prisma, [
      web('pa', 'sticker_scan', '2026-11-28T21:30:00Z'),
      web('pa', 'ad_completed', '2026-11-29T10:00:00Z', { placeId: null, placeType: null }),
    ]);
    const b = await recordPeopleEvents(prisma, [web('pb', 'ad_shown', '2026-11-30T07:00:00Z', { placeId: 'st_0019' })]);
    await linkPhone(prisma, { source: 'web', externalId: `${P}-pa` }, PHONE, 'Тест');
    const mine = { firstFrom: '2026-11-28', firstTo: '2026-11-30', city: 'Malyn' };
    const ids = (rows: Array<{ id: number }>) => rows.map((r) => r.id).filter((id) => id === a.visitorIds[0] || id === b.visitorIds[0]);

    // 23:30 у суботу — це 28.11 за Києвом, хоча за UTC теж 28-ме; година 23, день 6
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, firstHourFrom: 22, firstHourTo: 3 }, { limit: 200 })).rows), [a.visitorIds[0]]);
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, firstWeekdays: [1] }, { limit: 200 })).rows), [b.visitorIds[0]]);
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, firstKind: 'ad_shown' }, { limit: 200 })).rows), [b.visitorIds[0]]);
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, kind: 'ad_completed' }, { limit: 200 })).rows), [a.visitorIds[0]]);
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, placeId: 'st_0019' }, { limit: 200 })).rows), [b.visitorIds[0]]);
    const withPhone = await listPeople(prisma, { ...mine, q: PHONE.slice(-7) }, { limit: 200 });
    assert.deepEqual(ids(withPhone.rows), [a.visitorIds[0]]);
    assert.equal(withPhone.rows.find((r) => r.id === a.visitorIds[0])?.fullName, 'Тест');
    assert.deepEqual(ids((await listPeople(prisma, { ...mine, minDays: 2 }, { limit: 200 })).rows), [a.visitorIds[0]]);

    const ov = await peopleOverview(prisma, { ...mine, q: PHONE.slice(-7) });
    assert.equal(ov.total, 1);
    assert.equal(ov.withPhone, 1);
    assert.equal(ov.returning, 1);
    assert.equal(ov.byHour[23], 1);
    assert.equal(ov.byWeekday[5], 1);
    assert.deepEqual(ov.byDay, [{ day: '2026-11-28', n: 1 }]);
    assert.deepEqual(ov.byFirstKind, [{ kind: 'sticker_scan', n: 1 }]);
    assert.ok(ov.kinds.includes('ad_completed'));

    const card = await personHistory(prisma, a.visitorIds[0]);
    assert.ok(card);
    assert.deepEqual(card.events.map((e) => e.kind), ['ad_completed', 'sticker_scan']);
    assert.equal(card.eventCount, 2);
    assert.equal(card.person?.phoneNormalized, PHONE);
    assert.ok(card.identities.some((i) => i.source === 'web' && i.externalId.endsWith('…')));
    assert.equal(await personHistory(prisma, 2_000_000_000), null);

    assert.deepEqual(await audiencePhones(prisma, { ...mine, q: PHONE.slice(-7) }), [PHONE]);
    const sum = await peopleForPhone(prisma, PHONE);
    assert.equal(sum?.events, 2);
    assert.deepEqual(sum?.places.map((pl) => pl.placeId), ['st_0015']);
    assert.equal(await peopleForPhone(prisma, '380000000000'), null);

    // Зупинка події сайту — назвою з датасету міста: у списку, розподілі «де вперше», історії й списку місць
    const stopId = `${P}_stop`;
    await prisma.transportStop.create({ data: { cityCode: 'Malyn', id: stopId, name: 'Тестова зупинка', lat: 50.77, lng: 29.24 } });
    const c = await recordPeopleEvents(prisma, [
      web('pc', 'sticker_scan', '2026-11-29T08:00:00Z', { placeId: stopId }),
      // та сама зупинка в іншому місті — не її назва; заклад має власну
      web('pc', 'sticker_return', '2026-11-29T09:00:00Z', { placeId: stopId, cityCode: 'Korosten' }),
      web('pc', 'menu_open', '2026-11-29T10:00:00Z', { placeType: 'store', placeId: `${P}_cafe`, placeName: 'Кафе' }),
    ]);
    const named = await listPeople(prisma, { ...mine, placeId: stopId }, { limit: 200 });
    assert.equal(named.rows.find((r) => r.id === c.visitorIds[0])?.firstPlaceName, 'Тестова зупинка');
    const ovPlace = await peopleOverview(prisma, { ...mine, placeId: stopId });
    assert.deepEqual(ovPlace.byFirstPlace, [{ placeType: 'stop', placeId: stopId, city: 'Malyn', placeName: 'Тестова зупинка', n: 1 }]);
    const cardC = await personHistory(prisma, c.visitorIds[0]);
    assert.equal(cardC?.firstPlaceName, 'Тестова зупинка');
    assert.deepEqual(cardC?.events.map((e) => e.placeName), ['Кафе', null, 'Тестова зупинка']);
    const places = (await peoplePlaces(prisma)).filter((pl) => pl.placeId.startsWith(P));
    assert.deepEqual(
      places.map((pl) => `${pl.placeType}:${pl.city}:${pl.placeName}:${pl.people}`).sort(),
      ['stop:Korosten:null:1', 'stop:Malyn:Тестова зупинка:1', 'store:Malyn:Кафе:1'],
    );
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
});

test.skipIf(!enabled)('Postgres: номер із сайту — слот на табло й бронювання', async () => {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const clientId = `${P}-site-0001`;
  try {
    await cleanup(prisma);
    // людина вже сканувала наклейку; потім лишає номер на табло
    const scan = await recordPeopleEvents(prisma, [web('site-0001', 'sticker_scan', '2026-12-01T08:00:00Z', { placeId: 'st_0019' })]);
    const server = await listenLocal(createApp({ prisma, adminPassword: 'people-it' }));
    const post = () => request(server).post('/people/phone').set('Content-Type', 'application/json').send({ clientId, phone: `+${SITE_PHONE}`, consent: true, stopId: 'st_0019' });
    assert.deepEqual((await post().expect(201)).body, { ok: true });
    await post().expect(201); // повтор того самого дня — подія та сама

    const v = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: scan.visitorIds[0] }, include: { identities: true, person: true } });
    assert.equal(v.person?.phoneNormalized, SITE_PHONE);
    assert.deepEqual(v.identities.map((i) => `${i.source}:${i.linkedVia}`).sort(), ['phone:phone', 'web:first']);
    assert.deepEqual(v.kinds, ['phone_left', 'sticker_scan']);
    assert.equal(v.events, 2);
    const left = await prisma.peopleEvent.findFirstOrThrow({ where: { visitorId: v.id, kind: 'phone_left' } });
    assert.deepEqual(left.detail, { from: 'board', consent: 'promo-2026-12' });
    assert.equal(left.placeId, 'st_0019');
    // тепер ця людина потрапляє у вивантаження аудиторії
    assert.deepEqual(await audiencePhones(prisma, { kind: 'phone_left', q: SITE_PHONE.slice(-7) }), [SITE_PHONE]);

    // той самий номер у бронюванні з іншого браузера — та сама людина, подія booking
    const booking = { id: 2_000_000_000 + (Date.now() % 1000), route: 'Kyiv-Malyn', date: new Date('2026-12-05T00:00:00Z'), departureTime: '08:00', seats: 2, createdAt: new Date('2026-12-02T10:00:00Z') };
    const merged = await linkBookingVisitor(prisma, { clientId: `${P}-site-0002`, phone: SITE_PHONE, name: 'Тест Сайт', booking });
    assert.equal(merged, v.id);
    const after = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: v.id }, include: { identities: true, person: true } });
    assert.deepEqual(after.kinds, ['booking', 'phone_left', 'sticker_scan']);
    assert.equal(after.identities.filter((i) => i.source === 'web').length, 2);
    // імʼя з бронювання дописується Person, який слот створив без імені
    assert.equal(after.person?.fullName, 'Тест Сайт');
    await prisma.peopleEvent.deleteMany({ where: { externalEventId: `booking:${booking.id}` } });

    // новий браузер, якого база ще не бачила (скан ще не перенесено), одразу лишає новий номер: одна нова людина
    await cleanup(prisma);
    const fresh = `${P}-site-0003`;
    await request(server).post('/people/phone').set('Content-Type', 'application/json').send({ clientId: fresh, phone: SITE_PHONE, consent: true }).expect(201);
    const ident = await prisma.peopleIdentity.findUniqueOrThrow({ where: { source_externalId: { source: 'web', externalId: fresh } } });
    const born = await prisma.peopleVisitor.findUniqueOrThrow({ where: { id: ident.visitorId }, include: { identities: true, person: true } });
    assert.deepEqual(born.identities.map((i) => `${i.source}:${i.linkedVia}`).sort(), ['phone:phone', 'web:first']);
    assert.equal(born.person?.phoneNormalized, SITE_PHONE);
    assert.deepEqual(born.kinds, ['phone_left']);
    assert.equal(born.firstKind, 'phone_left');
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
});
