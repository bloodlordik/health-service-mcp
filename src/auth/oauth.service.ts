import { and, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../core/config.js';
import { nowUtcIso } from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { oauthAuthorizationCodes, refreshTokens, users } from '../db/schema.js';
import {
  constantTimeEqualString,
  generateOpaqueToken,
  sha256Base64Url,
  sha256Hex,
} from './crypto.js';
import { signAccessToken } from './jwt.js';

export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unsupported_grant_type';

export class OAuthError extends Error {
  public readonly statusCode: 400 | 401;
  public readonly oauthError: OAuthErrorCode;
  public readonly errorDescription: string;

  constructor(statusCode: 400 | 401, oauthError: OAuthErrorCode, errorDescription: string) {
    super(errorDescription);
    this.name = 'OAuthError';
    this.statusCode = statusCode;
    this.oauthError = oauthError;
    this.errorDescription = errorDescription;
  }
}

export const GOOGLE_ALLOWED_REDIRECT_PREFIXES: readonly string[] = [
  'https://oauth-redirect.googleusercontent.com/r/',
  'https://oauth-redirect-sandbox.googleusercontent.com/r/',
  'https://oauth-redirect-test.googleusercontent.com/r/',
  'https://oauth-redirect.googleusercontent.com/a/',
  'https://oauth-redirect-sandbox.googleusercontent.com/a/',
  'https://oauth-redirect-test.googleusercontent.com/a/',
];

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const OAUTH_DEVICE_NAME = 'Gemini OAuth';

export function resolvePublicBaseUrl(config: AppConfig, requestUrl: string): string {
  if (config.publicBaseUrl) {
    return config.publicBaseUrl;
  }
  return new URL(requestUrl).origin;
}

export function isAllowedRedirectUri(uri: string, extraPrefixes: string[] = []): boolean {
  const trimmed = uri.trim();
  if (!trimmed || trimmed !== uri) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }

  if (parsed.hash || parsed.username || parsed.password) {
    return false;
  }

  if (parsed.protocol === 'https:') {
    for (const prefix of GOOGLE_ALLOWED_REDIRECT_PREFIXES) {
      if (uri.startsWith(prefix) && parsed.href.startsWith(prefix)) {
        return true;
      }
    }
  }

  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    for (const rawPrefix of extraPrefixes) {
      const prefix = rawPrefix.trim();
      if (!prefix) continue;
      if (uri.startsWith(prefix) && parsed.href.startsWith(prefix)) {
        return true;
      }
    }
  }

  return false;
}

export function verifyOAuthClientId(clientId: string | undefined, config: AppConfig): boolean {
  if (!config.oauthClientId || !config.oauthClientSecret || !clientId) {
    return false;
  }
  return constantTimeEqualString(clientId, config.oauthClientId);
}

export function verifyOAuthClientCredentials(
  clientId: string | undefined,
  clientSecret: string | undefined,
  config: AppConfig,
): boolean {
  if (!config.oauthClientId || !config.oauthClientSecret) {
    return false;
  }
  if (clientId === undefined || clientSecret === undefined) {
    return false;
  }
  const idOk = constantTimeEqualString(clientId, config.oauthClientId);
  const secretOk = constantTimeEqualString(clientSecret, config.oauthClientSecret);
  return idOk && secretOk;
}

function tryDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

export function authenticateOAuthClient(
  authHeader: string | undefined,
  body: Record<string, string | undefined>,
  config: AppConfig,
): string {
  if (authHeader && authHeader.startsWith('Basic ')) {
    const encoded = authHeader.slice('Basic '.length).trim();
    let decoded: string;
    try {
      decoded = atob(encoded);
    } catch {
      throw new OAuthError(401, 'invalid_client', 'Malformed Basic authorization header');
    }
    const colonIdx = decoded.indexOf(':');
    if (colonIdx === -1) {
      throw new OAuthError(401, 'invalid_client', 'Malformed Basic authorization credentials');
    }
    const rawId = decoded.slice(0, colonIdx);
    const rawSecret = decoded.slice(colonIdx + 1);
    const decodedId = tryDecodeUriComponent(rawId);
    const decodedSecret = tryDecodeUriComponent(rawSecret);

    const rawValid = verifyOAuthClientCredentials(rawId, rawSecret, config);
    const decodedValid = verifyOAuthClientCredentials(decodedId, decodedSecret, config);
    if (!rawValid && !decodedValid) {
      throw new OAuthError(401, 'invalid_client', 'Invalid client credentials');
    }

    const authenticatedId = rawValid ? rawId : decodedId;
    if (body['client_id'] !== undefined && body['client_id'] !== '') {
      if (!constantTimeEqualString(body['client_id'], authenticatedId)) {
        throw new OAuthError(401, 'invalid_client', 'Mismatched client_id in request body');
      }
    }
    return authenticatedId;
  }

  const bodyClientId = body['client_id'];
  const bodyClientSecret = body['client_secret'];
  if (!verifyOAuthClientCredentials(bodyClientId, bodyClientSecret, config)) {
    throw new OAuthError(401, 'invalid_client', 'Invalid client credentials');
  }
  return bodyClientId!;
}

