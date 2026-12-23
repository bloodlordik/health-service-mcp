import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { authMiddleware, getAuthUserId, requireRestMethodScope } from '../../auth/middleware.js';
import type { AppBindings } from '../../core/types.js';
import {
  createMeal,
  deleteMeal,
  getMealById,
  listMeals,
  updateMeal,
} from '../../services/meals.service.js';
import {
  CreateMealSchema,
  DateStringSchema,
  ErrorResponseSchema,
  MealDtoSchema,
  MealTypeSchema,
  UpdateMealSchema,
} from '../schemas.js';

export function createMealsRoutes(): OpenAPIHono<AppBindings> {
  const app = new OpenAPIHono<AppBindings>();
  app.use('*', authMiddleware, requireRestMethodScope);

  const createMealRoute = createRoute({
    method: 'post',
    path: '/',
    tags: ['Meals'],
    summary: 'Create a meal with detailed food items and auto-computed totals',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: CreateMealSchema } },
      },
    },
    responses: {
      201: {
        description: 'Meal created',
        content: { 'application/json': { schema: MealDtoSchema } },
      },
    },
  });

  app.openapi(createMealRoute, async (c) => {
    const userId = getAuthUserId(c);
    const body = c.req.valid('json');
    const meal = await createMeal(c.get('db'), userId, body);
    return c.json(meal, 201);
  });

  const listMealsRoute = createRoute({
    method: 'get',
    path: '/',
    tags: ['Meals'],
    summary: 'List meals for a date range with nested items',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        from: DateStringSchema.optional(),
        to: DateStringSchema.optional(),
        meal_type: MealTypeSchema.optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Meals list',
        content: { 'application/json': { schema: z.object({ meals: z.array(MealDtoSchema) }) } },
      },
    },
  });

  app.openapi(listMealsRoute, async (c) => {
    const userId = getAuthUserId(c);
    const query = c.req.valid('query');
    const meals = await listMeals(c.get('db'), userId, query);
    return c.json({ meals }, 200);
  });

  const getMealRoute = createRoute({
    method: 'get',
    path: '/{id}',
    tags: ['Meals'],
    summary: 'Get meal details by id',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Meal details',
        content: { 'application/json': { schema: MealDtoSchema } },
      },
      404: {
        description: 'Meal not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(getMealRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const meal = await getMealById(c.get('db'), userId, id);
    return c.json(meal, 200);
  });

  const updateMealRoute = createRoute({
    method: 'patch',
    path: '/{id}',
    tags: ['Meals'],
    summary: 'Update meal metadata or replace items with total recalculation',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: {
        content: { 'application/json': { schema: UpdateMealSchema } },
      },
    },
    responses: {
      200: {
        description: 'Updated meal',
        content: { 'application/json': { schema: MealDtoSchema } },
      },
      404: {
        description: 'Meal not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(updateMealRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const meal = await updateMeal(c.get('db'), userId, id, body);
    return c.json(meal, 200);
  });

  const deleteMealRoute = createRoute({
    method: 'delete',
    path: '/{id}',
    tags: ['Meals'],
    summary: 'Delete a meal and its items',
    security: [{ BearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        description: 'Meal deleted',
        content: {
          'application/json': {
            schema: z.object({ deleted: z.literal(true), id: z.string() }),
          },
        },
      },
      404: {
        description: 'Meal not found',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    },
  });

  app.openapi(deleteMealRoute, async (c) => {
    const userId = getAuthUserId(c);
    const { id } = c.req.valid('param');
    const result = await deleteMeal(c.get('db'), userId, id);
    return c.json(result, 200);
  });

  return app;
}
