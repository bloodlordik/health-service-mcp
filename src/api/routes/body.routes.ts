import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  listBodyMeasurements,
  upsertBodyMeasurements,
} from '../../services/body.service.js';
import {
  BodyMeasurementDtoSchema,
  BodyMeasurementInputSchema,
  DateStringSchema,
  UpsertStatsSchema,
} from '../schemas.js';

export function createBodyRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const upsertBodyRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Body Measurements'],
    summary: 'Idempotently upsert body measurements (weight, body fat, height, BMI)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(BodyMeasurementInputSchema).min(1),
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

  app.openapi(upsertBodyRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertBodyMeasurements(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listBodyRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Body Measurements'],
    summary: 'Query body measurements for a period',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
      }),
    },
    responses: {
      200: {
        description: 'Body measurements',
        content: {
          'application/json': { schema: z.object({ measurements: z.array(BodyMeasurementDtoSchema) }) },
        },
      },
    },
  });

  app.openapi(listBodyRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const measurements = await listBodyMeasurements(c.get('db'), userId, query);
    return c.json({ measurements }, 200);
  });

  return app;
}
