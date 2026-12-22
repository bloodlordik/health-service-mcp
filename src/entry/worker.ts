import { Hono } from 'hono';
import { createApp } from '../api/app.js';
import { parseConfig, type RawEnv } from '../core/config.js';
import type { AppBindings } from '../core/types.js';
import { createD1Db } from '../db/adapters/d1.js';

interface WorkerEnv extends RawEnv {
  DB: D1Database;
}

const apiApp = createApp();
const root = new Hono<{ Bindings: WorkerEnv; Variables: AppBindings['Variables'] }>();

root.use('*', async (c, next) => {
  c.set('db', createD1Db(c.env.DB));
  c.set('config', parseConfig(c.env));
  c.set('runtime', 'cloudflare-workers');
  await next();
});

root.route('/', apiApp);

export default {
  fetch: root.fetch,
};
