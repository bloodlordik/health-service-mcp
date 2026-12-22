import { BadRequestError } from '../core/errors.js';
import {
  addDays,
  isValidDateString,
  localDateTimeToUtcIso,
  normalizeTimezone,
  toUtcIso,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { getUserTimezone } from './auth.service.js';
import {
  upsertDailyActivity,
  upsertWorkouts,
  type DailyActivityInput,
  type WorkoutInput,
} from './activity.service.js';
import {
  upsertBloodPressureRecords,
  type BloodPressureInput,
} from './blood-pressure.service.js';
import { upsertBodyMeasurements, type BodyMeasurementInput } from './body.service.js';
import { upsertLabResults, type LabResultInput } from './labs.service.js';
import { upsertMealWithStats, type CreateMealInput } from './meals.service.js';
import {
  upsertDailyNutrition,
  type DailyNutritionInput,
  type UpsertStats,
} from './nutrition.service.js';
import { upsertSleepSessions, type SleepSessionInput } from './sleep.service.js';

export type CsvImportType =
  | 'nutrition'
  | 'activity'
  | 'sleep'
  | 'body_measurements'
  | 'blood_pressure'
  | 'lab_results';

export interface BatchSyncInput {
  daily_activity?: DailyActivityInput[];
  workouts?: WorkoutInput[];
  sleep_sessions?: SleepSessionInput[];
  body_measurements?: BodyMeasurementInput[];
  blood_pressure?: BloodPressureInput[];
  lab_results?: LabResultInput[];
  daily_nutrition?: DailyNutritionInput[];
  meals?: CreateMealInput[];
}

export interface BatchSyncResult {
  totals: UpsertStats;
  details: {
    daily_activity: UpsertStats;
    workouts: UpsertStats;
    sleep_sessions: UpsertStats;
    body_measurements: UpsertStats;
    blood_pressure: UpsertStats;
    lab_results: UpsertStats;
    daily_nutrition: UpsertStats;
    meals: UpsertStats;
  };
}

function emptyStats(): UpsertStats {
  return { inserted: 0, updated: 0, skipped: 0 };
}

function sumStats(items: UpsertStats[]): UpsertStats {
  return items.reduce(
    (acc, cur) => ({
      inserted: acc.inserted + cur.inserted,
      updated: acc.updated + cur.updated,
      skipped: acc.skipped + cur.skipped,
    }),
    emptyStats(),
  );
}

export async function runBatchSync(
  db: DbClient,
  userId: string,
  input: BatchSyncInput,
): Promise<BatchSyncResult> {
  const details = {
    daily_activity: input.daily_activity?.length
      ? await upsertDailyActivity(db, userId, input.daily_activity)
      : emptyStats(),
    workouts: input.workouts?.length
      ? await upsertWorkouts(db, userId, input.workouts)
      : emptyStats(),
    sleep_sessions: input.sleep_sessions?.length
      ? await upsertSleepSessions(db, userId, input.sleep_sessions)
      : emptyStats(),
    body_measurements: input.body_measurements?.length
      ? await upsertBodyMeasurements(db, userId, input.body_measurements)
      : emptyStats(),
    blood_pressure: input.blood_pressure?.length
      ? await upsertBloodPressureRecords(db, userId, input.blood_pressure)
      : emptyStats(),
    lab_results: input.lab_results?.length
      ? await upsertLabResults(db, userId, input.lab_results)
      : emptyStats(),
    daily_nutrition: input.daily_nutrition?.length
      ? await upsertDailyNutrition(db, userId, input.daily_nutrition)
      : emptyStats(),
    meals: emptyStats(),
  };

  if (input.meals?.length) {
    for (const meal of input.meals) {
      const outcome = await upsertMealWithStats(db, userId, meal);
      if (outcome === 'inserted') details.meals.inserted += 1;
      else details.meals.updated += 1;
    }
  }

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

// ---------------------------------------------------------------------------
// RFC 4180 CSV parser (pure TypeScript, no Node dependencies)
// ---------------------------------------------------------------------------

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const cleaned = text.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    records.push(row);
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0]!.map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < records.length; i++) {
    const values = records[i]!;
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j]!;
      obj[key] = (values[j] ?? '').trim();
    }
    rows.push(obj);
  }

  return { headers, rows };
}

function getCol(row: Record<string, string>, ...names: string[]): string | undefined {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== '') return row[name];
  }
  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const name of names) {
    const val = lowerMap.get(name.toLowerCase());
    if (val !== undefined && val !== '') return val;
  }
  return undefined;
}

