import { and, eq, isNull } from 'drizzle-orm';
import { createLocalJWKSet, decodeJwt, errors as joseErrors, jwtVerify, type JSONWebKeySet } from 'jose';
import type { AppConfig } from '../core/config.js';
import type { Logger } from '../core/logger.js';
import { nowUtcIso } from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { oauthAuthorizationCodes, oauthClients, refreshTokens, users } from '../db/schema.js';
import { fetchCimdJwks, isCimdClientId, resolveCimdClient } from './cimd.service.js';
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
  | 'unsupported_grant_type'
  | 'invalid_redirect_uri'
  | 'invalid_client_metadata';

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

export type OAuthClientType = 'static' | 'dcr' | 'cimd';
export type OAuthDcrAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
export type OAuthTokenAuthMethod =
  | 'none'
  | 'client_secret_post'
  | 'client_secret_basic'
  | 'private_key_jwt';

const JWT_BEARER_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const ALLOWED_PRIVATE_KEY_JWT_ALGS: readonly string[] = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
];

export interface ResolvedOAuthClient {
  type: OAuthClientType;
  clientId: string;
  clientName?: string;
  clientUri?: string;
  logoUri?: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: OAuthTokenAuthMethod | 'client_secret_both';
  tokenEndpointAuthMethodsSupported?: string[];
  tokenEndpointAuthSigningAlg?: string;
  jwksUri?: string;
  jwks?: JSONWebKeySet;
  clientSecretHash?: string | null;
}

export const GOOGLE_ALLOWED_REDIRECT_PREFIXES: readonly string[] = [
  'https://oauth-redirect.googleusercontent.com/r/',
  'https://oauth-redirect-sandbox.googleusercontent.com/r/',
  'https://oauth-redirect-test.googleusercontent.com/r/',
  'https://oauth-redirect.googleusercontent.com/a/',
  'https://oauth-redirect-sandbox.googleusercontent.com/a/',
  'https://oauth-redirect-test.googleusercontent.com/a/',
];

const SUPPORTED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);
const SUPPORTED_AUTH_METHODS = new Set<OAuthDcrAuthMethod>([
  'none',
  'client_secret_post',
  'client_secret_basic',
]);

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

export function validateRedirectUriFormat(uri: string): boolean {
  if (!uri || uri.trim() !== uri) {
    return false;
  }
  if (uri.includes('#')) {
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
    return true;
  }
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]')
  ) {
    return true;
  }
  return false;
}

export function validateResourceParam(
  resource: string | undefined,
  baseUrl: string,
): string | undefined {
  if (!resource || resource.trim() === '') {
    return undefined;
  }
  const trimmed = resource.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OAuthError(400, 'invalid_request', 'Invalid resource URI');
  }
  if (parsed.hash || parsed.username || parsed.password) {
    throw new OAuthError(400, 'invalid_request', 'Invalid resource URI');
  }
  if (trimmed !== baseUrl && !trimmed.startsWith(`${baseUrl}/`)) {
    throw new OAuthError(400, 'invalid_request', 'resource must belong to this server');
  }
  return trimmed;
}

function validateOptionalHttpUrl(value: unknown, field: string, maxLen = 500): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > maxLen) {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} exceeds max length ${maxLen}`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} must be a valid URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} must use http or https scheme`);
  }
  return trimmed;
}

function validateOptionalString(value: unknown, field: string, maxLen: number): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new OAuthError(400, 'invalid_client_metadata', `${field} exceeds max length ${maxLen}`);
  }
  return trimmed || undefined;
}

export interface DcrRegistrationResponse {
  client_id: string;
  client_id_issued_at: number;
  client_secret?: string;
  client_secret_expires_at?: number;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: OAuthDcrAuthMethod;
  client_name?: string;
  client_uri?: string;
  logo_uri?: string;
  scope?: string;
}

