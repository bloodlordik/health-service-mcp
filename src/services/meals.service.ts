import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { NotFoundError } from '../core/errors.js';
import {
  normalizeTimezone,
  nowUtcIso,
  roundTo,
  toLocalDate,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { mealItems, meals } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'other';

export interface MealItemInput {
  name: string;
  description?: string | null;
  weight_g: number;
  calories_kcal: number;
  protein_g?: number;
  fat_g?: number;
  carbs_g?: number;
  fiber_g?: number | null;
  sugar_g?: number | null;
  saturated_fat_g?: number | null;
  trans_fat_g?: number | null;
  cholesterol_g?: number | null;
  sodium_g?: number | null;
  potassium_g?: number | null;
  calcium_g?: number | null;
  iron_g?: number | null;
  vitamin_a_g?: number | null;
  vitamin_c_g?: number | null;
  vitamin_d_g?: number | null;
}

export interface CreateMealInput {
  eaten_at?: string;
  meal_date?: string;
  timezone?: string;
  meal_type: MealType;
  title?: string | null;
  notes?: string | null;
  source?: string;
  external_id?: string | null;
  items: MealItemInput[];
}

export interface UpdateMealInput {
  eaten_at?: string;
  meal_date?: string;
  timezone?: string;
  meal_type?: MealType;
  title?: string | null;
  notes?: string | null;
  items?: MealItemInput[];
}

export interface MealItemDto {
  id: string;
  meal_id: string;
  name: string;
  description: string | null;
  weight_g: number;
  calories_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  fiber_g: number | null;
  sugar_g: number | null;
  saturated_fat_g: number | null;
  trans_fat_g: number | null;
  cholesterol_g: number | null;
  sodium_g: number | null;
  potassium_g: number | null;
  calcium_g: number | null;
  iron_g: number | null;
  vitamin_a_g: number | null;
  vitamin_c_g: number | null;
  vitamin_d_g: number | null;
}

export interface MealDto {
  id: string;
  eaten_at: string;
  meal_date: string;
  timezone: string;
  meal_type: MealType;
  title: string | null;
  notes: string | null;
  source: string;
  external_id: string | null;
  total_weight_g: number;
  total_calories_kcal: number;
  total_protein_g: number;
  total_fat_g: number;
  total_carbs_g: number;
  total_fiber_g: number;
  total_sugar_g: number;
  created_at: string;
  updated_at: string;
  items: MealItemDto[];
}

interface MealTotals {
  totalWeightG: number;
  totalCaloriesKcal: number;
  totalProteinG: number;
  totalFatG: number;
  totalCarbsG: number;
  totalFiberG: number;
  totalSugarG: number;
}

function computeTotals(items: MealItemInput[]): MealTotals {
  let weight = 0;
  let calories = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;
  let sugar = 0;

  for (const item of items) {
    weight += item.weight_g;
    calories += item.calories_kcal;
    protein += item.protein_g ?? 0;
    fat += item.fat_g ?? 0;
    carbs += item.carbs_g ?? 0;
    fiber += item.fiber_g ?? 0;
    sugar += item.sugar_g ?? 0;
  }

  return {
    totalWeightG: roundTo(weight, 2),
    totalCaloriesKcal: roundTo(calories, 2),
    totalProteinG: roundTo(protein, 2),
    totalFatG: roundTo(fat, 2),
    totalCarbsG: roundTo(carbs, 2),
    totalFiberG: roundTo(fiber, 2),
    totalSugarG: roundTo(sugar, 2),
  };
}

function toMealItemDto(row: typeof mealItems.$inferSelect): MealItemDto {
  return {
    id: row.id,
    meal_id: row.mealId,
    name: row.name,
    description: row.description,
    weight_g: row.weightG,
    calories_kcal: row.caloriesKcal,
    protein_g: row.proteinG,
    fat_g: row.fatG,
    carbs_g: row.carbsG,
    fiber_g: row.fiberG,
    sugar_g: row.sugarG,
    saturated_fat_g: row.saturatedFatG,
    trans_fat_g: row.transFatG,
    cholesterol_g: row.cholesterolG,
    sodium_g: row.sodiumG,
    potassium_g: row.potassiumG,
    calcium_g: row.calciumG,
    iron_g: row.ironG,
    vitamin_a_g: row.vitaminAG,
    vitamin_c_g: row.vitaminCG,
    vitamin_d_g: row.vitaminDG,
  };
}

function toMealDto(
  row: typeof meals.$inferSelect,
  items: (typeof mealItems.$inferSelect)[],
): MealDto {
  return {
    id: row.id,
    eaten_at: row.eatenAt,
    meal_date: row.mealDate,
    timezone: row.timezone,
    meal_type: row.mealType as MealType,
    title: row.title,
    notes: row.notes,
    source: row.source,
    external_id: row.externalId,
    total_weight_g: row.totalWeightG,
    total_calories_kcal: row.totalCaloriesKcal,
    total_protein_g: row.totalProteinG,
    total_fat_g: row.totalFatG,
    total_carbs_g: row.totalCarbsG,
    total_fiber_g: row.totalFiberG,
    total_sugar_g: row.totalSugarG,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    items: items.map(toMealItemDto),
  };
}

function buildItemRows(
  mealId: string,
  userId: string,
  items: MealItemInput[],
): (typeof mealItems.$inferInsert)[] {
  return items.map((item) => ({
    id: crypto.randomUUID(),
    mealId,
    userId,
    name: item.name.trim(),
    description: item.description ?? null,
    weightG: item.weight_g,
    caloriesKcal: item.calories_kcal,
    proteinG: item.protein_g ?? 0,
    fatG: item.fat_g ?? 0,
    carbsG: item.carbs_g ?? 0,
    fiberG: item.fiber_g ?? 0,
    sugarG: item.sugar_g ?? 0,
    saturatedFatG: item.saturated_fat_g ?? 0,
    transFatG: item.trans_fat_g ?? 0,
    cholesterolG: item.cholesterol_g ?? 0,
    sodiumG: item.sodium_g ?? 0,
    potassiumG: item.potassium_g ?? 0,
    calciumG: item.calcium_g ?? 0,
    ironG: item.iron_g ?? 0,
    vitaminAG: item.vitamin_a_g ?? 0,
    vitaminCG: item.vitamin_c_g ?? 0,
    vitaminDG: item.vitamin_d_g ?? 0,
  }));
}

export async function createMeal(
  db: DbClient,
  userId: string,
  input: CreateMealInput,
): Promise<MealDto> {
  const defaultTz = await getUserTimezone(db, userId);
  const timezone = normalizeTimezone(input.timezone, defaultTz);
  const eatenAt = input.eaten_at ? toUtcIso(input.eaten_at) : nowUtcIso();
  const mealDate = input.meal_date ?? toLocalDate(eatenAt, timezone);
  const source = input.source?.trim() || 'manual';
  const externalId = input.external_id?.trim() || null;
  const now = nowUtcIso();
  const totals = computeTotals(input.items);

  // Idempotent upsert when external_id is supplied
  if (externalId) {
    const [existing] = await db
      .select()
      .from(meals)
      .where(
        and(
          eq(meals.userId, userId),
          eq(meals.source, source),
          eq(meals.externalId, externalId),
        ),
      )
      .limit(1);
    if (existing) {
      return updateMeal(db, userId, existing.id, {
        eaten_at: eatenAt,
        meal_date: mealDate,
        timezone,
        meal_type: input.meal_type,
        title: input.title,
        notes: input.notes,
        items: input.items,
      });
    }
  }

  const mealId = crypto.randomUUID();
  const mealRow: typeof meals.$inferInsert = {
    id: mealId,
    userId,
    eatenAt,
    mealDate,
    timezone,
    mealType: input.meal_type,
    title: input.title ?? null,
    notes: input.notes ?? null,
    source,
    externalId,
    ...totals,
    createdAt: now,
    updatedAt: now,
  };

  const itemRows = buildItemRows(mealId, userId, input.items);

  await db.insert(meals).values(mealRow);
  if (itemRows.length > 0) {
    await db.insert(mealItems).values(itemRows);
  }

  return getMealById(db, userId, mealId);
}

export async function getMealById(
  db: DbClient,
  userId: string,
  mealId: string,
): Promise<MealDto> {
  const [meal] = await db
    .select()
    .from(meals)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .limit(1);
  if (!meal) {
    throw new NotFoundError('Meal not found');
  }
  const items = await db
    .select()
    .from(mealItems)
    .where(and(eq(mealItems.mealId, mealId), eq(mealItems.userId, userId)));
  return toMealDto(meal, items);
}

export async function listMeals(
  db: DbClient,
  userId: string,
  filters: {
    from?: string;
    to?: string;
    meal_type?: MealType;
    limit?: number;
    offset?: number;
  } = {},
): Promise<MealDto[]> {
  const conditions = [eq(meals.userId, userId)];
  if (filters.from) conditions.push(gte(meals.mealDate, filters.from));
  if (filters.to) conditions.push(lte(meals.mealDate, filters.to));
  if (filters.meal_type) conditions.push(eq(meals.mealType, filters.meal_type));

  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
  const offset = Math.max(filters.offset ?? 0, 0);

  const mealRows = await db
    .select()
    .from(meals)
    .where(and(...conditions))
    .orderBy(desc(meals.eatenAt))
    .limit(limit)
    .offset(offset);

  if (mealRows.length === 0) return [];

  const mealIds = mealRows.map((m) => m.id);
  const allItems = await db
    .select()
    .from(mealItems)
    .where(and(eq(mealItems.userId, userId), inArray(mealItems.mealId, mealIds)));

  const itemsByMeal = new Map<string, (typeof mealItems.$inferSelect)[]>();
  for (const item of allItems) {
    const arr = itemsByMeal.get(item.mealId);
    if (arr) {
      arr.push(item);
    } else {
      itemsByMeal.set(item.mealId, [item]);
    }
  }

  return mealRows.map((row) => toMealDto(row, itemsByMeal.get(row.id) ?? []));
}

export async function updateMeal(
  db: DbClient,
  userId: string,
  mealId: string,
  input: UpdateMealInput,
): Promise<MealDto> {
  const [existing] = await db
    .select()
    .from(meals)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Meal not found');
  }

  const timezone = input.timezone
    ? normalizeTimezone(input.timezone, existing.timezone)
    : existing.timezone;
  const eatenAt = input.eaten_at ? toUtcIso(input.eaten_at) : existing.eatenAt;
  const mealDate =
    input.meal_date ??
    (input.eaten_at || input.timezone ? toLocalDate(eatenAt, timezone) : existing.mealDate);

  const updates: Partial<typeof meals.$inferInsert> = {
    eatenAt,
    mealDate,
    timezone,
    mealType: input.meal_type ?? existing.mealType,
    title: input.title !== undefined ? input.title : existing.title,
    notes: input.notes !== undefined ? input.notes : existing.notes,
    updatedAt: nowUtcIso(),
  };

  if (input.items !== undefined) {
    const totals = computeTotals(input.items);
    Object.assign(updates, totals);
    await db
      .delete(mealItems)
      .where(and(eq(mealItems.mealId, mealId), eq(mealItems.userId, userId)));
    const newItemRows = buildItemRows(mealId, userId, input.items);
    if (newItemRows.length > 0) {
      await db.insert(mealItems).values(newItemRows);
    }
  }

  await db
    .update(meals)
    .set(updates)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)));

  return getMealById(db, userId, mealId);
}

export async function deleteMeal(
  db: DbClient,
  userId: string,
  mealId: string,
): Promise<{ deleted: true; id: string }> {
  const [existing] = await db
    .select({ id: meals.id })
    .from(meals)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Meal not found');
  }
  await db
    .delete(mealItems)
    .where(and(eq(mealItems.mealId, mealId), eq(mealItems.userId, userId)));
  await db
    .delete(meals)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)));
  return { deleted: true, id: mealId };
}

export async function upsertMealWithStats(
  db: DbClient,
  userId: string,
  input: CreateMealInput,
): Promise<'inserted' | 'updated'> {
  const source = input.source?.trim() || 'manual';
  const externalId = input.external_id?.trim() || null;
  if (externalId) {
    const [existing] = await db
      .select({ id: meals.id })
      .from(meals)
      .where(
        and(
          eq(meals.userId, userId),
          eq(meals.source, source),
          eq(meals.externalId, externalId),
        ),
      )
      .limit(1);
    if (existing) {
      await createMeal(db, userId, input);
      return 'updated';
    }
  }
  await createMeal(db, userId, input);
  return 'inserted';
}
