import { z } from '@hono/zod-openapi';

export const DateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date format')
  .openapi({ example: '2026-12-10' });

export const IsoTimestampSchema = z
  .string()
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Expected valid ISO 8601 timestamp')
  .openapi({ example: '2026-12-10T13:15:00+07:00' });

export const MealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'other']);

export const AuthScopeSchema = z.enum(['read', 'write', 'mcp']);

export const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export const UpsertStatsSchema = z.object({
  inserted: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
});

export const MealItemInputSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(1000).nullable().optional(),
  weight_g: z.number().nonnegative(),
  calories_kcal: z.number().nonnegative(),
  protein_g: z.number().nonnegative().optional().default(0),
  fat_g: z.number().nonnegative().optional().default(0),
  carbs_g: z.number().nonnegative().optional().default(0),
  fiber_g: z.number().nonnegative().nullable().optional(),
  sugar_g: z.number().nonnegative().nullable().optional(),
  saturated_fat_g: z.number().nonnegative().nullable().optional(),
  trans_fat_g: z.number().nonnegative().nullable().optional(),
  cholesterol_g: z.number().nonnegative().nullable().optional(),
  sodium_g: z.number().nonnegative().nullable().optional(),
  potassium_g: z.number().nonnegative().nullable().optional(),
  calcium_g: z.number().nonnegative().nullable().optional(),
  iron_g: z.number().nonnegative().nullable().optional(),
  vitamin_a_g: z.number().nonnegative().nullable().optional(),
  vitamin_c_g: z.number().nonnegative().nullable().optional(),
  vitamin_d_g: z.number().nonnegative().nullable().optional(),
});

export const CreateMealSchema = z.object({
  eaten_at: IsoTimestampSchema.optional(),
  meal_date: DateStringSchema.optional(),
  timezone: z.string().max(64).optional(),
  meal_type: MealTypeSchema,
  title: z.string().max(250).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  source: z.string().max(100).optional(),
  external_id: z.string().max(200).nullable().optional(),
  items: z.array(MealItemInputSchema).min(1),
});

export const UpdateMealSchema = z.object({
  eaten_at: IsoTimestampSchema.optional(),
  meal_date: DateStringSchema.optional(),
  timezone: z.string().max(64).optional(),
  meal_type: MealTypeSchema.optional(),
  title: z.string().max(250).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  items: z.array(MealItemInputSchema).min(1).optional(),
});

export const DailyNutritionInputSchema = z.object({
  date: DateStringSchema,
  source: z.string().max(120).optional(),
  timezone: z.string().max(64).optional(),
  calories_kcal: z.number().nonnegative(),
  protein_g: z.number().nonnegative(),
  fat_g: z.number().nonnegative(),
  carbs_g: z.number().nonnegative(),
  fiber_g: z.number().nonnegative().nullable().optional(),
  sugar_g: z.number().nonnegative().nullable().optional(),
  saturated_fat_g: z.number().nonnegative().nullable().optional(),
  trans_fat_g: z.number().nonnegative().nullable().optional(),
  cholesterol_g: z.number().nonnegative().nullable().optional(),
  sodium_g: z.number().nonnegative().nullable().optional(),
  potassium_g: z.number().nonnegative().nullable().optional(),
  calcium_g: z.number().nonnegative().nullable().optional(),
  iron_g: z.number().nonnegative().nullable().optional(),
  vitamin_a_g: z.number().nonnegative().nullable().optional(),
  vitamin_c_g: z.number().nonnegative().nullable().optional(),
  vitamin_d_g: z.number().nonnegative().nullable().optional(),
});