export async function registerOAuthClient(
  db: DbClient,
  rawBody: unknown,
): Promise<DcrRegistrationResponse> {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new OAuthError(400, 'invalid_client_metadata', 'Request body must be a JSON object');
  }
  const body = rawBody as Record<string, unknown>;

  const redirectUrisRaw = body['redirect_uris'];
  if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 20) {
    throw new OAuthError(
      400,
      'invalid_redirect_uri',
      'redirect_uris must be a non-empty array of strings (max 20)',
    );
  }
  const redirectUris: string[] = [];
  for (const item of redirectUrisRaw) {
    if (typeof item !== 'string' || !validateRedirectUriFormat(item)) {
      throw new OAuthError(
        400,
        'invalid_redirect_uri',
        'Each redirect_uri must be a valid https:// URL (or http://localhost / http://127.0.0.1) without fragments',
      );
    }
    redirectUris.push(item);
  }

  let authMethod: OAuthDcrAuthMethod = 'none';
  if (body['token_endpoint_auth_method'] !== undefined) {
    const rawMethod = body['token_endpoint_auth_method'];
    if (typeof rawMethod !== 'string' || !SUPPORTED_AUTH_METHODS.has(rawMethod as OAuthDcrAuthMethod)) {
      throw new OAuthError(
        400,
        'invalid_client_metadata',
        'token_endpoint_auth_method must be one of: none, client_secret_post, client_secret_basic',
      );
    }
    authMethod = rawMethod as OAuthDcrAuthMethod;
  }

  let grantTypes = ['authorization_code', 'refresh_token'];
  if (body['grant_types'] !== undefined) {
    if (!Array.isArray(body['grant_types']) || body['grant_types'].length === 0) {
      throw new OAuthError(400, 'invalid_client_metadata', 'grant_types must be a non-empty array');
    }
    const parsed: string[] = [];
    for (const g of body['grant_types']) {
      if (typeof g !== 'string' || !SUPPORTED_GRANT_TYPES.has(g)) {
        throw new OAuthError(400, 'invalid_client_metadata', `Unsupported grant_type: ${String(g)}`);
      }
      if (!parsed.includes(g)) {
        parsed.push(g);
      }
    }
    if (!parsed.includes('authorization_code')) {
      throw new OAuthError(400, 'invalid_client_metadata', 'grant_types must include authorization_code');
    }
    grantTypes = parsed;
  }

  let responseTypes = ['code'];
  if (body['response_types'] !== undefined) {
    if (!Array.isArray(body['response_types']) || body['response_types'].length === 0) {
      throw new OAuthError(400, 'invalid_client_metadata', 'response_types must be a non-empty array');
    }
    const parsed: string[] = [];
    for (const r of body['response_types']) {
      if (r !== 'code') {
        throw new OAuthError(400, 'invalid_client_metadata', `Unsupported response_type: ${String(r)}`);
      }
      if (!parsed.includes(r)) {
        parsed.push(r);
      }
    }
    if (!parsed.includes('code')) {
      throw new OAuthError(400, 'invalid_client_metadata', 'response_types must include code');
    }
    responseTypes = parsed;
  }

  const clientName = validateOptionalString(body['client_name'], 'client_name', 200);
  const clientUri = validateOptionalHttpUrl(body['client_uri'], 'client_uri', 500);
  const logoUri = validateOptionalHttpUrl(body['logo_uri'], 'logo_uri', 500);
  const scope = validateOptionalString(body['scope'], 'scope', 500);

  const clientId = generateOpaqueToken('dcr_', 18);
  const clientSecret = authMethod === 'none' ? undefined : generateOpaqueToken('dcs_', 32);
  const clientSecretHash = clientSecret ? await sha256Hex(clientSecret) : null;
  const createdAt = nowUtcIso();
  const issuedAtUnix = Math.floor(Date.now() / 1000);

  await db.insert(oauthClients).values({
    clientId,
    clientSecretHash,
    clientName: clientName ?? null,
    clientUri: clientUri ?? null,
    logoUri: logoUri ?? null,
    redirectUris: JSON.stringify(redirectUris),
    grantTypes: JSON.stringify(grantTypes),
    responseTypes: JSON.stringify(responseTypes),
    tokenEndpointAuthMethod: authMethod,
    scope: scope ?? null,
    createdAt,
    lastUsedAt: null,
  });

  const response: DcrRegistrationResponse = {
    client_id: clientId,
    client_id_issued_at: issuedAtUnix,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: authMethod,
  };
  if (clientSecret) {
    response.client_secret = clientSecret;
    response.client_secret_expires_at = 0;
  }
  if (clientName) response.client_name = clientName;
  if (clientUri) response.client_uri = clientUri;
  if (logoUri) response.logo_uri = logoUri;
  if (scope) response.scope = scope;

  return response;
}

