import { and, asc, eq, gte, lte, ne } from 'drizzle-orm';
import { ConflictError, NotFoundError, ValidationError } from '../core/errors.js';
import {
  normalizeTimezone,
  nowUtcIso,
  toLocalDate,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { labBiomarkers, labResults } from '../db/schema.js';
import { getUserTimezone } from './auth.service.js';
import type { UpsertStats } from './nutrition.service.js';

export type LabStatus = 'low' | 'normal' | 'high' | null;

export interface LabResultInput {
  biomarker_id?: string;
  name?: string;
  tested_at?: string;
  test_date?: string;
  timezone?: string;
  value: number;
  unit: string;
  reference_min?: number | null;
  reference_max?: number | null;
  category?: string | null;
  aliases?: string[];
  laboratory?: string | null;
  notes?: string | null;
  source?: string;
}

export interface UpdateLabResultInput {
  biomarker_id?: string;
  raw_name?: string;
  tested_at?: string;
  test_date?: string;
  timezone?: string;
  value?: number;
  unit?: string;
  reference_min?: number | null;
  reference_max?: number | null;
  laboratory?: string | null;
  notes?: string | null;
}

export interface UpdateLabBiomarkerInput {
  canonical_name?: string;
  aliases?: string[];
  category?: string | null;
  default_unit?: string;
  notes?: string | null;
}

export interface LabResultDto {
  id: string;
  biomarker_id: string;
  canonical_name: string;
  raw_name: string;
  category: string | null;
  tested_at: string;
  test_date: string;
  timezone: string;
  value: number;
  unit: string;
  reference_min: number | null;
  reference_max: number | null;
  status: LabStatus;
  laboratory: string | null;
  notes: string | null;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface LabCatalogItemDto {
  id: string;
  biomarker_id: string;
  canonical_name: string;
  aliases: string[];
  category: string | null;
  default_unit: string;
  units_used: string[];
  results_count: number;
  first_tested_at: string | null;
  first_test_date: string | null;
  latest_tested_at: string | null;
  latest_test_date: string | null;
  latest_value: number | null;
  latest_unit: string | null;
  latest_status: LabStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function normalizeLabName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');
}

export function normalizeUnit(unit: string): string {
  return unit.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function computeLabStatus(
  value: number,
  referenceMin: number | null,
  referenceMax: number | null,
): LabStatus {
  if (referenceMin === null && referenceMax === null) return null;
  if (referenceMin !== null && value < referenceMin) return 'low';
  if (referenceMax !== null && value > referenceMax) return 'high';
  return 'normal';
}

function parseAliasesJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  } catch {
    return [];
  }
}

function dedupeAliases(canonicalName: string, candidates: string[]): string[] {
  const canonicalNorm = normalizeLabName(canonicalName);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of candidates) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const norm = normalizeLabName(trimmed);
    if (!norm || norm === canonicalNorm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(trimmed);
  }

  return result;
}

function validateValueAndUnit(value: number, unit: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValidationError('value must be a finite number');
  }
  const trimmedUnit = unit.trim();
  if (!trimmedUnit) {
    throw new ValidationError('unit must be a non-empty string');
  }
  return trimmedUnit;
}

function validateReferenceRange(
  referenceMin: number | null,
  referenceMax: number | null,
): void {
  if (referenceMin !== null && !Number.isFinite(referenceMin)) {
    throw new ValidationError('reference_min must be a finite number');
  }
  if (referenceMax !== null && !Number.isFinite(referenceMax)) {
    throw new ValidationError('reference_max must be a finite number');
  }
  if (referenceMin !== null && referenceMax !== null && referenceMin > referenceMax) {
    throw new ValidationError('reference_min must be less than or equal to reference_max');
  }
}

