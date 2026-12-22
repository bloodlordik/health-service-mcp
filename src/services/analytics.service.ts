import {
  enumerateDates,
  getPreviousPeriod,
  resolveDateRange,
  roundTo,
} from '../core/time.js';
import type { DbClient } from '../db/client.js';
import { getUserTimezone } from './auth.service.js';
import { listDailyActivity, listWorkouts } from './activity.service.js';
import { listBloodPressureRecords } from './blood-pressure.service.js';
import { listBodyMeasurements } from './body.service.js';
import {
  getLabCatalog,
  listLabResults,
  normalizeLabName,
  normalizeUnit,
  type LabResultDto,
  type LabStatus,
} from './labs.service.js';
import { listMeals, type MealType } from './meals.service.js';
import { listDailyNutrition } from './nutrition.service.js';
import { listSleepSessions } from './sleep.service.js';

export interface DailySeriesPoint {
  date: string;
  nutrition_source: 'meals' | 'daily_sync' | null;
  calories_in: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  steps: number | null;
  distance_m: number | null;
  calories_burned: number | null;
  active_calories_burned: number | null;
  workouts_count: number;
  workout_duration_min: number;
  sleep_total_min: number | null;
  sleep_in_bed_min: number | null;
  deep_min: number | null;
  rem_min: number | null;
  light_min: number | null;
  awake_min: number | null;
  sleep_efficiency_pct: number | null;
  nap_min: number;
  weight_kg: number | null;
  body_fat_pct: number | null;
  systolic_avg_mmhg: number | null;
  diastolic_avg_mmhg: number | null;
  pulse_avg_bpm: number | null;
  blood_pressure_readings_count: number;
  energy_balance_kcal: number | null;
}

export interface AnalyticsRangeParams {
  from?: string;
  to?: string;
  days?: number;
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((a, b) => a + b, 0);
  return roundTo(total / values.length, 1);
}

function sum(values: number[]): number {
  return roundTo(
    values.reduce((a, b) => a + b, 0),
    2,
  );
}

function minVal(values: number[]): number | null {
  if (values.length === 0) return null;
  return roundTo(Math.min(...values), 2);
}

function maxVal(values: number[]): number | null {
  if (values.length === 0) return null;
  return roundTo(Math.max(...values), 2);
}

function nutritionSyncPriority(source: string): number {
  if (source === 'com.sec.android.app.shealth') return 1;
  if (source.startsWith('com.android.healthconnect.phone')) return 2;
  return 3;
}