function parseNum(value: string | undefined): number | null {
  if (value === undefined) return null;
  const normalized = value.trim().replace(',', '.');
  if (normalized === '' || normalized === '-' || normalized.toLowerCase() === 'n/a') return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 60 : 0);
}

/**
 * Parses Health Connect date formats:
 * - "YYYY-MM-DD"
 * - "YYYY-MM-DD HH:mm(:ss)"
 * - "MM/DD/YYYY"
 * - "DD.MM.YYYY"
 */
function parseDateOnly(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isValidDateString(candidate) ? candidate : null;
  }
  const dotMatch = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
  if (dotMatch) {
    const candidate = `${dotMatch[3]}-${dotMatch[2]}-${dotMatch[1]}`;
    return isValidDateString(candidate) ? candidate : null;
  }
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (slashMatch) {
    const m = slashMatch[1]!.padStart(2, '0');
    const d = slashMatch[2]!.padStart(2, '0');
    const candidate = `${slashMatch[3]}-${m}-${d}`;
    return isValidDateString(candidate) ? candidate : null;
  }
  return null;
}

function parseDateTimeToUtcIso(raw: string | undefined, tz: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  // Already has explicit offset or Z
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    try {
      return toUtcIso(s);
    } catch {
      return null;
    }
  }
  // Local wall clock "YYYY-MM-DD HH:mm(:ss)" or "YYYY-MM-DDTHH:mm(:ss)"
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}(?::\d{2})?)/.exec(s);
  if (m) {
    try {
      return localDateTimeToUtcIso(m[1]!, m[2]!, tz);
    } catch {
      return null;
    }
  }
  const dateOnly = parseDateOnly(s);
  if (dateOnly) {
    try {
      return localDateTimeToUtcIso(dateOnly, '00:00:00', tz);
    } catch {
      return null;
    }
  }
  return null;
}

