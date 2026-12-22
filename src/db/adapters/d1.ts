import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../schema.js';
import type { DbClient } from '../client.js';

export function createD1Db(d1: D1Database): DbClient {
  return drizzle(d1, { schema }) as unknown as DbClient;
}
