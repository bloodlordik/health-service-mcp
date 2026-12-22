import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { normalizeTimezone, nowUtcIso } from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { dailyNutritionSync } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';

export interface DailyNutritionInput {
  date: string;
  source?: string;
  timezone?: string;
  calories_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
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

export interface DailyNutritionDto {
  id: string;
  date: string;
  source: string;
  timezone: string;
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
  updated_at: string;
}

function toDto(row: typeof dailyNutritionSync.$inferSelect): DailyNutritionDto {
  return {
    id: row.id,
    date: row.date,
    source: row.source,
    timezone: row.timezone,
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
    updated_at: row.updatedAt,
  };
}

export interface UpsertStats {
  inserted: number;
  updated: number;
  skipped: number;
}

export async function upsertDailyNutrition(
  db: DbClient,
  userId: string,
  records: DailyNutritionInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const source = rec.source?.trim() || 'health_connect';
    const timezone = normalizeTimezone(rec.timezone, defaultTz);
    const now = nowUtcIso();

    const [existing] = await db
      .select({ id: dailyNutritionSync.id })
      .from(dailyNutritionSync)
      .where(
        and(
          eq(dailyNutritionSync.userId, userId),
          eq(dailyNutritionSync.date, rec.date),
          eq(dailyNutritionSync.source, source),
        ),
      )
      .limit(1);

    const payload = {
      timezone,
      caloriesKcal: rec.calories_kcal,
      proteinG: rec.protein_g,
      fatG: rec.fat_g,
      carbsG: rec.carbs_g,
      fiberG: rec.fiber_g ?? 0,
      sugarG: rec.sugar_g ?? 0,
      saturatedFatG: rec.saturated_fat_g ?? 0,
      transFatG: rec.trans_fat_g ?? 0,
      cholesterolG: rec.cholesterol_g ?? 0,
      sodiumG: rec.sodium_g ?? 0,
      potassiumG: rec.potassium_g ?? 0,
      calciumG: rec.calcium_g ?? 0,
      ironG: rec.iron_g ?? 0,
      vitaminAG: rec.vitamin_a_g ?? 0,
      vitaminCG: rec.vitamin_c_g ?? 0,
      vitaminDG: rec.vitamin_d_g ?? 0,
      updatedAt: now,
    };

    if (existing) {
      await db
        .update(dailyNutritionSync)
        .set(payload)
        .where(eq(dailyNutritionSync.id, existing.id));
      stats.updated += 1;
    } else {
      await db.insert(dailyNutritionSync).values({
        id: crypto.randomUUID(),
        userId,
        date: rec.date,
        source,
        ...payload,
      });
      stats.inserted += 1;
    }
  }

  return stats;
}

export async function listDailyNutrition(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string } = {},
): Promise<DailyNutritionDto[]> {
  const conditions = [eq(dailyNutritionSync.userId, userId)];
  if (filters.from) conditions.push(gte(dailyNutritionSync.date, filters.from));
  if (filters.to) conditions.push(lte(dailyNutritionSync.date, filters.to));

  const rows = await db
    .select()
    .from(dailyNutritionSync)
    .where(and(...conditions))
    .orderBy(asc(dailyNutritionSync.date));

  return rows.map(toDto);
}
