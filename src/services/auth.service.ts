import { and, desc, eq, isNull } from 'drizzle-orm';
import { API_TOKEN_PREFIX } from '../auth/middleware.js';
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../auth/crypto.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../auth/jwt.js';
import type { AppConfig } from '../core/config.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../core/errors.js';
import { normalizeTimezone, nowUtcIso } from '../core/time.js';
import type { AuthScope } from '../core/types.js';
import type { DbClient } from '../db/client.js';
import { apiTokens, refreshTokens, users } from '../db/schema.js';

export interface PublicUser {
  id: string;
  email: string;
  display_name: string | null;
  default_timezone: string;
  created_at: string;
  updated_at: string;
}

export interface AuthTokenPairResponse {
  user: PublicUser;
  access_token: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

export interface PublicApiToken {
  id: string;
  name: string;
  scopes: AuthScope[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    email: row.email,
    display_name: row.displayName,
    default_timezone: row.defaultTimezone,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function parseScopesList(raw: string): AuthScope[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (s): s is AuthScope => s === 'read' || s === 'write' || s === 'mcp',
      );
    }
  } catch {
    // ignore
  }
  return [];
}

async function issueTokenPair(
  db: DbClient,
  config: AppConfig,
  user: typeof users.$inferSelect,
  deviceName?: string,
): Promise<AuthTokenPairResponse> {
  const refreshId = crypto.randomUUID();
  const [{ token: accessToken, expiresIn }, refresh] = await Promise.all([
    signAccessToken({ userId: user.id, email: user.email }, config),
    signRefreshToken({ userId: user.id, email: user.email, jti: refreshId }, config),
  ]);
  const refreshHash = await sha256Hex(refresh.token);

  await db.insert(refreshTokens).values({
    id: refreshId,
    userId: user.id,
    tokenHash: refreshHash,
    deviceName: deviceName?.trim() || null,
    expiresAt: refresh.expiresAt,
    revokedAt: null,
    createdAt: nowUtcIso(),
  });

  return {
    user: toPublicUser(user),
    access_token: accessToken,
    refresh_token: refresh.token,
    token_type: 'Bearer',
    expires_in: expiresIn,
  };
}

export async function registerUser(
  db: DbClient,
  config: AppConfig,
  input: {
    email: string;
    password: string;
    display_name?: string;
    default_timezone?: string;
    invite_code?: string;
    device_name?: string;
  },
): Promise<AuthTokenPairResponse> {
  if (!config.allowRegistration) {
    throw new ForbiddenError('Registration is disabled on this instance');
  }
  if (config.inviteCode && input.invite_code !== config.inviteCode) {
    throw new ForbiddenError('Invalid or missing invite code');
  }

  const email = normalizeEmail(input.email);
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  const now = nowUtcIso();
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(input.password);
  const newUser: typeof users.$inferInsert = {
    id: userId,
    email,
    passwordHash,
    displayName: input.display_name?.trim() || null,
    defaultTimezone: normalizeTimezone(input.default_timezone, 'UTC'),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.insert(users).values(newUser);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique')) {
      throw new ConflictError('An account with this email already exists');
    }
    throw err;
  }

  const userRow: typeof users.$inferSelect = {
    id: userId,
    email,
    passwordHash,
    displayName: newUser.displayName ?? null,
    defaultTimezone: newUser.defaultTimezone ?? 'UTC',
    createdAt: now,
    updatedAt: now,
  };

  return issueTokenPair(db, config, userRow, input.device_name);
}

export async function loginUser(
  db: DbClient,
  config: AppConfig,
  input: {
    email: string;
    password: string;
    device_name?: string;
  },
): Promise<AuthTokenPairResponse> {
  const email = normalizeEmail(input.email);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    throw new UnauthorizedError('Invalid email or password');
  }

  return issueTokenPair(db, config, user, input.device_name);
}

