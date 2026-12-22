import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  detectIsNap,
  normalizeTimezone,
  nowUtcIso,
  roundTo,
  toLocalDate,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { sleepSessions } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';
import type { UpsertStats } from './nutrition.service.js';

export interface SleepSessionInput {
  sleep_date?: string;
  source?: string;
  timezone?: string;
  started_at: string;
  ended_at: string;
  light_min?: number;
  deep_min?: number;
  rem_min?: number;
  awake_min?: number;
  is_nap?: boolean;
}

export interface SleepSessionDto {
  id: string;
  sleep_date: string;
  source: string;
  timezone: string;
  started_at: string;
  ended_at: string;
  light_min: number;
  deep_min: number;
  rem_min: number;
  awake_min: number;
  total_sleep_min: number;
  in_bed_min: number;
  efficiency_pct: number;
  is_nap: boolean;
  created_at: string;
}

function toDto(row: typeof sleepSessions.$inferSelect): SleepSessionDto {
  return {
    id: row.id,
    sleep_date: row.sleepDate,
    source: row.source,
    timezone: row.timezone,
    started_at: row.startedAt,
    ended_at: row.endedAt,
    light_min: row.lightMin,
    deep_min: row.deepMin,
    rem_min: row.remMin,
    awake_min: row.awakeMin,
    total_sleep_min: row.totalSleepMin,
    in_bed_min: row.inBedMin,
    efficiency_pct: row.efficiencyPct,
    is_nap: row.isNap === 1,
    created_at: row.createdAt,
  };
}

export async function upsertSleepSessions(
  db: DbClient,
  userId: string,
  records: SleepSessionInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const source = rec.source?.trim() || 'manual';
    const timezone = normalizeTimezone(rec.timezone, defaultTz);
    const startedAt = toUtcIso(rec.started_at);
    const endedAt = toUtcIso(rec.ended_at);
    const sleepDate = rec.sleep_date ?? toLocalDate(endedAt, timezone);

    const lightMin = Math.max(0, Math.round(rec.light_min ?? 0));
    const deepMin = Math.max(0, Math.round(rec.deep_min ?? 0));
    const remMin = Math.max(0, Math.round(rec.rem_min ?? 0));
    const awakeMin = Math.max(0, Math.round(rec.awake_min ?? 0));

    let totalSleepMin = lightMin + deepMin + remMin;
    let inBedMin = totalSleepMin + awakeMin;

    // Fallback when caller provides timestamps without sleep stages
    if (inBedMin === 0) {
      const spanMin = Math.max(
        0,
        Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 60_000),
      );
      totalSleepMin = spanMin;
      inBedMin = spanMin;
    }

    const efficiencyPct = inBedMin > 0 ? roundTo((totalSleepMin / inBedMin) * 100, 1) : 0;
    const isNap =
      rec.is_nap !== undefined ? rec.is_nap : detectIsNap(startedAt, inBedMin, timezone);

    const [existing] = await db
      .select({ id: sleepSessions.id })
      .from(sleepSessions)
      .where(
        and(
          eq(sleepSessions.userId, userId),
          eq(sleepSessions.source, source),
          eq(sleepSessions.startedAt, startedAt),
          eq(sleepSessions.endedAt, endedAt),
        ),
      )
      .limit(1);

    const payload = {
      sleepDate,
      timezone,
      lightMin,
      deepMin,
      remMin,
      awakeMin,
      totalSleepMin,
      inBedMin,
      efficiencyPct,
      isNap: isNap ? 1 : 0,
    };

    if (existing) {
      await db
        .update(sleepSessions)
        .set(payload)
        .where(eq(sleepSessions.id, existing.id));
      stats.updated += 1;
    } else {
      await db.insert(sleepSessions).values({
        id: crypto.randomUUID(),
        userId,
        source,
        startedAt,
        endedAt,
        ...payload,
        createdAt: nowUtcIso(),
      });
      stats.inserted += 1;
    }
  }

  return stats;
}

export async function listSleepSessions(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string; include_naps?: boolean } = {},
): Promise<SleepSessionDto[]> {
  const conditions = [eq(sleepSessions.userId, userId)];
  if (filters.from) conditions.push(gte(sleepSessions.sleepDate, filters.from));
  if (filters.to) conditions.push(lte(sleepSessions.sleepDate, filters.to));
  if (filters.include_naps === false) conditions.push(eq(sleepSessions.isNap, 0));

  const rows = await db
    .select()
    .from(sleepSessions)
    .where(and(...conditions))
    .orderBy(asc(sleepSessions.startedAt));

  return rows.map(toDto);
}
