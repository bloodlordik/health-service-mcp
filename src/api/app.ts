import { OpenAPIHono } from '@hono/zod-openapi';
import { apiReference } from '@scalar/hono-api-reference';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { authMiddleware, requireScope } from '../auth/middleware.js';
import { resolvePublicBaseUrl } from '../auth/oauth.service.js';
import { AppError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import type { AppBindings } from '../core/types.js';
import { checkDbHealth } from '../db/client.js';
import { mcpHandler } from '../mcp/handler.js';
import { requestLoggerMiddleware } from './middleware/request-logger.js';
import { createActivityRoutes } from './routes/activity.routes.js';
import { createAnalyticsRoutes } from './routes/analytics.routes.js';
import { createAuthRoutes } from './routes/auth.routes.js';
import { createBloodPressureRoutes } from './routes/blood-pressure.routes.js';
import { createBodyRoutes } from './routes/body.routes.js';
import { createLabsRoutes } from './routes/labs.routes.js';
import { createMealsRoutes } from './routes/meals.routes.js';
import { createOAuthRoutes } from './routes/oauth.routes.js';
import { createSleepRoutes } from './routes/sleep.routes.js';
import { createSyncRoutes } from './routes/sync.routes.js';
import { renderTokensUiHtml } from './ui/tokens-page.js';

export function createApp(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Request validation failed',
              details: result.error.issues,
            },
          },
          422,
        );
      }
    },
  });

  // Structured JSON request logger & X-Request-Id propagation
  app.use('*', requestLoggerMiddleware);

  // Dynamic CORS based on injected AppConfig
  app.use('*', async (c, next) => {
    const origins = c.get('config').corsOrigins;
    const handler = cors({
      origin: origins.includes('*') ? '*' : origins,
      allowHeaders: ['Content-Type', 'Authorization', 'mcp-session-id', 'Last-Event-ID'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      exposeHeaders: ['mcp-session-id', 'WWW-Authenticate', 'X-Request-Id'],
    });
    return handler(c, next);
  });

  // Global error handler
  app.onError((err, c) => {
    if (err instanceof AppError) {
      const headers: Record<string, string> = {};
      if (err.statusCode === 401 && c.req.path === '/mcp') {
        const baseUrl = resolvePublicBaseUrl(c.get('config'), c.req.url);
        headers['WWW-Authenticate'] =
          `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`;
      }
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
          },
        },
        err.statusCode as 400 | 401 | 403 | 404 | 409 | 422 | 500,
        headers,
      );
    }

    if (err instanceof HTTPException) {
      return c.json(
        {
          error: {
            code: err.status === 415 ? 'UNSUPPORTED_MEDIA_TYPE' : `HTTP_${err.status}`,
            message: err.message || 'HTTP error',
          },
        },
        err.status as 400 | 401 | 403 | 404 | 409 | 415 | 422 | 500,
      );
    }

    const logger = c.get('logger') ?? createLogger({ level: 'error', requestId: c.get('requestId') });
    logger.error('http.unhandled_error', {
      path: c.req.path,
      method: c.req.method,
      error: err instanceof Error ? err.message : String(err),
    });
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
        },
      },
      500,
    );
  });

  // Embedded Web UI for token management (API & MCP keys)
  app.get('/', (c) => {
    const cfg = c.get('config');
    return c.html(
      renderTokensUiHtml({
        allowRegistration: cfg.allowRegistration,
        inviteRequired: Boolean(cfg.inviteCode),
      }),
    );
  });
  app.get('/tokens', (c) => {
    const cfg = c.get('config');
    return c.html(
      renderTokensUiHtml({
        allowRegistration: cfg.allowRegistration,
        inviteRequired: Boolean(cfg.inviteCode),
      }),
    );
  });

  // Public health check
  app.get('/health', async (c) => {
    const dbOk = await checkDbHealth(c.get('db'));
    const status = dbOk ? 'ok' : 'degraded';
    return c.json(
      {
        status,
        runtime: c.get('runtime'),
        db: dbOk ? 'ok' : 'error',
      },
      dbOk ? 200 : 503,
    );
  });

  // OpenAPI 3.1 Security Scheme
  app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'JWT access token or long-lived API token (hh_live_...)',
  });

  // API v1 Routes
  const v1 = new OpenAPIHono<AppBindings>();
  v1.route('/auth', createAuthRoutes());
  v1.route('/meals', createMealsRoutes());
  v1.route('/', createActivityRoutes());
  v1.route('/sleep', createSleepRoutes());
  v1.route('/body-measurements', createBodyRoutes());
  v1.route('/blood-pressure', createBloodPressureRoutes());
  v1.route('/lab-results', createLabsRoutes());
  v1.route('/', createSyncRoutes());
  v1.route('/analytics', createAnalyticsRoutes());
  app.route('/api/v1', v1);

  // Public OAuth 2.1 Authorization Server & RFC 9728 discovery metadata
  app.route('/', createOAuthRoutes());

  // Embedded MCP Server (Streamable HTTP) protected by Bearer JWT or hh_live_ API token
  app.all('/mcp', authMiddleware, requireScope('mcp'), mcpHandler);

  // OpenAPI 3.1 JSON spec & Scalar interactive docs
  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'Health Hub API & MCP Server',
      version: '1.0.0',
      description:
        'AI-oriented personal health backend for nutrition, activity, sleep, body measurements, blood pressure, and laboratory test results. Includes REST API v1 and Streamable HTTP MCP server at /mcp.',
    },
    servers: [{ url: '/', description: 'Current server' }],
  });

  app.get(
    '/docs',
    apiReference({
      url: '/openapi.json',
      pageTitle: 'Health Hub API Docs',
    }),
  );

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Route not found: ${c.req.method} ${c.req.path}`,
        },
      },
      404,
    ),
  );

  return app;
}