export async function getDailySeries(
  db: DbClient,
  userId: string,
  params: AnalyticsRangeParams = {},
): Promise<{ from: string; to: string; days: number; series: DailySeriesPoint[] }> {
  const tz = await getUserTimezone(db, userId);
  const { from, to } = resolveDateRange(params, tz, 14);
  const dates = enumerateDates(from, to);

  const [
    mealsRows,
    nutritionSyncRows,
    activityRows,
    workoutRows,
    sleepRows,
    bodyRows,
    bpRows,
  ] = await Promise.all([
    listMeals(db, userId, { from, to, limit: 500 }),
    listDailyNutrition(db, userId, { from, to }),
    listDailyActivity(db, userId, { from, to, deduplicate: true }),
    listWorkouts(db, userId, { from, to }),
    listSleepSessions(db, userId, { from, to, include_naps: true }),
    listBodyMeasurements(db, userId, { from, to }),
    listBloodPressureRecords(db, userId, { from, to }),
  ]);

  // Aggregate detailed meals by date
  const mealsByDate = new Map<
    string,
    {
      calories: number;
      protein: number;
      fat: number;
      carbs: number;
      fiber: number;
      sugar: number;
    }
  >();
  for (const m of mealsRows) {
    const cur = mealsByDate.get(m.meal_date) ?? {
      calories: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
      fiber: 0,
      sugar: 0,
    };
    cur.calories += m.total_calories_kcal;
    cur.protein += m.total_protein_g;
    cur.fat += m.total_fat_g;
    cur.carbs += m.total_carbs_g;
    cur.fiber += m.total_fiber_g;
    cur.sugar += m.total_sugar_g;
    mealsByDate.set(m.meal_date, cur);
  }

  // Pick single priority daily_nutrition_sync row per date
  const syncNutrByDate = new Map<string, (typeof nutritionSyncRows)[number]>();
  for (const row of nutritionSyncRows) {
    const existing = syncNutrByDate.get(row.date);
    if (!existing) {
      syncNutrByDate.set(row.date, row);
    } else if (
      nutritionSyncPriority(row.source) < nutritionSyncPriority(existing.source) ||
      (nutritionSyncPriority(row.source) === nutritionSyncPriority(existing.source) &&
        row.calories_kcal > existing.calories_kcal)
    ) {
      syncNutrByDate.set(row.date, row);
    }
  }

  const activityByDate = new Map<string, (typeof activityRows)[number]>();
  for (const row of activityRows) {
    activityByDate.set(row.date, row);
  }

  const workoutsByDate = new Map<string, { count: number; durationMin: number }>();
  for (const w of workoutRows) {
    const cur = workoutsByDate.get(w.activity_date) ?? { count: 0, durationMin: 0 };
    cur.count += 1;
    cur.durationMin += w.duration_min;
    workoutsByDate.set(w.activity_date, cur);
  }

  const sleepByDate = new Map<
    string,
    {
      totalSleep: number;
      inBed: number;
      deep: number;
      rem: number;
      light: number;
      awake: number;
      napMin: number;
    }
  >();
  for (const s of sleepRows) {
    const cur = sleepByDate.get(s.sleep_date) ?? {
      totalSleep: 0,
      inBed: 0,
      deep: 0,
      rem: 0,
      light: 0,
      awake: 0,
      napMin: 0,
    };
    cur.totalSleep += s.total_sleep_min;
    cur.inBed += s.in_bed_min;
    cur.deep += s.deep_min;
    cur.rem += s.rem_min;
    cur.light += s.light_min;
    cur.awake += s.awake_min;
    if (s.is_nap) cur.napMin += s.total_sleep_min;
    sleepByDate.set(s.sleep_date, cur);
  }

  // Latest measurement of the day
  const bodyByDate = new Map<string, (typeof bodyRows)[number]>();
  for (const b of bodyRows) {
    bodyByDate.set(b.measure_date, b);
  }

  // Group blood pressure readings by date
  const bpByDate = new Map<
    string,
    { systolic: number[]; diastolic: number[]; pulse: number[]; count: number }
  >();
  for (const r of bpRows) {
    const cur = bpByDate.get(r.measure_date) ?? {
      systolic: [],
      diastolic: [],
      pulse: [],
      count: 0,
    };
    cur.systolic.push(r.systolic_mmhg);
    cur.diastolic.push(r.diastolic_mmhg);
    if (r.pulse_bpm !== null) cur.pulse.push(r.pulse_bpm);
    cur.count += 1;
    bpByDate.set(r.measure_date, cur);
  }

  const series: DailySeriesPoint[] = dates.map((date) => {
    const mealAgg = mealsByDate.get(date);
    const syncAgg = syncNutrByDate.get(date);
    const act = activityByDate.get(date);
    const wAgg = workoutsByDate.get(date);
    const slp = sleepByDate.get(date);
    const body = bodyByDate.get(date);
    const bp = bpByDate.get(date);

    let nutritionSource: 'meals' | 'daily_sync' | null = null;
    let caloriesIn: number | null = null;
    let proteinG: number | null = null;
    let fatG: number | null = null;
    let carbsG: number | null = null;
    let fiberG: number | null = null;
    let sugarG: number | null = null;

    // Priority rule: detailed meals win over daily_nutrition_sync to prevent double counting
    if (mealAgg) {
      nutritionSource = 'meals';
      caloriesIn = roundTo(mealAgg.calories, 1);
      proteinG = roundTo(mealAgg.protein, 1);
      fatG = roundTo(mealAgg.fat, 1);
      carbsG = roundTo(mealAgg.carbs, 1);
      fiberG = roundTo(mealAgg.fiber, 1);
      sugarG = roundTo(mealAgg.sugar, 1);
    } else if (syncAgg) {
      nutritionSource = 'daily_sync';
      caloriesIn = roundTo(syncAgg.calories_kcal, 1);
      proteinG = roundTo(syncAgg.protein_g, 1);
      fatG = roundTo(syncAgg.fat_g, 1);
      carbsG = roundTo(syncAgg.carbs_g, 1);
      fiberG = syncAgg.fiber_g != null ? roundTo(syncAgg.fiber_g, 1) : null;
      sugarG = syncAgg.sugar_g != null ? roundTo(syncAgg.sugar_g, 1) : null;
    }

    const caloriesBurned =
      act?.total_calories_kcal != null ? roundTo(act.total_calories_kcal, 1) : null;
    const energyBalance =
      caloriesIn !== null && caloriesBurned !== null
        ? roundTo(caloriesIn - caloriesBurned, 1)
        : null;

    return {
      date,
      nutrition_source: nutritionSource,
      calories_in: caloriesIn,
      protein_g: proteinG,
      fat_g: fatG,
      carbs_g: carbsG,
      fiber_g: fiberG,
      sugar_g: sugarG,
      steps: act ? act.steps : null,
      distance_m: act ? roundTo(act.distance_m, 1) : null,
      calories_burned: caloriesBurned,
      active_calories_burned:
        act?.active_calories_kcal != null ? roundTo(act.active_calories_kcal, 1) : null,
      workouts_count: wAgg?.count ?? 0,
      workout_duration_min: roundTo(wAgg?.durationMin ?? 0, 1),
      sleep_total_min: slp ? slp.totalSleep : null,
      sleep_in_bed_min: slp ? slp.inBed : null,
      deep_min: slp ? slp.deep : null,
      rem_min: slp ? slp.rem : null,
      light_min: slp ? slp.light : null,
      awake_min: slp ? slp.awake : null,
      sleep_efficiency_pct:
        slp && slp.inBed > 0 ? roundTo((slp.totalSleep / slp.inBed) * 100, 1) : null,
      nap_min: slp?.napMin ?? 0,
      weight_kg: body?.weight_kg ?? null,
      body_fat_pct: body?.body_fat_pct ?? null,
      systolic_avg_mmhg: bp ? avg(bp.systolic) : null,
      diastolic_avg_mmhg: bp ? avg(bp.diastolic) : null,
      pulse_avg_bpm: bp ? avg(bp.pulse) : null,
      blood_pressure_readings_count: bp?.count ?? 0,
      energy_balance_kcal: energyBalance,
    };
  });

  return { from, to, days: dates.length, series };
}