export async function resolveOAuthClient(
  db: DbClient,
  config: AppConfig,
  clientId: string | undefined,
  logger?: Logger,
): Promise<ResolvedOAuthClient> {
  if (!clientId || !clientId.trim()) {
    throw new OAuthError(400, 'invalid_client', 'Missing client_id');
  }

  // 1. Static client (backwards compatible)
  if (
    config.oauthClientId &&
    config.oauthClientSecret &&
    constantTimeEqualString(clientId, config.oauthClientId)
  ) {
    return {
      type: 'static',
      clientId: config.oauthClientId,
      redirectUris: [],
      tokenEndpointAuthMethod: 'client_secret_both',
    };
  }

  // 2. CIMD (Client ID Metadata Document URL)
  if (isCimdClientId(clientId, config)) {
    const meta = await resolveCimdClient(db, config, clientId, logger);
    return {
      type: 'cimd',
      clientId: meta.clientId,
      clientName: meta.clientName,
      clientUri: meta.clientUri,
      logoUri: meta.logoUri,
      redirectUris: meta.redirectUris,
      tokenEndpointAuthMethod: meta.tokenEndpointAuthMethod,
      ...(meta.tokenEndpointAuthMethodsSupported
        ? { tokenEndpointAuthMethodsSupported: meta.tokenEndpointAuthMethodsSupported }
        : {}),
      ...(meta.tokenEndpointAuthSigningAlg
        ? { tokenEndpointAuthSigningAlg: meta.tokenEndpointAuthSigningAlg }
        : {}),
      ...(meta.jwksUri ? { jwksUri: meta.jwksUri } : {}),
      ...(meta.jwks ? { jwks: meta.jwks } : {}),
    };
  }

  // 3. DCR (Dynamic Client Registration stored in oauth_clients)
  const [row] = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);

  if (!row) {
    throw new OAuthError(400, 'invalid_client', 'Invalid or unknown client_id');
  }

  let redirectUris: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.redirectUris);
    if (Array.isArray(parsed)) {
      redirectUris = parsed.filter((u): u is string => typeof u === 'string');
    }
  } catch {
    redirectUris = [];
  }

  const method = SUPPORTED_AUTH_METHODS.has(row.tokenEndpointAuthMethod as OAuthDcrAuthMethod)
    ? (row.tokenEndpointAuthMethod as OAuthDcrAuthMethod)
    : 'none';

  return {
    type: 'dcr',
    clientId: row.clientId,
    clientName: row.clientName ?? undefined,
    clientUri: row.clientUri ?? undefined,
    logoUri: row.logoUri ?? undefined,
    redirectUris,
    tokenEndpointAuthMethod: method,
    clientSecretHash: row.clientSecretHash,
  };
}

function tryDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

export interface AuthenticatedOAuthClient {
  client: ResolvedOAuthClient;
  clientAuthMethod: OAuthTokenAuthMethod;
  hasBasicAuth: boolean;
}