export const DailyActivityInputSchema = z.object({
  date: DateStringSchema,
  source: z.string().max(120).optional(),
  timezone: z.string().max(64).optional(),
  steps: z.number().int().nonnegative().optional(),
  distance_m: z.number().nonnegative().optional(),
  elevation_m: z.number().nullable().optional(),
  floors_climbed: z.number().nonnegative().nullable().optional(),
  total_calories_kcal: z.number().nonnegative().nullable().optional(),
  active_calories_kcal: z.number().nonnegative().nullable().optional(),
  speed_min_mps: z.number().nonnegative().nullable().optional(),
  speed_max_mps: z.number().nonnegative().nullable().optional(),
  speed_avg_mps: z.number().nonnegative().nullable().optional(),
  power_min_w: z.number().nonnegative().nullable().optional(),
  power_max_w: z.number().nonnegative().nullable().optional(),
  power_avg_w: z.number().nonnegative().nullable().optional(),
  vo2_max_min: z.number().nonnegative().nullable().optional(),
  vo2_max_max: z.number().nonnegative().nullable().optional(),
  vo2_max_avg: z.number().nonnegative().nullable().optional(),
  wheelchair_pushes: z.number().int().nonnegative().nullable().optional(),
});

export const WorkoutInputSchema = z.object({
  activity_date: DateStringSchema.optional(),
  source: z.string().max(120).optional(),
  timezone: z.string().max(64).optional(),
  started_at: IsoTimestampSchema,
  exercise_name: z.string().min(1).max(200),
  duration_min: z.number().nonnegative(),
  calories_kcal: z.number().nonnegative().nullable().optional(),
  distance_m: z.number().nonnegative().nullable().optional(),
  speed_min_mps: z.number().nonnegative().nullable().optional(),
  speed_max_mps: z.number().nonnegative().nullable().optional(),
  speed_avg_mps: z.number().nonnegative().nullable().optional(),
  power_avg_w: z.number().nonnegative().nullable().optional(),
  external_id: z.string().max(200).nullable().optional(),
});

export const SleepSessionInputSchema = z.object({
  sleep_date: DateStringSchema.optional(),
  source: z.string().max(120).optional(),
  timezone: z.string().max(64).optional(),
  started_at: IsoTimestampSchema,
  ended_at: IsoTimestampSchema,
  light_min: z.number().int().nonnegative().optional(),
  deep_min: z.number().int().nonnegative().optional(),
  rem_min: z.number().int().nonnegative().optional(),
  awake_min: z.number().int().nonnegative().optional(),
  is_nap: z.boolean().optional(),
});

export const BodyMeasurementInputSchema = z.object({
  measured_at: IsoTimestampSchema.optional(),
  measure_date: DateStringSchema.optional(),
  source: z.string().max(120).optional(),
  timezone: z.string().max(64).optional(),
  weight_kg: z.number().positive().nullable().optional(),
  body_fat_pct: z.number().min(0).max(100).nullable().optional(),
  bone_mass_kg: z.number().positive().nullable().optional(),
  height_m: z.number().positive().max(3).nullable().optional(),
  lean_body_mass_kg: z.number().positive().nullable().optional(),
});

