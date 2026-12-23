import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import { BadRequestError } from '../../core/errors.js';
import type { AppBindings } from '../../core/types.js';
import {
  importCsvByType,
  runBatchSync,
  type CsvImportType,
} from '../../services/sync.service.js';
import {
  BatchSyncInputSchema,
  BatchSyncResultSchema,
  CsvImportTypeSchema,
  ErrorResponseSchema,
} from '../schemas.js';

export function createSyncRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const batchRoute = createRoute({
    method: 'post',
    path: '/sync/batch',
    tags: ['Sync'],
    summary: 'Idempotent batch sync across activity, workouts, sleep, body, blood pressure, lab results, nutrition, and meals',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: BatchSyncInputSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Batch sync summary',
        content: { 'application/json': { schema: BatchSyncResultSchema } },
      },
    },
  });

  app.openapi(batchRoute, async (c) => {
    const userId = getAuthUserId(c);
    const body = c.req.valid('json');
    const result = await runBatchSync(c.get('db'), userId, body);
    return c.json(result, 200);
  });

  const importCsvRoute = createRoute({
    method: 'post',
    path: '/import/csv',
    tags: ['Sync'],
    summary: 'Import Android Health Connect CSV (text/csv or multipart/form-data)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        type: CsvImportTypeSchema.optional(),
      }),
    },
    responses: {
      200: {
        description: 'CSV import summary',
        content: { 'application/json': { schema: BatchSyncResultSchema } },
      },
      400: {
        description: 'Invalid CSV type or empty payload',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(importCsvRoute, async (c) => {
    const userId = getAuthUserId(c);
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let importType: string | undefined = c.req.valid('query').type;
    let csvText = '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const formType = formData.get('type');
      if (!importType && typeof formType === 'string') {
        importType = formType;
      }
      const file = formData.get('file');
      if (file instanceof File) {
        csvText = await file.text();
      } else if (typeof file === 'string') {
        csvText = file;
      } else {
        throw new BadRequestError('Multipart upload must include a "file" field');
      }
    } else {
      csvText = await c.req.text();
    }

    const parsedType = CsvImportTypeSchema.safeParse(importType);
    if (!parsedType.success) {
      throw new BadRequestError(
        'Missing or invalid CSV import type. Expected one of: nutrition, activity, sleep, body_measurements, blood_pressure, lab_results',
      );
    }

    const result = await importCsvByType(
      c.get('db'),
      userId,
      parsedType.data as CsvImportType,
      csvText,
    );
    return c.json(result, 200);
  });

  return app;
}
