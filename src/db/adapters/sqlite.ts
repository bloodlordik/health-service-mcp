import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import * as schema from '../schema.js';
import type { DbClient } from '../client.js';

export interface SqliteDbHandle {
  db: DbClient;
  client: Client;
  migrate: (migrationsFolder?: string) => Promise<void>;
  close: () => void;
}

function isMemoryUrl(url: string): boolean {
  return url === ':memory:' || url.startsWith('file::memory:');
}

function ensureFileParentDir(url: string): void {
  if (!url.startsWith('file:') || isMemoryUrl(url)) return;
  const rawPath = url.slice('file:'.length).split('?')[0] ?? '';
  if (!rawPath) return;
  const fullPath = resolve(rawPath);
  mkdirSync(dirname(fullPath), { recursive: true });
}

export function createSqliteClient(url: string): Client {
  ensureFileParentDir(url);
  return createClient({ url });
}

export async function initSqlitePragmas(client: Client, url: string): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON;');
  if (!isMemoryUrl(url) && url.startsWith('file:')) {
    await client.execute('PRAGMA journal_mode = WAL;');
  }
}

export async function createSqliteDb(url: string): Promise<SqliteDbHandle> {
  const client = createSqliteClient(url);
  await initSqlitePragmas(client, url);
  const rawDb = drizzle(client, { schema });
  return {
    db: rawDb as unknown as DbClient,
    client,
    async migrate(migrationsFolder = './src/db/migrations') {
      await migrate(rawDb, { migrationsFolder });
      await initSqlitePragmas(client, url);
    },
    close() {
      client.close();
    },
  };
}
