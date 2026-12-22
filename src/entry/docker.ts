import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from '../api/app.js';
import { parseConfig } from '../core/config.js';
import type { AppBindings } from '../core/types.js';
import { createSqliteDb } from '../db/adapters/sqlite.js';

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const handle = await createSqliteDb(config.databaseUrl);

  const migrationsDir = resolve(process.cwd(), 'src/db/migrations');
  if (existsSync(migrationsDir)) {
    await handle.migrate(migrationsDir);
    console.log(`[health-hub] Migrations applied from ${migrationsDir}`);
  } else {
    console.warn(`[health-hub] Migrations directory not found: ${migrationsDir}`);
  }

  const apiApp = createApp();
  const root = new Hono<AppBindings>();

  root.use('*', async (c, next) => {
    c.set('db', handle.db);
    c.set('config', config);
    c.set('runtime', 'docker');
    await next();
  });

  root.route('/', apiApp);

  const server = serve(
    {
      fetch: root.fetch,
      port: config.port,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(`[health-hub] Listening on http://0.0.0.0:${info.port} (runtime=docker)`);
    },
  );

  const shutdown = () => {
    console.log('[health-hub] Shutting down...');
    server.close(() => {
      handle.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[health-hub] Fatal startup error:', err);
  process.exit(1);
});
