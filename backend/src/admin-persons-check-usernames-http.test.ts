/**
 * HTTP: POST /admin/persons/check-usernames перевіряє людей порціями (новіші спершу), а не всю базу за раз:
 * поки йде перевірка, Telethon-сесію тримає вона, і слухач обідів / Джура стоять (08.12.2026 — пів години).
 */
import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { listenLocal } from './http-test-server';
import { createApp } from './create-app';
import { adminAuthToken } from './middleware/require-admin';
import { CHECK_USERNAMES_BATCH } from './routes/admin-persons';

const resolveUsername = vi.hoisted(() => vi.fn<(phone: string) => Promise<string | null>>());
const floodLeft = vi.hoisted(() => vi.fn<() => string | null>(() => null));

vi.mock('./telegram', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./telegram')>()),
  resolveUsernameByPhoneFromTelegram: resolveUsername,
  resolvePhoneFloodLeft: floodLeft,
}));

const TEST_ADMIN_PASSWORD = 'http-test-admin-password-cu3';
const AUTH = adminAuthToken(TEST_ADMIN_PASSWORD);

type Args = { where?: Record<string, unknown>; orderBy?: unknown; take?: number; data?: unknown };

async function makeApp(rows: Array<{ id: number; phoneNormalized: string }>, remaining: number) {
  const findMany = vi.fn(async (_args: Args) => rows);
  const count = vi.fn(async (_args: Args) => remaining);
  const update = vi.fn(async (args: Args) => args);
  const prisma = { person: { findMany, count, update } } as unknown as PrismaClient;
  const app = await listenLocal(createApp({ prisma, adminPassword: TEST_ADMIN_PASSWORD }));
  return { app, findMany, count, update };
}

afterEach(() => {
  resolveUsername.mockReset();
  floodLeft.mockReset();
  floodLeft.mockReturnValue(null);
});

test('check-usernames: одна порція від новіших, технічні номери не беремо, курсор на наступну', async () => {
  resolveUsername.mockResolvedValueOnce('new_user');
  const { app, findMany, count, update } = await makeApp([{ id: 900, phoneNormalized: '380671112233' }], 40);

  const res = await request(app).post('/admin/persons/check-usernames').set('Authorization', AUTH).send({}).expect(200);

  expect(res.body).toEqual({ total: 1, updated: 1, remaining: 40, nextBeforeId: 900 });
  const args = findMany.mock.calls[0][0];
  expect(args.take).toBe(CHECK_USERNAMES_BATCH);
  expect(args.orderBy).toEqual({ id: 'desc' });
  expect(args.where).toMatchObject({
    telegramChatId: null,
    NOT: [{ phoneNormalized: { startsWith: '3800100' } }, { phoneNormalized: { startsWith: '380000' } }],
  });
  expect(args.where).not.toHaveProperty('id');
  expect(count.mock.calls[0][0].where).toMatchObject({ id: { lt: 900 } });
  expect(update).toHaveBeenCalledWith({ where: { id: 900 }, data: { telegramUsername: 'new_user' } });
  expect(resolveUsername).toHaveBeenCalledWith('380671112233');
});

test('check-usernames: beforeId продовжує з місця, де зупинилась попередня порція', async () => {
  resolveUsername.mockResolvedValue(null);
  const { app, findMany } = await makeApp([{ id: 870, phoneNormalized: '380501112233' }], 0);

  const res = await request(app)
    .post('/admin/persons/check-usernames')
    .set('Authorization', AUTH)
    .send({ beforeId: 900 })
    .expect(200);

  expect(findMany.mock.calls[0][0].where).toMatchObject({ id: { lt: 900 } });
  expect(res.body).toEqual({ total: 1, updated: 0, remaining: 0, nextBeforeId: null });
});

test('check-usernames: порожня черга не ходить у Telegram', async () => {
  const { app, count } = await makeApp([], 0);
  const res = await request(app).post('/admin/persons/check-usernames').set('Authorization', AUTH).send({}).expect(200);
  expect(res.body).toEqual({ total: 0, updated: 0, remaining: 0, nextBeforeId: null });
  expect(count).not.toHaveBeenCalled();
  expect(resolveUsername).not.toHaveBeenCalled();
});

test('check-usernames: Telegram обмежив пошук — 429 одразу, у Telegram не ходимо', async () => {
  floodLeft.mockReturnValue('flood_wait:7200');
  const { app, findMany } = await makeApp([{ id: 900, phoneNormalized: '380671112233' }], 0);

  const res = await request(app).post('/admin/persons/check-usernames').set('Authorization', AUTH).send({}).expect(429);

  expect(res.body.error).toContain('ще ≈ 2 год');
  expect(findMany).not.toHaveBeenCalled();
  expect(resolveUsername).not.toHaveBeenCalled();
});

test('check-usernames: обмеження посеред порції — зупинка без «не знайдено» для решти', async () => {
  floodLeft.mockReturnValueOnce(null).mockReturnValue('flood_wait:600');
  resolveUsername.mockResolvedValue(null);
  const { app, update } = await makeApp(
    [
      { id: 900, phoneNormalized: '380671112233' },
      { id: 899, phoneNormalized: '380671112234' },
    ],
    10,
  );

  const res = await request(app).post('/admin/persons/check-usernames').set('Authorization', AUTH).send({}).expect(429);

  expect(res.body.error).toContain('Цього разу оновлено @username: 0.');
  expect(resolveUsername).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
});

test('check-usernames: без адмін-токена 401', async () => {
  const { app } = await makeApp([], 0);
  await request(app).post('/admin/persons/check-usernames').send({}).expect(401);
});
