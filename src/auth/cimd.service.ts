import { eq } from 'drizzle-orm';
import type { JSONWebKeySet } from 'jose';
import type { AppConfig } from '../core/config.js';
import type { Logger } from '../core/logger.js';
import { nowUtcIso } from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { oauthCimdCache } from '../db/schema.js';
import { OAuthError } from './oauth.service.js';

const CIMD_MAX_BODY_BYTES = 65_536;
const CIMD_FETCH_TIMEOUT_MS = 5_000;
const CIMD_DEFAULT_TTL_SEC = 3_600;
const CIMD_MIN_TTL_SEC = 60;
const CIMD_MAX_TTL_SEC = 86_400;

const FORBIDDEN_AUTH_METHODS = new Set([
  'client_secret_basic',
  'client_secret_post',
  'client_secret_jwt',
]);

const ALLOWED_CIMD_AUTH_METHODS = new Set(['none', 'private_key_jwt'] as const);

export type CimdAuthMethod = 'none' | 'private_key_jwt';

export interface CimdClientMetadata {
  clientId: string;
  clientName?: string;
  clientUri?: string;
  logoUri?: string;
  redirectUris: string[];
  scope?: string;
  tokenEndpointAuthMethod: CimdAuthMethod;
  tokenEndpointAuthMethodsSupported?: CimdAuthMethod[];
  tokenEndpointAuthSigningAlg?: string;
  jwksUri?: string;
  jwks?: JSONWebKeySet;
}

