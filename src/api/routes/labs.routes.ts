import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  deleteLabBiomarker,
  deleteLabResult,
  getLabCatalog,
  getLabResultById,
  listLabResults,
  mergeLabBiomarkers,
  updateLabBiomarker,
  updateLabResult,
  upsertLabResults,
} from '../../services/labs.service.js';
import {
  DateStringSchema,
  ErrorResponseSchema,
  LabCatalogItemDtoSchema,
  LabResultDtoSchema,
  LabResultInputSchema,
  MergeLabBiomarkersResultSchema,
  MergeLabBiomarkersSchema,
  parseBoolQuery,
  UpdateLabBiomarkerSchema,
  UpdateLabResultSchema,
  UpsertStatsSchema,
} from '../schemas.js';

export function createLabsRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  // -------------------------------------------------------------------------
  // Catalog routes MUST be registered before /{id}
  // -------------------------------------------------------------------------

  const getCatalogRoute = createRoute({
    method: 'get',
    path: '/catalog',
    tags: ['Lab Results'],
    summary: 'List recorded lab biomarkers as a deduplicated catalog with aliases and latest values',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        q: z.string().optional(),
        category: z.string().optional(),
        include_empty: z.string().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Biomarker catalog',
        content: {
          'application/json': {
            schema: z.object({ biomarkers: z.array(LabCatalogItemDtoSchema) }),
          },
        },
      },
    },
  });

  app.openapi(getCatalogRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const biomarkers = await getLabCatalog(c.get('db'), userId, {
      q: query.q,
      category: query.category,
      include_empty: parseBoolQuery(query.include_empty, true),
    });
    return c.json({ biomarkers }, 200);
  });

  const mergeBiomarkersRoute = createRoute({
    method: 'post',
    path: '/catalog/merge',
    tags: ['Lab Results'],
    summary: 'Merge a duplicate biomarker into a target biomarker, consolidating results and aliases',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: MergeLabBiomarkersSchema } },
      },
    },
    responses: {
      200: {
        description: 'Merge completed',
        content: { 'application/json': { schema: MergeLabBiomarkersResultSchema } },
      },
      404: {
        description: 'Source or target biomarker not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      422: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(mergeBiomarkersRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { source_biomarker_id, target_biomarker_id } = c.req.valid('json');
    const result = await mergeLabBiomarkers(
      c.get('db'),
      userId,
      source_biomarker_id,
      target_biomarker_id,
    );
    return c.json(result, 200);
  });

  const updateBiomarkerRoute = createRoute({
    method: 'patch',
    path: '/catalog/{id}',
    tags: ['Lab Results'],
    summary: 'Update a biomarker catalog entry (canonical name, aliases, category, default unit, notes)',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: { 'application/json': { schema: UpdateLabBiomarkerSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated biomarker catalog entry',
        content: { 'application/json': { schema: LabCatalogItemDtoSchema } },
      },
      404: {
        description: 'Biomarker not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Another biomarker with the same normalized name already exists',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      422: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(updateBiomarkerRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const item = await updateLabBiomarker(c.get('db'), userId, id, body);
    return c.json(item, 200);
  });

  const deleteBiomarkerRoute = createRoute({
    method: 'delete',
    path: '/catalog/{id}',
    tags: ['Lab Results'],
    summary: 'Delete a biomarker catalog entry and all its associated results',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Biomarker deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.literal(true), id: z.string() }),
          },
        },
      },
      404: {
        description: 'Biomarker not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(deleteBiomarkerRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await deleteLabBiomarker(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  // -------------------------------------------------------------------------
  // Individual lab result CRUD routes
  // -------------------------------------------------------------------------

  const upsertLabResultsRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Lab Results'],
    summary: 'Idempotently upsert lab test results (auto-linking or creating catalog biomarkers)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              records: z.array(LabResultInputSchema).min(1),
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
      404: {
        description: 'Referenced biomarker_id not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      422: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(upsertLabResultsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { records } = c.req.valid('json');
    const stats = await upsertLabResults(c.get('db'), userId, records);
    return c.json(stats, 200);
  });

  const listLabResultsRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Lab Results'],
    summary: 'Query lab test results with optional date, biomarker, name, category, and lab filters',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        biomarker_id: z.string().optional(),
        name: z.string().optional(),
        category: z.string().optional(),
        laboratory: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Lab test results',
        content: {
          'application/json': {
            schema: z.object({ records: z.array(LabResultDtoSchema) }),
          },
        },
      },
    },
  });

  app.openapi(listLabResultsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const records = await listLabResults(c.get('db'), userId, query);
    return c.json({ records }, 200);
  });

  const getLabResultRoute = createRoute({
    method: 'get',
    path: '/{id}',
    tags: ['Lab Results'],
    summary: 'Get a single lab test result by id',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Lab test result details',
        content: { 'application/json': { schema: LabResultDtoSchema } },
      },
      404: {
        description: 'Lab result not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(getLabResultRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const record = await getLabResultById(c.get('db'), userId, id);
    return c.json(record, 200);
  });

  const updateLabResultRoute = createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Lab Results'],
    summary: 'Partially update a lab test result',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: { 'application/json': { schema: UpdateLabResultSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated lab test result',
        content: { 'application/json': { schema: LabResultDtoSchema } },
      },
      404: {
        description: 'Lab result or target biomarker not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      409: {
        description: 'Conflict with another result for the same biomarker, source, and timestamp',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
      422: {
        description: 'Validation error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(updateLabResultRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const record = await updateLabResult(c.get('db'), userId, id, body);
    return c.json(record, 200);
  });

  const deleteLabResultRoute = createRoute({
    method: 'delete',
    path: '/{id}',
    tags: ['Lab Results'],
    summary: 'Delete a lab test result',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Lab result deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.literal(true), id: z.string() }),
          },
        },
      },
      404: {
        description: 'Lab result not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(deleteLabResultRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await deleteLabResult(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  return app;
}
