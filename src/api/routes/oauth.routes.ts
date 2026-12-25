import { Hono } from 'hono';
import {
  authenticateOAuthClient,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  OAuthError,
  refreshOAuthToken,
  registerOAuthClient,
  resolvePublicBaseUrl,
  revokeOAuthToken,
  validateAuthorizeRequest,
  validateResourceParam,
  type ValidatedAuthorizeRequest,
} from '../../auth/oauth.service.js';
import type { AppBindings } from '../../core/types.js';
import { authenticateUserCredentials } from '../../services/auth.service.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientDisplayInfo(params: ValidatedAuthorizeRequest): {
  title: string;
  domain?: string;
} {
  const { client } = params;
  if (client.type === 'cimd') {
    let domain: string | undefined;
    try {
      domain = new URL(client.clientId).origin;
    } catch {
      domain = undefined;
    }
    return {
      title: client.clientName || domain || client.clientId,
      domain,
    };
  }
  return {
    title: client.clientName || client.clientId,
  };
}

function renderOAuthAuthorizePage(opts: {
  params: ValidatedAuthorizeRequest;
  email?: string;
  errorMessage?: string;
}): string {
  const { params, email = '', errorMessage } = opts;
  const errorBlock = errorMessage
    ? `<div class="error" role="alert">${escapeHtml(errorMessage)}</div>`
    : '';
  const stateInput =
    params.state !== undefined
      ? `<input type="hidden" name="state" value="${escapeHtml(params.state)}" />`
      : '';
  const resourceInput =
    params.resource !== undefined
      ? `<input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />`
      : '';
  const display = getClientDisplayInfo(params);
  const cimdOriginBlock =
    params.client.type === 'cimd'
      ? `<br />Источник (CIMD): <strong>${escapeHtml(display.domain ?? params.clientId)}</strong><br /><span class="client-url">${escapeHtml(params.clientId)}</span>`
      : '';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Health Hub — Авторизация OAuth</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7f9;
      --surface: #ffffff;
      --text: #111827;
      --text-muted: #5b6472;
      --border: #e2e6ec;
      --accent: #0f766e;
      --accent-hover: #0d625b;
      --danger: #b91c1c;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --input-bg: #ffffff;
      --shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 8px 24px rgba(15, 23, 42, 0.04);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c1015;
        --surface: #141a22;
        --text: #e8edf3;
        --text-muted: #93a0b2;
        --border: #263141;
        --accent: #14b8a6;
        --accent-hover: #2dd4bf;
        --danger: #f87171;
        --danger-soft: rgba(239, 68, 68, 0.12);
        --danger-border: rgba(248, 113, 113, 0.35);
        --input-bg: #0f141b;
        --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 12px 32px rgba(0, 0, 0, 0.28);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 28px 24px;
      box-shadow: var(--shadow);
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      font-weight: 600;
    }
    .subtitle {
      margin: 0 0 20px;
      color: var(--text-muted);
      font-size: 14px;
    }
    .scope-box {
      margin: 0 0 18px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      font-size: 13px;
      color: var(--text-muted);
      word-break: break-word;
    }
    .scope-box strong { color: var(--text); }
    .client-url {
      font-size: 12px;
      color: var(--text-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .error {
      margin: 0 0 16px;
      padding: 10px 12px;
      border-radius: 8px;
      background: var(--danger-soft);
      border: 1px solid var(--danger-border);
      color: var(--danger);
      font-size: 13px;
    }
    label {
      display: block;
      margin: 0 0 6px;
      font-size: 13px;
      font-weight: 500;
    }
    input[type="email"],
    input[type="password"] {
      width: 100%;
      padding: 10px 12px;
      margin: 0 0 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--input-bg);
      color: var(--text);
      font-size: 14px;
    }
    input:focus {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    button {
      width: 100%;
      margin-top: 6px;
      padding: 11px 14px;
      border: none;
      border-radius: 8px;
      background: var(--accent);
      color: #ffffff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: var(--accent-hover); }
  </style>
</head>
<body>
  <main class="card">
    <h1>Подключение к Health Hub</h1>
    <p class="subtitle">Войдите в свой аккаунт, чтобы разрешить внешнему приложению доступ через MCP.</p>
    <div class="scope-box">
      Клиент: <strong>${escapeHtml(display.title)}</strong>${cimdOriginBlock}<br />
      Запрашиваемые права: <strong>${escapeHtml(params.scope)}</strong>
    </div>
    ${errorBlock}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="response_type" value="${escapeHtml(params.responseType)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      ${stateInput}
      ${resourceInput}
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />

      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required value="${escapeHtml(email)}" />

      <label for="password">Пароль</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />

      <button type="submit">Войти и разрешить доступ к Health Hub</button>
    </form>
  </main>
</body>
</html>`;
}

function renderOAuthErrorPage(title: string, description: string): string {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Health Hub — Ошибка OAuth</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: #f6f7f9;
      color: #111827;
    }
    .card {
      max-width: 440px;
      background: #ffffff;
      border: 1px solid #fecaca;
      border-radius: 12px;
      padding: 24px;
    }
    h1 { margin: 0 0 8px; font-size: 18px; color: #b91c1c; }
    p { margin: 0; font-size: 14px; color: #374151; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
  </main>
</body>
</html>`;
}

async function parseOAuthRequestBody(
  c: { req: { header: (name: string) => string | undefined; json: <T>() => Promise<T>; parseBody: () => Promise<Record<string, string | File | (string | File)[]>> } },
): Promise<Record<string, string | undefined>> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  const out: Record<string, string | undefined> = {};

  if (contentType.includes('application/json')) {
    try {
      const json = await c.req.json<Record<string, unknown>>();
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        for (const [k, v] of Object.entries(json)) {
          if (typeof v === 'string') {
            out[k] = v;
          }
        }
      }
    } catch {
      return out;
    }
    return out;
  }

  try {
    const parsed = await c.req.parseBody();
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        out[k] = v;
      } else if (Array.isArray(v) && typeof v[0] === 'string') {
        out[k] = v[0];
      }
    }
  } catch {
    return out;
  }
  return out;
}

