import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------
// 5.1 Users & Tokens
// ---------------------------------------------------------------------------

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name'),
  defaultTimezone: text('default_timezone').notNull().default('UTC'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const refreshTokens = sqliteTable(
  'refresh_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    deviceName: text('device_name'),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_refresh_tokens_user_id').on(table.userId)],
);

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenPrefix: text('token_prefix'),
    tokenHash: text('token_hash').notNull().unique(),
    scopes: text('scopes').notNull(),
    lastUsedAt: text('last_used_at'),
    expiresAt: text('expires_at'),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (table) => [index('idx_api_tokens_user_id').on(table.userId)],
);

export const oauthClients = sqliteTable('oauth_clients', {
  clientId: text('client_id').primaryKey(),
  clientSecretHash: text('client_secret_hash'),
  clientName: text('client_name'),
  clientUri: text('client_uri'),
  logoUri: text('logo_uri'),
  redirectUris: text('redirect_uris').notNull(),
  grantTypes: text('grant_types').notNull().default('["authorization_code","refresh_token"]'),
  responseTypes: text('response_types').notNull().default('["code"]'),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method').notNull().default('none'),
  scope: text('scope'),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
});

export const oauthCimdCache = sqliteTable('oauth_cimd_cache', {
  clientId: text('client_id').primaryKey(),
  metadataJson: text('metadata_json').notNull(),
  expiresAt: text('expires_at').notNull(),
  fetchedAt: text('fetched_at').notNull(),
});

