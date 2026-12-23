import { and, eq, isNull } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { ForbiddenError, UnauthorizedError } from '../core/errors.js';
import { nowUtcIso } from '../core/time.js';
import type { AppBindings, AuthScope } from '../core/types.js';
import { apiTokens, users } from '../db/schema.js';
import { sha256Hex } from './crypto.js';
import { verifyAccessToken } from './jwt.js';

export const API_TOKEN_PREFIX = 'hh_live_';

function parseScopes(raw: string): AuthScope[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (s): s is AuthScope => s === 'read' || s === 'write' || s === 'mcp',
      );
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export const authMiddleware = createMiddleware<AppBindings>(async (c, next) => {
  const header = c.req.header('Authorization') ?? c.req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization Bearer header');
  }
  const rawToken = header.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new UnauthorizedError('Empty bearer token');
  }

  const db = c.get('db');
  const config = c.get('config');

  if (rawToken.startsWith(API_TOKEN_PREFIX)) {
    const tokenHash = await sha256Hex(rawToken);
    const [row] = await db
      .select({
        tokenId: apiTokens.id,
        userId: apiTokens.userId,
        scopes: apiTokens.scopes,
        expiresAt: apiTokens.expiresAt,
        revokedAt: apiTokens.revokedAt,
        email: users.email,
      })
      .from(apiTokens)
      .innerJoin(users, eq(apiTokens.userId, users.id))
      .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
      .limit(1);

    if (!row) {
      throw new UnauthorizedError('Invalid or revoked API token');
    }
    if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) {
      throw new UnauthorizedError('API token has expired');
    }

    // Best-effort update of last_used_at
    try {
      await db
        .update(apiTokens)
        .set({ lastUsedAt: nowUtcIso() })
        .where(eq(apiTokens.id, row.tokenId));
    } catch {
      // ignore non-critical timestamp write failure
    }

    c.set('userId', row.userId);
    c.set('userEmail', row.email);
    c.set('authType', 'api_token');
    c.set('scopes', parseScopes(row.scopes));
    c.set('tokenId', row.tokenId);
    await next();
    return;
  }

  const payload = await verifyAccessToken(rawToken, config);
  c.set('userId', payload.userId);
  c.set('userEmail', payload.email);
  c.set('authType', 'jwt');
  c.set('scopes', ['read', 'write', 'mcp']);
  await next();
});

export function requireScope(scope: AuthScope) {
  return createMiddleware<AppBindings>(async (c, next) => {
    const scopes = c.get('scopes') ?? [];
    if (!scopes.includes(scope)) {
      throw new ForbiddenError(`Token missing required scope: "${scope}"`);
    }
    await next();
  });
}

export const requireJwtSession = createMiddleware<AppBindings>(async (c, next) => {
  if (c.get('authType') !== 'jwt') {
    throw new ForbiddenError('Token management requires a user login session (JWT)');
  }
  await next();
});

export const requireRestMethodScope = createMiddleware<AppBindings>(async (c, next) => {
  const method = c.req.method.toUpperCase();
  const requiredScope: AuthScope =
    method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? 'read' : 'write';
  const scopes = c.get('scopes') ?? [];
  if (!scopes.includes(requiredScope)) {
    throw new ForbiddenError(`Token missing required scope: "${requiredScope}"`);
  }
  await next();
});

export function getAuthUserId(c: { get: (key: 'userId') => string | undefined }): string {
  const userId = c.get('userId');
  if (!userId) {
    throw new UnauthorizedError('Authentication required');
  }
  return userId;
}