function summarizeSeriesSlice(series: DailySeriesPoint[]) {
  const calsIn = series.map((d) => d.calories_in).filter((v): v is number => v !== null);
  const protein = series.map((d) => d.protein_g).filter((v): v is number => v !== null);
  const fat = series.map((d) => d.fat_g).filter((v): v is number => v !== null);
  const carbs = series.map((d) => d.carbs_g).filter((v): v is number => v !== null);
  const fiber = series.map((d) => d.fiber_g).filter((v): v is number => v !== null);
  const sugar = series.map((d) => d.sugar_g).filter((v): v is number => v !== null);

  const steps = series.map((d) => d.steps).filter((v): v is number => v !== null);
  const distance = series.map((d) => d.distance_m).filter((v): v is number => v !== null);
  const burned = series.map((d) => d.calories_burned).filter((v): v is number => v !== null);
  const activeBurned = series
    .map((d) => d.active_calories_burned)
    .filter((v): v is number => v !== null);
  const balances = series
    .map((d) => d.energy_balance_kcal)
    .filter((v): v is number => v !== null);

  const sleepTotal = series
    .map((d) => d.sleep_total_min)
    .filter((v): v is number => v !== null);
  const deep = series.map((d) => d.deep_min).filter((v): v is number => v !== null);
  const rem = series.map((d) => d.rem_min).filter((v): v is number => v !== null);
  const light = series.map((d) => d.light_min).filter((v): v is number => v !== null);
  const awake = series.map((d) => d.awake_min).filter((v): v is number => v !== null);
  const efficiency = series
    .map((d) => d.sleep_efficiency_pct)
    .filter((v): v is number => v !== null);
  const totalSleepSum = sum(sleepTotal);
  const deepRemSum = sum(deep) + sum(rem);

  const weightPoints = series
    .filter((d) => d.weight_kg !== null)
    .map((d) => ({ date: d.date, value: d.weight_kg! }));
  const fatPoints = series
    .filter((d) => d.body_fat_pct !== null)
    .map((d) => ({ date: d.date, value: d.body_fat_pct! }));

  const systolic = series
    .map((d) => d.systolic_avg_mmhg)
    .filter((v): v is number => v !== null);
  const diastolic = series
    .map((d) => d.diastolic_avg_mmhg)
    .filter((v): v is number => v !== null);
  const pulse = series
    .map((d) => d.pulse_avg_bpm)
    .filter((v): v is number => v !== null);

  const avgProtein = avg(protein);
  const avgFat = avg(fat);
  const avgCarbs = avg(carbs);
  const macroKcal =
    (avgProtein ?? 0) * 4 + (avgFat ?? 0) * 9 + (avgCarbs ?? 0) * 4;

  const missingDataDays = {
    nutrition: series.filter((d) => d.calories_in === null).map((d) => d.date),
    activity: series.filter((d) => d.steps === null).map((d) => d.date),
    sleep: series.filter((d) => d.sleep_total_min === null).map((d) => d.date),
    body: series.filter((d) => d.weight_kg === null).map((d) => d.date),
    blood_pressure: series
      .filter((d) => d.systolic_avg_mmhg === null)
      .map((d) => d.date),
  };

  return {
    days_with_data: {
      nutrition: calsIn.length,
      activity: steps.length,
      sleep: sleepTotal.length,
      body: weightPoints.length,
      blood_pressure: systolic.length,
    },
    nutrition: {
      avg_calories_kcal: avg(calsIn),
      total_calories_kcal: sum(calsIn),
      min_calories_kcal: minVal(calsIn),
      max_calories_kcal: maxVal(calsIn),
      avg_protein_g: avgProtein,
      avg_fat_g: avgFat,
      avg_carbs_g: avgCarbs,
      avg_fiber_g: avg(fiber),
      avg_sugar_g: avg(sugar),
      macro_pct:
        macroKcal > 0
          ? {
              protein_pct: roundTo((((avgProtein ?? 0) * 4) / macroKcal) * 100, 1),
              fat_pct: roundTo((((avgFat ?? 0) * 9) / macroKcal) * 100, 1),
              carbs_pct: roundTo((((avgCarbs ?? 0) * 4) / macroKcal) * 100, 1),
            }
          : null,
    },
    activity: {
      avg_steps: avg(steps),
      total_steps: Math.round(sum(steps)),
      min_steps: minVal(steps),
      max_steps: maxVal(steps),
      avg_distance_m: avg(distance),
      total_distance_m: sum(distance),
      avg_calories_burned_kcal: avg(burned),
      avg_active_calories_kcal: avg(activeBurned),
      total_workouts: series.reduce((acc, d) => acc + d.workouts_count, 0),
      total_workout_duration_min: roundTo(
        series.reduce((acc, d) => acc + d.workout_duration_min, 0),
        1,
      ),
    },
    energy_balance: {
      avg_daily_kcal: avg(balances),
      total_kcal: sum(balances),
      days_measured: balances.length,
    },
    sleep: {
      avg_total_min: avg(sleepTotal),
      min_total_min: minVal(sleepTotal),
      max_total_min: maxVal(sleepTotal),
      avg_deep_min: avg(deep),
      avg_rem_min: avg(rem),
      avg_light_min: avg(light),
      avg_awake_min: avg(awake),
      avg_efficiency_pct: avg(efficiency),
      deep_rem_share_pct:
        totalSleepSum > 0 ? roundTo((deepRemSum / totalSleepSum) * 100, 1) : null,
      total_nap_min: Math.round(sum(series.map((d) => d.nap_min))),
    },
    body: {
      start_weight_kg: weightPoints[0]?.value ?? null,
      end_weight_kg: weightPoints[weightPoints.length - 1]?.value ?? null,
      weight_delta_kg:
        weightPoints.length >= 2
          ? roundTo(weightPoints[weightPoints.length - 1]!.value - weightPoints[0]!.value, 2)
          : null,
      avg_weight_kg: avg(weightPoints.map((p) => p.value)),
      start_body_fat_pct: fatPoints[0]?.value ?? null,
      end_body_fat_pct: fatPoints[fatPoints.length - 1]?.value ?? null,
      body_fat_delta_pct:
        fatPoints.length >= 2
          ? roundTo(fatPoints[fatPoints.length - 1]!.value - fatPoints[0]!.value, 2)
          : null,
    },
    blood_pressure: {
      total_readings: series.reduce((acc, d) => acc + d.blood_pressure_readings_count, 0),
      avg_systolic_mmhg: avg(systolic),
      min_systolic_mmhg: minVal(systolic),
      max_systolic_mmhg: maxVal(systolic),
      avg_diastolic_mmhg: avg(diastolic),
      min_diastolic_mmhg: minVal(diastolic),
      max_diastolic_mmhg: maxVal(diastolic),
      avg_pulse_bpm: avg(pulse),
      min_pulse_bpm: minVal(pulse),
      max_pulse_bpm: maxVal(pulse),
    },
    missing_data_days: missingDataDays,
  };
}

