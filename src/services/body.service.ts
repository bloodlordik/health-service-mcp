import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  normalizeTimezone,
  nowUtcIso,
  roundTo,
  toLocalDate,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { bodyMeasurements } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';
import type { UpsertStats } from './nutrition.service.js';

export interface BodyMeasurementInput {
  measured_at?: string;
  measure_date?: string;
  source?: string;
  timezone?: string;
  weight_kg?: number | null;
  body_fat_pct?: number | null;
  bone_mass_kg?: number | null;
  height_m?: number | null;
  lean_body_mass_kg?: number | null;
}

export interface BodyMeasurementDto {
  id: string;
  measured_at: string;
  measure_date: string;
  source: string;
  timezone: string;
  weight_kg: number | null;
  body_fat_pct: number | null;
  bone_mass_kg: number | null;
  height_m: number | null;
  lean_body_mass_kg: number | null;
  bmi: number | null;
  created_at: string;
}

function toDto(row: typeof bodyMeasurements.$inferSelect): BodyMeasurementDto {
  return {
    id: row.id,
    measured_at: row.measuredAt,
    measure_date: row.measureDate,
    source: row.source,
    timezone: row.timezone,
    weight_kg: row.weightKg,
    body_fat_pct: row.bodyFatPct,
    bone_mass_kg: row.boneMassKg,
    height_m: row.heightM,
    lean_body_mass_kg: row.leanBodyMassKg,
    bmi: row.bmi,
    created_at: row.createdAt,
  };
}

function computeBmi(weightKg: number | null, heightM: number | null): number | null {
  if (weightKg != null && weightKg > 0 && heightM != null && heightM > 0) {
    return roundTo(weightKg / (heightM * heightM), 2);
  }
  return null;
}

export async function upsertBodyMeasurements(
  db: DbClient,
  userId: string,
  records: BodyMeasurementInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const source = rec.source?.trim() || 'manual';
    const timezone = normalizeTimezone(rec.timezone, defaultTz);
    const measuredAt = rec.measured_at ? toUtcIso(rec.measured_at) : nowUtcIso();
    const measureDate = rec.measure_date ?? toLocalDate(measuredAt, timezone);

    const weightKg = rec.weight_kg ?? null;
    const bodyFatPct = rec.body_fat_pct ?? null;
    const boneMassKg = rec.bone_mass_kg ?? null;
    const heightM = rec.height_m ?? null;
    const leanBodyMassKg = rec.lean_body_mass_kg ?? null;
    const bmi = computeBmi(weightKg, heightM);

    const [existing] = await db
      .select({ id: bodyMeasurements.id })
      .from(bodyMeasurements)
      .where(
        and(
          eq(bodyMeasurements.userId, userId),
          eq(bodyMeasurements.source, source),
          eq(bodyMeasurements.measuredAt, measuredAt),
        ),
      )
      .limit(1);

    const payload = {
      measureDate,
      timezone,
      weightKg,
      bodyFatPct,
      boneMassKg,
      heightM,
      leanBodyMassKg,
      bmi,
    };

    if (existing) {
      await db
        .update(bodyMeasurements)
        .set(payload)
        .where(eq(bodyMeasurements.id, existing.id));
      stats.updated += 1;
    } else {
      await db.insert(bodyMeasurements).values({
        id: crypto.randomUUID(),
        userId,
        source,
        measuredAt,
        ...payload,
        createdAt: nowUtcIso(),
      });
      stats.inserted += 1;
    }
  }

  return stats;
}

export async function listBodyMeasurements(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string } = {},
): Promise<BodyMeasurementDto[]> {
  const conditions = [eq(bodyMeasurements.userId, userId)];
  if (filters.from) conditions.push(gte(bodyMeasurements.measureDate, filters.from));
  if (filters.to) conditions.push(lte(bodyMeasurements.measureDate, filters.to));

  const rows = await db
    .select()
    .from(bodyMeasurements)
    .where(and(...conditions))
    .orderBy(asc(bodyMeasurements.measuredAt));

  return rows.map(toDto);
}
