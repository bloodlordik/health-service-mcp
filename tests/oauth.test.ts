import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { sha256Base64Url, sha256Hex } from '../src/auth/crypto.js';
import { refreshTokens } from '../src/db/schema.js';
import { createTestApp, registerTestUser } from './helpers.js';

const PUBLIC_BASE_URL = 'https://health-hub.example.com';
const CLIENT_ID = 'gemini-health-hub';
const CLIENT_SECRET = 'super-secret-oauth-client-secret-32bytes-plus!';
const GOOGLE_REDIRECT_URI = 'https://oauth-redirect.googleusercontent.com/r/gemini-project-123';

function oauthEnv(extra: Record<string, string> = {}) {
  return {
    PUBLIC_BASE_URL: `${PUBLIC_BASE_URL}/`,
    OAUTH_CLIENT_ID: CLIENT_ID,
    OAUTH_CLIENT_SECRET: CLIENT_SECRET,
    ...extra,
  };
}

function basicAuthHeader(clientId: string, clientSecret: string): string {
  return `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
}

async function createPkcePair(verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk') {
  return {
    codeVerifier: verifier,
    codeChallenge: await sha256Base64Url(verifier),
  };
}

function buildAuthorizeQuery(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

function formBody(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

async function authorizeAndGetCode(
  app: Awaited<ReturnType<typeof createTestApp>>['app'],
  opts: {
    email: string;
    password: string;
    redirectUri?: string;
    state?: string;
    codeChallenge: string;
    scope?: string;
  },
): Promise<{ location: string; code: string; state: string | null }> {
  const res = await app.request('/oauth/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: opts.redirectUri ?? GOOGLE_REDIRECT_URI,
      state: opts.state ?? 'xyz-state-123',
      code_challenge: opts.codeChallenge,
      code_challenge_method: 'S256',
      scope: opts.scope ?? 'mcp',
      email: opts.email,
      password: opts.password,
    }),
  });
  expect(res.status).toBe(302);
  const location = res.headers.get('location') ?? '';
  expect(location).toBeTruthy();
  const parsed = new URL(location);
  const code = parsed.searchParams.get('code');
  expect(code).toBeTruthy();
  return {
    location,
    code: code!,
    state: parsed.searchParams.get('state'),
  };
}

describe('OAuth 2.1 Authorization Server (Gemini App MCP)', () => {
  it('serves RFC 9728 protected resource and OAuth AS metadata without registration_endpoint', async () => {
    const ctx = await createTestApp(oauthEnv());
    try {
      const prRes = await ctx.app.request('/.well-known/oauth-protected-resource');
      expect(prRes.status).toBe(200);
      expect(await prRes.json()).toEqual({
        resource: `${PUBLIC_BASE_URL}/mcp`,
        authorization_servers: [PUBLIC_BASE_URL],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp'],
      });

      const prMcpRes = await ctx.app.request('/.well-known/oauth-protected-resource/mcp');
      expect(prMcpRes.status).toBe(200);
      expect(await prMcpRes.json()).toEqual({
        resource: `${PUBLIC_BASE_URL}/mcp`,
        authorization_servers: [PUBLIC_BASE_URL],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp'],
      });

      const asRes = await ctx.app.request('/.well-known/oauth-authorization-server');
      expect(asRes.status).toBe(200);
      const asJson = await asRes.json<Record<string, unknown>>();
      expect(asJson).toEqual({
        issuer: PUBLIC_BASE_URL,
        authorization_endpoint: `${PUBLIC_BASE_URL}/oauth/authorize`,
        token_endpoint: `${PUBLIC_BASE_URL}/oauth/token`,
        registration_endpoint: `${PUBLIC_BASE_URL}/oauth/register`,
        revocation_endpoint: `${PUBLIC_BASE_URL}/oauth/revoke`,
        client_id_metadata_document_supported: true,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
          'client_secret_basic',
          'private_key_jwt',
        ],
        token_endpoint_auth_signing_alg_values_supported: ['RS256', 'ES256', 'PS256', 'EdDSA'],
        scopes_supported: ['mcp'],
      });
    } finally {
      ctx.close();
    }
  });

  it('returns WWW-Authenticate header with resource_metadata on 401 from /mcp', async () => {
    const ctx = await createTestApp(oauthEnv());
    try {
      const res = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource"`,
      );
    } finally {
      ctx.close();
    }
  });

  it('rejects disallowed redirect_uri, invalid client_id, bad response_type, and non-S256 PKCE without redirecting', async () => {
    const ctx = await createTestApp(oauthEnv());
    try {
      const { codeChallenge } = await createPkcePair();

      const cases: Array<Record<string, string>> = [
        // Wrong client_id
        {
          response_type: 'code',
          client_id: 'wrong-client',
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        // Arbitrary HTTPS redirect_uri
        {
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: 'https://evil.example.com/callback',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        // Non-HTTPS Google redirect_uri
        {
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: 'http://oauth-redirect.googleusercontent.com/r/project',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        // Path traversal attempt on allowed Google prefix
        {
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/../other',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        // Wrong response_type
        {
          response_type: 'token',
          client_id: CLIENT_ID,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        // Missing code_challenge
        {
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_challenge_method: 'S256',
        },
        // Plain PKCE not allowed
        {
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_challenge: codeChallenge,
          code_challenge_method: 'plain',
        },
      ];

      for (const params of cases) {
        const getRes = await ctx.app.request(`/oauth/authorize?${buildAuthorizeQuery(params)}`);
        expect(getRes.status).toBe(400);
        expect(getRes.headers.get('location')).toBeNull();

        const postRes = await ctx.app.request('/oauth/authorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody({ ...params, email: 'a@example.com', password: 'password' }),
        });
        expect(postRes.status).toBe(400);
        expect(postRes.headers.get('location')).toBeNull();
      }
    } finally {
      ctx.close();
    }
  });

  it('supports extra redirect prefixes via OAUTH_ALLOWED_REDIRECT_PREFIXES', async () => {
    const ctx = await createTestApp(
      oauthEnv({ OAUTH_ALLOWED_REDIRECT_PREFIXES: 'http://localhost:, https://inspector.example.com/' }),
    );
    try {
      const { codeChallenge } = await createPkcePair();

      const allowedRes = await ctx.app.request(
        `/oauth/authorize?${buildAuthorizeQuery({
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: 'http://localhost:6274/oauth/callback',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        })}`,
      );
      expect(allowedRes.status).toBe(200);

      const deniedRes = await ctx.app.request(
        `/oauth/authorize?${buildAuthorizeQuery({
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: 'https://other.example.com/callback',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        })}`,
      );
      expect(deniedRes.status).toBe(400);
    } finally {
      ctx.close();
    }
  });

  it('runs full authorization_code + PKCE flow (client_secret_basic & client_secret_post), verifies MCP tool annotations, persistent refresh, and revocation', async () => {
    const ctx = await createTestApp(oauthEnv());
    try {
      const email = 'gemini-user@example.com';
      const password = 'StrongPassword123!';
      await registerTestUser(ctx.app, email, password);

      // 1) GET /oauth/authorize renders HTML form with escaped hidden fields
      const { codeVerifier, codeChallenge } = await createPkcePair();
      const stateWithHtmlChars = 'state"<>&\'';
      const getFormRes = await ctx.app.request(
        `/oauth/authorize?${buildAuthorizeQuery({
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: GOOGLE_REDIRECT_URI,
          state: stateWithHtmlChars,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          scope: 'mcp',
        })}`,
      );
      expect(getFormRes.status).toBe(200);
      expect(getFormRes.headers.get('content-type')).toContain('text/html');
      const formHtml = await getFormRes.text();
      expect(formHtml).toContain('Войти и разрешить доступ к Health Hub');
      expect(formHtml).toContain('state&quot;&lt;&gt;&amp;&#39;');
      expect(formHtml).not.toContain(`value="${stateWithHtmlChars}"`);

      // 2) Wrong password re-renders form with error and preserved hidden fields
      const badLoginRes = await ctx.app.request('/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          response_type: 'code',
          client_id: CLIENT_ID,
          redirect_uri: GOOGLE_REDIRECT_URI,
          state: stateWithHtmlChars,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          scope: 'mcp',
          email,
          password: 'WrongPassword!',
        }),
      });
      expect(badLoginRes.status).toBe(401);
      const badHtml = await badLoginRes.text();
      expect(badHtml).toContain('Неверный email или пароль');
      expect(badHtml).toContain(`value="${email}"`);
      expect(badHtml).toContain('state&quot;&lt;&gt;&amp;&#39;');

      // 3) Valid login issues 302 with code & state -> exchange via client_secret_basic
      const auth1 = await authorizeAndGetCode(ctx.app, {
        email,
        password,
        state: 'state-basic-1',
        codeChallenge,
      });
      expect(auth1.state).toBe('state-basic-1');

      const tokenBasicRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({
          grant_type: 'authorization_code',
          code: auth1.code,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_verifier: codeVerifier,
        }),
      });
      expect(tokenBasicRes.status).toBe(200);
      expect(tokenBasicRes.headers.get('cache-control')).toBe('no-store');
      const tokenBasic = await tokenBasicRes.json<{
        access_token: string;
        token_type: string;
        expires_in: number;
        refresh_token: string;
        scope: string;
      }>();
      expect(tokenBasic.token_type).toBe('Bearer');
      expect(tokenBasic.expires_in).toBe(3600);
      expect(tokenBasic.scope).toBe('mcp');
      expect(tokenBasic.access_token).toBeTruthy();
      expect(tokenBasic.refresh_token).toBeTruthy();

      // Verify refresh_tokens row has device_name = 'Gemini OAuth'
      const [storedRefresh] = await ctx.handle.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, await sha256Hex(tokenBasic.refresh_token)))
        .limit(1);
      expect(storedRefresh).toBeTruthy();
      expect(storedRefresh!.deviceName).toBe('Gemini OAuth');

      // 4) Use JWT access_token to call POST /mcp (tools/list) and check annotations
      const mcpRes = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenBasic.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(mcpRes.status).toBe(200);
      const mcpJson = await mcpRes.json<{
        result: {
          tools: Array<{
            name: string;
            annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
          }>;
        };
      }>();
      const byName = new Map(mcpJson.result.tools.map((t) => [t.name, t.annotations]));
      expect(byName.size).toBe(15);

      for (const readTool of [
        'get_meals',
        'get_health_period',
        'get_health_summary',
        'get_nutrition_analytics',
        'get_lab_catalog',
        'get_lab_analytics',
      ]) {
        expect(byName.get(readTool)).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      }
      for (const writeTool of [
        'log_meal',
        'update_meal',
        'log_body_measurement',
        'log_sleep',
        'log_activity',
        'log_blood_pressure',
        'log_lab_results',
      ]) {
        expect(byName.get(writeTool)).toMatchObject({ readOnlyHint: false, destructiveHint: false });
      }
      for (const deleteTool of ['delete_meal', 'merge_lab_biomarkers']) {
        expect(byName.get(deleteTool)).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      }

      // 5) Reusing the same authorization code fails with 400 invalid_grant
      const reuseRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({
          grant_type: 'authorization_code',
          code: auth1.code,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_verifier: codeVerifier,
        }),
      });
      expect(reuseRes.status).toBe(400);
      expect(await reuseRes.json()).toMatchObject({ error: 'invalid_grant' });

      // 6) Exchange via client_secret_post works too (and wrong code_verifier fails first)
      const pkce2 = await createPkcePair('another-valid-pkce-verifier-string-with-enough-length-0123456789');
      const auth2 = await authorizeAndGetCode(ctx.app, {
        email,
        password,
        state: 'state-post-2',
        codeChallenge: pkce2.codeChallenge,
      });

      const badVerifierRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: auth2.code,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_verifier: 'wrong-verifier',
        }),
      });
      expect(badVerifierRes.status).toBe(400);
      expect(await badVerifierRes.json()).toMatchObject({ error: 'invalid_grant' });

      const mismatchRedirectRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: auth2.code,
          redirect_uri: 'https://oauth-redirect.googleusercontent.com/r/other-project',
          code_verifier: pkce2.codeVerifier,
        }),
      });
      expect(mismatchRedirectRes.status).toBe(400);
      expect(await mismatchRedirectRes.json()).toMatchObject({ error: 'invalid_grant' });

      const tokenPostRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: auth2.code,
          redirect_uri: GOOGLE_REDIRECT_URI,
          code_verifier: pkce2.codeVerifier,
        }),
      });
      expect(tokenPostRes.status).toBe(200);
      const tokenPost = await tokenPostRes.json<{
        access_token: string;
        refresh_token: string;
      }>();
      expect(tokenPost.access_token).toBeTruthy();
      expect(tokenPost.refresh_token).toBeTruthy();

      // 7) Invalid client credentials -> 401 invalid_client; unsupported grant_type -> 400
      const invalidClientRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          client_secret: 'wrong-secret',
          refresh_token: tokenBasic.refresh_token,
        }),
      });
      expect(invalidClientRes.status).toBe(401);
      expect(await invalidClientRes.json()).toMatchObject({ error: 'invalid_client' });

      const unsupportedGrantRes = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({ grant_type: 'client_credentials' }),
      });
      expect(unsupportedGrantRes.status).toBe(400);
      expect(await unsupportedGrantRes.json()).toMatchObject({ error: 'unsupported_grant_type' });

      // 8) Persistent Linking: refresh_token stays identical and expires_at is extended
      const oldExpiresAt = new Date(Date.now() + 60_000).toISOString();
      await ctx.handle.db
        .update(refreshTokens)
        .set({ expiresAt: oldExpiresAt })
        .where(eq(refreshTokens.id, storedRefresh!.id));

      const refreshRes1 = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({
          grant_type: 'refresh_token',
          refresh_token: tokenBasic.refresh_token,
        }),
      });
      expect(refreshRes1.status).toBe(200);
      expect(refreshRes1.headers.get('cache-control')).toBe('no-store');
      const refreshed1 = await refreshRes1.json<{
        access_token: string;
        refresh_token: string;
        expires_in: number;
        scope: string;
      }>();
      expect(refreshed1.refresh_token).toBe(tokenBasic.refresh_token);
      expect(refreshed1.scope).toBe('mcp');
      expect(refreshed1.expires_in).toBe(3600);

      const [extendedRow] = await ctx.handle.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.id, storedRefresh!.id))
        .limit(1);
      expect(new Date(extendedRow!.expiresAt).getTime()).toBeGreaterThan(
        new Date(oldExpiresAt).getTime(),
      );

      // Refreshed access_token works on /mcp
      const mcpAfterRefresh = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${refreshed1.access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      });
      expect(mcpAfterRefresh.status).toBe(200);

      // Second refresh with the exact same refresh_token also succeeds
      const refreshRes2 = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          refresh_token: tokenBasic.refresh_token,
        }),
      });
      expect(refreshRes2.status).toBe(200);
      const refreshed2 = await refreshRes2.json<{ refresh_token: string }>();
      expect(refreshed2.refresh_token).toBe(tokenBasic.refresh_token);

      // 9) Revocation: invalid client -> 401; valid client -> 200; subsequent refresh -> 400 invalid_grant
      const badRevokeRes = await ctx.app.request('/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody({
          client_id: CLIENT_ID,
          client_secret: 'wrong-secret',
          token: tokenBasic.refresh_token,
        }),
      });
      expect(badRevokeRes.status).toBe(401);
      expect(await badRevokeRes.json()).toMatchObject({ error: 'invalid_client' });

      const revokeRes = await ctx.app.request('/oauth/revoke', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({ token: tokenBasic.refresh_token }),
      });
      expect(revokeRes.status).toBe(200);

      // Revoking again or revoking an unknown token still returns 200 (RFC 7009)
      const revokeAgainRes = await ctx.app.request('/oauth/revoke', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({ token: 'unknown-token-value' }),
      });
      expect(revokeAgainRes.status).toBe(200);

      // Refresh after revocation fails with 400 invalid_grant
      const afterRevokeRefresh = await ctx.app.request('/oauth/token', {
        method: 'POST',
        headers: {
          Authorization: basicAuthHeader(CLIENT_ID, CLIENT_SECRET),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody({
          grant_type: 'refresh_token',
          refresh_token: tokenBasic.refresh_token,
        }),
      });
      expect(afterRevokeRefresh.status).toBe(400);
      expect(await afterRevokeRefresh.json()).toMatchObject({ error: 'invalid_grant' });
    } finally {
      ctx.close();
    }
  });
});