export function isCimdClientId(clientId: string, config: AppConfig): boolean {
  if (clientId.startsWith('https://')) {
    return true;
  }
  if (config.cimdAllowHttp && clientId.startsWith('http://')) {
    return true;
  }
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return false;
    nums.push(n);
  }
  const [a = 0, b = 0] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function expandIpv6(rawHost: string): number[] | null {
  let host = rawHost.toLowerCase();
  // Strip IPv6 brackets
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  // Strip zone id if present
  const pctIdx = host.indexOf('%');
  if (pctIdx !== -1) {
    host = host.slice(0, pctIdx);
  }
  if (!host.includes(':')) {
    return null;
  }

  // Handle IPv4-mapped suffix like ::ffff:127.0.0.1
  const lastColon = host.lastIndexOf(':');
  const tail = host.slice(lastColon + 1);
  if (tail.includes('.')) {
    const ipv4Parts = tail.split('.');
    if (ipv4Parts.length !== 4) return null;
    const nums = ipv4Parts.map((p) => (/^\d{1,3}$/.test(p) ? Number.parseInt(p, 10) : -1));
    if (nums.some((n) => n < 0 || n > 255)) return null;
    const hi = ((nums[0]! << 8) | nums[1]!).toString(16);
    const lo = ((nums[2]! << 8) | nums[3]!).toString(16);
    host = `${host.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = host.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 0 : missing !== 0) {
    return null;
  }

  const groups = [
    ...left,
    ...(halves.length === 2 ? new Array<string>(missing).fill('0') : []),
    ...right,
  ];
  if (groups.length !== 8) {
    return null;
  }

  const values: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    values.push(Number.parseInt(g, 16));
  }
  return values;
}

function isPrivateIpv6(hostname: string): boolean {
  const groups = expandIpv6(hostname);
  if (!groups) return false;

  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;

  // :: (unspecified) and ::1 (loopback)
  const allZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0;
  if (allZeroPrefix && (g7 === 0 || g7 === 1)) {
    return true;
  }
  // fc00::/7 (unique local)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // fe80::/10 (link-local)
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // ff00::/8 (multicast)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const mappedIp = `${(g6 >> 8) & 0xff}.${g6 & 0xff}.${(g7 >> 8) & 0xff}.${g7 & 0xff}`;
    return isPrivateIpv4(mappedIp);
  }
  return false;
}

function assertSafeCimdHost(parsed: URL, config: AppConfig): void {
  const rawHostname = parsed.hostname.toLowerCase();
  const bareHost = rawHostname.startsWith('[') && rawHostname.endsWith(']')
    ? rawHostname.slice(1, -1)
    : rawHostname;

  if (
    bareHost === 'localhost' ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.local') ||
    bareHost.endsWith('.internal')
  ) {
    throw new OAuthError(400, 'invalid_client', `CIMD host is not allowed: ${bareHost}`);
  }

  if (isPrivateIpv4(bareHost) || isPrivateIpv6(rawHostname)) {
    throw new OAuthError(400, 'invalid_client', 'CIMD IP address is in a private or reserved range');
  }

  if (config.cimdAllowedHosts.length > 0 && !config.cimdAllowedHosts.includes(bareHost)) {
    throw new OAuthError(400, 'invalid_client', `CIMD host is not in CIMD_ALLOWED_HOSTS: ${bareHost}`);
  }
}

export function validateCimdUrl(clientId: string, config: AppConfig): URL {
  if (!clientId || clientId.trim() !== clientId) {
    throw new OAuthError(400, 'invalid_client', 'Invalid CIMD client_id URL');
  }
  if (clientId.includes('#') || clientId.includes('?')) {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id must not contain query parameters or fragments');
  }

  // Inspect raw path before URL normalization to catch "." and ".." (including percent-encoded)
  const schemeEnd = clientId.indexOf('://');
  if (schemeEnd === -1) {
    throw new OAuthError(400, 'invalid_client', 'Invalid CIMD client_id URL');
  }
  const afterScheme = clientId.slice(schemeEnd + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart === -1) {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id URL must include a non-empty path');
  }
  const rawPath = afterScheme.slice(pathStart);
  const rawSegments = rawPath.split('/');
  for (const seg of rawSegments) {
    const lower = seg.toLowerCase();
    let decoded = lower;
    try {
      decoded = decodeURIComponent(lower);
    } catch {
      // keep raw
    }
    if (decoded === '.' || decoded === '..') {
      throw new OAuthError(400, 'invalid_client', 'CIMD client_id path must not contain "." or ".." segments');
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(clientId);
  } catch {
    throw new OAuthError(400, 'invalid_client', 'Malformed CIMD client_id URL');
  }

  const allowedProtocol =
    parsed.protocol === 'https:' || (config.cimdAllowHttp && parsed.protocol === 'http:');
  if (!allowedProtocol) {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id URL must use https:// scheme');
  }
  if (parsed.username || parsed.password) {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id URL must not contain credentials');
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id URL must include a non-root path');
  }
  if (parsed.search || parsed.hash) {
    throw new OAuthError(400, 'invalid_client', 'CIMD client_id URL must not contain query or fragment');
  }

  assertSafeCimdHost(parsed, config);
  return parsed;
}

function isValidCimdRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || !uri || uri.trim() !== uri) {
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
  if (parsed.username || parsed.password || parsed.hash) {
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

function optionalString(obj: Record<string, unknown>, key: string, maxLen: number): string | undefined {
  const val = obj[key];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (typeof val !== 'string') {
    throw new OAuthError(400, 'invalid_client', `CIMD field "${key}" must be a string`);
  }
  const trimmed = val.trim();
  if (trimmed.length > maxLen) {
    throw new OAuthError(400, 'invalid_client', `CIMD field "${key}" exceeds max length ${maxLen}`);
  }
  return trimmed || undefined;
}

function isValidJwksObject(value: unknown): value is JSONWebKeySet {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj['keys']) || obj['keys'].length === 0) {
    return false;
  }
  return obj['keys'].every((k) => Boolean(k && typeof k === 'object' && !Array.isArray(k)));
}

export function validateCimdDocument(
  doc: unknown,
  expectedClientId: string,
  config?: AppConfig,
): CimdClientMetadata {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new OAuthError(400, 'invalid_client', 'CIMD metadata document must be a JSON object');
  }
  const obj = doc as Record<string, unknown>;

  if (obj['client_id'] !== expectedClientId) {
    throw new OAuthError(400, 'invalid_client', 'CIMD metadata client_id must exactly match client_id URL');
  }

  const redirectUris = obj['redirect_uris'];
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 20) {
    throw new OAuthError(400, 'invalid_client', 'CIMD metadata redirect_uris must be a non-empty array (max 20)');
  }
  for (const uri of redirectUris) {
    if (!isValidCimdRedirectUri(uri)) {
      throw new OAuthError(400, 'invalid_client', 'CIMD metadata contains an invalid redirect_uri');
    }
  }

  if (obj['client_secret'] !== undefined || obj['client_secret_expires_at'] !== undefined) {
    throw new OAuthError(400, 'invalid_client', 'CIMD metadata must not contain client_secret fields');
  }

  let tokenEndpointAuthMethod: CimdAuthMethod = 'none';
  const authMethod = obj['token_endpoint_auth_method'];
  if (authMethod !== undefined) {
    if (typeof authMethod !== 'string') {
      throw new OAuthError(400, 'invalid_client', 'CIMD token_endpoint_auth_method must be a string');
    }
    if (FORBIDDEN_AUTH_METHODS.has(authMethod)) {
      throw new OAuthError(
        400,
        'invalid_client',
        `CIMD token_endpoint_auth_method "${authMethod}" is not permitted`,
      );
    }
    if (!ALLOWED_CIMD_AUTH_METHODS.has(authMethod as CimdAuthMethod)) {
      throw new OAuthError(
        400,
        'invalid_client',
        `Unsupported CIMD token_endpoint_auth_method "${authMethod}"`,
      );
    }
    tokenEndpointAuthMethod = authMethod as CimdAuthMethod;
  }

  let tokenEndpointAuthMethodsSupported: CimdAuthMethod[] | undefined;
  if (obj['token_endpoint_auth_methods_supported'] !== undefined) {
    const rawMethods = obj['token_endpoint_auth_methods_supported'];
    if (!Array.isArray(rawMethods)) {
      throw new OAuthError(
        400,
        'invalid_client',
        'CIMD token_endpoint_auth_methods_supported must be an array',
      );
    }
    const filtered: CimdAuthMethod[] = [];
    for (const m of rawMethods) {
      if (typeof m === 'string' && ALLOWED_CIMD_AUTH_METHODS.has(m as CimdAuthMethod)) {
        const typed = m as CimdAuthMethod;
        if (!filtered.includes(typed)) {
          filtered.push(typed);
        }
      }
    }
    if (filtered.length > 0) {
      tokenEndpointAuthMethodsSupported = filtered;
    }
  }

  const tokenEndpointAuthSigningAlg = optionalString(obj, 'token_endpoint_auth_signing_alg', 32);

  let jwksUri: string | undefined;
  if (obj['jwks_uri'] !== undefined && obj['jwks_uri'] !== null) {
    if (typeof obj['jwks_uri'] !== 'string') {
      throw new OAuthError(400, 'invalid_client', 'CIMD field "jwks_uri" must be a string');
    }
    const candidate = obj['jwks_uri'].trim();
    if (candidate) {
      if (config) {
        validateCimdUrl(candidate, config);
      } else {
        let parsed: URL;
        try {
          parsed = new URL(candidate);
        } catch {
          throw new OAuthError(400, 'invalid_client', 'Malformed CIMD jwks_uri URL');
        }
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.search) {
          throw new OAuthError(400, 'invalid_client', 'Invalid CIMD jwks_uri URL');
        }
      }
      jwksUri = candidate;
    }
  }

  let jwks: JSONWebKeySet | undefined;
  if (obj['jwks'] !== undefined && obj['jwks'] !== null) {
    if (!isValidJwksObject(obj['jwks'])) {
      throw new OAuthError(400, 'invalid_client', 'CIMD field "jwks" must be a valid JWKS object');
    }
    jwks = obj['jwks'];
  }

  if (
    tokenEndpointAuthMethod === 'private_key_jwt' &&
    !tokenEndpointAuthMethodsSupported?.includes('none') &&
    !jwksUri &&
    !jwks
  ) {
    throw new OAuthError(
      400,
      'invalid_client',
      'CIMD private_key_jwt client must provide jwks_uri or jwks',
    );
  }

  return {
    clientId: expectedClientId,
    clientName: optionalString(obj, 'client_name', 200),
    clientUri: optionalString(obj, 'client_uri', 500),
    logoUri: optionalString(obj, 'logo_uri', 500),
    redirectUris: redirectUris as string[],
    scope: optionalString(obj, 'scope', 500),
    tokenEndpointAuthMethod,
    ...(tokenEndpointAuthMethodsSupported ? { tokenEndpointAuthMethodsSupported } : {}),
    ...(tokenEndpointAuthSigningAlg ? { tokenEndpointAuthSigningAlg } : {}),
    ...(jwksUri ? { jwksUri } : {}),
    ...(jwks ? { jwks } : {}),
  };
}

function parseCacheTtlSeconds(cacheControl: string | null): number {
  if (!cacheControl) {
    return CIMD_DEFAULT_TTL_SEC;
  }
  const match = /(?:^|,)\s*max-age\s*=\s*(\d+)/i.exec(cacheControl);
  if (!match?.[1]) {
    return CIMD_DEFAULT_TTL_SEC;
  }
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed)) {
    return CIMD_DEFAULT_TTL_SEC;
  }
  return Math.max(CIMD_MIN_TTL_SEC, Math.min(CIMD_MAX_TTL_SEC, parsed));
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new OAuthError(400, 'invalid_client', 'CIMD metadata document exceeds 64 KB limit');
    }
  }

  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new OAuthError(400, 'invalid_client', 'CIMD metadata document exceeds 64 KB limit');
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new OAuthError(400, 'invalid_client', 'CIMD metadata document exceeds 64 KB limit');
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function resolveCimdClient(
  db: DbClient,
  config: AppConfig,
  clientId: string,
  logger?: Logger,
): Promise<CimdClientMetadata> {
  try {
    validateCimdUrl(clientId, config);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Invalid CIMD URL';
    logger?.warn('oauth.cimd.fetch', {
      client_id: clientId,
      cacheHit: false,
      errorReason: reason,
    });
    throw err;
  }

  // Check DB cache first
  const [cached] = await db
    .select()
    .from(oauthCimdCache)
    .where(eq(oauthCimdCache.clientId, clientId))
    .limit(1);

  if (cached && new Date(cached.expiresAt).getTime() > Date.now()) {
    try {
      const parsed: unknown = JSON.parse(cached.metadataJson);
      const validated = validateCimdDocument(parsed, clientId, config);
      logger?.info('oauth.cimd.fetch', {
        client_id: clientId,
        cacheHit: true,
      });
      return validated;
    } catch {
      // Cache entry malformed; proceed to refetch
    }
  }

  let httpStatus: number | undefined;
  try {
    const res = await fetch(clientId, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(CIMD_FETCH_TIMEOUT_MS),
    });
    httpStatus = res.status;

    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new OAuthError(
        400,
        'invalid_client',
        `CIMD metadata URL must not redirect (HTTP ${res.status})`,
      );
    }

    if (!res.ok) {
      throw new OAuthError(
        400,
        'invalid_client',
        `Failed to fetch CIMD metadata document (HTTP ${res.status})`,
      );
    }

    const rawText = await readResponseWithLimit(res, CIMD_MAX_BODY_BYTES);
    let doc: unknown;
    try {
      doc = JSON.parse(rawText);
    } catch {
      throw new OAuthError(400, 'invalid_client', 'CIMD metadata document is not valid JSON');
    }

    const validated = validateCimdDocument(doc, clientId, config);
    const ttlSec = parseCacheTtlSeconds(res.headers.get('cache-control'));
    const nowIso = nowUtcIso();
    const expiresAtIso = new Date(Date.now() + ttlSec * 1000).toISOString();
    const metadataJson = JSON.stringify(doc);

    await db
      .insert(oauthCimdCache)
      .values({
        clientId,
        metadataJson,
        expiresAt: expiresAtIso,
        fetchedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: oauthCimdCache.clientId,
        set: {
          metadataJson,
          expiresAt: expiresAtIso,
          fetchedAt: nowIso,
        },
      });

    logger?.info('oauth.cimd.fetch', {
      client_id: clientId,
      cacheHit: false,
      httpStatus,
    });

    return validated;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'CIMD fetch failed';
    logger?.warn('oauth.cimd.fetch', {
      client_id: clientId,
      cacheHit: false,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      errorReason: reason,
    });
    if (err instanceof OAuthError) {
      throw err;
    }
    throw new OAuthError(400, 'invalid_client', `Failed to load CIMD metadata: ${reason}`);
  }
}

export async function fetchCimdJwks(
  db: DbClient,
  config: AppConfig,
  jwksUri: string,
  options?: { bypassCache?: boolean; logger?: Logger },
): Promise<{ jwks: JSONWebKeySet; cacheHit: boolean }> {
  const logger = options?.logger;
  const cacheKey = `jwks:${jwksUri}`;

  try {
    validateCimdUrl(jwksUri, config);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Invalid JWKS URL';
    logger?.warn('oauth.cimd.jwks_fetch', {
      jwks_uri: jwksUri,
      cacheHit: false,
      errorReason: reason,
    });
    throw err;
  }

  if (!options?.bypassCache) {
    const [cached] = await db
      .select()
      .from(oauthCimdCache)
      .where(eq(oauthCimdCache.clientId, cacheKey))
      .limit(1);

    if (cached && new Date(cached.expiresAt).getTime() > Date.now()) {
      try {
        const parsed: unknown = JSON.parse(cached.metadataJson);
        if (isValidJwksObject(parsed)) {
          logger?.info('oauth.cimd.jwks_fetch', {
            jwks_uri: jwksUri,
            cacheHit: true,
          });
          return { jwks: parsed, cacheHit: true };
        }
      } catch {
        // Cache entry malformed; proceed to refetch
      }
    }
  }

  let httpStatus: number | undefined;
  try {
    const res = await fetch(jwksUri, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(CIMD_FETCH_TIMEOUT_MS),
    });
    httpStatus = res.status;

    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new OAuthError(
        400,
        'invalid_client',
        `CIMD JWKS URL must not redirect (HTTP ${res.status})`,
      );
    }

    if (!res.ok) {
      throw new OAuthError(
        400,
        'invalid_client',
        `Failed to fetch CIMD JWKS (HTTP ${res.status})`,
      );
    }

    const rawText = await readResponseWithLimit(res, CIMD_MAX_BODY_BYTES);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new OAuthError(400, 'invalid_client', 'CIMD JWKS document is not valid JSON');
    }

    if (!isValidJwksObject(parsed)) {
      throw new OAuthError(400, 'invalid_client', 'CIMD JWKS document must contain a non-empty keys array');
    }

    const ttlSec = parseCacheTtlSeconds(res.headers.get('cache-control'));
    const nowIso = nowUtcIso();
    const expiresAtIso = new Date(Date.now() + ttlSec * 1000).toISOString();
    const metadataJson = JSON.stringify(parsed);

    await db
      .insert(oauthCimdCache)
      .values({
        clientId: cacheKey,
        metadataJson,
        expiresAt: expiresAtIso,
        fetchedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: oauthCimdCache.clientId,
        set: {
          metadataJson,
          expiresAt: expiresAtIso,
          fetchedAt: nowIso,
        },
      });

    logger?.info('oauth.cimd.jwks_fetch', {
      jwks_uri: jwksUri,
      cacheHit: false,
      httpStatus,
    });

    return { jwks: parsed, cacheHit: false };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'CIMD JWKS fetch failed';
    logger?.warn('oauth.cimd.jwks_fetch', {
      jwks_uri: jwksUri,
      cacheHit: false,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      errorReason: reason,
    });
    if (err instanceof OAuthError) {
      throw err;
    }
    throw new OAuthError(400, 'invalid_client', `Failed to load CIMD JWKS: ${reason}`);
  }
}