function deltaNullable(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return roundTo(current - previous, 2);
}

export async function getHealthSummary(
  db: DbClient,
  userId: string,
  params: AnalyticsRangeParams & { compare_previous_period?: boolean } = {},
) {
  const { from, to, days, series } = await getDailySeries(db, userId, params);
  const [current, labRows] = await Promise.all([
    Promise.resolve(summarizeSeriesSlice(series)),
    listLabResults(db, userId, { from, to }),
  ]);
  const labBiomarkerIds = new Set<string>();
  const labDates = new Set<string>();
  let abnormalCount = 0;
  for (const r of labRows) {
    labBiomarkerIds.add(r.biomarker_id);
    labDates.add(r.test_date);
    if (r.status === 'low' || r.status === 'high') abnormalCount += 1;
  }
  const labsSummary = {
    total_results: labRows.length,
    distinct_biomarkers: labBiomarkerIds.size,
    abnormal_count: abnormalCount,
    test_dates: Array.from(labDates).sort(),
  };

  // Half-period trend comparison
  const mid = Math.floor(series.length / 2);
  const firstHalf = mid > 0 ? summarizeSeriesSlice(series.slice(0, mid)) : null;
  const secondHalf = mid > 0 ? summarizeSeriesSlice(series.slice(mid)) : null;

  const trends =
    firstHalf && secondHalf
      ? {
          calories_in_kcal_delta: deltaNullable(
            secondHalf.nutrition.avg_calories_kcal,
            firstHalf.nutrition.avg_calories_kcal,
          ),
          steps_delta: deltaNullable(
            secondHalf.activity.avg_steps,
            firstHalf.activity.avg_steps,
          ),
          sleep_min_delta: deltaNullable(
            secondHalf.sleep.avg_total_min,
            firstHalf.sleep.avg_total_min,
          ),
          weight_kg_delta: deltaNullable(
            secondHalf.body.avg_weight_kg,
            firstHalf.body.avg_weight_kg,
          ),
          systolic_mmhg_delta: deltaNullable(
            secondHalf.blood_pressure.avg_systolic_mmhg,
            firstHalf.blood_pressure.avg_systolic_mmhg,
          ),
          diastolic_mmhg_delta: deltaNullable(
            secondHalf.blood_pressure.avg_diastolic_mmhg,
            firstHalf.blood_pressure.avg_diastolic_mmhg,
          ),
          pulse_bpm_delta: deltaNullable(
            secondHalf.blood_pressure.avg_pulse_bpm,
            firstHalf.blood_pressure.avg_pulse_bpm,
          ),
        }
      : null;

  let previousPeriod:
    | {
        from: string;
        to: string;
        summary: ReturnType<typeof summarizeSeriesSlice>;
        deltas: {
          avg_calories_kcal: number | null;
          avg_steps: number | null;
          avg_sleep_min: number | null;
          avg_weight_kg: number | null;
          avg_energy_balance_kcal: number | null;
          avg_systolic_mmhg: number | null;
          avg_diastolic_mmhg: number | null;
          avg_pulse_bpm: number | null;
        };
      }
    | undefined;

  if (params.compare_previous_period) {
    const prevRange = getPreviousPeriod(from, to);
    const prevSeries = await getDailySeries(db, userId, prevRange);
    const prevSummary = summarizeSeriesSlice(prevSeries.series);
    previousPeriod = {
      from: prevRange.from,
      to: prevRange.to,
      summary: prevSummary,
      deltas: {
        avg_calories_kcal: deltaNullable(
          current.nutrition.avg_calories_kcal,
          prevSummary.nutrition.avg_calories_kcal,
        ),
        avg_steps: deltaNullable(
          current.activity.avg_steps,
          prevSummary.activity.avg_steps,
        ),
        avg_sleep_min: deltaNullable(
          current.sleep.avg_total_min,
          prevSummary.sleep.avg_total_min,
        ),
        avg_weight_kg: deltaNullable(
          current.body.avg_weight_kg,
          prevSummary.body.avg_weight_kg,
        ),
        avg_energy_balance_kcal: deltaNullable(
          current.energy_balance.avg_daily_kcal,
          prevSummary.energy_balance.avg_daily_kcal,
        ),
        avg_systolic_mmhg: deltaNullable(
          current.blood_pressure.avg_systolic_mmhg,
          prevSummary.blood_pressure.avg_systolic_mmhg,
        ),
        avg_diastolic_mmhg: deltaNullable(
          current.blood_pressure.avg_diastolic_mmhg,
          prevSummary.blood_pressure.avg_diastolic_mmhg,
        ),
        avg_pulse_bpm: deltaNullable(
          current.blood_pressure.avg_pulse_bpm,
          prevSummary.blood_pressure.avg_pulse_bpm,
        ),
      },
    };
  }

  return {
    from,
    to,
    total_days: days,
    ...current,
    labs: labsSummary,
    trends,
    ...(previousPeriod ? { previous_period: previousPeriod } : {}),
  };
}