function parseDurationMinutes(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  const asNum = parseNum(s);
  if (asNum !== null) return asNum;
  const hhmm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (hhmm) {
    return Number(hhmm[1]) * 60 + Number(hhmm[2]) + (hhmm[3] ? Number(hhmm[3]) / 60 : 0);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Health Connect CSV importers
// ---------------------------------------------------------------------------

export async function importNutritionCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);
  const records: DailyNutritionInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const date = parseDateOnly(getCol(row, 'Date', 'date'));
    if (!date) {
      skipped += 1;
      continue;
    }
    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const source = getCol(row, 'Source', 'source', 'App') || 'health_connect';

    records.push({
      date,
      source,
      timezone,
      calories_kcal: parseNum(getCol(row, 'Calories (kcal)', 'Energy (kcal)', 'Calories', 'calories_kcal')) ?? 0,
      protein_g: parseNum(getCol(row, 'Protein (g)', 'Protein', 'protein_g')) ?? 0,
      fat_g: parseNum(getCol(row, 'Total Fat (g)', 'Fat (g)', 'Fat', 'fat_g')) ?? 0,
      carbs_g: parseNum(getCol(row, 'Total Carbohydrates (g)', 'Carbohydrates (g)', 'Total Carbs (g)', 'Carbs (g)', 'carbs_g')) ?? 0,
      fiber_g: parseNum(getCol(row, 'Dietary Fiber (g)', 'Fiber (g)', 'fiber_g')),
      sugar_g: parseNum(getCol(row, 'Sugar (g)', 'Sugars (g)', 'sugar_g')),
      saturated_fat_g: parseNum(getCol(row, 'Saturated Fat (g)', 'saturated_fat_g')),
      trans_fat_g: parseNum(getCol(row, 'Trans Fat (g)', 'trans_fat_g')),
      cholesterol_g: parseNum(getCol(row, 'Cholesterol (g)', 'cholesterol_g')),
      sodium_g: parseNum(getCol(row, 'Sodium (g)', 'sodium_g')),
      potassium_g: parseNum(getCol(row, 'Potassium (g)', 'potassium_g')),
      calcium_g: parseNum(getCol(row, 'Calcium (g)', 'calcium_g')),
      iron_g: parseNum(getCol(row, 'Iron (g)', 'iron_g')),
      vitamin_a_g: parseNum(getCol(row, 'Vitamin A (g)', 'vitamin_a_g')),
      vitamin_c_g: parseNum(getCol(row, 'Vitamin C (g)', 'vitamin_c_g')),
      vitamin_d_g: parseNum(getCol(row, 'Vitamin D (g)', 'vitamin_d_g')),
    });
  }

  const nutritionStats = await upsertDailyNutrition(db, userId, records);
  nutritionStats.skipped += skipped;

  const details = {
    daily_activity: emptyStats(),
    workouts: emptyStats(),
    sleep_sessions: emptyStats(),
    body_measurements: emptyStats(),
    blood_pressure: emptyStats(),
    lab_results: emptyStats(),
    daily_nutrition: nutritionStats,
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

/**
 * Parses Activity.csv while strictly separating daily activity totals from workout sessions.
 * Repeated daily metrics in multiple workout rows for the same (date, source) are collapsed
 * using max/first-non-null (NEVER summed across workouts!).
 */
export async function importActivityCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);

  const dailyMap = new Map<string, DailyActivityInput>();
  const workoutRecords: WorkoutInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const date = parseDateOnly(getCol(row, 'Date', 'date'));
    if (!date) {
      skipped += 1;
      continue;
    }
    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const source = getCol(row, 'Source', 'source', 'App') || 'health_connect';
    const key = `${date}|${source}`;

    const steps = parseNum(getCol(row, 'Steps', 'steps'));
    const distanceM = parseNum(getCol(row, 'Distance (m)', 'Distance', 'distance_m'));
    const elevationM = parseNum(getCol(row, 'Elevation Gained (m)', 'Elevation (m)', 'elevation_m'));
    const floors = parseNum(getCol(row, 'Floors Climbed', 'Floors', 'floors_climbed'));
    const totalCalories = parseNum(getCol(row, 'Total Calories (kcal)', 'Total Calories', 'total_calories_kcal'));
    const activeCalories = parseNum(getCol(row, 'Active Calories (kcal)', 'Active Calories', 'active_calories_kcal'));
    const speedMin = parseNum(getCol(row, 'Speed min (m/s)', 'Min Speed (m/s)', 'speed_min_mps'));
    const speedMax = parseNum(getCol(row, 'Speed max (m/s)', 'Max Speed (m/s)', 'speed_max_mps'));
    const speedAvg = parseNum(getCol(row, 'Speed avg (m/s)', 'Avg Speed (m/s)', 'speed_avg_mps'));
    const powerMin = parseNum(getCol(row, 'Power min (W)', 'power_min_w'));
    const powerMax = parseNum(getCol(row, 'Power max (W)', 'power_max_w'));
    const powerAvg = parseNum(getCol(row, 'Power avg (W)', 'power_avg_w'));
    const vo2Min = parseNum(getCol(row, 'VO2 Max min', 'vo2_max_min'));
    const vo2Max = parseNum(getCol(row, 'VO2 Max max', 'vo2_max_max'));
    const vo2Avg = parseNum(getCol(row, 'VO2 Max avg', 'vo2_max_avg'));
    const wheelchairPushes = parseNum(getCol(row, 'Wheelchair Pushes', 'wheelchair_pushes'));

    const existing = dailyMap.get(key);
    if (!existing) {
      dailyMap.set(key, {
        date,
        source,
        timezone,
        steps: steps !== null ? Math.round(steps) : 0,
        distance_m: distanceM ?? 0,
        elevation_m: elevationM,
        floors_climbed: floors,
        total_calories_kcal: totalCalories,
        active_calories_kcal: activeCalories,
        speed_min_mps: speedMin,
        speed_max_mps: speedMax,
        speed_avg_mps: speedAvg,
        power_min_w: powerMin,
        power_max_w: powerMax,
        power_avg_w: powerAvg,
        vo2_max_min: vo2Min,
        vo2_max_max: vo2Max,
        vo2_max_avg: vo2Avg,
        wheelchair_pushes: wheelchairPushes !== null ? Math.round(wheelchairPushes) : null,
      });
    } else {
      // Never sum repeated daily values across multiple workout rows for the same (date, source)!
      if (steps !== null && steps > (existing.steps ?? 0)) existing.steps = Math.round(steps);
      if (distanceM !== null && distanceM > (existing.distance_m ?? 0)) existing.distance_m = distanceM;
      if (existing.elevation_m == null && elevationM != null) existing.elevation_m = elevationM;
      if (existing.floors_climbed == null && floors != null) existing.floors_climbed = floors;
      if (totalCalories !== null && (existing.total_calories_kcal == null || totalCalories > existing.total_calories_kcal)) {
        existing.total_calories_kcal = totalCalories;
      }
      if (activeCalories !== null && (existing.active_calories_kcal == null || activeCalories > existing.active_calories_kcal)) {
        existing.active_calories_kcal = activeCalories;
      }
      if (existing.speed_min_mps == null && speedMin != null) existing.speed_min_mps = speedMin;
      if (existing.speed_max_mps == null && speedMax != null) existing.speed_max_mps = speedMax;
      if (existing.speed_avg_mps == null && speedAvg != null) existing.speed_avg_mps = speedAvg;
      if (existing.power_min_w == null && powerMin != null) existing.power_min_w = powerMin;
      if (existing.power_max_w == null && powerMax != null) existing.power_max_w = powerMax;
      if (existing.power_avg_w == null && powerAvg != null) existing.power_avg_w = powerAvg;
      if (existing.vo2_max_min == null && vo2Min != null) existing.vo2_max_min = vo2Min;
      if (existing.vo2_max_max == null && vo2Max != null) existing.vo2_max_max = vo2Max;
      if (existing.vo2_max_avg == null && vo2Avg != null) existing.vo2_max_avg = vo2Avg;
      if (existing.wheelchair_pushes == null && wheelchairPushes != null) {
        existing.wheelchair_pushes = Math.round(wheelchairPushes);
      }
    }

    const exerciseName = getCol(
      row,
      'Exercise',
      'Exercise Type',
      'Workout',
      'exercise_name',
    );
    const startTimeRaw = getCol(
      row,
      'Exercise Start Time',
      'Start Time',
      'Workout Start Time',
      'started_at',
    );
    const durationRaw = getCol(
      row,
      'Exercise Duration (min)',
      'Duration (min)',
      'Exercise Duration',
      'Duration',
      'duration_min',
    );

    if (exerciseName && startTimeRaw) {
      let startedAt = parseDateTimeToUtcIso(startTimeRaw, timezone);
      if (!startedAt) {
        // Time-only like "18:30" or "18:30:00"
        if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(startTimeRaw.trim())) {
          startedAt = localDateTimeToUtcIso(date, startTimeRaw.trim(), timezone);
        }
      }
      if (startedAt) {
        const durationMin = parseDurationMinutes(durationRaw) ?? 0;
        const workoutCalories = parseNum(
          getCol(row, 'Exercise Calories (kcal)', 'Workout Calories (kcal)', 'calories_kcal'),
        );
        const workoutDistance = parseNum(
          getCol(row, 'Exercise Distance (m)', 'Workout Distance (m)', 'workout_distance_m'),
        );
        workoutRecords.push({
          activity_date: date,
          source,
          timezone,
          started_at: startedAt,
          exercise_name: exerciseName,
          duration_min: durationMin,
          calories_kcal: workoutCalories,
          distance_m: workoutDistance,
          speed_min_mps: speedMin,
          speed_max_mps: speedMax,
          speed_avg_mps: speedAvg,
          power_avg_w: powerAvg,
        });
      }
    }
  }

  const dailyStats = await upsertDailyActivity(db, userId, Array.from(dailyMap.values()));
  dailyStats.skipped += skipped;
  const workoutStats = await upsertWorkouts(db, userId, workoutRecords);

  const details = {
    daily_activity: dailyStats,
    workouts: workoutStats,
    sleep_sessions: emptyStats(),
    body_measurements: emptyStats(),
    blood_pressure: emptyStats(),
    lab_results: emptyStats(),
    daily_nutrition: emptyStats(),
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

export async function importSleepCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);
  const records: SleepSessionInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const wakeDate = parseDateOnly(getCol(row, 'Date', 'date'));
    const startRaw = getCol(row, 'Start Time', 'start_time', 'started_at');
    const endRaw = getCol(row, 'End Time', 'end_time', 'ended_at');

    if (!wakeDate || !startRaw || !endRaw) {
      skipped += 1;
      continue;
    }

    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const source = getCol(row, 'Source', 'source', 'App') || 'health_connect';

    let startedAt = parseDateTimeToUtcIso(startRaw, timezone);
    let endedAt = parseDateTimeToUtcIso(endRaw, timezone);

    if (!startedAt || !endedAt) {
      const startMin = parseTimeToMinutes(startRaw);
      const endMin = parseTimeToMinutes(endRaw);
      if (startMin === null || endMin === null) {
        skipped += 1;
        continue;
      }
      // If start time is later than end time (e.g. 23:48 -> 06:04), sleep started on the previous day
      const startDate = startMin > endMin ? addDays(wakeDate, -1) : wakeDate;
      startedAt = localDateTimeToUtcIso(startDate, startRaw, timezone);
      endedAt = localDateTimeToUtcIso(wakeDate, endRaw, timezone);
    }

    const lightMin = parseNum(getCol(row, 'Light (min)', 'Light', 'light_min')) ?? 0;
    const deepMin = parseNum(getCol(row, 'Deep (min)', 'Deep', 'deep_min')) ?? 0;
    const remMin = parseNum(getCol(row, 'REM (min)', 'REM', 'rem_min')) ?? 0;
    const awakeMin = parseNum(getCol(row, 'Awake (min)', 'Awake', 'awake_min')) ?? 0;

    records.push({
      sleep_date: wakeDate,
      source,
      timezone,
      started_at: startedAt,
      ended_at: endedAt,
      light_min: Math.round(lightMin),
      deep_min: Math.round(deepMin),
      rem_min: Math.round(remMin),
      awake_min: Math.round(awakeMin),
    });
  }

  const sleepStats = await upsertSleepSessions(db, userId, records);
  sleepStats.skipped += skipped;

  const details = {
    daily_activity: emptyStats(),
    workouts: emptyStats(),
    sleep_sessions: sleepStats,
    body_measurements: emptyStats(),
    blood_pressure: emptyStats(),
    lab_results: emptyStats(),
    daily_nutrition: emptyStats(),
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

export async function importBodyMeasurementsCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);
  const records: BodyMeasurementInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const dtRaw = getCol(row, 'Date/Time', 'DateTime', 'Date', 'measured_at');
    if (!dtRaw) {
      skipped += 1;
      continue;
    }
    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const source = getCol(row, 'Source', 'source', 'App') || 'health_connect';
    const measuredAt = parseDateTimeToUtcIso(dtRaw, timezone);
    if (!measuredAt) {
      skipped += 1;
      continue;
    }

    const weightKg = parseNum(getCol(row, 'Weight (kg)', 'Weight', 'weight_kg'));
    const bodyFatPct = parseNum(getCol(row, 'Body Fat (%)', 'Body Fat', 'body_fat_pct'));
    const boneMassKg = parseNum(getCol(row, 'Bone mass (kg)', 'Bone Mass (kg)', 'bone_mass_kg'));
    const heightM = parseNum(getCol(row, 'Height (m)', 'Height', 'height_m'));
    const leanBodyMassKg = parseNum(
      getCol(row, 'Lean body mass (kg)', 'Lean Body Mass (kg)', 'lean_body_mass_kg'),
    );

    records.push({
      measured_at: measuredAt,
      source,
      timezone,
      weight_kg: weightKg,
      body_fat_pct: bodyFatPct,
      bone_mass_kg: boneMassKg,
      height_m: heightM,
      lean_body_mass_kg: leanBodyMassKg,
    });
  }

  const bodyStats = await upsertBodyMeasurements(db, userId, records);
  bodyStats.skipped += skipped;

  const details = {
    daily_activity: emptyStats(),
    workouts: emptyStats(),
    sleep_sessions: emptyStats(),
    body_measurements: bodyStats,
    blood_pressure: emptyStats(),
    lab_results: emptyStats(),
    daily_nutrition: emptyStats(),
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

export async function importBloodPressureCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);
  const records: BloodPressureInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const dtRaw = getCol(row, 'Date/Time', 'DateTime', 'Date', 'measured_at');
    if (!dtRaw) {
      skipped += 1;
      continue;
    }
    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const source = getCol(row, 'Source', 'source', 'App') || 'health_connect';
    const measuredAt = parseDateTimeToUtcIso(dtRaw, timezone);
    if (!measuredAt) {
      skipped += 1;
      continue;
    }

    const sysRaw = parseNum(getCol(row, 'Systolic (mmHg)', 'Systolic', 'systolic_mmhg'));
    const diaRaw = parseNum(getCol(row, 'Diastolic (mmHg)', 'Diastolic', 'diastolic_mmhg'));
    const pulseRaw = parseNum(
      getCol(row, 'Pulse (bpm)', 'Heart Rate (bpm)', 'Pulse', 'pulse_bpm'),
    );
    const notes = getCol(row, 'Notes', 'notes') ?? null;

    if (sysRaw === null || diaRaw === null) {
      skipped += 1;
      continue;
    }

    const systolic = Math.round(sysRaw);
    const diastolic = Math.round(diaRaw);
    const pulse = pulseRaw !== null ? Math.round(pulseRaw) : null;

    if (
      systolic < 40 ||
      systolic > 300 ||
      diastolic < 20 ||
      diastolic > 200 ||
      systolic <= diastolic ||
      (pulse !== null && (pulse < 20 || pulse > 300))
    ) {
      skipped += 1;
      continue;
    }

    records.push({
      measured_at: measuredAt,
      source,
      timezone,
      systolic_mmhg: systolic,
      diastolic_mmhg: diastolic,
      pulse_bpm: pulse,
      notes,
    });
  }

  const bpStats = await upsertBloodPressureRecords(db, userId, records);
  bpStats.skipped += skipped;

  const details = {
    daily_activity: emptyStats(),
    workouts: emptyStats(),
    sleep_sessions: emptyStats(),
    body_measurements: emptyStats(),
    blood_pressure: bpStats,
    lab_results: emptyStats(),
    daily_nutrition: emptyStats(),
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

export async function importLabResultsCsv(
  db: DbClient,
  userId: string,
  csvText: string,
): Promise<BatchSyncResult> {
  const defaultTz = await getUserTimezone(db, userId);
  const { rows } = parseCsv(csvText);
  const records: LabResultInput[] = [];
  let skipped = 0;

  for (const row of rows) {
    const dtRaw = getCol(row, 'Date/Time', 'DateTime', 'Tested At', 'Date', 'tested_at');
    const name = getCol(row, 'Name', 'Biomarker', 'Test', 'Analysis', 'name');
    const valueRaw = parseNum(getCol(row, 'Value', 'Result', 'value'));
    const unit = getCol(row, 'Unit', 'Units', 'unit');

    if (!dtRaw || !name || valueRaw === null || !unit) {
      skipped += 1;
      continue;
    }

    const timezone = normalizeTimezone(
      getCol(row, 'Time Zone', 'Timezone', 'timezone'),
      defaultTz,
    );
    const testedAt = parseDateTimeToUtcIso(dtRaw, timezone);
    if (!testedAt) {
      skipped += 1;
      continue;
    }

    const refMin = parseNum(getCol(row, 'Reference Min', 'Ref Min', 'reference_min'));
    const refMax = parseNum(getCol(row, 'Reference Max', 'Ref Max', 'reference_max'));
    if (refMin !== null && refMax !== null && refMin > refMax) {
      skipped += 1;
      continue;
    }

    const category = getCol(row, 'Category', 'category') ?? null;
    const laboratory = getCol(row, 'Laboratory', 'Lab', 'laboratory') ?? null;
    const notes = getCol(row, 'Notes', 'notes') ?? null;
    const source = getCol(row, 'Source', 'source') || 'csv_import';

    records.push({
      name,
      tested_at: testedAt,
      timezone,
      value: valueRaw,
      unit,
      reference_min: refMin,
      reference_max: refMax,
      category,
      laboratory,
      notes,
      source,
    });
  }

  const labStats = await upsertLabResults(db, userId, records);
  labStats.skipped += skipped;

  const details = {
    daily_activity: emptyStats(),
    workouts: emptyStats(),
    sleep_sessions: emptyStats(),
    body_measurements: emptyStats(),
    blood_pressure: emptyStats(),
    lab_results: labStats,
    daily_nutrition: emptyStats(),
    meals: emptyStats(),
  };

  return {
    totals: sumStats(Object.values(details)),
    details,
  };
}

export async function importCsvByType(
  db: DbClient,
  userId: string,
  type: CsvImportType,
  csvText: string,
): Promise<BatchSyncResult> {
  if (!csvText.trim()) {
    throw new BadRequestError('CSV payload is empty');
  }
  switch (type) {
    case 'nutrition':
      return importNutritionCsv(db, userId, csvText);
    case 'activity':
      return importActivityCsv(db, userId, csvText);
    case 'sleep':
      return importSleepCsv(db, userId, csvText);
    case 'body_measurements':
      return importBodyMeasurementsCsv(db, userId, csvText);
    case 'blood_pressure':
      return importBloodPressureCsv(db, userId, csvText);
    case 'lab_results':
      return importLabResultsCsv(db, userId, csvText);
  }
}