export const BloodPressureInputSchema = z
  .object({
    measured_at: IsoTimestampSchema.optional(),
    measure_date: DateStringSchema.optional(),
    source: z.string().max(120).optional(),
    timezone: z.string().max(64).optional(),
    systolic_mmhg: z.number().int().min(40).max(300),
    diastolic_mmhg: z.number().int().min(20).max(200),
    pulse_bpm: z.number().int().min(20).max(300).nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .refine((v) => v.systolic_mmhg > v.diastolic_mmhg, {
    message: 'systolic_mmhg must be greater than diastolic_mmhg',
    path: ['systolic_mmhg'],
  });

export const UpdateBloodPressureSchema = z
  .object({
    measured_at: IsoTimestampSchema.optional(),
    measure_date: DateStringSchema.optional(),
    timezone: z.string().max(64).optional(),
    systolic_mmhg: z.number().int().min(40).max(300).optional(),
    diastolic_mmhg: z.number().int().min(20).max(200).optional(),
    pulse_bpm: z.number().int().min(20).max(300).nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.systolic_mmhg === undefined ||
      v.diastolic_mmhg === undefined ||
      v.systolic_mmhg > v.diastolic_mmhg,
    {
      message: 'systolic_mmhg must be greater than diastolic_mmhg',
      path: ['systolic_mmhg'],
    },
  );

export const LabStatusSchema = z.enum(['low', 'normal', 'high']).nullable();

export const LabResultInputSchema = z
  .object({
    biomarker_id: z.string().min(1).optional(),
    name: z.string().min(1).max(200).optional(),
    tested_at: IsoTimestampSchema.optional(),
    test_date: DateStringSchema.optional(),
    timezone: z.string().max(64).optional(),
    value: z.number().finite(),
    unit: z.string().min(1).max(64),
    reference_min: z.number().finite().nullable().optional(),
    reference_max: z.number().finite().nullable().optional(),
    category: z.string().max(120).nullable().optional(),
    aliases: z.array(z.string().min(1).max(200)).optional(),
    laboratory: z.string().max(200).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    source: z.string().max(120).optional(),
  })
  .refine((v) => Boolean(v.biomarker_id || (v.name && v.name.trim().length > 0)), {
    message: 'Either biomarker_id or name is required',
    path: ['name'],
  })
  .refine(
    (v) =>
      v.reference_min === undefined ||
      v.reference_min === null ||
      v.reference_max === undefined ||
      v.reference_max === null ||
      v.reference_min <= v.reference_max,
    {
      message: 'reference_min must be less than or equal to reference_max',
      path: ['reference_min'],
    },
  );

export const BatchSyncInputSchema = z.object({
  daily_activity: z.array(DailyActivityInputSchema).optional(),
  workouts: z.array(WorkoutInputSchema).optional(),
  sleep_sessions: z.array(SleepSessionInputSchema).optional(),
  body_measurements: z.array(BodyMeasurementInputSchema).optional(),
  blood_pressure: z.array(BloodPressureInputSchema).optional(),
  lab_results: z.array(LabResultInputSchema).optional(),
  daily_nutrition: z.array(DailyNutritionInputSchema).optional(),
  meals: z.array(CreateMealSchema).optional(),
});

export const BatchSyncResultSchema = z.object({
  totals: UpsertStatsSchema,
  details: z.object({
    daily_activity: UpsertStatsSchema,
    workouts: UpsertStatsSchema,
    sleep_sessions: UpsertStatsSchema,
    body_measurements: UpsertStatsSchema,
    blood_pressure: UpsertStatsSchema,
    lab_results: UpsertStatsSchema,
    daily_nutrition: UpsertStatsSchema,
    meals: UpsertStatsSchema,
  }),
});

export const CsvImportTypeSchema = z.enum([
  'nutrition',
  'activity',
  'sleep',
  'body_measurements',
  'blood_pressure',
  'lab_results',
]);

export const MealItemDtoSchema = z.object({
  id: z.string(),
  meal_id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  weight_g: z.number(),
  calories_kcal: z.number(),
  protein_g: z.number(),
  fat_g: z.number(),
  carbs_g: z.number(),
  fiber_g: z.number().nullable(),
  sugar_g: z.number().nullable(),
  saturated_fat_g: z.number().nullable(),
  trans_fat_g: z.number().nullable(),
  cholesterol_g: z.number().nullable(),
  sodium_g: z.number().nullable(),
  potassium_g: z.number().nullable(),
  calcium_g: z.number().nullable(),
  iron_g: z.number().nullable(),
  vitamin_a_g: z.number().nullable(),
  vitamin_c_g: z.number().nullable(),
  vitamin_d_g: z.number().nullable(),
});

export const MealDtoSchema = z.object({
  id: z.string(),
  eaten_at: z.string(),
  meal_date: z.string(),
  timezone: z.string(),
  meal_type: MealTypeSchema,
  title: z.string().nullable(),
  notes: z.string().nullable(),
  source: z.string(),
  external_id: z.string().nullable(),
  total_weight_g: z.number(),
  total_calories_kcal: z.number(),
  total_protein_g: z.number(),
  total_fat_g: z.number(),
  total_carbs_g: z.number(),
  total_fiber_g: z.number(),
  total_sugar_g: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
  items: z.array(MealItemDtoSchema),
});

export const DailyActivityDtoSchema = z.object({
  id: z.string(),
  date: z.string(),
  source: z.string(),
  timezone: z.string(),
  steps: z.number().int(),
  distance_m: z.number(),
  elevation_m: z.number().nullable(),
  floors_climbed: z.number().nullable(),
  total_calories_kcal: z.number().nullable(),
  active_calories_kcal: z.number().nullable(),
  speed_min_mps: z.number().nullable(),
  speed_max_mps: z.number().nullable(),
  speed_avg_mps: z.number().nullable(),
  power_min_w: z.number().nullable(),
  power_max_w: z.number().nullable(),
  power_avg_w: z.number().nullable(),
  vo2_max_min: z.number().nullable(),
  vo2_max_max: z.number().nullable(),
  vo2_max_avg: z.number().nullable(),
  wheelchair_pushes: z.number().int().nullable(),
  updated_at: z.string(),
});

export const WorkoutDtoSchema = z.object({
  id: z.string(),
  activity_date: z.string(),
  source: z.string(),
  timezone: z.string(),
  started_at: z.string(),
  exercise_name: z.string(),
  duration_min: z.number(),
  calories_kcal: z.number().nullable(),
  distance_m: z.number().nullable(),
  speed_min_mps: z.number().nullable(),
  speed_max_mps: z.number().nullable(),
  speed_avg_mps: z.number().nullable(),
  power_avg_w: z.number().nullable(),
  external_id: z.string().nullable(),
  created_at: z.string(),
});

export const SleepSessionDtoSchema = z.object({
  id: z.string(),
  sleep_date: z.string(),
  source: z.string(),
  timezone: z.string(),
  started_at: z.string(),
  ended_at: z.string(),
  light_min: z.number().int(),
  deep_min: z.number().int(),
  rem_min: z.number().int(),
  awake_min: z.number().int(),
  total_sleep_min: z.number().int(),
  in_bed_min: z.number().int(),
  efficiency_pct: z.number(),
  is_nap: z.boolean(),
  created_at: z.string(),
});

export const BodyMeasurementDtoSchema = z.object({
  id: z.string(),
  measured_at: z.string(),
  measure_date: z.string(),
  source: z.string(),
  timezone: z.string(),
  weight_kg: z.number().nullable(),
  body_fat_pct: z.number().nullable(),
  bone_mass_kg: z.number().nullable(),
  height_m: z.number().nullable(),
  lean_body_mass_kg: z.number().nullable(),
  bmi: z.number().nullable(),
  created_at: z.string(),
});

export const BloodPressureDtoSchema = z.object({
  id: z.string(),
  measured_at: z.string(),
  measure_date: z.string(),
  source: z.string(),
  timezone: z.string(),
  systolic_mmhg: z.number().int(),
  diastolic_mmhg: z.number().int(),
  pulse_bpm: z.number().int().nullable(),
  notes: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const UpdateLabResultSchema = z
  .object({
    biomarker_id: z.string().min(1).optional(),
    raw_name: z.string().min(1).max(200).optional(),
    tested_at: IsoTimestampSchema.optional(),
    test_date: DateStringSchema.optional(),
    timezone: z.string().max(64).optional(),
    value: z.number().finite().optional(),
    unit: z.string().min(1).max(64).optional(),
    reference_min: z.number().finite().nullable().optional(),
    reference_max: z.number().finite().nullable().optional(),
    laboratory: z.string().max(200).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.reference_min === undefined ||
      v.reference_min === null ||
      v.reference_max === undefined ||
      v.reference_max === null ||
      v.reference_min <= v.reference_max,
    {
      message: 'reference_min must be less than or equal to reference_max',
      path: ['reference_min'],
    },
  );

export const LabResultDtoSchema = z.object({
  id: z.string(),
  biomarker_id: z.string(),
  canonical_name: z.string(),
  raw_name: z.string(),
  category: z.string().nullable(),
  tested_at: z.string(),
  test_date: z.string(),
  timezone: z.string(),
  value: z.number(),
  unit: z.string(),
  reference_min: z.number().nullable(),
  reference_max: z.number().nullable(),
  status: LabStatusSchema,
  laboratory: z.string().nullable(),
  notes: z.string().nullable(),
  source: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const LabCatalogItemDtoSchema = z.object({
  id: z.string(),
  biomarker_id: z.string(),
  canonical_name: z.string(),
  aliases: z.array(z.string()),
  category: z.string().nullable(),
  default_unit: z.string(),
  units_used: z.array(z.string()),
  results_count: z.number().int(),
  first_tested_at: z.string().nullable(),
  first_test_date: z.string().nullable(),
  latest_tested_at: z.string().nullable(),
  latest_test_date: z.string().nullable(),
  latest_value: z.number().nullable(),
  latest_unit: z.string().nullable(),
  latest_status: LabStatusSchema,
  notes: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const UpdateLabBiomarkerSchema = z.object({
  canonical_name: z.string().min(1).max(200).optional(),
  aliases: z.array(z.string().min(1).max(200)).optional(),
  category: z.string().max(120).nullable().optional(),
  default_unit: z.string().min(1).max(64).optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const MergeLabBiomarkersSchema = z
  .object({
    source_biomarker_id: z.string().min(1),
    target_biomarker_id: z.string().min(1),
  })
  .refine((v) => v.source_biomarker_id !== v.target_biomarker_id, {
    message: 'source_biomarker_id and target_biomarker_id must be different',
    path: ['target_biomarker_id'],
  });

export const MergeLabBiomarkersResultSchema = z.object({
  merged_results: z.number().int(),
  skipped_collisions: z.number().int(),
  target: LabCatalogItemDtoSchema,
});

export const LabHistoryPointDtoSchema = z.object({
  id: z.string(),
  tested_at: z.string(),
  test_date: z.string(),
  value: z.number(),
  unit: z.string(),
  reference_min: z.number().nullable(),
  reference_max: z.number().nullable(),
  status: LabStatusSchema,
  laboratory: z.string().nullable(),
  raw_name: z.string(),
  notes: z.string().nullable(),
});

export const LabBiomarkerStatsDtoSchema = z.object({
  unit: z.string().nullable(),
  min_value: z.number().nullable(),
  max_value: z.number().nullable(),
  avg_value: z.number().nullable(),
  first_value: z.number().nullable(),
  latest_value: z.number().nullable(),
  delta_from_first: z.number().nullable(),
  delta_from_previous: z.number().nullable(),
  pct_change_from_first: z.number().nullable(),
  pct_change_from_previous: z.number().nullable(),
});

export const LabBiomarkerAnalyticsDtoSchema = z.object({
  biomarker_id: z.string(),
  canonical_name: z.string(),
  aliases: z.array(z.string()),
  category: z.string().nullable(),
  default_unit: z.string(),
  units_used: z.array(z.string()),
  unit_consistent: z.boolean(),
  results_count: z.number().int(),
  latest: LabHistoryPointDtoSchema.nullable(),
  stats: LabBiomarkerStatsDtoSchema,
  history: z.array(LabHistoryPointDtoSchema),
});

export const LabAnalyticsResponseSchema = z.object({
  from: z.string().nullable(),
  to: z.string().nullable(),
  biomarkers_count: z.number().int(),
  total_results: z.number().int(),
  biomarkers: z.array(LabBiomarkerAnalyticsDtoSchema),
});

export function parseBoolQuery(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === '') return defaultValue;
  const v = value.toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return defaultValue;
}
