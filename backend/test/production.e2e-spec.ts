import { afterAll, beforeAll, describe, it } from 'vitest';
import { NodeEnv } from '../src/config/env.validation.js';
import { createTestApp, path, type TestApp } from './test-app.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ nodeEnv: NodeEnv.Production });
});

afterAll(async () => {
  await t.close();
});

describe('production mode', () => {
  it('does not serve the API docs', async () => {
    await t.http().get(path.docs).expect(404);
  });
});