export async function getNutritionAnalytics(
  db: DbClient,
  userId: string,
  params: AnalyticsRangeParams = {},
) {
  const tz = await getUserTimezone(db, userId);
  const { from, to } = resolveDateRange(params, tz, 7);
  const dates = enumerateDates(from, to);

  const [mealsRows, syncRows] = await Promise.all([
    listMeals(db, userId, { from, to, limit: 500 }),
    listDailyNutrition(db, userId, { from, to }),
  ]);

  const mealsByDate = new Map<string, (typeof mealsRows)[number][]>();
  for (const m of mealsRows) {
    const arr = mealsByDate.get(m.meal_date) ?? [];
    arr.push(m);
    mealsByDate.set(m.meal_date, arr);
  }

  const syncByDate = new Map<string, (typeof syncRows)[number]>();
  for (const row of syncRows) {
    const existing = syncByDate.get(row.date);
    if (!existing || nutritionSyncPriority(row.source) < nutritionSyncPriority(existing.source)) {
      syncByDate.set(row.date, row);
    }
  }

  // Daily breakdown and micronutrient aggregation (respecting meal priority over daily_sync)
  const microKeys = [
    'fiber_g',
    'sugar_g',
    'saturated_fat_g',
    'trans_fat_g',
    'cholesterol_g',
    'sodium_g',
    'potassium_g',
    'calcium_g',
    'iron_g',
    'vitamin_a_g',
    'vitamin_c_g',
    'vitamin_d_g',
  ] as const;

  type MicroTotals = Record<(typeof microKeys)[number], number>;

  const daily: Array<{
    date: string;
    source: 'meals' | 'daily_sync';
    calories_kcal: number;
    protein_g: number;
    fat_g: number;
    carbs_g: number;
    fiber_g: number;
    sugar_g: number;
    meals_count: number;
  }> = [];

  const microBuckets: MicroTotals[] = [];

  for (const date of dates) {
    const dayMeals = mealsByDate.get(date);
    const daySync = syncByDate.get(date);

    if (dayMeals && dayMeals.length > 0) {
      let cals = 0;
      let p = 0;
      let f = 0;
      let c = 0;
      let fib = 0;
      let sug = 0;
      const micros: MicroTotals = {
        fiber_g: 0,
        sugar_g: 0,
        saturated_fat_g: 0,
        trans_fat_g: 0,
        cholesterol_g: 0,
        sodium_g: 0,
        potassium_g: 0,
        calcium_g: 0,
        iron_g: 0,
        vitamin_a_g: 0,
        vitamin_c_g: 0,
        vitamin_d_g: 0,
      };
      for (const m of dayMeals) {
        cals += m.total_calories_kcal;
        p += m.total_protein_g;
        f += m.total_fat_g;
        c += m.total_carbs_g;
        fib += m.total_fiber_g;
        sug += m.total_sugar_g;
        for (const item of m.items) {
          for (const k of microKeys) {
            micros[k] += item[k] ?? 0;
          }
        }
      }
      daily.push({
        date,
        source: 'meals',
        calories_kcal: roundTo(cals, 1),
        protein_g: roundTo(p, 1),
        fat_g: roundTo(f, 1),
        carbs_g: roundTo(c, 1),
        fiber_g: roundTo(fib, 1),
        sugar_g: roundTo(sug, 1),
        meals_count: dayMeals.length,
      });
      microBuckets.push(micros);
    } else if (daySync) {
      daily.push({
        date,
        source: 'daily_sync',
        calories_kcal: roundTo(daySync.calories_kcal, 1),
        protein_g: roundTo(daySync.protein_g, 1),
        fat_g: roundTo(daySync.fat_g, 1),
        carbs_g: roundTo(daySync.carbs_g, 1),
        fiber_g: roundTo(daySync.fiber_g ?? 0, 1),
        sugar_g: roundTo(daySync.sugar_g ?? 0, 1),
        meals_count: 0,
      });
      microBuckets.push({
        fiber_g: daySync.fiber_g ?? 0,
        sugar_g: daySync.sugar_g ?? 0,
        saturated_fat_g: daySync.saturated_fat_g ?? 0,
        trans_fat_g: daySync.trans_fat_g ?? 0,
        cholesterol_g: daySync.cholesterol_g ?? 0,
        sodium_g: daySync.sodium_g ?? 0,
        potassium_g: daySync.potassium_g ?? 0,
        calcium_g: daySync.calcium_g ?? 0,
        iron_g: daySync.iron_g ?? 0,
        vitamin_a_g: daySync.vitamin_a_g ?? 0,
        vitamin_c_g: daySync.vitamin_c_g ?? 0,
        vitamin_d_g: daySync.vitamin_d_g ?? 0,
      });
    }
  }

  // Breakdown by meal type
  const byMealTypeMap = new Map<
    MealType,
    { count: number; calories: number; protein: number; fat: number; carbs: number }
  >();
  // Dish aggregation for top foods
  const dishMap = new Map<
    string,
    { name: string; count: number; weight_g: number; calories_kcal: number; protein_g: number }
  >();

  for (const m of mealsRows) {
    const mt = byMealTypeMap.get(m.meal_type) ?? {
      count: 0,
      calories: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
    };
    mt.count += 1;
    mt.calories += m.total_calories_kcal;
    mt.protein += m.total_protein_g;
    mt.fat += m.total_fat_g;
    mt.carbs += m.total_carbs_g;
    byMealTypeMap.set(m.meal_type, mt);

    for (const item of m.items) {
      const key = item.name.trim().toLowerCase();
      const d = dishMap.get(key) ?? {
        name: item.name,
        count: 0,
        weight_g: 0,
        calories_kcal: 0,
        protein_g: 0,
      };
      d.count += 1;
      d.weight_g += item.weight_g;
      d.calories_kcal += item.calories_kcal;
      d.protein_g += item.protein_g;
      dishMap.set(key, d);
    }
  }

  const totalMealCalories = Array.from(byMealTypeMap.values()).reduce(
    (acc, v) => acc + v.calories,
    0,
  );
  const byMealType = Array.from(byMealTypeMap.entries()).map(([meal_type, v]) => ({
    meal_type,
    meals_count: v.count,
    total_calories_kcal: roundTo(v.calories, 1),
    avg_calories_kcal: roundTo(v.calories / v.count, 1),
    share_pct:
      totalMealCalories > 0 ? roundTo((v.calories / totalMealCalories) * 100, 1) : 0,
    avg_protein_g: roundTo(v.protein / v.count, 1),
    avg_fat_g: roundTo(v.fat / v.count, 1),
    avg_carbs_g: roundTo(v.carbs / v.count, 1),
  }));

  const dishes = Array.from(dishMap.values()).map((d) => ({
    ...d,
    weight_g: roundTo(d.weight_g, 1),
    calories_kcal: roundTo(d.calories_kcal, 1),
    protein_g: roundTo(d.protein_g, 1),
  }));

  const topByCalories = [...dishes]
    .sort((a, b) => b.calories_kcal - a.calories_kcal)
    .slice(0, 10);
  const topByProtein = [...dishes]
    .sort((a, b) => b.protein_g - a.protein_g)
    .slice(0, 10);

  const avgCalories = avg(daily.map((d) => d.calories_kcal));
  const avgProtein = avg(daily.map((d) => d.protein_g));
  const avgFat = avg(daily.map((d) => d.fat_g));
  const avgCarbs = avg(daily.map((d) => d.carbs_g));
  const macroKcal =
    (avgProtein ?? 0) * 4 + (avgFat ?? 0) * 9 + (avgCarbs ?? 0) * 4;

  const avgMicronutrients: Record<string, number | null> = {};
  for (const k of microKeys) {
    avgMicronutrients[k] =
      microBuckets.length > 0
        ? roundTo(
            microBuckets.reduce((acc, b) => acc + b[k], 0) / microBuckets.length,
            4,
          )
        : null;
  }

  return {
    from,
    to,
    days_with_data: daily.length,
    averages: {
      calories_kcal: avgCalories,
      protein_g: avgProtein,
      fat_g: avgFat,
      carbs_g: avgCarbs,
      macro_pct:
        macroKcal > 0
          ? {
              protein_pct: roundTo((((avgProtein ?? 0) * 4) / macroKcal) * 100, 1),
              fat_pct: roundTo((((avgFat ?? 0) * 9) / macroKcal) * 100, 1),
              carbs_pct: roundTo((((avgCarbs ?? 0) * 4) / macroKcal) * 100, 1),
            }
          : null,
    },
    micronutrients_avg_g: avgMicronutrients,
    by_meal_type: byMealType,
    top_by_calories: topByCalories,
    top_by_protein: topByProtein,
    daily,
  };
}

