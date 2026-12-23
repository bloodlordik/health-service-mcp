import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  listDailyActivity,
  listWorkouts,
  upsertDailyActivity,
  upsertWorkouts,
} from '../../services/activity.service.js';
import {
  DailyActivityDtoSchema,
  DailyActivityInputSchema,
  DateStringSchema,
  parseBoolQuery,
  UpsertStatsSchema,
  WorkoutDtoSchema,
  WorkoutInputSchema,
} from '../schemas.js';

export function createActivityRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const upsertDailyRoute = createRoute({
    method: 'post',
    path: '/activity/daily',
    tags: ['Activity'],
    summary: 'Idempotently upsert daily activity records',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(DailyActivityInputSchema).min(1),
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

  app.openapi(upsertDailyRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertDailyActivity(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listDailyRoute = createRoute({
    method: 'get',
    path: '/activity/daily',
    tags: ['Activity'],
    summary: 'Query daily activity records for a period',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        deduplicate: z.string().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Daily activity records',
        content: { 'application/json': { schema: z.object({ activity: z.array(DailyActivityDtoSchema) }) } },
      },
    },
  });

  app.openapi(listDailyRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const activity = await listDailyActivity(c.get('db'), userId, {
      from: query.from,
      to: query.to,
      deduplicate: parseBoolQuery(query.deduplicate, true),
    });
    return c.json({ activity }, 200);
  });

  const upsertWorkoutsRoute = createRoute({
    method: 'post',
    path: '/workouts',
    tags: ['Activity'],
    summary: 'Idempotently upsert workout sessions',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(WorkoutInputSchema).min(1),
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

  app.openapi(upsertWorkoutsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertWorkouts(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listWorkoutsRoute = createRoute({
    method: 'get',
    path: '/workouts',
    tags: ['Activity'],
    summary: 'Query workout sessions for a period',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        exercise_name: z.string().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Workout sessions',
        content: { 'application/json': { schema: z.object({ workouts: z.array(WorkoutDtoSchema) }) } },
      },
    },
  });

  app.openapi(listWorkoutsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const workouts = await listWorkouts(c.get('db'), userId, query);
    return c.json({ workouts }, 200);
  });

  return app;
}
