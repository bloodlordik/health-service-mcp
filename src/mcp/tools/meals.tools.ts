import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import {
  createMeal,
  deleteMeal,
  listMeals,
  updateMeal,
} from '../../services/meals.service.js';
import { mcpErrorResponse, mcpJsonResponse } from '../format.js';

const mealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'other']);

const mealItemSchema = z.object({
  name: z.string().min(1).describe('Name of the dish or food product'),
  description: z.string().optional().describe('Ingredients, preparation method, or brand'),
  weight_g: z.number().nonnegative().describe('Portion weight in grams'),
  calories_kcal: z.number().nonnegative().describe('Calories in kcal'),
  protein_g: z.number().nonnegative().default(0).describe('Protein in grams'),
  fat_g: z.number().nonnegative().default(0).describe('Fat in grams'),
  carbs_g: z.number().nonnegative().default(0).describe('Carbohydrates in grams'),
  fiber_g: z.number().nonnegative().optional().describe('Dietary fiber in grams'),
  sugar_g: z.number().nonnegative().optional().describe('Sugar in grams'),
  saturated_fat_g: z.number().nonnegative().optional().describe('Saturated fat in grams'),
  trans_fat_g: z.number().nonnegative().optional().describe('Trans fat in grams'),
  cholesterol_g: z.number().nonnegative().optional().describe('Cholesterol in grams'),
  sodium_g: z.number().nonnegative().optional().describe('Sodium in grams'),
  potassium_g: z.number().nonnegative().optional().describe('Potassium in grams'),
  calcium_g: z.number().nonnegative().optional().describe('Calcium in grams'),
  iron_g: z.number().nonnegative().optional().describe('Iron in grams'),
  vitamin_a_g: z.number().nonnegative().optional().describe('Vitamin A in grams'),
  vitamin_c_g: z.number().nonnegative().optional().describe('Vitamin C in grams'),
  vitamin_d_g: z.number().nonnegative().optional().describe('Vitamin D in grams'),
});

export function registerMealTools(
  server: McpServer,
  db: DbClient,
  userId: string,
  canWrite = true,
): void {
  if (canWrite) {
    server.tool(
      'log_meal',
    'Record a meal with individual dishes/foods, weights, calories, macros, and optional micronutrients.',
    {
      eaten_at: z.string().optional().describe('ISO 8601 timestamp (defaults to now)'),
      meal_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Local date YYYY-MM-DD'),
      meal_type: mealTypeSchema.describe('Meal category'),
      title: z.string().optional().describe('Short summary title for the meal'),
      notes: z.string().optional().describe('Optional notes'),
      timezone: z.string().optional().describe('IANA timezone (defaults to user timezone)'),
      items: z.array(mealItemSchema).min(1).describe('List of food items in this meal'),
    },
    { readOnlyHint: false, destructiveHint: false },
    async (args) => {
      try {
        const meal = await createMeal(db, userId, {
          ...args,
          source: 'mcp_ai',
        });
        return mcpJsonResponse(meal);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'update_meal',
    'Update an existing meal metadata or replace its food items (totals are recalculated automatically).',
    {
      meal_id: z.string().min(1).describe('ID of the meal to update'),
      eaten_at: z.string().optional(),
      meal_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      timezone: z.string().optional(),
      meal_type: mealTypeSchema.optional(),
      title: z.string().nullable().optional(),
      notes: z.string().nullable().optional(),
      items: z.array(mealItemSchema).min(1).optional(),
    },
    { readOnlyHint: false, destructiveHint: false },
    async ({ meal_id, ...rest }) => {
      try {
        const updated = await updateMeal(db, userId, meal_id, rest);
        return mcpJsonResponse(updated);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'delete_meal',
    'Delete a meal and all its food items by meal ID.',
    {
      meal_id: z.string().min(1).describe('ID of the meal to delete'),
    },
    { readOnlyHint: false, destructiveHint: true },
    async ({ meal_id }) => {
      try {
        const result = await deleteMeal(db, userId, meal_id);
        return mcpJsonResponse(result);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
  }

  server.tool(
    'get_meals',
    'Retrieve detailed meals and food items for a date range.',
    {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Start date YYYY-MM-DD'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('End date YYYY-MM-DD'),
      meal_type: mealTypeSchema.optional().describe('Optional filter by meal type'),
    },
    { readOnlyHint: true, destructiveHint: false },
    async (args) => {
      try {
        const rows = await listMeals(db, userId, {
          from: args.from,
          to: args.to,
          meal_type: args.meal_type,
        });
        return mcpJsonResponse({
          from: args.from,
          to: args.to,
          days_with_data: new Set(rows.map((r) => r.meal_date)).size,
          count: rows.length,
          meals: rows,
        });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
}