export interface LabAnalyticsParams {
  biomarker_ids?: string[];
  names?: string[];
  category?: string;
  from?: string;
  to?: string;
  days?: number;
  limit_per_biomarker?: number;
}

export interface LabHistoryPointDto {
  id: string;
  tested_at: string;
  test_date: string;
  value: number;
  unit: string;
  reference_min: number | null;
  reference_max: number | null;
  status: LabStatus;
  laboratory: string | null;
  raw_name: string;
  notes: string | null;
}

export interface LabBiomarkerStatsDto {
  unit: string | null;
  min_value: number | null;
  max_value: number | null;
  avg_value: number | null;
  first_value: number | null;
  latest_value: number | null;
  delta_from_first: number | null;
  delta_from_previous: number | null;
  pct_change_from_first: number | null;
  pct_change_from_previous: number | null;
}

export interface LabBiomarkerAnalyticsDto {
  biomarker_id: string;
  canonical_name: string;
  aliases: string[];
  category: string | null;
  default_unit: string;
  units_used: string[];
  unit_consistent: boolean;
  results_count: number;
  latest: LabHistoryPointDto | null;
  stats: LabBiomarkerStatsDto;
  history: LabHistoryPointDto[];
}

export interface LabAnalyticsResult {
  from: string | null;
  to: string | null;
  biomarkers_count: number;
  total_results: number;
  biomarkers: LabBiomarkerAnalyticsDto[];
}

