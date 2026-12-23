import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  authMiddleware,
  getAuthUserId,
  requireJwtSession,
} from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  createApiToken,
  deleteApiToken,
  getApiTokenById,
  getUserProfile,
  listApiTokens,
  loginUser,
  logoutSession,
  refreshSession,
  registerUser,
  revokeApiToken,
  rotateApiToken,
  updateApiToken,
} from '../../services/auth.service.js';
import {
  AuthScopeSchema,
  ErrorResponseSchema,
  IsoTimestampSchema,
} from '../schemas.js';

const UserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  display_name: z.string().nullable(),
  default_timezone: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

const TokenPairResponseSchema = z.object({
  user: UserSchema,
  access_token: z.string(),
  refresh_token: z.string(),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int(),
});

const ApiTokenStatusSchema = z.enum(['active', 'revoked', 'expired']);
const ApiTokenFilterStatusSchema = z.enum(['all', 'active', 'revoked', 'expired']);

const ApiTokenInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  token_prefix: z.string().nullable(),
  scopes: z.array(AuthScopeSchema),
  status: ApiTokenStatusSchema,
  last_used_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string().nullable(),
});

export function createAuthRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();

  const registerRoute = createRoute({
    method: 'post',
    path: '/register',
    tags: ['Auth'],
    summary: 'Register a new user account',
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              email: z.string().email(),
              password: z.string().min(8).max(200),
              display_name: z.string().max(120).optional(),
              default_timezone: z.string().max(64).optional(),
              invite_code: z.string().max(120).optional(),
              device_name: z.string().max(120).optional(),
            }),
          },
        },
      },
    },
    responses: {
      201: {
        description: 'User registered',
        content: { 'application/json': { schema: TokenPairResponseSchema } },
      },
      403: {
        description: 'Registration disabled or invalid invite code',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Email already exists',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(registerRoute, async (c) => {
    const body = c.req.valid('json');
    const result = await registerUser(c.get('db'), c.get('config'), body);
    return c.json(result, 201);
  });

  const loginRoute = createRoute({
    method: 'post',
    path: '/login',
    tags: ['Auth'],
    summary: 'Sign in with email and password',
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              email: z.string().email(),
              password: z.string().min(1).max(200),
              device_name: z.string().max(120).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Authenticated',
        content: { 'application/json': { schema: TokenPairResponseSchema } },
      },
      401: {
        description: 'Invalid credentials',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(loginRoute, async (c) => {
    const body = c.req.valid('json');
    const result = await loginUser(c.get('db'), c.get('config'), body);
    return c.json(result, 200);
  });

  const refreshRoute = createRoute({
    method: 'post',
    path: '/refresh',
    tags: ['Auth'],
    summary: 'Exchange a valid refresh token for a rotated token pair',
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              refresh_token: z.string().min(1),
              device_name: z.string().max(120).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Token pair rotated',
        content: { 'application/json': { schema: TokenPairResponseSchema } },
      },
      401: {
        description: 'Invalid or revoked refresh token',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(refreshRoute, async (c) => {
    const body = c.req.valid('json');
    const result = await refreshSession(c.get('db'), c.get('config'), body);
    return c.json(result, 200);
  });

  // Protected session routes
  app.use('/me', authMiddleware);
  app.use('/logout', authMiddleware);
  // Token management requires a real user login session (JWT), never an API token
  app.use('/tokens', authMiddleware, requireJwtSession);
  app.use('/tokens/*', authMiddleware, requireJwtSession);

  const meRoute = createRoute({
    method: 'get',
    path: '/me',
    tags: ['Auth'],
    summary: 'Get current authenticated user profile',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Current user profile',
        content: { 'application/json': { schema: z.object({ user: UserSchema }) } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(meRoute, async (c) => {
    const userId = getAuthUserId(c);
    const user = await getUserProfile(c.get('db'), userId);
    return c.json({ user }, 200);
  });

  const logoutRoute = createRoute({
    method: 'post',
    path: '/logout',
    tags: ['Auth'],
    summary: 'Revoke the provided refresh token',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              refresh_token: z.string().optional(),
            }),
          },
        },
        required: false,
      },
    },
    responses: {
      200: {
        description: 'Logout result',
        content: { 'application/json': { schema: z.object({ revoked: z.boolean() }) } },
      },
    },
  });

  app.openapi(logoutRoute, async (c) => {
    const userId = getAuthUserId(c);
    let refreshToken: string | undefined;
    try {
      const body = await c.req.json<{ refresh_token?: string }>();
      refreshToken = body.refresh_token;
    } catch {
      refreshToken = undefined;
    }
    const result = await logoutSession(c.get('db'), userId, refreshToken);
    return c.json(result, 200);
  });

  const createTokenRoute = createRoute({
    method: 'post',
    path: '/tokens',
    tags: ['Auth'],
    summary: 'Create a long-lived personal API/MCP token (hh_live_...)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              name: z.string().trim().min(1).max(120),
              scopes: z.array(AuthScopeSchema).min(1).optional(),
              expires_in_days: z.number().int().positive().max(3650).nullable().optional(),
              expires_at: IsoTimestampSchema.nullable().optional(),
            }),
          },
        },
      },
    },
    responses: {
      201: {
        description: 'API token created (raw token is returned only once)',
        content: {
          'application/json': {
            schema: z.object({
              token: z.string(),
              token_info: ApiTokenInfoSchema,
            }),
          },
        },
      },
      400: {
        description: 'Invalid token parameters',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      403: {
        description: 'JWT session required (API tokens cannot manage tokens)',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(createTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const body = c.req.valid('json');
    const result = await createApiToken(c.get('db'), userId, body);
    return c.json(result, 201);
  });

  const listTokensRoute = createRoute({
    method: 'get',
    path: '/tokens',
    tags: ['Auth'],
    summary: 'List personal API/MCP tokens with optional status filter',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        status: ApiTokenFilterStatusSchema.optional(),
      }),
    },
    responses: {
      200: {
        description: 'List of API tokens',
        content: {
          'application/json': { schema: z.object({ tokens: z.array(ApiTokenInfoSchema) }) },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      403: {
        description: 'JWT session required',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(listTokensRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { status } = c.req.valid('query');
    const tokens = await listApiTokens(c.get('db'), userId, { status });
    return c.json({ tokens }, 200);
  });

  const getTokenRoute = createRoute({
    method: 'get',
    path: '/tokens/{id}',
    tags: ['Auth'],
    summary: 'Get metadata for a single personal API/MCP token',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Token metadata',
        content: {
          'application/json': {
            schema: z.object({ token_info: ApiTokenInfoSchema }),
          },
        },
      },
      404: {
        description: 'Token not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(getTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const tokenInfo = await getApiTokenById(c.get('db'), userId, id);
    return c.json({ token_info: tokenInfo }, 200);
  });

  const updateTokenRoute = createRoute({
    method: 'patch',
    path: '/tokens/{id}',
    tags: ['Auth'],
    summary: 'Update token name and/or scopes',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: {
          'application/json': {
            schema: z.object({
              name: z.string().trim().min(1).max(120).optional(),
              scopes: z.array(AuthScopeSchema).min(1).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Token updated',
        content: {
          'application/json': {
            schema: z.object({ token_info: ApiTokenInfoSchema }),
          },
        },
      },
      400: {
        description: 'Invalid update payload',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      404: {
        description: 'Token not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Cannot update a revoked token',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(updateTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const tokenInfo = await updateApiToken(c.get('db'), userId, id, body);
    return c.json({ token_info: tokenInfo }, 200);
  });

  const revokeTokenRoute = createRoute({
    method: 'post',
    path: '/tokens/{id}/revoke',
    tags: ['Auth'],
    summary: 'Revoke a personal API/MCP token (soft revoke, keeps record in history)',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Token revoked',
        content: {
          'application/json': {
            schema: z.object({
              id: z.string(),
              revoked_at: z.string(),
              status: z.literal('revoked'),
              token_info: ApiTokenInfoSchema,
            }),
          },
        },
      },
      404: {
        description: 'Token not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(revokeTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await revokeApiToken(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  const rotateTokenRoute = createRoute({
    method: 'post',
    path: '/tokens/{id}/rotate',
    tags: ['Auth'],
    summary: 'Rotate a token: issue a replacement token and revoke the old one',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: {
          'application/json': {
            schema: z.object({
              expires_in_days: z.number().int().positive().max(3650).nullable().optional(),
              expires_at: IsoTimestampSchema.nullable().optional(),
            }),
          },
        },
        required: false,
      },
    },
    responses: {
      201: {
        description: 'Token rotated (new raw token is returned only once)',
        content: {
          'application/json': {
            schema: z.object({
              token: z.string(),
              token_info: ApiTokenInfoSchema,
              revoked_token_id: z.string(),
            }),
          },
        },
      },
      400: {
        description: 'Invalid expiry options',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      404: {
        description: 'Token not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Cannot rotate a revoked token',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(rotateTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    let body: { expires_in_days?: number | null; expires_at?: string | null } | undefined;
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      const parsed = z
        .object({
          expires_in_days: z.number().int().positive().max(3650).nullable().optional(),
          expires_at: IsoTimestampSchema.nullable().optional(),
        })
        .safeParse(JSON.parse(rawText));
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Request validation failed',
              details: parsed.error.issues,
            },
          },
          400,
        );
      }
      body = parsed.data;
    }
    const result = await rotateApiToken(c.get('db'), userId, id, body);
    return c.json(result, 201);
  });

  const deleteTokenRoute = createRoute({
    method: 'delete',
    path: '/tokens/{id}',
    tags: ['Auth'],
    summary: 'Permanently delete a personal API/MCP token',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Token permanently deleted',
        content: {
          'application/json': {
            schema: z.object({ id: z.string(), deleted: z.literal(true) }),
          },
        },
      },
      404: {
        description: 'Token not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(deleteTokenRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await deleteApiToken(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  return app;
}