export interface ValidatedAuthorizeRequest {
  responseType: 'code';
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
}

export function validateAuthorizeRequest(
  params: Record<string, string | undefined>,
  config: AppConfig,
  options?: { requireResponseType?: boolean },
): ValidatedAuthorizeRequest {
  const requireResponseType = options?.requireResponseType ?? true;
  const responseTypeRaw = params['response_type'];
  const responseType =
    !responseTypeRaw && !requireResponseType ? 'code' : responseTypeRaw;
  const clientId = params['client_id'];
  const redirectUri = params['redirect_uri'];
  const codeChallenge = params['code_challenge'];
  const codeChallengeMethod = params['code_challenge_method'];
  const scopeRaw = params['scope'];
  const state = params['state'];

  if (!verifyOAuthClientId(clientId, config)) {
    throw new OAuthError(400, 'invalid_client', 'Invalid or unconfigured client_id');
  }
  if (!redirectUri || !isAllowedRedirectUri(redirectUri, config.oauthAllowedRedirectPrefixes)) {
    throw new OAuthError(400, 'invalid_request', 'Invalid or disallowed redirect_uri');
  }
  if (responseType !== 'code') {
    throw new OAuthError(400, 'invalid_request', 'response_type must be "code"');
  }
  if (!codeChallenge || !codeChallenge.trim()) {
    throw new OAuthError(400, 'invalid_request', 'Missing code_challenge');
  }
  if (codeChallengeMethod !== 'S256') {
    throw new OAuthError(400, 'invalid_request', 'code_challenge_method must be "S256"');
  }

  return {
    responseType: 'code',
    clientId: clientId!,
    redirectUri,
    state: state !== undefined && state !== '' ? state : undefined,
    codeChallenge: codeChallenge.trim(),
    codeChallengeMethod: 'S256',
    scope: scopeRaw?.trim() || 'mcp',
  };
}

export async function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string,
): Promise<boolean> {
  if (!codeVerifier || !codeChallenge) {
    return false;
  }
  const computed = await sha256Base64Url(codeVerifier);
  return constantTimeEqualString(computed, codeChallenge);
}

export async function createAuthorizationCode(
  db: DbClient,
  input: {
    userId: string;
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: 'S256';
    scope: string;
  },
): Promise<string> {
  const rawCode = generateOpaqueToken();
  const codeHash = await sha256Hex(rawCode);
  const now = nowUtcIso();
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();

  await db.insert(oauthAuthorizationCodes).values({
    codeHash,
    userId: input.userId,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: input.codeChallengeMethod,
    scope: input.scope || 'mcp',
    expiresAt,
    usedAt: null,
    createdAt: now,
  });

  return rawCode;
}