function toHistoryPoint(row: LabResultDto): LabHistoryPointDto {
  return {
    id: row.id,
    tested_at: row.tested_at,
    test_date: row.test_date,
    value: row.value,
    unit: row.unit,
    reference_min: row.reference_min,
    reference_max: row.reference_max,
    status: row.status,
    laboratory: row.laboratory,
    raw_name: row.raw_name,
    notes: row.notes,
  };
}

export async function getLabAnalytics(
  db: DbClient,
  userId: string,
  params: LabAnalyticsParams = {},
): Promise<LabAnalyticsResult> {
  const tz = await getUserTimezone(db, userId);

  let fromFilter: string | undefined = params.from;
  let toFilter: string | undefined = params.to;
  if (params.days !== undefined) {
    const resolved = resolveDateRange(
      { from: params.from, to: params.to, days: params.days },
      tz,
      params.days,
    );
    fromFilter = resolved.from;
    toFilter = resolved.to;
  }

  const [catalog, results] = await Promise.all([
    getLabCatalog(db, userId, { include_empty: true }),
    listLabResults(db, userId, { from: fromFilter, to: toFilter }),
  ]);

  const resultsByBiomarker = new Map<string, LabResultDto[]>();
  for (const r of results) {
    const arr = resultsByBiomarker.get(r.biomarker_id) ?? [];
    arr.push(r);
    resultsByBiomarker.set(r.biomarker_id, arr);
  }

  const requestedIds = new Set(
    (params.biomarker_ids ?? []).map((id) => id.trim()).filter(Boolean),
  );
  const requestedNames = (params.names ?? [])
    .map((n) => normalizeLabName(n))
    .filter(Boolean);
  const hasExplicitSelection = requestedIds.size > 0 || requestedNames.length > 0;
  const normCategory = params.category?.trim()
    ? normalizeLabName(params.category)
    : null;

  let selectedBiomarkers = catalog;

  if (hasExplicitSelection) {
    const matchedIds = new Set<string>();

    for (const b of catalog) {
      if (requestedIds.has(b.biomarker_id)) {
        matchedIds.add(b.biomarker_id);
      }
    }

    for (const qName of requestedNames) {
      const exactMatches = catalog.filter(
        (b) =>
          normalizeLabName(b.canonical_name) === qName ||
          b.aliases.some((a) => normalizeLabName(a) === qName),
      );
      if (exactMatches.length > 0) {
        for (const b of exactMatches) matchedIds.add(b.biomarker_id);
      } else {
        for (const b of catalog) {
          if (
            normalizeLabName(b.canonical_name).includes(qName) ||
            b.aliases.some((a) => normalizeLabName(a).includes(qName))
          ) {
            matchedIds.add(b.biomarker_id);
          }
        }
      }
    }

    selectedBiomarkers = catalog.filter((b) => matchedIds.has(b.biomarker_id));
  }

  if (normCategory !== null) {
    selectedBiomarkers = selectedBiomarkers.filter(
      (b) => b.category !== null && normalizeLabName(b.category) === normCategory,
    );
  }

  if (!hasExplicitSelection && normCategory === null) {
    selectedBiomarkers = selectedBiomarkers.filter(
      (b) => (resultsByBiomarker.get(b.biomarker_id)?.length ?? 0) > 0,
    );
  }

  const limitPer =
    params.limit_per_biomarker !== undefined
      ? Math.min(Math.max(Math.floor(params.limit_per_biomarker), 1), 200)
      : undefined;

  let totalResults = 0;
  let earliestDate: string | null = null;
  let latestDate: string | null = null;

  const biomarkers: LabBiomarkerAnalyticsDto[] = selectedBiomarkers.map((b) => {
    const fullRows = resultsByBiomarker.get(b.biomarker_id) ?? [];
    const slicedRows =
      limitPer !== undefined && fullRows.length > limitPer
        ? fullRows.slice(fullRows.length - limitPer)
        : fullRows;

    const history = slicedRows.map(toHistoryPoint);
    totalResults += history.length;

    for (const h of history) {
      if (earliestDate === null || h.test_date < earliestDate) earliestDate = h.test_date;
      if (latestDate === null || h.test_date > latestDate) latestDate = h.test_date;
    }

    const unitsSeen = new Set<string>();
    const unitsUsed: string[] = [];
    for (const h of history) {
      const uNorm = normalizeUnit(h.unit);
      if (!unitsSeen.has(uNorm)) {
        unitsSeen.add(uNorm);
        unitsUsed.push(h.unit.trim());
      }
    }

    const unitConsistent = unitsUsed.length <= 1;
    const latest = history.length > 0 ? history[history.length - 1]! : null;

    let stats: LabBiomarkerStatsDto = {
      unit: null,
      min_value: null,
      max_value: null,
      avg_value: null,
      first_value: null,
      latest_value: null,
      delta_from_first: null,
      delta_from_previous: null,
      pct_change_from_first: null,
      pct_change_from_previous: null,
    };

    if (unitConsistent && history.length > 0) {
      const values = history.map((h) => h.value);
      const first = values[0]!;
      const last = values[values.length - 1]!;
      const prev = values.length >= 2 ? values[values.length - 2]! : null;
      const mean = values.reduce((acc, v) => acc + v, 0) / values.length;

      stats = {
        unit: history[0]!.unit,
        min_value: roundTo(Math.min(...values), 3),
        max_value: roundTo(Math.max(...values), 3),
        avg_value: roundTo(mean, 3),
        first_value: roundTo(first, 3),
        latest_value: roundTo(last, 3),
        delta_from_first: values.length >= 2 ? roundTo(last - first, 3) : null,
        delta_from_previous: prev !== null ? roundTo(last - prev, 3) : null,
        pct_change_from_first:
          values.length >= 2 && first !== 0
            ? roundTo(((last - first) / Math.abs(first)) * 100, 1)
            : null,
        pct_change_from_previous:
          prev !== null && prev !== 0
            ? roundTo(((last - prev) / Math.abs(prev)) * 100, 1)
            : null,
      };
    }

    return {
      biomarker_id: b.biomarker_id,
      canonical_name: b.canonical_name,
      aliases: b.aliases,
      category: b.category,
      default_unit: b.default_unit,
      units_used: unitsUsed,
      unit_consistent: unitConsistent,
      results_count: history.length,
      latest,
      stats,
      history,
    };
  });

  return {
    from: fromFilter ?? earliestDate,
    to: toFilter ?? latestDate,
    biomarkers_count: biomarkers.length,
    total_results: totalResults,
    biomarkers,
  };
}