async function verifyPrivateKeyJwtAssertion(
  db: DbClient,
  config: AppConfig,
  client: ResolvedOAuthClient,
  clientAssertion: string,
  baseUrl: string,
  logger?: Logger,
): Promise<void> {
  const supportsPrivateKeyJwt =
    client.tokenEndpointAuthMethod === 'private_key_jwt' ||
    Boolean(client.tokenEndpointAuthMethodsSupported?.includes('private_key_jwt'));
  if (!supportsPrivateKeyJwt) {
    throw new OAuthError(401, 'invalid_client', 'Client is not configured for private_key_jwt');
  }

  let algorithms: string[] = [...ALLOWED_PRIVATE_KEY_JWT_ALGS];
  if (client.tokenEndpointAuthSigningAlg) {
    if (!ALLOWED_PRIVATE_KEY_JWT_ALGS.includes(client.tokenEndpointAuthSigningAlg)) {
      throw new OAuthError(
        401,
        'invalid_client',
        `Unsupported client assertion signing alg: ${client.tokenEndpointAuthSigningAlg}`,
      );
    }
    algorithms = [client.tokenEndpointAuthSigningAlg];
  }

  const expectedAudience = [baseUrl, `${baseUrl}/oauth/token`, `${baseUrl}/oauth/revoke`];

  const verifyWithJwks = async (jwks: JSONWebKeySet) => {
    const localJwks = createLocalJWKSet(jwks);
    await jwtVerify(clientAssertion, localJwks, {
      algorithms,
      issuer: client.clientId,
      subject: client.clientId,
      audience: expectedAudience,
      clockTolerance: 30,
    });
  };

  let jwks: JSONWebKeySet;
  let fromCache = false;
  if (client.jwks) {
    jwks = client.jwks;
  } else if (client.jwksUri) {
    try {
      const fetched = await fetchCimdJwks(db, config, client.jwksUri, { logger });
      jwks = fetched.jwks;
      fromCache = fetched.cacheHit;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch JWKS';
      throw new OAuthError(401, 'invalid_client', msg);
    }
  } else {
    throw new OAuthError(401, 'invalid_client', 'Client has no jwks or jwks_uri configured');
  }

  try {
    await verifyWithJwks(jwks);
  } catch (err) {
    if (err instanceof joseErrors.JWKSNoMatchingKey && fromCache && client.jwksUri) {
      try {
        const refetched = await fetchCimdJwks(db, config, client.jwksUri, {
          bypassCache: true,
          logger,
        });
        await verifyWithJwks(refetched.jwks);
        return;
      } catch (retryErr) {
        const msg = retryErr instanceof Error ? retryErr.message : 'Invalid client assertion';
        throw new OAuthError(401, 'invalid_client', `Invalid client_assertion: ${msg}`);
      }
    }
    const msg = err instanceof Error ? err.message : 'Invalid client assertion';
    throw new OAuthError(401, 'invalid_client', `Invalid client_assertion: ${msg}`);
  }
}