export interface OAuthTokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export async function exchangeAuthorizationCode(
  db: DbClient,
  config: AppConfig,
  input: {
    clientId: string;
    code?: string;
    redirectUri?: string;
    codeVerifier?: string;
  },
): Promise<OAuthTokenResponse> {
  if (!input.code || !input.redirectUri || !input.codeVerifier) {
    throw new OAuthError(
      400,
      'invalid_request',
      'Missing required parameters: code, redirect_uri, code_verifier',
    );
  }

  const codeHash = await sha256Hex(input.code);
  const [record] = await db
    .select()
    .from(oauthAuthorizationCodes)
    .where(eq(oauthAuthorizationCodes.codeHash, codeHash))
    .limit(1);

  if (!record || record.usedAt) {
    throw new OAuthError(400, 'invalid_grant', 'Authorization code is invalid or already used');
  }
  if (new Date(record.expiresAt).getTime() <= Date.now()) {
    throw new OAuthError(400, 'invalid_grant', 'Authorization code has expired');
  }
  if (!constantTimeEqualString(record.clientId, input.clientId)) {
    throw new OAuthError(400, 'invalid_grant', 'Authorization code was issued to another client');
  }
  if (!constantTimeEqualString(record.redirectUri, input.redirectUri)) {
    throw new OAuthError(400, 'invalid_grant', 'redirect_uri does not match authorization request');
  }
  if (record.codeChallengeMethod !== 'S256') {
    throw new OAuthError(400, 'invalid_grant', 'Unsupported code_challenge_method');
  }

  const pkceOk = await verifyPkceS256(input.codeVerifier, record.codeChallenge);
  if (!pkceOk) {
    throw new OAuthError(400, 'invalid_grant', 'Invalid PKCE code_verifier');
  }

  // Atomically mark authorization code as used (D1-safe single UPDATE with WHERE used_at IS NULL)
  const now = nowUtcIso();
  const updated = await db
    .update(oauthAuthorizationCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(oauthAuthorizationCodes.codeHash, codeHash),
        isNull(oauthAuthorizationCodes.usedAt),
      ),
    )
    .returning({ codeHash: oauthAuthorizationCodes.codeHash });

  if (updated.length === 0) {
    throw new OAuthError(400, 'invalid_grant', 'Authorization code has already been used');
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, record.userId))
    .limit(1);
  if (!user) {
    throw new OAuthError(400, 'invalid_grant', 'User no longer exists');
  }

  const { token: accessToken, expiresIn } = await signAccessToken(
    { userId: user.id, email: user.email },
    config,
  );

  // Use an opaque refresh token (not a JWT) so Persistent Linking can extend expires_at in DB
  const refreshToken = generateOpaqueToken();
  const refreshHash = await sha256Hex(refreshToken);
  const refreshExpiresAt = new Date(Date.now() + config.jwtRefreshTtlSec * 1000).toISOString();

  await db.insert(refreshTokens).values({
    id: crypto.randomUUID(),
    userId: user.id,
    tokenHash: refreshHash,
    deviceName: OAUTH_DEVICE_NAME,
    expiresAt: refreshExpiresAt,
    revokedAt: null,
    createdAt: now,
  });

  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope: record.scope || 'mcp',
  };
}

export async function refreshOAuthToken(
  db: DbClient,
  config: AppConfig,
  input: { refreshToken?: string },
): Promise<OAuthTokenResponse> {
  if (!input.refreshToken) {
    throw new OAuthError(400, 'invalid_request', 'Missing refresh_token');
  }

  const tokenHash = await sha256Hex(input.refreshToken);
  const [stored] = await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, tokenHash))
    .limit(1);

  if (!stored || stored.revokedAt) {
    throw new OAuthError(400, 'invalid_grant', 'Refresh token is invalid or revoked');
  }
  if (new Date(stored.expiresAt).getTime() <= Date.now()) {
    throw new OAuthError(400, 'invalid_grant', 'Refresh token has expired');
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, stored.userId))
    .limit(1);
  if (!user) {
    throw new OAuthError(400, 'invalid_grant', 'User no longer exists');
  }

  const { token: accessToken, expiresIn } = await signAccessToken(
    { userId: user.id, email: user.email },
    config,
  );

  // Persistent Linking (Google requirement): extend expires_at without rotating refresh_token
  const nextExpiresAt = new Date(Date.now() + config.jwtRefreshTtlSec * 1000).toISOString();
  await db
    .update(refreshTokens)
    .set({ expiresAt: nextExpiresAt })
    .where(and(eq(refreshTokens.id, stored.id), isNull(refreshTokens.revokedAt)));

  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: expiresIn,
    refresh_token: input.refreshToken,
    scope: 'mcp',
  };
}

export async function revokeOAuthToken(
  db: DbClient,
  token: string | undefined,
): Promise<void> {
  if (!token) {
    return;
  }
  const tokenHash = await sha256Hex(token);
  await db
    .update(refreshTokens)
    .set({ revokedAt: nowUtcIso() })
    .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt)));
}
