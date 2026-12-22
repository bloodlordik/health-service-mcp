import { resolve } from 'node:path';
import { Hono } from 'hono';
import { createApp } from '../src/api/app.js';
import { parseConfig, type RawEnv } from '../src/core/config.js';
import type { AppBindings } from '../src/core/types.js';
import { createSqliteDb, type SqliteDbHandle } from '../src/db/adapters/sqlite.js';

export const TEST_JWT_SECRET = 'test-secret-key-that-is-at-least-32-characters-long!';

export interface TestContext {
  app: Hono<AppBindings>;
  handle: SqliteDbHandle;
  close: () => void;
}

export async function createTestApp(envOverrides: Partial<RawEnv> = {}): Promise<TestContext> {
  const config = parseConfig({
    JWT_SECRET: TEST_JWT_SECRET,
    ALLOW_REGISTRATION: 'true',
    ...envOverrides,
  });

  const handle = await createSqliteDb(':memory:');
  await handle.migrate(resolve(process.cwd(), 'src/db/migrations'));

  const apiApp = createApp();
  const root = new Hono<AppBindings>();
  root.use('*', async (c, next) => {
    c.set('db', handle.db);
    c.set('config', config);
    c.set('runtime', 'docker');
    await next();
  });
  root.route('/', apiApp);

  return {
    app: root,
    handle,
    close: () => handle.close(),
  };
}

export async function registerTestUser(
  app: Hono<AppBindings>,
  email = 'alice@example.com',
  password = 'StrongPassword123!',
  extra: Record<string, unknown> = {},
): Promise<{
  user: { id: string; email: string };
  access_token: string;
  refresh_token: string;
}> {
  const res = await app.request('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      display_name: 'Test User',
      default_timezone: 'Asia/Krasnoyarsk',
      ...extra,
    }),
  });
  if (res.status !== 201) {
    throw new Error(`Expected 201 on register, got ${res.status}: ${await res.text()}`);
  }
  return res.json();
}
