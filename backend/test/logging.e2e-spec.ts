import { expect, it, vi } from 'vitest';
import { LogLevel } from '../src/config/env.validation.js';
import { createTestApp, path } from './test-app.js';

const STALE_COOKIE = 'cookie-left-by-the-cookie-based-version';

it('keeps auth tokens out of the request logs', async () => {
  const write = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation(() => true);
  const t = await createTestApp({ logLevel: LogLevel.Info });
  const signedUp = await t.http().post(path.signUp).send({
    email: 'logs@example.com',
    name: 'Ada Lovelace',
    password: 'Analytical#1',
  });
  const { accessToken, refreshToken } = signedUp.body as {
    accessToken: string;
    refreshToken: string;
  };

  await t
    .http()
    .get(path.me)
    .set('Authorization', `Bearer ${accessToken}`)
    .set('Cookie', `refresh_token=${STALE_COOKIE}`)
    .expect(200);
  const refreshed = await t
    .http()
    .post(path.refresh)
    .send({ refreshToken })
    .expect(200);
  await t.close();
  const output = write.mock.calls.map(([chunk]) => String(chunk)).join('');
  write.mockRestore();

  expect(output).toContain(path.me);
  expect(output).toContain(path.refresh);
  for (const token of [
    STALE_COOKIE,
    accessToken,
    refreshToken,
    (refreshed.body as { accessToken: string }).accessToken,
    (refreshed.body as { refreshToken: string }).refreshToken,
  ]) {
    expect(output).not.toContain(token);
  }
});
