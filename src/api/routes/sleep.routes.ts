import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import { listSleepSessions, upsertSleepSessions } from '../../services/sleep.service.js';
import {
  DateStringSchema,
  parseBoolQuery,
  SleepSessionDtoSchema,
  SleepSessionInputSchema,
  UpsertStatsSchema,
} from '../schemas.js';

export function createSleepRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const upsertSleepRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Sleep'],
    summary: 'Idempotently upsert sleep sessions (night sleep and naps)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(SleepSessionInputSchema).min(1),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Upsert counts',
        content: { 'application/json': { schema: UpsertStatsSchema } },
      },
    },
  });

  app.openapi(upsertSleepRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertSleepSessions(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listSleepRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Sleep'],
    summary: 'Query sleep sessions for a period',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        include_naps: z.string().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Sleep sessions',
        content: { 'application/json': { schema: z.object({ sessions: z.array(SleepSessionDtoSchema) }) } },
      },
    },
  });

  app.openapi(listSleepRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const sessions = await listSleepSessions(c.get('db'), userId, {
      from: query.from,
      to: query.to,
      include_naps: parseBoolQuery(query.include_naps, true),
    });
    return c.json({ sessions }, 200);
  });

  return app;
}