export const oauthAuthorizationCodes = sqliteTable(
  'oauth_authorization_codes',
  {
    codeHash: text('code_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
    scope: text('scope').notNull().default('mcp'),
    resource: text('resource'),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_oauth_auth_codes_user_id').on(table.userId)],
);

// ---------------------------------------------------------------------------
// 5.2 Nutrition (Meals & Daily Sync)
// ---------------------------------------------------------------------------

export const meals = sqliteTable(
  'meals',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eatenAt: text('eaten_at').notNull(),
    mealDate: text('meal_date').notNull(),
    timezone: text('timezone').notNull(),
    mealType: text('meal_type').notNull(),
    title: text('title'),
    notes: text('notes'),
    source: text('source').notNull().default('manual'),
    externalId: text('external_id'),
    totalWeightG: real('total_weight_g').notNull().default(0),
    totalCaloriesKcal: real('total_calories_kcal').notNull().default(0),
    totalProteinG: real('total_protein_g').notNull().default(0),
    totalFatG: real('total_fat_g').notNull().default(0),
    totalCarbsG: real('total_carbs_g').notNull().default(0),
    totalFiberG: real('total_fiber_g').notNull().default(0),
    totalSugarG: real('total_sugar_g').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_meals_user_date').on(table.userId, table.mealDate),
    uniqueIndex('uq_meals_user_source_external')
      .on(table.userId, table.source, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
  ],
);

export const mealItems = sqliteTable(
  'meal_items',
  {
    id: text('id').primaryKey(),
    mealId: text('meal_id')
      .notNull()
      .references(() => meals.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    weightG: real('weight_g').notNull(),
    caloriesKcal: real('calories_kcal').notNull(),
    proteinG: real('protein_g').notNull().default(0),
    fatG: real('fat_g').notNull().default(0),
    carbsG: real('carbs_g').notNull().default(0),
    fiberG: real('fiber_g').default(0),
    sugarG: real('sugar_g').default(0),
    saturatedFatG: real('saturated_fat_g').default(0),
    transFatG: real('trans_fat_g').default(0),
    cholesterolG: real('cholesterol_g').default(0),
    sodiumG: real('sodium_g').default(0),
    potassiumG: real('potassium_g').default(0),
    calciumG: real('calcium_g').default(0),
    ironG: real('iron_g').default(0),
    vitaminAG: real('vitamin_a_g').default(0),
    vitaminCG: real('vitamin_c_g').default(0),
    vitaminDG: real('vitamin_d_g').default(0),
  },
  (table) => [index('idx_meal_items_meal_id').on(table.mealId)],
);

export const dailyNutritionSync = sqliteTable(
  'daily_nutrition_sync',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    source: text('source').notNull(),
    timezone: text('timezone').notNull(),
    caloriesKcal: real('calories_kcal').notNull().default(0),
    proteinG: real('protein_g').notNull().default(0),
    fatG: real('fat_g').notNull().default(0),
    carbsG: real('carbs_g').notNull().default(0),
    fiberG: real('fiber_g').default(0),
    sugarG: real('sugar_g').default(0),
    saturatedFatG: real('saturated_fat_g').default(0),
    transFatG: real('trans_fat_g').default(0),
    cholesterolG: real('cholesterol_g').default(0),
    sodiumG: real('sodium_g').default(0),
    potassiumG: real('potassium_g').default(0),
    calciumG: real('calcium_g').default(0),
    ironG: real('iron_g').default(0),
    vitaminAG: real('vitamin_a_g').default(0),
    vitaminCG: real('vitamin_c_g').default(0),
    vitaminDG: real('vitamin_d_g').default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_daily_nutrition_sync_user_date_source').on(
      table.userId,
      table.date,
      table.source,
    ),
    index('idx_daily_nutrition_sync_user_date').on(table.userId, table.date),
  ],
);

// ---------------------------------------------------------------------------
// 5.3 Activity & Workouts
// ---------------------------------------------------------------------------

export const dailyActivity = sqliteTable(
  'daily_activity',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    source: text('source').notNull(),
    timezone: text('timezone').notNull(),
    steps: integer('steps').notNull().default(0),
    distanceM: real('distance_m').notNull().default(0),
    elevationM: real('elevation_m'),
    floorsClimbed: real('floors_climbed'),
    totalCaloriesKcal: real('total_calories_kcal'),
    activeCaloriesKcal: real('active_calories_kcal'),
    speedMinMps: real('speed_min_mps'),
    speedMaxMps: real('speed_max_mps'),
    speedAvgMps: real('speed_avg_mps'),
    powerMinW: real('power_min_w'),
    powerMaxW: real('power_max_w'),
    powerAvgW: real('power_avg_w'),
    vo2MaxMin: real('vo2_max_min'),
    vo2MaxMax: real('vo2_max_max'),
    vo2MaxAvg: real('vo2_max_avg'),
    wheelchairPushes: integer('wheelchair_pushes'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_daily_activity_user_date_source').on(
      table.userId,
      table.date,
      table.source,
    ),
    index('idx_daily_activity_user_date').on(table.userId, table.date),
  ],
);

export const workouts = sqliteTable(
  'workouts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    activityDate: text('activity_date').notNull(),
    source: text('source').notNull(),
    timezone: text('timezone').notNull(),
    startedAt: text('started_at').notNull(),
    exerciseName: text('exercise_name').notNull(),
    durationMin: real('duration_min').notNull(),
    caloriesKcal: real('calories_kcal'),
    distanceM: real('distance_m'),
    speedMinMps: real('speed_min_mps'),
    speedMaxMps: real('speed_max_mps'),
    speedAvgMps: real('speed_avg_mps'),
    powerAvgW: real('power_avg_w'),
    externalId: text('external_id'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_workouts_user_source_started_exercise').on(
      table.userId,
      table.source,
      table.startedAt,
      table.exerciseName,
    ),
    index('idx_workouts_user_date').on(table.userId, table.activityDate),
  ],
);

// ---------------------------------------------------------------------------
// 5.4 Sleep
// ---------------------------------------------------------------------------