export function createOAuthRoutes(): Hono<AppBindings> {
  const app = new Hono<AppBindings>();

  const protectedResourceMetadata = (c: {
    get: <K extends keyof AppBindings['Variables']>(k: K) => AppBindings['Variables'][K];
    req: { url: string; path: string };
    json: (data: unknown, status?: 200) => Response;
  }) => {
    const baseUrl = resolvePublicBaseUrl(c.get('config'), c.req.url);
    c.get('logger')?.info('oauth.discovery', { path: c.req.path, status: 200 });
    return c.json(
      {
        resource: `${baseUrl}/mcp`,
        authorization_servers: [baseUrl],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp'],
      },
      200,
    );
  };

  app.get('/.well-known/oauth-protected-resource', protectedResourceMetadata);
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResourceMetadata);

  app.get('/.well-known/oauth-authorization-server', (c) => {
    const baseUrl = resolvePublicBaseUrl(c.get('config'), c.req.url);
    c.get('logger')?.info('oauth.discovery', { path: c.req.path, status: 200 });
    return c.json(
      {
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/oauth/authorize`,
        token_endpoint: `${baseUrl}/oauth/token`,
        registration_endpoint: `${baseUrl}/oauth/register`,
        revocation_endpoint: `${baseUrl}/oauth/revoke`,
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
      },
      200,
    );
  });

  app.post('/oauth/register', async (c) => {
    const db = c.get('db');
    const logger = c.get('logger');
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      logger?.warn('oauth.register', {
        status: 400,
        error: 'invalid_client_metadata',
        errorReason: 'Invalid JSON body',
      });
      return c.json(
        { error: 'invalid_client_metadata', error_description: 'Request body must be valid JSON' },
        400,
      );
    }

    const bodyObj =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};

    try {
      const registered = await registerOAuthClient(db, rawBody);
      logger?.info('oauth.register', {
        client_name: registered.client_name,
        redirect_uris: registered.redirect_uris,
        token_endpoint_auth_method: registered.token_endpoint_auth_method,
        client_id: registered.client_id,
        status: 201,
      });
      return c.json(registered, 201);
    } catch (err) {
      if (err instanceof OAuthError) {
        logger?.warn('oauth.register', {
          client_name: typeof bodyObj['client_name'] === 'string' ? bodyObj['client_name'] : undefined,
          redirect_uris: Array.isArray(bodyObj['redirect_uris']) ? bodyObj['redirect_uris'] : undefined,
          token_endpoint_auth_method:
            typeof bodyObj['token_endpoint_auth_method'] === 'string'
              ? bodyObj['token_endpoint_auth_method']
              : 'none',
          status: err.statusCode,
          error: err.oauthError,
          errorReason: err.errorDescription,
        });
        return c.json(
          { error: err.oauthError, error_description: err.errorDescription },
          err.statusCode,
        );
      }
      throw err;
    }
  });

  app.get('/oauth/authorize', async (c) => {
    const config = c.get('config');
    const db = c.get('db');
    const logger = c.get('logger');
    const baseUrl = resolvePublicBaseUrl(config, c.req.url);
    const rawParams = {
      response_type: c.req.query('response_type'),
      client_id: c.req.query('client_id'),
      redirect_uri: c.req.query('redirect_uri'),
      state: c.req.query('state'),
      code_challenge: c.req.query('code_challenge'),
      code_challenge_method: c.req.query('code_challenge_method'),
      scope: c.req.query('scope'),
      resource: c.req.query('resource'),
    };

    try {
      const params = await validateAuthorizeRequest(
        db,
        rawParams,
        config,
        baseUrl,
        { requireResponseType: true },
        logger,
      );

      logger?.info('oauth.authorize.get', {
        clientType: params.client.type,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        scope: params.scope,
        resource: params.resource,
        status: 200,
      });

      c.header('Cache-Control', 'no-store');
      c.header('X-Frame-Options', 'DENY');
      return c.html(renderOAuthAuthorizePage({ params }), 200);
    } catch (err) {
      if (err instanceof OAuthError) {
        logger?.warn('oauth.authorize.get', {
          clientId: rawParams.client_id,
          redirectUri: rawParams.redirect_uri,
          scope: rawParams.scope,
          resource: rawParams.resource,
          status: err.statusCode,
          error: err.oauthError,
          errorReason: err.errorDescription,
        });
        c.header('Cache-Control', 'no-store');
        const accept = c.req.header('accept') ?? '';
        if (accept.includes('text/html')) {
          return c.html(renderOAuthErrorPage(err.oauthError, err.errorDescription), err.statusCode);
        }
        return c.json(
          { error: err.oauthError, error_description: err.errorDescription },
          err.statusCode,
        );
      }
      throw err;
    }
  });

  app.post('/oauth/authorize', async (c) => {
    const config = c.get('config');
    const db = c.get('db');
    const logger = c.get('logger');
    const baseUrl = resolvePublicBaseUrl(config, c.req.url);
    const body = await parseOAuthRequestBody(c);

    let params: ValidatedAuthorizeRequest;
    try {
      params = await validateAuthorizeRequest(
        db,
        body,
        config,
        baseUrl,
        { requireResponseType: false },
        logger,
      );
    } catch (err) {
      if (err instanceof OAuthError) {
        logger?.warn('oauth.authorize.post', {
          clientId: body['client_id'],
          redirectUri: body['redirect_uri'],
          scope: body['scope'],
          resource: body['resource'],
          status: err.statusCode,
          error: err.oauthError,
          errorReason: err.errorDescription,
        });
        c.header('Cache-Control', 'no-store');
        const accept = c.req.header('accept') ?? '';
        if (accept.includes('text/html')) {
          return c.html(renderOAuthErrorPage(err.oauthError, err.errorDescription), err.statusCode);
        }
        return c.json(
          { error: err.oauthError, error_description: err.errorDescription },
          err.statusCode,
        );
      }
      throw err;
    }

    const email = body['email'] ?? '';
    const password = body['password'] ?? '';
    const user = await authenticateUserCredentials(db, email, password);

    if (!user) {
      logger?.warn('oauth.authorize.post', {
        clientType: params.client.type,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        scope: params.scope,
        resource: params.resource,
        status: 401,
        error: 'invalid_credentials',
        errorReason: 'Invalid email or password',
      });
      c.header('Cache-Control', 'no-store');
      c.header('X-Frame-Options', 'DENY');
      return c.html(
        renderOAuthAuthorizePage({
          params,
          email,
          errorMessage: 'Неверный email или пароль',
        }),
        401,
      );
    }

    const code = await createAuthorizationCode(db, {
      userId: user.id,
      clientId: params.clientId,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      codeChallengeMethod: params.codeChallengeMethod,
      scope: params.scope,
      resource: params.resource,
    });

    const redirectUrl = new URL(params.redirectUri);
    redirectUrl.searchParams.set('code', code);
    if (params.state !== undefined) {
      redirectUrl.searchParams.set('state', params.state);
    }

    logger?.info('oauth.authorize.post', {
      clientType: params.client.type,
      clientId: params.clientId,
      redirectUri: params.redirectUri,
      scope: params.scope,
      resource: params.resource,
      status: 302,
    });

    c.header('Cache-Control', 'no-store');
    return c.redirect(redirectUrl.toString(), 302);
  });

  app.post('/oauth/token', async (c) => {
    const config = c.get('config');
    const db = c.get('db');
    const logger = c.get('logger');
    const baseUrl = resolvePublicBaseUrl(config, c.req.url);
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');

    const body = await parseOAuthRequestBody(c);
    const authHeader = c.req.header('Authorization') ?? c.req.header('authorization');
    const hasBasicAuth = Boolean(authHeader && authHeader.startsWith('Basic '));
    const hasClientAssertion = Boolean(body['client_assertion']);
    const hasCode = Boolean(body['code']);
    const hasCodeVerifier = Boolean(body['code_verifier']);
    const grantType = body['grant_type'];
    const redirectUri = body['redirect_uri'];
    const rawResource = body['resource'];

    let clientType: string | undefined;
    let clientAuthMethod: string | undefined;

    try {
      const authenticated = await authenticateOAuthClient(
        db,
        authHeader,
        body,
        config,
        baseUrl,
        logger,
      );
      clientType = authenticated.client.type;
      clientAuthMethod = authenticated.clientAuthMethod;
      const resource = validateResourceParam(rawResource, baseUrl);

      if (grantType === 'authorization_code') {
        const result = await exchangeAuthorizationCode(db, config, {
          clientId: authenticated.client.clientId,
          code: body['code'],
          redirectUri,
          codeVerifier: body['code_verifier'],
          resource,
        });
        logger?.info('oauth.token', {
          grantType,
          clientType,
          clientAuthMethod,
          hasBasicAuth,
          hasClientAssertion,
          hasCode,
          hasCodeVerifier,
          redirectUri,
          resource,
          status: 200,
          responseKeys: Object.keys(result),
          expiresInType: typeof result.expires_in,
        });
        return c.json(result, 200);
      }

      if (grantType === 'refresh_token') {
        const result = await refreshOAuthToken(db, config, {
          refreshToken: body['refresh_token'],
          resource,
          scope: body['scope'],
        });
        logger?.info('oauth.token', {
          grantType,
          clientType,
          clientAuthMethod,
          hasBasicAuth,
          hasClientAssertion,
          hasCode,
          hasCodeVerifier,
          redirectUri,
          resource,
          status: 200,
          responseKeys: Object.keys(result),
          expiresInType: typeof result.expires_in,
        });
        return c.json(result, 200);
      }

      throw new OAuthError(
        400,
        'unsupported_grant_type',
        `Unsupported grant_type: ${grantType ?? '(missing)'}`,
      );
    } catch (err) {
      if (err instanceof OAuthError) {
        logger?.warn('oauth.token', {
          grantType,
          clientType,
          clientAuthMethod,
          hasBasicAuth,
          hasClientAssertion,
          hasCode,
          hasCodeVerifier,
          redirectUri,
          resource: rawResource,
          status: err.statusCode,
          error: err.oauthError,
          errorReason: err.errorDescription,
        });
        return c.json(
          { error: err.oauthError, error_description: err.errorDescription },
          err.statusCode,
        );
      }
      throw err;
    }
  });

  app.post('/oauth/revoke', async (c) => {
    const config = c.get('config');
    const db = c.get('db');
    const logger = c.get('logger');
    const baseUrl = resolvePublicBaseUrl(config, c.req.url);
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');

    const body = await parseOAuthRequestBody(c);
    const hasToken = Boolean(body['token']);

    let clientType: string | undefined;
    let clientAuthMethod: string | undefined;

    try {
      const authHeader = c.req.header('Authorization') ?? c.req.header('authorization');
      const authenticated = await authenticateOAuthClient(
        db,
        authHeader,
        body,
        config,
        baseUrl,
        logger,
      );
      clientType = authenticated.client.type;
      clientAuthMethod = authenticated.clientAuthMethod;
    } catch (err) {
      if (err instanceof OAuthError) {
        logger?.warn('oauth.revoke', {
          clientType,
          clientAuthMethod,
          hasToken,
          status: err.statusCode,
          error: err.oauthError,
          errorReason: err.errorDescription,
        });
        return c.json(
          { error: err.oauthError, error_description: err.errorDescription },
          err.statusCode,
        );
      }
      throw err;
    }

    await revokeOAuthToken(db, body['token']);
    logger?.info('oauth.revoke', {
      clientType,
      clientAuthMethod,
      hasToken,
      status: 200,
    });
    return c.json({ revoked: true }, 200);
  });

  return app;
}
