import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { normalizeTimezone, nowUtcIso, toLocalDate, toUtcIso } from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { dailyActivity, workouts } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';
import type { UpsertStats } from './nutrition.service.js';

export interface DailyActivityInput {
  date: string;
  source?: string;
  timezone?: string;
  steps?: number;
  distance_m?: number;
  elevation_m?: number | null;
  floors_climbed?: number | null;
  total_calories_kcal?: number | null;
  active_calories_kcal?: number | null;
  speed_min_mps?: number | null;
  speed_max_mps?: number | null;
  speed_avg_mps?: number | null;
  power_min_w?: number | null;
  power_max_w?: number | null;
  power_avg_w?: number | null;
  vo2_max_min?: number | null;
  vo2_max_max?: number | null;
  vo2_max_avg?: number | null;
  wheelchair_pushes?: number | null;
}

export interface DailyActivityDto {
  id: string;
  date: string;
  source: string;
  timezone: string;
  steps: number;
  distance_m: number;
  elevation_m: number | null;
  floors_climbed: number | null;
  total_calories_kcal: number | null;
  active_calories_kcal: number | null;
  speed_min_mps: number | null;
  speed_max_mps: number | null;
  speed_avg_mps: number | null;
  power_min_w: number | null;
  power_max_w: number | null;
  power_avg_w: number | null;
  vo2_max_min: number | null;
  vo2_max_max: number | null;
  vo2_max_avg: number | null;
  wheelchair_pushes: number | null;
  updated_at: string;
}

export interface WorkoutInput {
  activity_date?: string;
  source?: string;
  timezone?: string;
  started_at: string;
  exercise_name: string;
  duration_min: number;
  calories_kcal?: number | null;
  distance_m?: number | null;
  speed_min_mps?: number | null;
  speed_max_mps?: number | null;
  speed_avg_mps?: number | null;
  power_avg_w?: number | null;
  external_id?: string | null;
}

export interface WorkoutDto {
  id: string;
  activity_date: string;
  source: string;
  timezone: string;
  started_at: string;
  exercise_name: string;
  duration_min: number;
  calories_kcal: number | null;
  distance_m: number | null;
  speed_min_mps: number | null;
  speed_max_mps: number | null;
  speed_avg_mps: number | null;
  power_avg_w: number | null;
  external_id: string | null;
  created_at: string;
}

function toActivityDto(row: typeof dailyActivity.$inferSelect): DailyActivityDto {
  return {
    id: row.id,
    date: row.date,
    source: row.source,
    timezone: row.timezone,
    steps: row.steps,
    distance_m: row.distanceM,
    elevation_m: row.elevationM,
    floors_climbed: row.floorsClimbed,
    total_calories_kcal: row.totalCaloriesKcal,
    active_calories_kcal: row.activeCaloriesKcal,
    speed_min_mps: row.speedMinMps,
    speed_max_mps: row.speedMaxMps,
    speed_avg_mps: row.speedAvgMps,
    power_min_w: row.powerMinW,
    power_max_w: row.powerMaxW,
    power_avg_w: row.powerAvgW,
    vo2_max_min: row.vo2MaxMin,
    vo2_max_max: row.vo2MaxMax,
    vo2_max_avg: row.vo2MaxAvg,
    wheelchair_pushes: row.wheelchairPushes,
    updated_at: row.updatedAt,
  };
}

function toWorkoutDto(row: typeof workouts.$inferSelect): WorkoutDto {
  return {
    id: row.id,
    activity_date: row.activityDate,
    source: row.source,
    timezone: row.timezone,
    started_at: row.startedAt,
    exercise_name: row.exerciseName,
    duration_min: row.durationMin,
    calories_kcal: row.caloriesKcal,
    distance_m: row.distanceM,
    speed_min_mps: row.speedMinMps,
    speed_max_mps: row.speedMaxMps,
    speed_avg_mps: row.speedAvgMps,
    power_avg_w: row.powerAvgW,
    external_id: row.externalId,
    created_at: row.createdAt,
  };
}

function sourcePriority(source: string): number {
  if (source === 'com.sec.android.app.shealth') return 1;
  if (source.startsWith('com.android.healthconnect.phone')) return 2;
  if (source === 'manual' || source === 'mcp_ai' || source === 'mobile_app') return 3;
  return 4;
}

/**
 * Deduplicate multiple source records for the same date without summing steps across sources.
 * Prefers com.sec.android.app.shealth, falls back to healthconnect.phone, then others.
 * Backfills null/missing metrics (such as active_calories_kcal) from secondary sources.
 */