export async function refreshSession(
  db: DbClient,
  config: AppConfig,
  input: { refresh_token: string; device_name?: string },
): Promise<AuthTokenPairResponse> {
  const payload = await verifyRefreshToken(input.refresh_token, config);
  const tokenHash = await sha256Hex(input.refresh_token);

  const [stored] = await db
    .select()
    .from(refreshTokens)
    .where(
      and(
        eq(refreshTokens.tokenHash, tokenHash),
        eq(refreshTokens.userId, payload.userId),
      ),
    )
    .limit(1);

  if (!stored || stored.revokedAt) {
    throw new UnauthorizedError('Refresh token is invalid or revoked');
  }
  if (new Date(stored.expiresAt).getTime() <= Date.now()) {
    throw new UnauthorizedError('Refresh token has expired');
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, payload.userId))
    .limit(1);
  if (!user) {
    throw new UnauthorizedError('User no longer exists');
  }

  // Rotate: revoke old refresh token
  await db
    .update(refreshTokens)
    .set({ revokedAt: nowUtcIso() })
    .where(and(eq(refreshTokens.id, stored.id), isNull(refreshTokens.revokedAt)));

  return issueTokenPair(
    db,
    config,
    user,
    input.device_name ?? stored.deviceName ?? undefined,
  );
}

export async function logoutSession(
  db: DbClient,
  userId: string,
  refreshToken?: string,
): Promise<{ revoked: boolean }> {
  if (!refreshToken) {
    return { revoked: false };
  }
  const tokenHash = await sha256Hex(refreshToken);
  const [stored] = await db
    .select({ id: refreshTokens.id })
    .from(refreshTokens)
    .where(
      and(
        eq(refreshTokens.tokenHash, tokenHash),
        eq(refreshTokens.userId, userId),
        isNull(refreshTokens.revokedAt),
      ),
    )
    .limit(1);

  if (!stored) {
    return { revoked: false };
  }

  await db
    .update(refreshTokens)
    .set({ revokedAt: nowUtcIso() })
    .where(eq(refreshTokens.id, stored.id));

  return { revoked: true };
}

export async function getUserProfile(db: DbClient, userId: string): Promise<PublicUser> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    throw new NotFoundError('User not found');
  }
  return toPublicUser(user);
}

export async function getUserTimezone(db: DbClient, userId: string): Promise<string> {
  const [row] = await db
    .select({ defaultTimezone: users.defaultTimezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.defaultTimezone || 'UTC';
}

export async function createApiToken(
  db: DbClient,
  userId: string,
  input: {
    name: string;
    scopes?: AuthScope[];
    expires_in_days?: number;
  },
): Promise<{ token: string; token_info: PublicApiToken }> {
  const scopes: AuthScope[] =
    input.scopes && input.scopes.length > 0 ? input.scopes : ['read', 'write', 'mcp'];
  const rawToken = generateOpaqueToken(API_TOKEN_PREFIX);
  const tokenHash = await sha256Hex(rawToken);
  const now = nowUtcIso();
  const id = crypto.randomUUID();
  const expiresAt = input.expires_in_days
    ? new Date(Date.now() + input.expires_in_days * 86_400_000).toISOString()
    : null;

  await db.insert(apiTokens).values({
    id,
    userId,
    name: input.name.trim(),
    tokenHash,
    scopes: JSON.stringify(scopes),
    lastUsedAt: null,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  });

  return {
    token: rawToken,
    token_info: {
      id,
      name: input.name.trim(),
      scopes,
      last_used_at: null,
      expires_at: expiresAt,
      revoked_at: null,
      created_at: now,
    },
  };
}

export async function listApiTokens(
  db: DbClient,
  userId: string,
): Promise<PublicApiToken[]> {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    scopes: parseScopesList(row.scopes),
    last_used_at: row.lastUsedAt,
    expires_at: row.expiresAt,
    revoked_at: row.revokedAt,
    created_at: row.createdAt,
  }));
}

export async function revokeApiToken(
  db: DbClient,
  userId: string,
  tokenId: string,
): Promise<{ id: string; revoked_at: string }> {
  const [existing] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('API token not found');
  }
  const revokedAt = existing.revokedAt ?? nowUtcIso();
  if (!existing.revokedAt) {
    await db
      .update(apiTokens)
      .set({ revokedAt })
      .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)));
  }
  return { id: tokenId, revoked_at: revokedAt };
}
