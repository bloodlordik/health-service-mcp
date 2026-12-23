import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import {
  getHealthSummary,
  getLabAnalytics,
  getNutritionAnalytics,
} from '../../services/analytics.service.js';
import { mcpErrorResponse, mcpJsonResponse } from '../format.js';

export function registerAnalyticsTools(
  server: McpServer,
  db: DbClient,
  userId: string,
): void {
  server.tool(
    'get_health_summary',
    'Get aggregated health analytics: averages, min/max, trends (half-period and optional previous period comparison), energy balance, sleep quality, weight delta, and macros.',
    {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      days: z.number().int().min(1).max(365).optional().default(14),
      compare_previous_period: z.boolean().optional().default(false),
    },
    { readOnlyHint: true, destructiveHint: false },
    async (args) => {
      try {
        const summary = await getHealthSummary(db, userId, args);
        return mcpJsonResponse(summary);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'get_nutrition_analytics',
    'Get specialized nutrition analytics: daily totals, macro percentages, meal type breakdown, top foods by calories and protein, and micronutrient averages.',
    {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      days: z.number().int().min(1).max(365).optional().default(7),
    },
    { readOnlyHint: true, destructiveHint: false },
    async (args) => {
      try {
        const result = await getNutritionAnalytics(db, userId, args);
        return mcpJsonResponse(result);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'get_lab_analytics',
    'Get historical laboratory test results and trend statistics (min/max/avg/deltas/pct change) for specific biomarkers by ID, name/alias, or category. Defaults to full history when no date range is specified.',
    {
      biomarker_ids: z.array(z.string().min(1)).optional().describe('Filter by exact catalog biomarker IDs'),
      names: z
        .array(z.string().min(1))
        .optional()
        .describe('Filter by canonical names or aliases (exact match preferred, substring fallback)'),
      category: z.string().optional().describe('Filter by biomarker category'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Start date YYYY-MM-DD'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('End date YYYY-MM-DD'),
      days: z.number().int().min(1).max(3650).optional().describe('Lookback window in days (optional; omit for full history)'),
      limit_per_biomarker: z.number().int().min(1).max(200).optional().describe('Keep only the latest N readings per biomarker'),
    },
    { readOnlyHint: true, destructiveHint: false },
    async (args) => {
      try {
        const result = await getLabAnalytics(db, userId, args);
        return mcpJsonResponse(result);
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
}