export function deduplicateDailyActivity(rows: DailyActivityDto[]): DailyActivityDto[] {
  const byDate = new Map<string, DailyActivityDto[]>();
  for (const row of rows) {
    const bucket = byDate.get(row.date);
    if (bucket) {
      bucket.push(row);
    } else {
      byDate.set(row.date, [row]);
    }
  }

  const result: DailyActivityDto[] = [];
  const sortedDates = Array.from(byDate.keys()).sort();

  for (const date of sortedDates) {
    const candidates = byDate.get(date)!;
    candidates.sort((a, b) => {
      const pDiff = sourcePriority(a.source) - sourcePriority(b.source);
      if (pDiff !== 0) return pDiff;
      return b.steps - a.steps;
    });

    const primary: DailyActivityDto = { ...candidates[0]! };

    for (let i = 1; i < candidates.length; i++) {
      const alt = candidates[i]!;
      if (primary.steps === 0 && alt.steps > 0) primary.steps = alt.steps;
      if (primary.distance_m === 0 && alt.distance_m > 0) primary.distance_m = alt.distance_m;
      if (primary.elevation_m == null && alt.elevation_m != null) primary.elevation_m = alt.elevation_m;
      if (primary.floors_climbed == null && alt.floors_climbed != null) primary.floors_climbed = alt.floors_climbed;
      if (primary.total_calories_kcal == null && alt.total_calories_kcal != null) primary.total_calories_kcal = alt.total_calories_kcal;
      if (primary.active_calories_kcal == null && alt.active_calories_kcal != null) primary.active_calories_kcal = alt.active_calories_kcal;
      if (primary.speed_min_mps == null && alt.speed_min_mps != null) primary.speed_min_mps = alt.speed_min_mps;
      if (primary.speed_max_mps == null && alt.speed_max_mps != null) primary.speed_max_mps = alt.speed_max_mps;
      if (primary.speed_avg_mps == null && alt.speed_avg_mps != null) primary.speed_avg_mps = alt.speed_avg_mps;
      if (primary.power_min_w == null && alt.power_min_w != null) primary.power_min_w = alt.power_min_w;
      if (primary.power_max_w == null && alt.power_max_w != null) primary.power_max_w = alt.power_max_w;
      if (primary.power_avg_w == null && alt.power_avg_w != null) primary.power_avg_w = alt.power_avg_w;
      if (primary.vo2_max_min == null && alt.vo2_max_min != null) primary.vo2_max_min = alt.vo2_max_min;
      if (primary.vo2_max_max == null && alt.vo2_max_max != null) primary.vo2_max_max = alt.vo2_max_max;
      if (primary.vo2_max_avg == null && alt.vo2_max_avg != null) primary.vo2_max_avg = alt.vo2_max_avg;
      if (primary.wheelchair_pushes == null && alt.wheelchair_pushes != null) primary.wheelchair_pushes = alt.wheelchair_pushes;
    }

    result.push(primary);
  }

  return result;
}

