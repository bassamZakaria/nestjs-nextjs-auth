import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CookieName } from '../src/auth/auth-cookies.js';
import { SessionsService } from '../src/auth/sessions.service.js';
import { MAX_FAILED_LOGINS } from '../src/users/users.service.js';
import { cookieValue, createTestApp, path, type TestApp } from './test-app.js';

const PASSWORD = 'Analytical#1';
const USER_AGENT = 'Mozilla/5.0 (Test)';

let t: TestApp;
let emailCounter = 0;
const uniqueEmail = () => `db-user${++emailCounter}@example.com`;

const signUp = (email = uniqueEmail()) =>
  t
    .http()
    .post(path.signUp)
    .set('User-Agent', USER_AGENT)
    .send({ email, name: 'Grace Hopper', password: PASSWORD });

const signIn = (email: string, password = PASSWORD) =>
  t.http().post(path.signIn).send({ email, password });

const accountPath = path.logout.replace('logout', 'account');

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.close();
});

describe('indexes', () => {
  it('indexes sessions by userId', async () => {
    const indexes = await t.sessions.collection.indexes();
    expect(indexes.some((index) => index.key.userId === 1)).toBe(true);
  });

  it('makes email unique with a case-insensitive collation', async () => {
    const indexes = await t.users.collection.indexes();
    const email = indexes.find((index) => index.name === 'email_unique_ci');
    expect(email).toMatchObject({
      unique: true,
      collation: { locale: 'en', strength: 2 },
    });
  });

  it('rejects a case variant even when it bypasses the lowercase setter', async () => {
    const email = uniqueEmail();
    await signUp(email).expect(201);

    await expect(
      t.users.collection.insertOne({
        email: email.toUpperCase(),
        name: 'Raw insert',
        passwordHash: 'x',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe('session fields', () => {
  it('records the device, the timestamps and no grace data on sign-up', async () => {
    const response = await signUp().expect(201);
    const sessionId = cookieValue(response, CookieName.Refresh)!.split('.')[0];

    const session = await t.sessions.findById(sessionId).lean();

    expect(session).toMatchObject({
      userAgent: USER_AGENT,
      ip: expect.any(String),
      lastUsedAt: expect.any(Date),
      createdAt: expect.any(Date),
      previousHash: null,
      rotatedAt: null,
    });
  });

  it('sets previousHash, rotatedAt and lastUsedAt on refresh', async () => {
    const response = await signUp().expect(201);
    const refresh = cookieValue(response, CookieName.Refresh)!;
    const sessionId = refresh.split('.')[0];
    const before = await t.sessions.findById(sessionId).lean();

    await t
      .http()
      .post(path.refresh)
      .set('Cookie', `${CookieName.Refresh}=${refresh}`)
      .expect(200);

    const after = await t.sessions.findById(sessionId).lean();
    expect(after?.previousHash).toBe(before?.tokenHash);
    expect(after?.rotatedAt).toBeInstanceOf(Date);
    expect(after!.lastUsedAt.getTime()).toBeGreaterThanOrEqual(
      before!.lastUsedAt.getTime(),
    );
  });
});

describe('atomic sign-up', () => {
  it('leaves no user behind when the session insert fails', async () => {
    const email = uniqueEmail();
    const sessions = t.app.get(SessionsService);
    const spy = vi
      .spyOn(sessions, 'create')
      .mockRejectedValueOnce(new Error('session insert failed'));

    await signUp(email).expect(500);

    spy.mockRestore();
    expect(await t.users.countDocuments({ email })).toBe(0);
    await signUp(email).expect(201);
  });
});

describe('DELETE /api/auth/account', () => {
  it('needs a signed-in user', async () => {
    await t.http().delete(accountPath).expect(401);
  });

  it('deletes the user and every one of their sessions, and clears the cookies', async () => {
    const email = uniqueEmail();
    const signedUp = await signUp(email).expect(201);
    await signIn(email).expect(200);
    const user = await t.users.findOne({ email }).lean();
    expect(await t.sessions.countDocuments({ userId: user!._id })).toBe(2);

    const response = await t
      .http()
      .delete(accountPath)
      .set(
        'Cookie',
        `${CookieName.Access}=${cookieValue(signedUp, CookieName.Access)}`,
      )
      .expect(204);

    expect(await t.users.countDocuments({ email })).toBe(0);
    expect(await t.sessions.countDocuments({ userId: user!._id })).toBe(0);
    expect(cookieValue(response, CookieName.Access)).toBe('');
  });
});

describe('failed sign-in tracking', () => {
  it('counts failures and resets the count on success', async () => {
    const email = uniqueEmail();
    await signUp(email).expect(201);

    await signIn(email, 'Wrong#Password1').expect(401);
    await signIn(email, 'Wrong#Password1').expect(401);
    const failing = await t.users
      .findOne({ email })
      .select('+failedLogins')
      .lean();
    expect(failing?.failedLogins).toBe(2);

    await signIn(email).expect(200);
    const cleared = await t.users
      .findOne({ email })
      .select('+failedLogins')
      .lean();
    expect(cleared?.failedLogins).toBe(0);
  });

  it(`locks the account after ${MAX_FAILED_LOGINS} failures with the same 401, even for the right password`, async () => {
    const email = uniqueEmail();
    await signUp(email).expect(201);

    for (let attempt = 0; attempt < MAX_FAILED_LOGINS; attempt++) {
      await signIn(email, 'Wrong#Password1').expect(401);
    }
    const locked = await t.users
      .findOne({ email })
      .select('+lockedUntil')
      .lean();
    expect(locked?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());

    const response = await signIn(email).expect(401);
    const unknown = await signIn('nobody@example.com').expect(401);
    expect(response.body).toEqual(unknown.body);

    await t.users.updateOne({ email }, { $set: { lockedUntil: new Date(0) } });
    await signIn(email).expect(200);
  });
});
