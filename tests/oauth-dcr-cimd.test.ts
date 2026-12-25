import { eq } from 'drizzle-orm';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Base64Url } from '../src/auth/crypto.js';
import { createLogger, redact } from '../src/core/logger.js';
import { oauthCimdCache } from '../src/db/schema.js';
import { createTestApp, registerTestUser } from './helpers.js';

const PUBLIC_BASE_URL = 'https://health-hub.example.com';
const RESOURCE_URL = `${PUBLIC_BASE_URL}/mcp`;

function formBody(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

async function createPkcePair(verifier = 'pkce-verifier-with-sufficient-entropy-0123456789abcdef') {
  return {
    codeVerifier: verifier,
    codeChallenge: await sha256Base64Url(verifier),
  };
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  const b64 = (parts[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

describe('OAuth 2.1 DCR, CIMD, RFC 8707 & Structured Logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports DCR public client (none) full PKCE flow without client_secret, resource indicator, and arbitrary scope', async () => {
    const ctx = await createTestApp({ PUBLIC_BASE_URL });
    try {
      const email = 'dcr-public@example.com';
      const password = 'StrongPassword123!';
      await registerTestUser(ctx.app, email, password);

      // Register public client via RFC 7591
      const redirectUri = 'https://chatgpt.example.com/oauth/callback';
      const regRes = await ctx.app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'ChatGPT Custom Connector',
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: 'none',
        }),
      });
      expect(regRes.status).toBe(201);
      expect(regRes.headers.get('cache-control')).toBe('no-store');
      expect(regRes.headers.get('x-request-id')).toBeTruthy();

      const reg = await regRes.json<{
        client_id: string;
        client_id_issued_at: number;
        client_secret?: string;
        redirect_uris: string[];
        token_endpoint_auth_method: string;
        client_name: string;
      }>();
      expect(reg.client_id.startsWith('dcr_')).toBe(true);
      expect(reg.client_secret).toBeUndefined();
      expect(reg.token_endpoint_auth_method).toBe('none');
      expect(typeof reg.client_id_issued_at).toBe('number');
      expect(reg.redirect_uris).toEqual([redirectUri]);

      // Reject unregistered redirect_uri
      const { codeVerifier, codeChallenge } = await createPkcePair();
      const badRedirectRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: 'https://evil.example.com/callback',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(badRedirectRes.status).toBe(400);

      // Reject external resource URI
      const badResourceRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: redirectUri,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          resource: 'https://other-server.example.com/mcp',
        }).toString()}`,
      );
      expect(badResourceRes.status).toBe(400);

      // GET authorize renders form with client_name & hidden resource field
      const customScope = 'ACCESS_VIEW_MANAGE_MCP_CONTENT';
      const getAuthRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: redirectUri,
          state: 'dcr-state-1',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          scope: customScope,
          resource: RESOURCE_URL,
        }).toString()}`,
      );
      expect(getAuthRes.status).toBe(200);
      const html = await getAuthRes.text();
      expect(html).toContain('ChatGPT Custom Connector');
      expect(html).toContain(`name="resource" value="${RESOURCE_URL}"`);

      // POST authorize issues 302 with code
      const postAuthRes = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: redirectUri,
          state: 'dcr-state-1',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          scope: customScope,
          resource: RESOURCE_URL,
          email,
          password,
        }),
      });
      expect(postAuthRes.status).toBe(302);
      const location = new URL(postAuthRes.headers.get('location')!);
      const code = location.searchParams.get('code')!;
      expect(code).toBeTruthy();
      expect(location.searchParams.get('state')).toBe('dcr-state-1');

      // Mismatched resource on /oauth/token fails
      const mismatchResourceRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: reg.client_id,
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          resource: `${PUBLIC_BASE_URL}/other`,
        }),
      });
      expect(mismatchResourceRes.status).toBe(400);
      expect(await mismatchResourceRes.json()).toMatchObject({ error: 'invalid_grant' });

      // Exchange token WITHOUT client_secret
      const tokenRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: reg.client_id,
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
          resource: RESOURCE_URL,
        }),
      });
      expect(tokenRes.status).toBe(200);
      const tokens = await tokenRes.json<{
        access_token: string;
        token_type: string;
        expires_in: number;
        refresh_token: string;
        scope: string;
      }>();
      expect(tokens.token_type).toBe('Bearer');
      expect(typeof tokens.expires_in).toBe('number');
      expect(tokens.scope).toBe(customScope);

      const jwtPayload = decodeJwtPayload(tokens.access_token);
      expect(jwtPayload['aud']).toBe(RESOURCE_URL);

      // Call POST /mcp with the token
      const mcpRes = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(mcpRes.status).toBe(200);
      expect(mcpRes.headers.get('x-request-id')).toBeTruthy();

      // Persistent refresh keeps same refresh_token
      const refreshRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'refresh_token',
          client_id: reg.client_id,
          refresh_token: tokens.refresh_token,
          scope: customScope,
        }),
      });
      expect(refreshRes.status).toBe(200);
      const refreshed = await refreshRes.json<{ refresh_token: string; scope: string }>();
      expect(refreshed.refresh_token).toBe(tokens.refresh_token);
      expect(refreshed.scope).toBe(customScope);

      // Public client can revoke with client_id only
      const revokeRes = await ctx.app.request('/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          client_id: reg.client_id,
          token: tokens.refresh_token,
        }),
      });
      expect(revokeRes.status).toBe(200);
    } finally {
      ctx.close();
    }
  });

  it('supports DCR confidential clients (client_secret_basic with URL-encoding & client_secret_post) and validates registration payloads', async () => {
    const ctx = await createTestApp({ PUBLIC_BASE_URL });
    try {
      const email = 'dcr-conf@example.com';
      const password = 'StrongPassword123!';
      await registerTestUser(ctx.app, email, password);

      // Validation errors on /oauth/register
      const badRedirectReg = await ctx.app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }),
      });
      expect(badRedirectReg.status).toBe(400);
      expect(await badRedirectReg.json()).toMatchObject({ error: 'invalid_redirect_uri' });

      const badGrantReg = await ctx.app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          redirect_uris: ['https://app.example.com/cb'],
          grant_types: ['client_credentials'],
        }),
      });
      expect(badGrantReg.status).toBe(400);
      expect(await badGrantReg.json()).toMatchObject({ error: 'invalid_client_metadata' });

      // Register confidential client
      const redirectUri = 'https://claude.example.com/oauth/callback';
      const regRes = await ctx.app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude Confidential',
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: 'client_secret_basic',
        }),
      });
      expect(regRes.status).toBe(201);
      const reg = await regRes.json<{
        client_id: string;
        client_secret: string;
        client_secret_expires_at: number;
      }>();
      expect(reg.client_id.startsWith('dcr_')).toBe(true);
      expect(reg.client_secret.startsWith('dcs_')).toBe(true);
      expect(reg.client_secret_expires_at).toBe(0);

      // Authorize
      const pkce1 = await createPkcePair('conf-verifier-1-0123456789abcdef0123456789');
      const auth1 = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: redirectUri,
          code_challenge: pkce1.codeChallenge,
          code_challenge_method: 'S256',
          email,
          password,
        }),
      });
      const code1 = new URL(auth1.headers.get('location')!).searchParams.get('code')!;

      // Missing secret -> 401 invalid_client
      const missingSecretRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: reg.client_id,
          code: code1,
          redirect_uri: redirectUri,
          code_verifier: pkce1.codeVerifier,
        }),
      });
      expect(missingSecretRes.status).toBe(401);
      expect(await missingSecretRes.json()).toMatchObject({ error: 'invalid_client' });

      // Basic auth with RFC 6749 §2.3.1 URL-encoded client_id & client_secret
      const encodedBasic = btoa(
        `${encodeURIComponent(reg.client_id)}:${encodeURIComponent(reg.client_secret)}`,
      );
      const basicRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${encodedBasic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({
          grant_type: 'authorization_code',
          code: code1,
          redirect_uri: redirectUri,
          code_verifier: pkce1.codeVerifier,
        }),
      });
      expect(basicRes.status).toBe(200);

      // Post auth with secret
      const pkce2 = await createPkcePair('conf-verifier-2-0123456789abcdef0123456789');
      const auth2 = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: redirectUri,
          code_challenge: pkce2.codeChallenge,
          code_challenge_method: 'S256',
          email,
          password,
        }),
      });
      const code2 = new URL(auth2.headers.get('location')!).searchParams.get('code')!;

      const postRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: reg.client_id,
          client_secret: reg.client_secret,
          code: code2,
          redirect_uri: redirectUri,
          code_verifier: pkce2.codeVerifier,
        }),
      });
      expect(postRes.status).toBe(200);
    } finally {
      ctx.close();
    }
  });

  it('supports CIMD metadata fetch, caching, consent display, PKCE flow, and rejects invalid documents & SSRF', async () => {
    const ctx = await createTestApp({ PUBLIC_BASE_URL });
    try {
      const email = 'cimd-user@example.com';
      const password = 'StrongPassword123!';
      await registerTestUser(ctx.app, email, password);

      const cimdUrl = 'https://client.example.com/oauth/client.json';
      const cimdRedirect = 'https://client.example.com/oauth/callback';
      const badSecretUrl = 'https://bad-secret.example.com/client.json';
      const mismatchIdUrl = 'https://mismatch.example.com/client.json';
      const redirectCimdUrl = 'https://redirect.example.com/client.json';
      const claudeCimdUrl = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
      const claudeRedirect = 'https://claude.ai/api/mcp/auth_callback';

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === cimdUrl) {
          return new Response(
            JSON.stringify({
              client_id: cimdUrl,
              client_name: 'Example CIMD App',
              redirect_uris: [cimdRedirect],
              token_endpoint_auth_method: 'none',
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'max-age=600',
              },
            },
          );
        }
        if (url === claudeCimdUrl) {
          return new Response(
            JSON.stringify({
              client_id: claudeCimdUrl,
              client_name: 'Claude',
              client_uri: 'https://claude.ai',
              redirect_uris: [claudeRedirect],
              grant_types: [
                'authorization_code',
                'refresh_token',
                'urn:ietf:params:oauth:grant-type:jwt-bearer',
              ],
              response_types: ['code'],
              token_endpoint_auth_method: 'none',
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=300',
              },
            },
          );
        }
        if (url === redirectCimdUrl) {
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://127.0.0.1/secret' },
          });
        }
        if (url === badSecretUrl) {
          return new Response(
            JSON.stringify({
              client_id: badSecretUrl,
              client_name: 'Forbidden Secret Auth',
              redirect_uris: ['https://bad-secret.example.com/cb'],
              token_endpoint_auth_method: 'client_secret_post',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === mismatchIdUrl) {
          return new Response(
            JSON.stringify({
              client_id: 'https://other.example.com/client.json',
              redirect_uris: ['https://mismatch.example.com/cb'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const { codeVerifier, codeChallenge } = await createPkcePair();

      // SSRF & malformed CIMD URLs must be rejected WITHOUT calling fetch
      const blockedUrls = [
        'https://127.0.0.1/client.json',
        'https://169.254.169.254/latest',
        'https://10.0.0.1/client.json',
        'https://localhost/client.json',
        'https://[::1]/client.json',
        'https://service.internal/client.json',
        'https://client.example.com/',
        'https://client.example.com/oauth/../client.json',
        'https://client.example.com/oauth/client.json?foo=bar',
      ];
      for (const blocked of blockedUrls) {
        const res = await ctx.app.request(
          `/oauth/authorize?${new URLSearchParams({
            response_type: 'code',
            client_id: blocked,
            redirect_uri: 'https://client.example.com/cb',
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
          }).toString()}`,
        );
        expect(res.status).toBe(400);
      }
      expect(fetchSpy).not.toHaveBeenCalled();

      // Reject CIMD doc with token_endpoint_auth_method=client_secret_post
      const badSecretRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: badSecretUrl,
          redirect_uri: 'https://bad-secret.example.com/cb',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(badSecretRes.status).toBe(400);

      // Reject CIMD doc with mismatched client_id
      const mismatchRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: mismatchIdUrl,
          redirect_uri: 'https://mismatch.example.com/cb',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(mismatchRes.status).toBe(400);

      // Reject 302 redirect from CIMD URL (manual redirect handling for Workers compatibility)
      const redirectRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: redirectCimdUrl,
          redirect_uri: 'https://redirect.example.com/cb',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(redirectRes.status).toBe(400);
      expect(await redirectRes.json()).toMatchObject({
        error: 'invalid_client',
        error_description: 'CIMD metadata URL must not redirect (HTTP 302)',
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        redirectCimdUrl,
        expect.objectContaining({ redirect: 'manual' }),
      );

      // Accept Claude-shaped CIMD metadata (Cache-Control: public, max-age=300, extra grant_types)
      const claudeAuthRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: claudeCimdUrl,
          redirect_uri: claudeRedirect,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          scope: 'mcp',
          resource: RESOURCE_URL,
        }).toString()}`,
      );
      expect(claudeAuthRes.status).toBe(200);
      expect(await claudeAuthRes.text()).toContain('Claude');
      expect(fetchSpy).toHaveBeenCalledWith(
        claudeCimdUrl,
        expect.objectContaining({ redirect: 'manual' }),
      );

      // Valid CIMD GET /oauth/authorize fetches metadata & displays client_name + origin
      const authGetRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: cimdUrl,
          redirect_uri: cimdRedirect,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(authGetRes.status).toBe(200);
      const html = await authGetRes.text();
      expect(html).toContain('Example CIMD App');
      expect(html).toContain('https://client.example.com');
      expect(html).toContain(cimdUrl);

      const callsAfterFirst = fetchSpy.mock.calls.filter(([u]) => u === cimdUrl).length;
      expect(callsAfterFirst).toBe(1);

      // Verify entry saved in oauth_cimd_cache
      const [cached] = await ctx.handle.db
        .select()
        .from(oauthCimdCache)
        .where(eq(oauthCimdCache.clientId, cimdUrl))
        .limit(1);
      expect(cached).toBeTruthy();

      // POST /oauth/authorize hits cache (no second fetch!)
      const authPostRes = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: cimdUrl,
          redirect_uri: cimdRedirect,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          email,
          password,
        }),
      });
      expect(authPostRes.status).toBe(302);
      const code = new URL(authPostRes.headers.get('location')!).searchParams.get('code')!;
      expect(fetchSpy.mock.calls.filter(([u]) => u === cimdUrl).length).toBe(1);

      // Token exchange without client_secret succeeds
      const tokenRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: cimdUrl,
          code,
          redirect_uri: cimdRedirect,
          code_verifier: codeVerifier,
        }),
      });
      expect(tokenRes.status).toBe(200);
      const tokens = await tokenRes.json<{ access_token: string }>();

      // POST /mcp succeeds with CIMD-issued JWT
      const mcpRes = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(mcpRes.status).toBe(200);
    } finally {
      ctx.close();
    }
  });

  it('enforces CIMD_ALLOWED_HOSTS when configured', async () => {
    const ctx = await createTestApp({
      PUBLIC_BASE_URL,
      CIMD_ALLOWED_HOSTS: 'trusted.example.com',
    });
    try {
      const { codeChallenge } = await createPkcePair();
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const blockedRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: 'https://untrusted.example.com/client.json',
          redirect_uri: 'https://untrusted.example.com/cb',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }).toString()}`,
      );
      expect(blockedRes.status).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      ctx.close();
    }
  });

  it('redacts all sensitive fields in structured JSON logs and emits valid JSON lines', async () => {
    const redacted = redact({
      authorization: 'Bearer secret-jwt',
      password: 'MyPassword!',
      password_hash: 'pbkdf2_sha256$...',
      client_secret: 'dcs_secret',
      client_assertion: 'header.payload.sig',
      code: 'auth-code-value',
      code_verifier: 'pkce-verifier',
      access_token: 'access-jwt',
      refresh_token: 'opaque-refresh',
      token: 'some-token',
      cookie: 'session=abc',
      jwt: 'header.payload.sig',
      hasCode: true,
      hasBasicAuth: false,
      nested: {
        Authorization: 'Basic abc',
        safe: 'visible',
      },
    }) as Record<string, unknown>;

    for (const key of [
      'authorization',
      'password',
      'password_hash',
      'client_secret',
      'client_assertion',
      'code',
      'code_verifier',
      'access_token',
      'refresh_token',
      'token',
      'cookie',
      'jwt',
    ]) {
      expect(redacted[key]).toBe('[REDACTED]');
    }
    expect(redacted['hasCode']).toBe(true);
    expect(redacted['hasBasicAuth']).toBe(false);
    expect((redacted['nested'] as Record<string, unknown>)['Authorization']).toBe('[REDACTED]');
    expect((redacted['nested'] as Record<string, unknown>)['safe']).toBe('visible');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createLogger({ level: 'info', requestId: 'req-123' });
    logger.debug('should.skip', { secret: 'nope' });
    logger.info('oauth.token', { password: 'hidden-password', status: 200 });
    expect(logSpy).toHaveBeenCalledTimes(1);

    const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(parsed['level']).toBe('info');
    expect(parsed['event']).toBe('oauth.token');
    expect(parsed['requestId']).toBe('req-123');
    expect(parsed['password']).toBe('[REDACTED]');
    expect(parsed['status']).toBe(200);
    expect(typeof parsed['ts']).toBe('string');

    // Verify end-to-end logs during DCR + token flow never leak raw secrets
    const capturedLines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      capturedLines.push(String(args[0]));
    });
    vi.spyOn(console, 'warn').mockImplementation((...args) => {
      capturedLines.push(String(args[0]));
    });

    const ctx = await createTestApp({ PUBLIC_BASE_URL, LOG_LEVEL: 'info' });
    try {
      const secretPassword = 'UltraSecretPassword999!';
      await registerTestUser(ctx.app, 'log-check@example.com', secretPassword);

      const regRes = await ctx.app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          redirect_uris: ['https://app.example.com/cb'],
          token_endpoint_auth_method: 'client_secret_post',
        }),
      });
      const reg = await regRes.json<{ client_id: string; client_secret: string }>();

      const { codeVerifier, codeChallenge } = await createPkcePair('unique-verifier-secret-99999');
      const authRes = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: reg.client_id,
          redirect_uri: 'https://app.example.com/cb',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          email: 'log-check@example.com',
          password: secretPassword,
        }),
      });
      const code = new URL(authRes.headers.get('location')!).searchParams.get('code')!;

      const tokenRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: reg.client_id,
          client_secret: reg.client_secret,
          code,
          redirect_uri: 'https://app.example.com/cb',
          code_verifier: codeVerifier,
        }),
      });
      const tokens = await tokenRes.json<{ access_token: string; refresh_token: string }>();

      const combined = capturedLines.join('\n');
      expect(combined).not.toContain(secretPassword);
      expect(combined).not.toContain(reg.client_secret);
      expect(combined).not.toContain(code);
      expect(combined).not.toContain(codeVerifier);
      expect(combined).not.toContain(tokens.access_token);
      expect(combined).not.toContain(tokens.refresh_token);

      // Every emitted line is valid JSON with ts, level, event, requestId
      expect(capturedLines.length).toBeGreaterThanOrEqual(4);
      for (const line of capturedLines) {
        const entry = JSON.parse(line) as Record<string, unknown>;
        expect(typeof entry['ts']).toBe('string');
        expect(typeof entry['level']).toBe('string');
        expect(typeof entry['event']).toBe('string');
        expect(typeof entry['requestId']).toBe('string');
      }
    } finally {
      ctx.close();
    }
  });

  it('supports ChatGPT-style CIMD with private_key_jwt (RFC 7523), JWKS caching, and fallback none auth', async () => {
    const ctx = await createTestApp({ PUBLIC_BASE_URL });
    try {
      const email = 'chatgpt-cimd@example.com';
      const password = 'StrongPassword123!';
      await registerTestUser(ctx.app, email, password);

      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const { privateKey: wrongPrivateKey } = await generateKeyPair('RS256');
      const pubJwk = await exportJWK(publicKey);
      pubJwk.kid = 'cimd-test-kid-1';
      pubJwk.use = 'sig';
      pubJwk.alg = 'RS256';

      const chatgptClientId = 'https://chatgpt.com/oauth/test123/client.json';
      const chatgptRedirect = 'https://chatgpt.com/connector/oauth/test123';
      const chatgptJwksUri = 'https://chatgpt.com/oauth/jwks.json';

      const strictJwtClientId = 'https://strict.example.com/oauth/client.json';
      const strictJwtRedirect = 'https://strict.example.com/oauth/callback';
      const strictJwksUri = 'https://strict.example.com/oauth/jwks.json';

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === chatgptClientId) {
          return new Response(
            JSON.stringify({
              client_id: chatgptClientId,
              client_name: 'ChatGPT',
              client_uri: 'https://chatgpt.com/',
              redirect_uris: [chatgptRedirect],
              token_endpoint_auth_method: 'private_key_jwt',
              token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
              grant_types: ['authorization_code', 'refresh_token'],
              response_types: ['code'],
              token_endpoint_auth_signing_alg: 'RS256',
              jwks_uri: chatgptJwksUri,
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
            },
          );
        }
        if (url === strictJwtClientId) {
          return new Response(
            JSON.stringify({
              client_id: strictJwtClientId,
              client_name: 'Strict Private Key JWT Client',
              redirect_uris: [strictJwtRedirect],
              token_endpoint_auth_method: 'private_key_jwt',
              token_endpoint_auth_signing_alg: 'RS256',
              jwks_uri: strictJwksUri,
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
            },
          );
        }
        if (url === chatgptJwksUri || url === strictJwksUri) {
          return new Response(JSON.stringify({ keys: [pubJwk] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
          });
        }
        return new Response('Not found', { status: 404 });
      });

      const authorizeCode = async (clientId: string, redirectUri: string, codeChallenge: string) => {
        const res = await ctx.app.request('/oauth/authorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody({
            response_type: 'code',
            client_id: clientId,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            scope: 'mcp',
            resource: RESOURCE_URL,
            email,
            password,
          }),
        });
        expect(res.status).toBe(302);
        return new URL(res.headers.get('location')!).searchParams.get('code')!;
      };

      const signAssertion = async (clientId: string, key: typeof privateKey) =>
        new SignJWT({})
          .setProtectedHeader({ alg: 'RS256', kid: 'cimd-test-kid-1' })
          .setIssuer(clientId)
          .setSubject(clientId)
          .setAudience(`${PUBLIC_BASE_URL}/oauth/token`)
          .setJti(crypto.randomUUID())
          .setIssuedAt()
          .setExpirationTime('60s')
          .sign(key);

      // 1) ChatGPT GET /oauth/authorize works and displays "ChatGPT"
      const pkce1 = await createPkcePair('chatgpt-pkce-verifier-1-0123456789abcdef');
      const getRes = await ctx.app.request(
        `/oauth/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id: chatgptClientId,
          redirect_uri: chatgptRedirect,
          code_challenge: pkce1.codeChallenge,
          code_challenge_method: 'S256',
          scope: 'mcp',
          resource: RESOURCE_URL,
        }).toString()}`,
      );
      expect(getRes.status).toBe(200);
      expect(await getRes.text()).toContain('ChatGPT');

      // 2) ChatGPT exchanges code using private_key_jwt (with client_id omitted from body per RFC 7523 §2.2)
      const code1 = await authorizeCode(chatgptClientId, chatgptRedirect, pkce1.codeChallenge);
      const assertion1 = await signAssertion(chatgptClientId, privateKey);
      const tokenRes1 = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          code: code1,
          redirect_uri: chatgptRedirect,
          code_verifier: pkce1.codeVerifier,
          resource: RESOURCE_URL,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: assertion1,
        }),
      });
      expect(tokenRes1.status).toBe(200);
      const tokens1 = await tokenRes1.json<{ access_token: string; refresh_token: string }>();

      // Verify /mcp accepts token
      const mcpRes = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens1.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(mcpRes.status).toBe(200);

      // Verify JWKS was fetched once and cached
      expect(fetchSpy.mock.calls.filter(([u]) => u === chatgptJwksUri).length).toBe(1);
      const [cachedJwks] = await ctx.handle.db
        .select()
        .from(oauthCimdCache)
        .where(eq(oauthCimdCache.clientId, `jwks:${chatgptJwksUri}`))
        .limit(1);
      expect(cachedJwks).toBeTruthy();

      // 3) ChatGPT fallback to 'none' (listed in token_endpoint_auth_methods_supported) also works
      const pkce2 = await createPkcePair('chatgpt-pkce-verifier-2-0123456789abcdef');
      const code2 = await authorizeCode(chatgptClientId, chatgptRedirect, pkce2.codeChallenge);
      const tokenRes2 = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: chatgptClientId,
          code: code2,
          redirect_uri: chatgptRedirect,
          code_verifier: pkce2.codeVerifier,
          resource: RESOURCE_URL,
        }),
      });
      expect(tokenRes2.status).toBe(200);

      // 4) Strict private_key_jwt-only client rejects missing assertion or wrong key signature
      const pkce3 = await createPkcePair('strict-pkce-verifier-3-0123456789abcdef');
      const code3 = await authorizeCode(strictJwtClientId, strictJwtRedirect, pkce3.codeChallenge);

      const missingAssertionRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: strictJwtClientId,
          code: code3,
          redirect_uri: strictJwtRedirect,
          code_verifier: pkce3.codeVerifier,
        }),
      });
      expect(missingAssertionRes.status).toBe(401);
      expect(await missingAssertionRes.json()).toMatchObject({ error: 'invalid_client' });

      const wrongAssertion = await signAssertion(strictJwtClientId, wrongPrivateKey);
      const wrongSigRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: strictJwtClientId,
          code: code3,
          redirect_uri: strictJwtRedirect,
          code_verifier: pkce3.codeVerifier,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: wrongAssertion,
        }),
      });
      expect(wrongSigRes.status).toBe(401);
      expect(await wrongSigRes.json()).toMatchObject({ error: 'invalid_client' });
    } finally {
      ctx.close();
    }
  });
});
