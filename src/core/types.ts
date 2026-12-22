import type { AppConfig } from './config.js';
import type { DbClient } from '../db/client.js';

export type RuntimeName = 'cloudflare-workers' | 'docker';

export type AuthScope = 'read' | 'write' | 'mcp';

export type AppVariables = {
  db: DbClient;
  config: AppConfig;
  runtime: RuntimeName;
  userId?: string;
  userEmail?: string;
  authType?: 'jwt' | 'api_token';
  scopes?: AuthScope[];
  tokenId?: string;
};

export interface AppBindings {
  Bindings: Record<string, unknown>;
  Variables: AppVariables;
}