export const sleepSessions = sqliteTable(
  'sleep_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sleepDate: text('sleep_date').notNull(),
    source: text('source').notNull(),
    timezone: text('timezone').notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at').notNull(),
    lightMin: integer('light_min').notNull().default(0),
    deepMin: integer('deep_min').notNull().default(0),
    remMin: integer('rem_min').notNull().default(0),
    awakeMin: integer('awake_min').notNull().default(0),
    totalSleepMin: integer('total_sleep_min').notNull(),
    inBedMin: integer('in_bed_min').notNull(),
    efficiencyPct: real('efficiency_pct').notNull(),
    isNap: integer('is_nap').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_sleep_sessions_user_source_started_ended').on(
      table.userId,
      table.source,
      table.startedAt,
      table.endedAt,
    ),
    index('idx_sleep_sessions_user_date').on(table.userId, table.sleepDate),
  ],
);

// ---------------------------------------------------------------------------
// 5.5 Body Measurements
// ---------------------------------------------------------------------------

export const bodyMeasurements = sqliteTable(
  'body_measurements',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    measuredAt: text('measured_at').notNull(),
    measureDate: text('measure_date').notNull(),
    source: text('source').notNull(),
    timezone: text('timezone').notNull(),
    weightKg: real('weight_kg'),
    bodyFatPct: real('body_fat_pct'),
    boneMassKg: real('bone_mass_kg'),
    heightM: real('height_m'),
    leanBodyMassKg: real('lean_body_mass_kg'),
    bmi: real('bmi'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_body_measurements_user_source_measured').on(
      table.userId,
      table.source,
      table.measuredAt,
    ),
    index('idx_body_measurements_user_date').on(table.userId, table.measureDate),
  ],
);

// ---------------------------------------------------------------------------
// 5.6 Blood Pressure
// ---------------------------------------------------------------------------

export const bloodPressureRecords = sqliteTable(
  'blood_pressure_records',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    measuredAt: text('measured_at').notNull(),
    measureDate: text('measure_date').notNull(),
    source: text('source').notNull().default('manual'),
    timezone: text('timezone').notNull(),
    systolicMmhg: integer('systolic_mmhg').notNull(),
    diastolicMmhg: integer('diastolic_mmhg').notNull(),
    pulseBpm: integer('pulse_bpm'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_blood_pressure_user_source_measured').on(
      table.userId,
      table.source,
      table.measuredAt,
    ),
    index('idx_blood_pressure_user_date').on(table.userId, table.measureDate),
  ],
);

// ---------------------------------------------------------------------------
// 5.7 Lab Results & Biomarker Catalog
// ---------------------------------------------------------------------------

export const labBiomarkers = sqliteTable(
  'lab_biomarkers',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    canonicalName: text('canonical_name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    aliasesJson: text('aliases_json').notNull().default('[]'),
    defaultUnit: text('default_unit').notNull(),
    category: text('category'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_lab_biomarkers_user_norm_name').on(table.userId, table.normalizedName),
    index('idx_lab_biomarkers_user_category').on(table.userId, table.category),
  ],
);

export const labResults = sqliteTable(
  'lab_results',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    biomarkerId: text('biomarker_id')
      .notNull()
      .references(() => labBiomarkers.id, { onDelete: 'cascade' }),
    rawName: text('raw_name').notNull(),
    testedAt: text('tested_at').notNull(),
    testDate: text('test_date').notNull(),
    timezone: text('timezone').notNull(),
    value: real('value').notNull(),
    unit: text('unit').notNull(),
    referenceMin: real('reference_min'),
    referenceMax: real('reference_max'),
    laboratory: text('laboratory'),
    notes: text('notes'),
    source: text('source').notNull().default('manual'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_lab_results_user_biomarker_source_tested').on(
      table.userId,
      table.biomarkerId,
      table.source,
      table.testedAt,
    ),
    index('idx_lab_results_user_date').on(table.userId, table.testDate),
    index('idx_lab_results_user_biomarker_tested').on(
      table.userId,
      table.biomarkerId,
      table.testedAt,
    ),
  ],
);