export async function authenticateOAuthClient(
  db: DbClient,
  authHeader: string | undefined,
  body: Record<string, string | undefined>,
  config: AppConfig,
  baseUrl: string,
  logger?: Logger,
): Promise<AuthenticatedOAuthClient> {
  const hasBasicAuth = Boolean(authHeader && authHeader.startsWith('Basic '));
  const assertionType = body['client_assertion_type'];
  const clientAssertion = body['client_assertion'];

  // RFC 7523 private_key_jwt client authentication
  if (assertionType !== undefined || clientAssertion !== undefined) {
    if (hasBasicAuth) {
      throw new OAuthError(401, 'invalid_client', 'Cannot combine Basic auth with client_assertion');
    }
    if (assertionType !== JWT_BEARER_ASSERTION_TYPE) {
      throw new OAuthError(401, 'invalid_client', 'Unsupported client_assertion_type');
    }
    if (!clientAssertion || !clientAssertion.trim()) {
      throw new OAuthError(401, 'invalid_client', 'Missing client_assertion');
    }

    let candidateClientId = body['client_id']?.trim() || undefined;
    if (!candidateClientId) {
      try {
        const decoded = decodeJwt(clientAssertion);
        if (typeof decoded.sub === 'string' && decoded.sub.trim()) {
          candidateClientId = decoded.sub.trim();
        } else if (typeof decoded.iss === 'string' && decoded.iss.trim()) {
          candidateClientId = decoded.iss.trim();
        }
      } catch {
        throw new OAuthError(401, 'invalid_client', 'Malformed client_assertion JWT');
      }
    }

    if (!candidateClientId) {
      throw new OAuthError(401, 'invalid_client', 'Missing client_id in request or client_assertion');
    }

    let client: ResolvedOAuthClient;
    try {
      client = await resolveOAuthClient(db, config, candidateClientId, logger);
    } catch (err) {
      if (err instanceof OAuthError) {
        throw new OAuthError(401, 'invalid_client', err.errorDescription);
      }
      throw err;
    }

    await verifyPrivateKeyJwtAssertion(db, config, client, clientAssertion.trim(), baseUrl, logger);
    return { client, clientAuthMethod: 'private_key_jwt', hasBasicAuth: false };
  }

  let rawId: string | undefined;
  let decodedId: string | undefined;
  let rawSecret: string | undefined;
  let decodedSecret: string | undefined;
  let method: OAuthTokenAuthMethod;

  if (hasBasicAuth) {
    const encoded = authHeader!.slice('Basic '.length).trim();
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
    rawId = decoded.slice(0, colonIdx);
    rawSecret = decoded.slice(colonIdx + 1);
    decodedId = tryDecodeUriComponent(rawId);
    decodedSecret = tryDecodeUriComponent(rawSecret);
    method = 'client_secret_basic';
  } else {
    rawId = body['client_id'];
    decodedId = rawId;
    rawSecret = body['client_secret'];
    decodedSecret = rawSecret;
    method = rawSecret !== undefined && rawSecret !== '' ? 'client_secret_post' : 'none';
  }

  if (!rawId && !decodedId) {
    throw new OAuthError(401, 'invalid_client', 'Missing client_id');
  }

  // Try resolving rawId first, then URL-decoded ID for Basic auth (RFC 6749 §2.3.1)
  let client: ResolvedOAuthClient;
  let matchedId = rawId!;
  try {
    client = await resolveOAuthClient(db, config, rawId, logger);
  } catch (rawErr) {
    if (hasBasicAuth && decodedId && decodedId !== rawId) {
      try {
        client = await resolveOAuthClient(db, config, decodedId, logger);
        matchedId = decodedId;
      } catch (decodedErr) {
        if (decodedErr instanceof OAuthError) {
          throw new OAuthError(401, 'invalid_client', decodedErr.errorDescription);
        }
        throw decodedErr;
      }
    } else {
      if (rawErr instanceof OAuthError) {
        throw new OAuthError(401, 'invalid_client', rawErr.errorDescription);
      }
      throw rawErr;
    }
  }

  if (hasBasicAuth && body['client_id'] !== undefined && body['client_id'] !== '') {
    if (!constantTimeEqualString(body['client_id'], matchedId)) {
      throw new OAuthError(401, 'invalid_client', 'Mismatched client_id in request body');
    }
  }

  // Public clients (CIMD allowing 'none' and DCR with token_endpoint_auth_method='none')
  const allowsNone =
    client.tokenEndpointAuthMethod === 'none' ||
    (client.type === 'cimd' && Boolean(client.tokenEndpointAuthMethodsSupported?.includes('none')));
  if (allowsNone) {
    if (hasBasicAuth) {
      throw new OAuthError(401, 'invalid_client', 'Public client must not use Basic authentication');
    }
    if (client.type === 'dcr') {
      await db
        .update(oauthClients)
        .set({ lastUsedAt: nowUtcIso() })
        .where(eq(oauthClients.clientId, client.clientId))
        .catch(() => {});
    }
    return { client, clientAuthMethod: 'none', hasBasicAuth: false };
  }

  if (client.tokenEndpointAuthMethod === 'private_key_jwt') {
    throw new OAuthError(401, 'invalid_client', 'Missing client_assertion for private_key_jwt client');
  }

  // Confidential clients require client_secret
  if (rawSecret === undefined || rawSecret === '') {
    throw new OAuthError(401, 'invalid_client', 'Missing client_secret');
  }

  if (client.type === 'static') {
    const expectedSecret = config.oauthClientSecret;
    if (!expectedSecret) {
      throw new OAuthError(401, 'invalid_client', 'Static OAuth client is not configured');
    }
    const rawOk = constantTimeEqualString(rawSecret, expectedSecret);
    const decodedOk =
      decodedSecret !== undefined && constantTimeEqualString(decodedSecret, expectedSecret);
    if (!rawOk && !decodedOk) {
      throw new OAuthError(401, 'invalid_client', 'Invalid client credentials');
    }
    return { client, clientAuthMethod: method, hasBasicAuth };
  }

  // Confidential DCR client
  if (!client.clientSecretHash) {
    throw new OAuthError(401, 'invalid_client', 'Client secret is not configured');
  }
  const rawHash = await sha256Hex(rawSecret);
  const rawOk = constantTimeEqualString(rawHash, client.clientSecretHash);
  let decodedOk = false;
  if (!rawOk && decodedSecret !== undefined && decodedSecret !== rawSecret) {
    const decodedHash = await sha256Hex(decodedSecret);
    decodedOk = constantTimeEqualString(decodedHash, client.clientSecretHash);
  }
  if (!rawOk && !decodedOk) {
    throw new OAuthError(401, 'invalid_client', 'Invalid client credentials');
  }

  await db
    .update(oauthClients)
    .set({ lastUsedAt: nowUtcIso() })
    .where(eq(oauthClients.clientId, client.clientId))
    .catch(() => {});

  return { client, clientAuthMethod: method, hasBasicAuth };
}