export async function upsertDailyActivity(
  db: DbClient,
  userId: string,
  records: DailyActivityInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const source = rec.source?.trim() || 'manual';
    const timezone = normalizeTimezone(rec.timezone, defaultTz);
    const now = nowUtcIso();

    const [existing] = await db
      .select()
      .from(dailyActivity)
      .where(
        and(
          eq(dailyActivity.userId, userId),
          eq(dailyActivity.date, rec.date),
          eq(dailyActivity.source, source),
        ),
      )
      .limit(1);

    const payload = {
      timezone,
      steps: Math.round(rec.steps ?? existing?.steps ?? 0),
      distanceM: rec.distance_m ?? existing?.distanceM ?? 0,
      elevationM: rec.elevation_m !== undefined ? rec.elevation_m : (existing?.elevationM ?? null),
      floorsClimbed: rec.floors_climbed !== undefined ? rec.floors_climbed : (existing?.floorsClimbed ?? null),
      totalCaloriesKcal: rec.total_calories_kcal !== undefined ? rec.total_calories_kcal : (existing?.totalCaloriesKcal ?? null),
      activeCaloriesKcal: rec.active_calories_kcal !== undefined ? rec.active_calories_kcal : (existing?.activeCaloriesKcal ?? null),
      speedMinMps: rec.speed_min_mps !== undefined ? rec.speed_min_mps : (existing?.speedMinMps ?? null),
      speedMaxMps: rec.speed_max_mps !== undefined ? rec.speed_max_mps : (existing?.speedMaxMps ?? null),
      speedAvgMps: rec.speed_avg_mps !== undefined ? rec.speed_avg_mps : (existing?.speedAvgMps ?? null),
      powerMinW: rec.power_min_w !== undefined ? rec.power_min_w : (existing?.powerMinW ?? null),
      powerMaxW: rec.power_max_w !== undefined ? rec.power_max_w : (existing?.powerMaxW ?? null),
      powerAvgW: rec.power_avg_w !== undefined ? rec.power_avg_w : (existing?.powerAvgW ?? null),
      vo2MaxMin: rec.vo2_max_min !== undefined ? rec.vo2_max_min : (existing?.vo2MaxMin ?? null),
      vo2MaxMax: rec.vo2_max_max !== undefined ? rec.vo2_max_max : (existing?.vo2MaxMax ?? null),
      vo2MaxAvg: rec.vo2_max_avg !== undefined ? rec.vo2_max_avg : (existing?.vo2MaxAvg ?? null),
      wheelchairPushes: rec.wheelchair_pushes !== undefined ? rec.wheelchair_pushes : (existing?.wheelchairPushes ?? null),
      updatedAt: now,
    };

    if (existing) {
      await db
        .update(dailyActivity)
        .set(payload)
        .where(eq(dailyActivity.id, existing.id));
      stats.updated += 1;
    } else {
      await db.insert(dailyActivity).values({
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

export async function listDailyActivity(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string; deduplicate?: boolean } = {},
): Promise<DailyActivityDto[]> {
  const conditions = [eq(dailyActivity.userId, userId)];
  if (filters.from) conditions.push(gte(dailyActivity.date, filters.from));
  if (filters.to) conditions.push(lte(dailyActivity.date, filters.to));

  const rows = await db
    .select()
    .from(dailyActivity)
    .where(and(...conditions))
    .orderBy(asc(dailyActivity.date), asc(dailyActivity.source));

  const dtos = rows.map(toActivityDto);
  if (filters.deduplicate === false) return dtos;
  return deduplicateDailyActivity(dtos);
}

export async function upsertWorkouts(
  db: DbClient,
  userId: string,
  records: WorkoutInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const source = rec.source?.trim() || 'manual';
    const timezone = normalizeTimezone(rec.timezone, defaultTz);
    const startedAt = toUtcIso(rec.started_at);
    const activityDate = rec.activity_date ?? toLocalDate(startedAt, timezone);
    const exerciseName = rec.exercise_name.trim();

    const [existing] = await db
      .select({ id: workouts.id })
      .from(workouts)
      .where(
        and(
          eq(workouts.userId, userId),
          eq(workouts.source, source),
          eq(workouts.startedAt, startedAt),
          eq(workouts.exerciseName, exerciseName),
        ),
      )
      .limit(1);

    const payload = {
      activityDate,
      timezone,
      durationMin: rec.duration_min,
      caloriesKcal: rec.calories_kcal ?? null,
      distanceM: rec.distance_m ?? null,
      speedMinMps: rec.speed_min_mps ?? null,
      speedMaxMps: rec.speed_max_mps ?? null,
      speedAvgMps: rec.speed_avg_mps ?? null,
      powerAvgW: rec.power_avg_w ?? null,
      externalId: rec.external_id ?? null,
    };

    if (existing) {
      await db
        .update(workouts)
        .set(payload)
        .where(eq(workouts.id, existing.id));
      stats.updated += 1;
    } else {
      await db.insert(workouts).values({
        id: crypto.randomUUID(),
        userId,
        source,
        startedAt,
        exerciseName,
        ...payload,
        createdAt: nowUtcIso(),
      });
      stats.inserted += 1;
    }
  }

  return stats;
}

export async function listWorkouts(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string; exercise_name?: string } = {},
): Promise<WorkoutDto[]> {
  const conditions = [eq(workouts.userId, userId)];
  if (filters.from) conditions.push(gte(workouts.activityDate, filters.from));
  if (filters.to) conditions.push(lte(workouts.activityDate, filters.to));

  const rows = await db
    .select()
    .from(workouts)
    .where(and(...conditions))
    .orderBy(asc(workouts.startedAt));

  let dtos = rows.map(toWorkoutDto);
  if (filters.exercise_name) {
    const q = filters.exercise_name.trim().toLowerCase();
    dtos = dtos.filter((w) => w.exercise_name.toLowerCase().includes(q));
  }
  return dtos;
}
