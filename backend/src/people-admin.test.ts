/**
 * Вкладка «Люди» без бази (Docs/people.md): розбір фільтра з рядка запиту, умова SQL (київський час першого візиту,
 * година через північ, пошук), аудиторія для Google Ads і Meta, адмін-доступ до маршрутів.
 * Запити на справжньому Postgres — people.integration.test.ts.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { audienceCsv, browserTail, parsePeopleFilter, parsePeopleSort, peopleWhere } from './people/admin';

test('фільтр: зрозуміле береться, сміття ігнорується', () => {
  assert.deepEqual(
    parsePeopleFilter({
      active: '30',
      firstFrom: '2026-11-01',
      firstTo: '2026-11-31x',
      hourFrom: '22',
      hourTo: '3',
      wd: '6,7,7,9',
      firstKind: 'sticker_scan',
      kind: 'ad_completed',
      source: 'liveshop',
      place: 'shablya',
      city: 'Malyn',
      minEvents: '3',
      minDays: '1',
      phone: 'yes',
      q: ' 0679 ',
    }),
    {
      activeDays: 30,
      firstFrom: '2026-11-01',
      firstHourFrom: 22,
      firstHourTo: 3,
      firstWeekdays: [6, 7],
      firstKind: 'sticker_scan',
      kind: 'ad_completed',
      source: 'liveshop',
      placeId: 'shablya',
      city: 'Malyn',
      minEvents: 3,
      phone: 'yes',
      q: '0679',
    },
  );
  assert.deepEqual(parsePeopleFilter({ hourFrom: '24', wd: '1,2,3,4,5,6,7', place: 'a b', phone: 'maybe', active: '-1' }), {});
  assert.equal(parsePeopleSort('events'), 'events');
  assert.equal(parsePeopleSort('drop table'), 'last');
});

test('умова SQL: година через північ, день тижня й дата — за Києвом; пошук номером, імʼям, #id', () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const w = peopleWhere({ activeDays: 7, firstHourFrom: 22, firstHourTo: 3, firstWeekdays: [6, 7], firstFrom: '2026-11-01' }, now);
  assert.match(w.sql, /AT TIME ZONE 'Europe\/Kyiv'/);
  assert.match(w.sql, />= \? OR .* <= \?/);
  assert.match(w.sql, /isodow/);
  assert.deepEqual(w.values, [new Date('2026-11-25T10:00:00Z'), '2026-11-01', 22, 3, [6, 7]]);
  assert.match(peopleWhere({ firstHourFrom: 8, firstHourTo: 11 }).sql, /BETWEEN/);

  const phone = peopleWhere({ q: '+38 067 955' });
  assert.match(phone.sql, /"phoneNormalized" LIKE/);
  assert.deepEqual(phone.values, ['%38067955%']);
  const name = peopleWhere({ q: 'Оле_на%' });
  assert.match(name.sql, /ILIKE/);
  assert.deepEqual(name.values, ['%Оле\\_на\\%%']);
  assert.deepEqual(peopleWhere({ q: '#12' }).values, [12]);
  assert.deepEqual(peopleWhere({ q: '12' }).values, [12]);
  // «#cd41» з віджета / адмінки наклейок — хвіст id браузера
  const tail = peopleWhere({ q: '#CD41' });
  assert.match(tail.sql, /"PeopleIdentity" i .* 'web' .* LIKE/);
  assert.doesNotMatch(tail.sql, /fullName/);
  assert.deepEqual(tail.values, ['%cd41']);
  const four = peopleWhere({ q: '#1234' });
  assert.match(four.sql, /v\.id = \? OR EXISTS/);
  assert.deepEqual(four.values, [1234, '%1234']);
  const bare = peopleWhere({ q: 'cd41' });
  assert.match(bare.sql, /fullName" ILIKE \? OR EXISTS/);
  assert.deepEqual(bare.values, ['%cd41%', '%cd41']);
  assert.equal(browserTail('Олена'), null);
  assert.equal(browserTail('Anna'), null);
  assert.equal(browserTail('#ab'), null);
  assert.equal(browserTail('3f2a9c1e-0b7d-4c55-9e1a-2b6f8d0ccd41'), '3f2a9c1e-0b7d-4c55-9e1a-2b6f8d0ccd41');
  assert.match(peopleWhere({ phone: 'no' }).sql, /IS NULL/);
});

test('і транспорт, і заклади; пошук «№1100» — номер пасажира транспорту в місті', () => {
  assert.deepEqual(parsePeopleFilter({ both: 'yes' }), { both: true });
  assert.deepEqual(parsePeopleFilter({ both: '1' }), {});
  assert.match(peopleWhere({ both: true }).sql, /'web' = ANY\(v\."sources"\) AND 'liveshop' = ANY\(v\."sources"\)/);
  const no = peopleWhere({ q: '№ 1100' });
  assert.match(no.sql, /"StickerPerson"/);
  assert.match(no.sql, /row_number\(\) OVER \(PARTITION BY "cityCode" ORDER BY id\)/);
  assert.deepEqual(no.values, [1100]);
  // у фільтрі міста — номер саме в ньому
  assert.deepEqual(peopleWhere({ q: '№1100', city: 'Korosten' }).values, ['Korosten', 1100, 'Korosten']);
});

test('аудиторія: лише українські номери, без повторів, SHA-256 у форматі платформи', () => {
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
  const google = audienceCsv(['380679551952', '380679551952', '123', '48600100200'], 'google');
  assert.equal(google, `Phone\n${sha('+380679551952')}\n`);
  assert.equal(audienceCsv(['380679551952'], 'meta'), `phone\n${sha('380679551952')}\n`);
  assert.equal(audienceCsv([], 'meta'), 'phone\n');
});

test('маршрути вкладки «Люди» — лише для адміна', async () => {
  const server = await listenLocal(createApp({ prisma: {} as unknown as PrismaClient, adminPassword: 'people-admin-test' }));
  for (const path of ['/admin/people', '/admin/people/overview', '/admin/people/places', '/admin/people/5', '/admin/people/audience.csv']) {
    await request(server).get(path).expect(401);
  }
});