export interface ValidatedAuthorizeRequest {
  responseType: 'code';
  clientId: string;
  client: ResolvedOAuthClient;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  resource?: string;
}

export async function validateAuthorizeRequest(
  db: DbClient,
  params: Record<string, string | undefined>,
  config: AppConfig,
  baseUrl: string,
  options?: { requireResponseType?: boolean },
  logger?: Logger,
): Promise<ValidatedAuthorizeRequest> {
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
  const resourceRaw = params['resource'];

  const client = await resolveOAuthClient(db, config, clientId, logger);

  if (!redirectUri) {
    throw new OAuthError(400, 'invalid_request', 'Missing redirect_uri');
  }
  if (client.type === 'static') {
    if (!isAllowedRedirectUri(redirectUri, config.oauthAllowedRedirectPrefixes)) {
      throw new OAuthError(400, 'invalid_request', 'Invalid or disallowed redirect_uri');
    }
  } else if (!client.redirectUris.includes(redirectUri)) {
    throw new OAuthError(400, 'invalid_request', 'redirect_uri does not match registered client redirect_uris');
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

  const resource = validateResourceParam(resourceRaw, baseUrl);

  return {
    responseType: 'code',
    clientId: client.clientId,
    client,
    redirectUri,
    state: state !== undefined && state !== '' ? state : undefined,
    codeChallenge: codeChallenge.trim(),
    codeChallengeMethod: 'S256',
    scope: scopeRaw?.trim() || 'mcp',
    resource,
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
    resource?: string;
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
    resource: input.resource ?? null,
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
    resource?: string;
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
  if (record.resource && input.resource && !constantTimeEqualString(record.resource, input.resource)) {
    throw new OAuthError(400, 'invalid_grant', 'resource does not match authorization request');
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

  const audience = record.resource ?? input.resource ?? undefined;
  const { token: accessToken, expiresIn } = await signAccessToken(
    { userId: user.id, email: user.email, audience },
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
  input: { refreshToken?: string; resource?: string; scope?: string },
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
    { userId: user.id, email: user.email, audience: input.resource },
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
    scope: input.scope?.trim() || 'mcp',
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
