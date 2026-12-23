import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  deleteBloodPressureRecord,
  getBloodPressureRecordById,
  listBloodPressureRecords,
  updateBloodPressureRecord,
  upsertBloodPressureRecords,
} from '../../services/blood-pressure.service.js';
import {
  BloodPressureDtoSchema,
  BloodPressureInputSchema,
  DateStringSchema,
  ErrorResponseSchema,
  UpdateBloodPressureSchema,
  UpsertStatsSchema,
} from '../schemas.js';

export function createBloodPressureRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const upsertBloodPressureRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Blood Pressure'],
    summary: 'Idempotently upsert blood pressure records (systolic, diastolic, pulse)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(BloodPressureInputSchema).min(1),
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

  app.openapi(upsertBloodPressureRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertBloodPressureRecords(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listBloodPressureRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Blood Pressure'],
    summary: 'Query blood pressure records for a period',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Blood pressure records',
        content: {
          'application/json': {
            schema: z.object({ records: z.array(BloodPressureDtoSchema) }),
          },
        },
      },
    },
  });

  app.openapi(listBloodPressureRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const records = await listBloodPressureRecords(c.get('db'), userId, query);
    return c.json({ records }, 200);
  });

  const getBloodPressureRoute = createRoute({
    method: 'get',
    path: '/{id}',
    tags: ['Blood Pressure'],
    summary: 'Get a single blood pressure record by id',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Blood pressure record details',
        content: { 'application/json': { schema: BloodPressureDtoSchema } },
      },
      404: {
        description: 'Blood pressure record not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(getBloodPressureRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const record = await getBloodPressureRecordById(c.get('db'), userId, id);
    return c.json(record, 200);
  });

  const updateBloodPressureRoute = createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Blood Pressure'],
    summary: 'Partially update a blood pressure record',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: { 'application/json': { schema: UpdateBloodPressureSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated blood pressure record',
        content: { 'application/json': { schema: BloodPressureDtoSchema } },
      },
      404: {
        description: 'Blood pressure record not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Timestamp conflict with another record from the same source',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      422: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(updateBloodPressureRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const record = await updateBloodPressureRecord(c.get('db'), userId, id, body);
    return c.json(record, 200);
  });

  const deleteBloodPressureRoute = createRoute({
    method: 'delete',
    path: '/{id}',
    tags: ['Blood Pressure'],
    summary: 'Delete a blood pressure record',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Blood pressure record deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.literal(true), id: z.string() }),
          },
        },
      },
      404: {
        description: 'Blood pressure record not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(deleteBloodPressureRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await deleteBloodPressureRecord(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  return app;
}
