import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import {
  listDailyActivity,
  listWorkouts,
  upsertDailyActivity,
  upsertWorkouts,
} from '../../services/activity.service.js';
import {
  listBloodPressureRecords,
  logBloodPressureRecord,
} from '../../services/blood-pressure.service.js';
import { listBodyMeasurements, upsertBodyMeasurements } from '../../services/body.service.js';
import { listLabResults } from '../../services/labs.service.js';
import { listMeals } from '../../services/meals.service.js';
import { listDailyNutrition } from '../../services/nutrition.service.js';
import { listSleepSessions, upsertSleepSessions } from '../../services/sleep.service.js';
import { mcpErrorResponse, mcpJsonResponse } from '../format.js';

export function registerHealthTools(
  server: McpServer,
  db: DbClient,
  userId: string,
  canWrite = true,
): void {
  if (canWrite) {
    server.tool(
      'log_body_measurement',
    'Record body weight, body fat percentage, height, or muscle/bone mass.',
    {
      measured_at: z.string().optional().describe('ISO 8601 timestamp (defaults to now)'),
      weight_kg: z.number().positive().optional().describe('Weight in kilograms'),
      body_fat_pct: z.number().min(0).max(100).optional().describe('Body fat percentage'),
      height_m: z.number().positive().max(3).optional().describe('Height in meters'),
      bone_mass_kg: z.number().positive().optional().describe('Bone mass in kilograms'),
      lean_body_mass_kg: z.number().positive().optional().describe('Lean body mass in kilograms'),
      timezone: z.string().optional(),
    },
    { readOnlyHint: false, destructiveHint: false },
    async (args) => {
      try {
        const stats = await upsertBodyMeasurements(db, userId, [
          { ...args, source: 'mcp_ai' },
        ]);
        return mcpJsonResponse({ status: 'ok', ...stats });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'log_sleep',
    'Record a night sleep or daytime nap session with sleep stages.',
    {
      started_at: z.string().describe('ISO 8601 start timestamp'),
      ended_at: z.string().describe('ISO 8601 end timestamp'),
      light_min: z.number().int().nonnegative().default(0).describe('Light sleep minutes'),
      deep_min: z.number().int().nonnegative().default(0).describe('Deep sleep minutes'),
      rem_min: z.number().int().nonnegative().default(0).describe('REM sleep minutes'),
      awake_min: z.number().int().nonnegative().default(0).describe('Awake minutes'),
      is_nap: z.boolean().optional().describe('Mark explicitly as nap (auto-detected if omitted)'),
      sleep_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      timezone: z.string().optional(),
    },
    { readOnlyHint: false, destructiveHint: false },
    async (args) => {
      try {
        const stats = await upsertSleepSessions(db, userId, [
          { ...args, source: 'mcp_ai' },
        ]);
        return mcpJsonResponse({ status: 'ok', ...stats });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'log_activity',
    'Record daily steps/distance/calories and/or a specific workout session.',
    {
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Activity date YYYY-MM-DD'),
      steps: z.number().int().nonnegative().optional(),
      distance_m: z.number().nonnegative().optional(),
      total_calories_kcal: z.number().nonnegative().optional(),
      active_calories_kcal: z.number().nonnegative().optional(),
      timezone: z.string().optional(),
      workout: z
        .object({
          started_at: z.string().describe('ISO 8601 workout start timestamp'),
          exercise_name: z.string().min(1).describe('Exercise or workout name'),
          duration_min: z.number().nonnegative().describe('Duration in minutes'),
          calories_kcal: z.number().nonnegative().optional(),
          distance_m: z.number().nonnegative().optional(),
        })
        .optional(),
    },
    { readOnlyHint: false, destructiveHint: false },
    async (args) => {
      try {
        const hasDaily =
          args.steps !== undefined ||
          args.distance_m !== undefined ||
          args.total_calories_kcal !== undefined ||
          args.active_calories_kcal !== undefined;

        const result: Record<string, unknown> = { status: 'ok' };
        if (hasDaily) {
          result['daily_activity'] = await upsertDailyActivity(db, userId, [
            {
              date: args.date,
              timezone: args.timezone,
              steps: args.steps,
              distance_m: args.distance_m,
              total_calories_kcal: args.total_calories_kcal,
              active_calories_kcal: args.active_calories_kcal,
              source: 'mcp_ai',
            },
          ]);
        }
        if (args.workout) {
          result['workout'] = await upsertWorkouts(db, userId, [
            {
              activity_date: args.date,
              timezone: args.timezone,
              source: 'mcp_ai',
              started_at: args.workout.started_at,
              exercise_name: args.workout.exercise_name,
              duration_min: args.workout.duration_min,
              calories_kcal: args.workout.calories_kcal,
              distance_m: args.workout.distance_m,
            },
          ]);
        }
        return mcpJsonResponse(result);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'log_blood_pressure',
    'Record a blood pressure measurement (systolic, diastolic in mmHg, and optional pulse in bpm).',
    {
      measured_at: z.string().optional().describe('ISO 8601 timestamp (defaults to now)'),
      measure_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Local date YYYY-MM-DD (derived from measured_at and timezone if omitted)'),
      systolic_mmhg: z.number().int().min(40).max(300).describe('Systolic blood pressure in mmHg'),
      diastolic_mmhg: z.number().int().min(20).max(200).describe('Diastolic blood pressure in mmHg'),
      pulse_bpm: z
        .number()
        .int()
        .min(20)
        .max(300)
        .optional()
        .describe('Heart rate / pulse in beats per minute (bpm)'),
      notes: z
        .string()
        .max(1000)
        .optional()
        .describe('Optional notes (e.g. arm used, posture, context)'),
      timezone: z.string().optional().describe('IANA timezone (defaults to user timezone)'),
    },
    { readOnlyHint: false, destructiveHint: false },
    async (args) => {
      try {
        const result = await logBloodPressureRecord(db, userId, {
          ...args,
          source: 'mcp_ai',
        });
        return mcpJsonResponse({ status: 'ok', ...result });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
  }

  server.tool(
    'get_health_period',
    'Retrieve normalized health data for selected categories across a date range.',
    {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Start date YYYY-MM-DD'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('End date YYYY-MM-DD'),
      categories: z
        .array(
          z.enum([
            'nutrition',
            'meals',
            'activity',
            'workouts',
            'sleep',
            'body',
            'blood_pressure',
            'labs',
          ]),
        )
        .min(1)
        .describe('Categories to include'),
      deduplicate: z.boolean().optional().default(true),
    },
    { readOnlyHint: true, destructiveHint: false },
    async ({ from, to, categories, deduplicate }) => {
      try {
        const out: Record<string, unknown> = { from, to };
        const daySet = new Set<string>();

        if (categories.includes('nutrition')) {
          const rows = await listDailyNutrition(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.date));
          out['nutrition'] = rows;
        }
        if (categories.includes('meals')) {
          const rows = await listMeals(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.meal_date));
          out['meals'] = rows;
        }
        if (categories.includes('activity')) {
          const rows = await listDailyActivity(db, userId, { from, to, deduplicate });
          rows.forEach((r) => daySet.add(r.date));
          out['activity'] = rows;
        }
        if (categories.includes('workouts')) {
          const rows = await listWorkouts(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.activity_date));
          out['workouts'] = rows;
        }
        if (categories.includes('sleep')) {
          const rows = await listSleepSessions(db, userId, { from, to, include_naps: true });
          rows.forEach((r) => daySet.add(r.sleep_date));
          out['sleep'] = rows;
        }
        if (categories.includes('body')) {
          const rows = await listBodyMeasurements(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.measure_date));
          out['body'] = rows;
        }
        if (categories.includes('blood_pressure')) {
          const rows = await listBloodPressureRecords(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.measure_date));
          out['blood_pressure'] = rows;
        }
        if (categories.includes('labs')) {
          const rows = await listLabResults(db, userId, { from, to });
          rows.forEach((r) => daySet.add(r.test_date));
          out['labs'] = rows;
        }

        out['days_with_data'] = daySet.size;
        return mcpJsonResponse(out);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
}
