import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  getDailySeries,
  getHealthSummary,
  getLabAnalytics,
  getNutritionAnalytics,
} from '../../services/analytics.service.js';
import {
  DateStringSchema,
  LabAnalyticsResponseSchema,
  parseBoolQuery,
} from '../schemas.js';

export function createAnalyticsRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const summaryRoute = createRoute({
    method: 'get',
    path: '/summary',
    tags: ['Analytics'],
    summary: 'Aggregated health summary across nutrition, activity, energy balance, sleep, and body composition',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        days: z.coerce.number().int().min(1).max(365).optional(),
        compare_previous_period: z.string().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Health summary analytics',
        content: { 'application/json': { schema: z.any() } },
      },
    },
  });

  app.openapi(summaryRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const summary = await getHealthSummary(c.get('db'), userId, {
      from: query.from,
      to: query.to,
      days: query.days,
      compare_previous_period: parseBoolQuery(query.compare_previous_period, false),
    });
    return c.json(summary, 200);
  });

  const nutritionRoute = createRoute({
    method: 'get',
    path: '/nutrition',
    tags: ['Analytics'],
    summary: 'Detailed nutrition analytics (daily breakdown, meal type split, top dishes, micronutrients)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        days: z.coerce.number().int().min(1).max(365).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Nutrition analytics',
        content: { 'application/json': { schema: z.any() } },
      },
    },
  });

  app.openapi(nutritionRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const result = await getNutritionAnalytics(c.get('db'), userId, {
      from: query.from,
      to: query.to,
      days: query.days,
    });
    return c.json(result, 200);
  });

  const dailySeriesRoute = createRoute({
    method: 'get',
    path: '/daily-series',
    tags: ['Analytics'],
    summary: 'Unified daily time series for charts and correlation analysis',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        days: z.coerce.number().int().min(1).max(365).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Daily time series',
        content: { 'application/json': { schema: z.any() } },
      },
    },
  });

  app.openapi(dailySeriesRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const result = await getDailySeries(c.get('db'), userId, {
      from: query.from,
      to: query.to,
      days: query.days,
    });
    return c.json(result, 200);
  });

  const labsRoute = createRoute({
    method: 'get',
    path: '/labs',
    tags: ['Analytics'],
    summary: 'Lab test results history and trend analytics for selected biomarkers',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        biomarker_ids: z.string().optional(),
        names: z.string().optional(),
        category: z.string().optional(),
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        days: z.coerce.number().int().min(1).max(3650).optional(),
        limit_per_biomarker: z.coerce.number().int().min(1).max(200).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Lab analytics and history per biomarker',
        content: { 'application/json': { schema: LabAnalyticsResponseSchema } },
      },
    },
  });

  app.openapi(labsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const parseList = (raw?: string): string[] | undefined => {
      if (!raw) return undefined;
      const parts = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return parts.length > 0 ? parts : undefined;
    };

    const result = await getLabAnalytics(c.get('db'), userId, {
      biomarker_ids: parseList(query.biomarker_ids),
      names: parseList(query.names),
      category: query.category,
      from: query.from,
      to: query.to,
      days: query.days,
      limit_per_biomarker: query.limit_per_biomarker,
    });
    return c.json(result, 200);
  });

  return app;
}