function toResultDto(
  row: typeof labResults.$inferSelect,
  biomarker: typeof labBiomarkers.$inferSelect,
): LabResultDto {
  return {
    id: row.id,
    biomarker_id: row.biomarkerId,
    canonical_name: biomarker.canonicalName,
    raw_name: row.rawName,
    category: biomarker.category,
    tested_at: row.testedAt,
    test_date: row.testDate,
    timezone: row.timezone,
    value: row.value,
    unit: row.unit,
    reference_min: row.referenceMin,
    reference_max: row.referenceMax,
    status: computeLabStatus(row.value, row.referenceMin, row.referenceMax),
    laboratory: row.laboratory,
    notes: row.notes,
    source: row.source,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

function buildCatalogItemDto(
  biomarker: typeof labBiomarkers.$inferSelect,
  rowsAsc: Array<typeof labResults.$inferSelect>,
): LabCatalogItemDto {
  const aliases = dedupeAliases(biomarker.canonicalName, parseAliasesJson(biomarker.aliasesJson));
  const unitsSeen = new Set<string>();
  const unitsUsed: string[] = [];

  for (const r of rowsAsc) {
    const uNorm = normalizeUnit(r.unit);
    if (!unitsSeen.has(uNorm)) {
      unitsSeen.add(uNorm);
      unitsUsed.push(r.unit.trim());
    }
  }

  const first = rowsAsc[0] ?? null;
  const latest = rowsAsc.length > 0 ? rowsAsc[rowsAsc.length - 1]! : null;

  return {
    id: biomarker.id,
    biomarker_id: biomarker.id,
    canonical_name: biomarker.canonicalName,
    aliases,
    category: biomarker.category,
    default_unit: biomarker.defaultUnit,
    units_used: unitsUsed,
    results_count: rowsAsc.length,
    first_tested_at: first?.testedAt ?? null,
    first_test_date: first?.testDate ?? null,
    latest_tested_at: latest?.testedAt ?? null,
    latest_test_date: latest?.testDate ?? null,
    latest_value: latest?.value ?? null,
    latest_unit: latest?.unit ?? null,
    latest_status: latest
      ? computeLabStatus(latest.value, latest.referenceMin, latest.referenceMax)
      : null,
    notes: biomarker.notes,
    created_at: biomarker.createdAt,
    updated_at: biomarker.updatedAt,
  };
}

async function resolveOrCreateBiomarker(
  db: DbClient,
  userId: string,
  input: LabResultInput,
  unit: string,
): Promise<{ biomarker: typeof labBiomarkers.$inferSelect; rawName: string }> {
  const trimmedName = input.name?.trim();
  const category = input.category?.trim() || null;
  const incomingAliases = input.aliases ?? [];
  const now = nowUtcIso();

  if (input.biomarker_id) {
    const [existing] = await db
      .select()
      .from(labBiomarkers)
      .where(and(eq(labBiomarkers.id, input.biomarker_id), eq(labBiomarkers.userId, userId)))
      .limit(1);
    if (!existing) {
      throw new NotFoundError('Lab biomarker not found');
    }

    const rawName = trimmedName || existing.canonicalName;
    const currentAliases = parseAliasesJson(existing.aliasesJson);
    const mergedAliases = dedupeAliases(existing.canonicalName, [
      ...currentAliases,
      rawName,
      ...incomingAliases,
    ]);
    const aliasesChanged = JSON.stringify(mergedAliases) !== JSON.stringify(currentAliases);
    const nextCategory = existing.category ?? category;
    const categoryChanged = nextCategory !== existing.category;

    if (aliasesChanged || categoryChanged) {
      await db
        .update(labBiomarkers)
        .set({
          aliasesJson: JSON.stringify(mergedAliases),
          category: nextCategory,
          updatedAt: now,
        })
        .where(and(eq(labBiomarkers.id, existing.id), eq(labBiomarkers.userId, userId)));
      return {
        biomarker: {
          ...existing,
          aliasesJson: JSON.stringify(mergedAliases),
          category: nextCategory,
          updatedAt: now,
        },
        rawName,
      };
    }

    return { biomarker: existing, rawName };
  }

  if (!trimmedName) {
    throw new ValidationError('Either biomarker_id or non-empty name is required');
  }

  const normName = normalizeLabName(trimmedName);
  const allUserBiomarkers = await db
    .select()
    .from(labBiomarkers)
    .where(eq(labBiomarkers.userId, userId));

  // Prefer canonical normalizedName match, then alias match
  let matched = allUserBiomarkers.find((b) => b.normalizedName === normName);
  if (!matched) {
    matched = allUserBiomarkers.find((b) =>
      parseAliasesJson(b.aliasesJson).some((alias) => normalizeLabName(alias) === normName),
    );
  }

  if (matched) {
    const currentAliases = parseAliasesJson(matched.aliasesJson);
    const mergedAliases = dedupeAliases(matched.canonicalName, [
      ...currentAliases,
      trimmedName,
      ...incomingAliases,
    ]);
    const aliasesChanged = JSON.stringify(mergedAliases) !== JSON.stringify(currentAliases);
    const nextCategory = matched.category ?? category;
    const categoryChanged = nextCategory !== matched.category;

    if (aliasesChanged || categoryChanged) {
      await db
        .update(labBiomarkers)
        .set({
          aliasesJson: JSON.stringify(mergedAliases),
          category: nextCategory,
          updatedAt: now,
        })
        .where(and(eq(labBiomarkers.id, matched.id), eq(labBiomarkers.userId, userId)));
      return {
        biomarker: {
          ...matched,
          aliasesJson: JSON.stringify(mergedAliases),
          category: nextCategory,
          updatedAt: now,
        },
        rawName: trimmedName,
      };
    }

    return { biomarker: matched, rawName: trimmedName };
  }

  const id = crypto.randomUUID();
  const dedupedAliases = dedupeAliases(trimmedName, incomingAliases);
  const newRow: typeof labBiomarkers.$inferInsert = {
    id,
    userId,
    canonicalName: trimmedName,
    normalizedName: normName,
    aliasesJson: JSON.stringify(dedupedAliases),
    defaultUnit: unit,
    category,
    notes: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(labBiomarkers).values(newRow);
  return {
    biomarker: {
      id,
      userId,
      canonicalName: trimmedName,
      normalizedName: normName,
      aliasesJson: JSON.stringify(dedupedAliases),
      defaultUnit: unit,
      category,
      notes: null,
      createdAt: now,
      updatedAt: now,
    },
    rawName: trimmedName,
  };
}

async function upsertSingle(
  db: DbClient,
  userId: string,
  defaultTz: string,
  rec: LabResultInput,
): Promise<{ action: 'inserted' | 'updated'; dto: LabResultDto }> {
  const unit = validateValueAndUnit(rec.value, rec.unit);
  const referenceMin = rec.reference_min ?? null;
  const referenceMax = rec.reference_max ?? null;
  validateReferenceRange(referenceMin, referenceMax);

  if (!rec.biomarker_id && !rec.name?.trim()) {
    throw new ValidationError('Either biomarker_id or non-empty name is required');
  }

  const source = rec.source?.trim() || 'manual';
  const timezone = normalizeTimezone(rec.timezone, defaultTz);
  const testedAt = rec.tested_at ? toUtcIso(rec.tested_at) : nowUtcIso();
  const testDate = rec.test_date ?? toLocalDate(testedAt, timezone);
  const laboratory = rec.laboratory?.trim() || null;
  const notes = rec.notes ?? null;

  const { biomarker, rawName } = await resolveOrCreateBiomarker(db, userId, rec, unit);

  const [existing] = await db
    .select()
    .from(labResults)
    .where(
      and(
        eq(labResults.userId, userId),
        eq(labResults.biomarkerId, biomarker.id),
        eq(labResults.source, source),
        eq(labResults.testedAt, testedAt),
      ),
    )
    .limit(1);

  const now = nowUtcIso();
  const payload = {
    rawName,
    testDate,
    timezone,
    value: rec.value,
    unit,
    referenceMin,
    referenceMax,
    laboratory,
    notes,
    updatedAt: now,
  };

  if (existing) {
    await db
      .update(labResults)
      .set(payload)
      .where(and(eq(labResults.id, existing.id), eq(labResults.userId, userId)));
    const updatedRow: typeof labResults.$inferSelect = {
      ...existing,
      ...payload,
    };
    return { action: 'updated', dto: toResultDto(updatedRow, biomarker) };
  }

  const id = crypto.randomUUID();
  const newRow: typeof labResults.$inferSelect = {
    id,
    userId,
    biomarkerId: biomarker.id,
    rawName,
    testedAt,
    testDate,
    timezone,
    value: rec.value,
    unit,
    referenceMin,
    referenceMax,
    laboratory,
    notes,
    source,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(labResults).values(newRow);
  return { action: 'inserted', dto: toResultDto(newRow, biomarker) };
}

export async function upsertLabResults(
  db: DbClient,
  userId: string,
  records: LabResultInput[],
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

export async function logLabResults(
  db: DbClient,
  userId: string,
  records: LabResultInput[],
): Promise<UpsertStats & { records: LabResultDto[] }> {
  const stats: UpsertStats = { inserted: 0, updated: 0, skipped: 0 };
  const resultDtos: LabResultDto[] = [];
  if (records.length === 0) return { ...stats, records: resultDtos };

  const defaultTz = await getUserTimezone(db, userId);

  for (const rec of records) {
    const { action, dto } = await upsertSingle(db, userId, defaultTz, rec);
    if (action === 'inserted') stats.inserted += 1;
    else stats.updated += 1;
    resultDtos.push(dto);
  }

  return { ...stats, records: resultDtos };
}

export async function listLabResults(
  db: DbClient,
  userId: string,
  filters: {
    from?: string;
    to?: string;
    biomarker_id?: string;
    name?: string;
    category?: string;
    laboratory?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<LabResultDto[]> {
  const conditions = [eq(labResults.userId, userId)];
  if (filters.from) conditions.push(gte(labResults.testDate, filters.from));
  if (filters.to) conditions.push(lte(labResults.testDate, filters.to));
  if (filters.biomarker_id) conditions.push(eq(labResults.biomarkerId, filters.biomarker_id));

  const joined = await db
    .select({
      result: labResults,
      biomarker: labBiomarkers,
    })
    .from(labResults)
    .innerJoin(
      labBiomarkers,
      and(eq(labResults.biomarkerId, labBiomarkers.id), eq(labBiomarkers.userId, userId)),
    )
    .where(and(...conditions))
    .orderBy(asc(labResults.testedAt));

  let items = joined;

  if (filters.name?.trim()) {
    const normQuery = normalizeLabName(filters.name);
    items = items.filter(({ result, biomarker }) => {
      if (normalizeLabName(biomarker.canonicalName).includes(normQuery)) return true;
      if (normalizeLabName(result.rawName).includes(normQuery)) return true;
      return parseAliasesJson(biomarker.aliasesJson).some((alias) =>
        normalizeLabName(alias).includes(normQuery),
      );
    });
  }

  if (filters.category?.trim()) {
    const normCat = normalizeLabName(filters.category);
    items = items.filter(
      ({ biomarker }) => biomarker.category !== null && normalizeLabName(biomarker.category) === normCat,
    );
  }

  if (filters.laboratory?.trim()) {
    const normLab = normalizeLabName(filters.laboratory);
    items = items.filter(
      ({ result }) =>
        result.laboratory !== null && normalizeLabName(result.laboratory).includes(normLab),
    );
  }

  const start = filters.offset !== undefined ? Math.max(filters.offset, 0) : 0;
  const sliced =
    filters.limit !== undefined
      ? items.slice(start, start + Math.min(Math.max(filters.limit, 1), 500))
      : items.slice(start);

  return sliced.map(({ result, biomarker }) => toResultDto(result, biomarker));
}

export async function getLabResultById(
  db: DbClient,
  userId: string,
  id: string,
): Promise<LabResultDto> {
  const [joined] = await db
    .select({
      result: labResults,
      biomarker: labBiomarkers,
    })
    .from(labResults)
    .innerJoin(
      labBiomarkers,
      and(eq(labResults.biomarkerId, labBiomarkers.id), eq(labBiomarkers.userId, userId)),
    )
    .where(and(eq(labResults.id, id), eq(labResults.userId, userId)))
    .limit(1);

  if (!joined) {
    throw new NotFoundError('Lab result not found');
  }
  return toResultDto(joined.result, joined.biomarker);
}

export async function updateLabResult(
  db: DbClient,
  userId: string,
  id: string,
  input: UpdateLabResultInput,
): Promise<LabResultDto> {
  const [existing] = await db
    .select()
    .from(labResults)
    .where(and(eq(labResults.id, id), eq(labResults.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Lab result not found');
  }

  const targetBiomarkerId = input.biomarker_id ?? existing.biomarkerId;
  const [biomarker] = await db
    .select()
    .from(labBiomarkers)
    .where(and(eq(labBiomarkers.id, targetBiomarkerId), eq(labBiomarkers.userId, userId)))
    .limit(1);
  if (!biomarker) {
    throw new NotFoundError('Lab biomarker not found');
  }

  const timezone = input.timezone
    ? normalizeTimezone(input.timezone, existing.timezone)
    : existing.timezone;
  const testedAt = input.tested_at ? toUtcIso(input.tested_at) : existing.testedAt;
  const testDate =
    input.test_date ??
    (input.tested_at || input.timezone
      ? toLocalDate(testedAt, timezone)
      : existing.testDate);

  const value = input.value !== undefined ? input.value : existing.value;
  const unit = validateValueAndUnit(
    value,
    input.unit !== undefined ? input.unit : existing.unit,
  );
  const rawName = input.raw_name !== undefined ? input.raw_name.trim() : existing.rawName;
  if (!rawName) {
    throw new ValidationError('raw_name must be a non-empty string');
  }

  const referenceMin =
    input.reference_min !== undefined ? input.reference_min : existing.referenceMin;
  const referenceMax =
    input.reference_max !== undefined ? input.reference_max : existing.referenceMax;
  validateReferenceRange(referenceMin, referenceMax);

  const laboratory =
    input.laboratory !== undefined ? input.laboratory?.trim() || null : existing.laboratory;
  const notes = input.notes !== undefined ? input.notes : existing.notes;

  if (targetBiomarkerId !== existing.biomarkerId || testedAt !== existing.testedAt) {
    const [collision] = await db
      .select({ id: labResults.id })
      .from(labResults)
      .where(
        and(
          eq(labResults.userId, userId),
          eq(labResults.biomarkerId, targetBiomarkerId),
          eq(labResults.source, existing.source),
          eq(labResults.testedAt, testedAt),
          ne(labResults.id, id),
        ),
      )
      .limit(1);
    if (collision) {
      throw new ConflictError(
        'A lab result already exists for this biomarker, source, and timestamp',
      );
    }
  }

  await db
    .update(labResults)
    .set({
      biomarkerId: targetBiomarkerId,
      rawName,
      testedAt,
      testDate,
      timezone,
      value,
      unit,
      referenceMin,
      referenceMax,
      laboratory,
      notes,
      updatedAt: nowUtcIso(),
    })
    .where(and(eq(labResults.id, id), eq(labResults.userId, userId)));

  return getLabResultById(db, userId, id);
}

export async function deleteLabResult(
  db: DbClient,
  userId: string,
  id: string,
): Promise<{ deleted: true; id: string }> {
  const [existing] = await db
    .select({ id: labResults.id })
    .from(labResults)
    .where(and(eq(labResults.id, id), eq(labResults.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Lab result not found');
  }

  await db
    .delete(labResults)
    .where(and(eq(labResults.id, id), eq(labResults.userId, userId)));
  return { deleted: true, id };
}

export async function getLabCatalog(
  db: DbClient,
  userId: string,
  filters: { q?: string; category?: string; include_empty?: boolean } = {},
): Promise<LabCatalogItemDto[]> {
  const [biomarkers, results] = await Promise.all([
    db.select().from(labBiomarkers).where(eq(labBiomarkers.userId, userId)),
    db
      .select()
      .from(labResults)
      .where(eq(labResults.userId, userId))
      .orderBy(asc(labResults.testedAt)),
  ]);

  const byBiomarker = new Map<string, Array<typeof labResults.$inferSelect>>();
  for (const r of results) {
    const arr = byBiomarker.get(r.biomarkerId) ?? [];
    arr.push(r);
    byBiomarker.set(r.biomarkerId, arr);
  }

  const includeEmpty = filters.include_empty ?? true;
  let items = biomarkers.map((b) => buildCatalogItemDto(b, byBiomarker.get(b.id) ?? []));

  if (!includeEmpty) {
    items = items.filter((item) => item.results_count > 0);
  }

  if (filters.category?.trim()) {
    const normCat = normalizeLabName(filters.category);
    items = items.filter(
      (item) => item.category !== null && normalizeLabName(item.category) === normCat,
    );
  }

  if (filters.q?.trim()) {
    const normQ = normalizeLabName(filters.q);
    items = items.filter((item) => {
      if (normalizeLabName(item.canonical_name).includes(normQ)) return true;
      if (item.aliases.some((a) => normalizeLabName(a).includes(normQ))) return true;
      if (item.category !== null && normalizeLabName(item.category).includes(normQ)) return true;
      return false;
    });
  }

  items.sort((a, b) => a.canonical_name.localeCompare(b.canonical_name, 'ru'));
  return items;
}

export async function getLabBiomarkerById(
  db: DbClient,
  userId: string,
  id: string,
): Promise<LabCatalogItemDto> {
  const [biomarker] = await db
    .select()
    .from(labBiomarkers)
    .where(and(eq(labBiomarkers.id, id), eq(labBiomarkers.userId, userId)))
    .limit(1);
  if (!biomarker) {
    throw new NotFoundError('Lab biomarker not found');
  }

  const rows = await db
    .select()
    .from(labResults)
    .where(and(eq(labResults.userId, userId), eq(labResults.biomarkerId, id)))
    .orderBy(asc(labResults.testedAt));

  return buildCatalogItemDto(biomarker, rows);
}

export async function updateLabBiomarker(
  db: DbClient,
  userId: string,
  id: string,
  input: UpdateLabBiomarkerInput,
): Promise<LabCatalogItemDto> {
  const [existing] = await db
    .select()
    .from(labBiomarkers)
    .where(and(eq(labBiomarkers.id, id), eq(labBiomarkers.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Lab biomarker not found');
  }

  const canonicalName =
    input.canonical_name !== undefined ? input.canonical_name.trim() : existing.canonicalName;
  if (!canonicalName) {
    throw new ValidationError('canonical_name must be a non-empty string');
  }
  const normalizedName = normalizeLabName(canonicalName);

  if (normalizedName !== existing.normalizedName) {
    const [collision] = await db
      .select({ id: labBiomarkers.id })
      .from(labBiomarkers)
      .where(
        and(
          eq(labBiomarkers.userId, userId),
          eq(labBiomarkers.normalizedName, normalizedName),
          ne(labBiomarkers.id, id),
        ),
      )
      .limit(1);
    if (collision) {
      throw new ConflictError(
        'Another biomarker with the same normalized name already exists in the catalog',
      );
    }
  }

  const defaultUnit =
    input.default_unit !== undefined ? input.default_unit.trim() : existing.defaultUnit;
  if (!defaultUnit) {
    throw new ValidationError('default_unit must be a non-empty string');
  }

  const rawAliases =
    input.aliases !== undefined ? input.aliases : parseAliasesJson(existing.aliasesJson);
  const aliases = dedupeAliases(canonicalName, rawAliases);
  const category =
    input.category !== undefined ? input.category?.trim() || null : existing.category;
  const notes = input.notes !== undefined ? input.notes : existing.notes;

  await db
    .update(labBiomarkers)
    .set({
      canonicalName,
      normalizedName,
      aliasesJson: JSON.stringify(aliases),
      defaultUnit,
      category,
      notes,
      updatedAt: nowUtcIso(),
    })
    .where(and(eq(labBiomarkers.id, id), eq(labBiomarkers.userId, userId)));

  return getLabBiomarkerById(db, userId, id);
}

export async function mergeLabBiomarkers(
  db: DbClient,
  userId: string,
  sourceId: string,
  targetId: string,
): Promise<{
  merged_results: number;
  skipped_collisions: number;
  target: LabCatalogItemDto;
}> {
  if (sourceId === targetId) {
    throw new ValidationError('source_biomarker_id and target_biomarker_id must be different');
  }

  const [[source], [target]] = await Promise.all([
    db
      .select()
      .from(labBiomarkers)
      .where(and(eq(labBiomarkers.id, sourceId), eq(labBiomarkers.userId, userId)))
      .limit(1),
    db
      .select()
      .from(labBiomarkers)
      .where(and(eq(labBiomarkers.id, targetId), eq(labBiomarkers.userId, userId)))
      .limit(1),
  ]);

  if (!source) {
    throw new NotFoundError('Source lab biomarker not found');
  }
  if (!target) {
    throw new NotFoundError('Target lab biomarker not found');
  }

  const [sourceResults, targetResults] = await Promise.all([
    db
      .select()
      .from(labResults)
      .where(and(eq(labResults.userId, userId), eq(labResults.biomarkerId, sourceId))),
    db
      .select({
        source: labResults.source,
        testedAt: labResults.testedAt,
      })
      .from(labResults)
      .where(and(eq(labResults.userId, userId), eq(labResults.biomarkerId, targetId))),
  ]);

  const targetKeys = new Set(targetResults.map((r) => `${r.source}|${r.testedAt}`));
  let mergedResults = 0;
  let skippedCollisions = 0;

  for (const row of sourceResults) {
    const key = `${row.source}|${row.testedAt}`;
    if (targetKeys.has(key)) {
      await db
        .delete(labResults)
        .where(and(eq(labResults.id, row.id), eq(labResults.userId, userId)));
      skippedCollisions += 1;
    } else {
      await db
        .update(labResults)
        .set({
          biomarkerId: targetId,
          updatedAt: nowUtcIso(),
        })
        .where(and(eq(labResults.id, row.id), eq(labResults.userId, userId)));
      targetKeys.add(key);
      mergedResults += 1;
    }
  }

  const mergedAliases = dedupeAliases(target.canonicalName, [
    ...parseAliasesJson(target.aliasesJson),
    source.canonicalName,
    ...parseAliasesJson(source.aliasesJson),
  ]);

  await db
    .update(labBiomarkers)
    .set({
      aliasesJson: JSON.stringify(mergedAliases),
      category: target.category ?? source.category,
      updatedAt: nowUtcIso(),
    })
    .where(and(eq(labBiomarkers.id, targetId), eq(labBiomarkers.userId, userId)));

  await db
    .delete(labBiomarkers)
    .where(and(eq(labBiomarkers.id, sourceId), eq(labBiomarkers.userId, userId)));

  const updatedTarget = await getLabBiomarkerById(db, userId, targetId);
  return {
    merged_results: mergedResults,
    skipped_collisions: skippedCollisions,
    target: updatedTarget,
  };
}

export async function deleteLabBiomarker(
  db: DbClient,
  userId: string,
  id: string,
): Promise<{ deleted: true; id: string }> {
  const [existing] = await db
    .select({ id: labBiomarkers.id })
    .from(labBiomarkers)
    .where(and(eq(labBiomarkers.id, id), eq(labBiomarkers.userId, userId)))
    .limit(1);
  if (!existing) {
    throw new NotFoundError('Lab biomarker not found');
  }

  await db
    .delete(labBiomarkers)
    .where(and(eq(labBiomarkers.id, id), eq(labBiomarkers.userId, userId)));
  return { deleted: true, id };
}
