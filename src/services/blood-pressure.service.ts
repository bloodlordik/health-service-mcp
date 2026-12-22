import { and, asc, eq, gte, lte, ne } from 'drizzle-orm';
import { ConflictError, NotFoundError, ValidationError } from '../core/errors.js';
import {
  normalizeTimezone,
  nowUtcIso,
  toLocalDate,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { bloodPressureRecords } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';
import type { UpsertStats } from './nutrition.service.js';

export interface BloodPressureInput {
  measured_at?: string;
  measure_date?: string;
  source?: string;
  timezone?: string;
  systolic_mmhg: number;
  diastolic_mmhg: number;
  pulse_bpm?: number | null;
  notes?: string | null;
}

export interface UpdateBloodPressureInput {
  measured_at?: string;
  measure_date?: string;
  timezone?: string;
  systolic_mmhg?: number;
  diastolic_mmhg?: number;
  pulse_bpm?: number | null;
  notes?: string | null;
}

export interface BloodPressureDto {
  id: string;
  measured_at: string;
  measure_date: string;
  source: string;
  timezone: string;
  systolic_mmhg: number;
  diastolic_mmhg: number;
  pulse_bpm: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function validateBloodPressureValues(
  systolic: number,
  diastolic: number,
  pulse: number | null,
): void {
  if (!Number.isInteger(systolic) || systolic < 40 || systolic > 300) {
    throw new ValidationError('systolic_mmhg must be an integer between 40 and 300');
  }
  if (!Number.isInteger(diastolic) || diastolic < 20 || diastolic > 200) {
    throw new ValidationError('diastolic_mmhg must be an integer between 20 and 200');
  }
  if (systolic <= diastolic) {
    throw new ValidationError('systolic_mmhg must be greater than diastolic_mmhg');
  }
  if (pulse !== null && (!Number.isInteger(pulse) || pulse < 20 || pulse > 300)) {
    throw new ValidationError('pulse_bpm must be an integer between 20 and 300');
  }
}

function toDto(row: typeof bloodPressureRecords.$inferSelect): BloodPressureDto {
  return {
    id: row.id,
    measured_at: row.measuredAt,
    measure_date: row.measureDate,
    source: row.source,
    timezone: row.timezone,
    systolic_mmhg: row.systolicMmhg,
    diastolic_mmhg: row.diastolicMmhg,
    pulse_bpm: row.pulseBpm,
    notes: row.notes,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

async function upsertSingle(
  db: DbClient,
  userId: string,
  defaultTz: string,
  rec: BloodPressureInput,
): Promise<{ action: 'inserted' | 'updated'; id: string }> {
  const source = rec.source?.trim() || 'manual';
  const timezone = normalizeTimezone(rec.timezone, defaultTz);
  const measuredAt = rec.measured_at ? toUtcIso(rec.measured_at) : nowUtcIso();
  const measureDate = rec.measure_date ?? toLocalDate(measuredAt, timezone);
  const pulseBpm = rec.pulse_bpm ?? null;
  const notes = rec.notes ?? null;

  validateBloodPressureValues(rec.systolic_mmhg, rec.diastolic_mmhg, pulseBpm);

  const [existing] = await db
    .select({ id: bloodPressureRecords.id })
    .from(bloodPressureRecords)
    .where(
      and(
        eq(bloodPressureRecords.userId, userId),
        eq(bloodPressureRecords.source, source),
        eq(bloodPressureRecords.measuredAt, measuredAt),
      ),
    )
    .limit(1);

  const now = nowUtcIso();
  const payload = {
    measureDate,
    timezone,
    systolicMmhg: rec.systolic_mmhg,
    diastolicMmhg: rec.diastolic_mmhg,
    pulseBpm,
    notes,
    updatedAt: now,
  };

  if (existing) {
    await db
      .update(bloodPressureRecords)
      .set(payload)
      .where(
        and(
          eq(bloodPressureRecords.id, existing.id),
          eq(bloodPressureRecords.userId, userId),
        ),
      );
    return { action: 'updated', id: existing.id };
  }

  const id = crypto.randomUUID();
  await db.insert(bloodPressureRecords).values({
    id,
    userId,
    source,
    measuredAt,
    ...payload,
    createdAt: now,
  });
  return { action: 'inserted', id };
}

export async function upsertBloodPressureRecords(
  db: DbClient,
  userId: string,
  records: BloodPressureInput[],
): Promise<UpsertStats> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  if (records.length === 0) return stats;

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const { action } = await upsertSingle(db, userId, defaultTz, rec);
    if (action === 'inserted') stats.inserted += 1;
    else stats.updated += 1;
  }

  return stats;
}

export async function logBloodPressureRecord(
  db: DbClient,
  userId: string,
  rec: BloodPressureInput,
): Promise<{ action: 'inserted' | 'updated'; record: BloodPressureDto }> {
  const defaultTz = await getUserTimezone(db, userId);
  const { action, id } = await upsertSingle(db, userId, defaultTz, rec);
  const record = await getBloodPressureRecordById(db, userId, id);
  return { action, record };
}

export async function listBloodPressureRecords(
  db: DbClient,
  userId: string,
  filters: { from?: string; to?: string; limit?: number; offset?: number } = {},
): Promise<BloodPressureDto[]> {
  const conditions = [eq(bloodPressureRecords.userId, userId)];
  if (filters.from) conditions.push(gte(bloodPressureRecords.measureDate, filters.from));
  if (filters.to) conditions.push(lte(bloodPressureRecords.measureDate, filters.to));

  const baseQuery = db
    .select()
    .from(bloodPressureRecords)
    .where(and(...conditions))
    .orderBy(asc(bloodPressureRecords.measuredAt));

  if (filters.limit !== undefined && filters.offset !== undefined) {
    const rows = await baseQuery
      .limit(Math.min(Math.max(filters.limit, 1), 500))
      .offset(Math.max(filters.offset, 0));
    return rows.map(toDto);
  }
  if (filters.limit !== undefined) {
    const rows = await baseQuery.limit(Math.min(Math.max(filters.limit, 1), 500));
    return rows.map(toDto);
  }
  if (filters.offset !== undefined) {
    const rows = await baseQuery.offset(Math.max(filters.offset, 0));
    return rows.map(toDto);
  }

  const rows = await baseQuery;
  return rows.map(toDto);
}

export async function getBloodPressureRecordById(
  db: DbClient,
  userId: string,
  id: string,
): Promise<BloodPressureDto> {
  const [row] = await db
    .select()
    .from(bloodPressureRecords)
    .where(and(eq(bloodPressureRecords.id, id), eq(bloodPressureRecords.userId, userId)))
    .limit(1);
  if (!row) {
    throw new NotFoundError('Blood pressure record not found');
  }
  return toDto(row);
}

export async function updateBloodPressureRecord(
  db: DbClient,
  userId: string,
  id: string,
  input: UpdateBloodPressureInput,
): Promise<BloodPressureDto> {
  const [existing] = await db
    .select()
    .from(bloodPressureRecords)
    .where(and(eq(bloodPressureRecords.id, id), eq(bloodPressureRecords.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Blood pressure record not found');
  }

  const timezone = input.timezone
    ? normalizeTimezone(input.timezone, existing.timezone)
    : existing.timezone;
  const measuredAt = input.measured_at ? toUtcIso(input.measured_at) : existing.measuredAt;
  const measureDate =
    input.measure_date ??
    (input.measured_at || input.timezone
      ? toLocalDate(measuredAt, timezone)
      : existing.measureDate);

  const systolicMmhg = input.systolic_mmhg ?? existing.systolicMmhg;
  const diastolicMmhg = input.diastolic_mmhg ?? existing.diastolicMmhg;
  const pulseBpm = input.pulse_bpm !== undefined ? input.pulse_bpm : existing.pulseBpm;
  const notes = input.notes !== undefined ? input.notes : existing.notes;

  validateBloodPressureValues(systolicMmhg, diastolicMmhg, pulseBpm);

  if (measuredAt !== existing.measuredAt) {
    const [collision] = await db
      .select({ id: bloodPressureRecords.id })
      .from(bloodPressureRecords)
      .where(
        and(
          eq(bloodPressureRecords.userId, userId),
          eq(bloodPressureRecords.source, existing.source),
          eq(bloodPressureRecords.measuredAt, measuredAt),
          ne(bloodPressureRecords.id, id),
        ),
      )
      .limit(1);
    if (collision) {
      throw new ConflictError(
        'A blood pressure record already exists for this source and timestamp',
      );
    }
  }

  await db
    .update(bloodPressureRecords)
    .set({
      measuredAt,
      measureDate,
      timezone,
      systolicMmhg,
      diastolicMmhg,
      pulseBpm,
      notes,
      updatedAt: nowUtcIso(),
    })
    .where(and(eq(bloodPressureRecords.id, id), eq(bloodPressureRecords.userId, userId)));

  return getBloodPressureRecordById(db, userId, id);
}

export async function deleteBloodPressureRecord(
  db: DbClient,
  userId: string,
  id: string,
): Promise<{ deleted: true; id: string }> {
  const [existing] = await db
    .select({ id: bloodPressureRecords.id })
    .from(bloodPressureRecords)
    .where(and(eq(bloodPressureRecords.id, id), eq(bloodPressureRecords.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Blood pressure record not found');
  }
  await db
    .delete(bloodPressureRecords)
    .where(and(eq(bloodPressureRecords.id, id), eq(bloodPressureRecords.userId, userId)));
  return { deleted: true, id };
}
