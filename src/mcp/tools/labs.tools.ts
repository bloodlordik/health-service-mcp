import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import {
  getLabCatalog,
  logLabResults,
  mergeLabBiomarkers,
} from '../../services/labs.service.js';
import { mcpErrorResponse, mcpJsonResponse } from '../format.js';

export function registerLabTools(
  server: McpServer,
  db: DbClient,
  userId: string,
  canWrite = true,
): void {
  server.tool(
    'get_lab_catalog',
    'List recorded laboratory biomarkers as a deduplicated catalog with canonical names, aliases, default units, and latest values. Always call this before log_lab_results to reuse an existing biomarker_id or canonical name and avoid duplicates across different labs.',
    {
      query: z
        .string()
        .optional()
        .describe('Optional case-insensitive substring search across canonical name, aliases, and category'),
      category: z.string().optional().describe('Optional category filter (e.g. Hormones, Lipids, CBC)'),
      include_empty: z.boolean().optional().default(true),
    },
    { readOnlyHint: true, destructiveHint: false },
    async ({ query, category, include_empty }) => {
      try {
        const biomarkers = await getLabCatalog(db, userId, {
          q: query,
          category,
          include_empty,
        });
        return mcpJsonResponse({ count: biomarkers.length, biomarkers });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  if (canWrite) {
    server.tool(
      'log_lab_results',
    'Record one or more laboratory test results. Prefer passing biomarker_id from get_lab_catalog when the test already exists (passing the lab label in name will automatically add it as an alias).',
    {
      records: z
        .array(
          z.object({
            biomarker_id: z
              .string()
              .min(1)
              .optional()
              .describe('Existing biomarker ID from get_lab_catalog to prevent duplicates'),
            name: z
              .string()
              .min(1)
              .max(200)
              .optional()
              .describe('Test / biomarker name as printed on the lab report (e.g. "Тестостерон свободный", "ЛГ")'),
            tested_at: z
              .string()
              .optional()
              .describe('ISO 8601 sample collection timestamp (defaults to now)'),
            test_date: z
              .string()
              .regex(/^\d{4}-\d{2}-\d{2}$/)
              .optional()
              .describe('Local date YYYY-MM-DD (derived from tested_at and timezone if omitted)'),
            timezone: z.string().optional().describe('IANA timezone (defaults to user timezone)'),
            value: z.number().finite().describe('Numeric lab result value'),
            unit: z.string().min(1).max(64).describe('Unit of measurement (e.g. "пг/мл", "мМЕ/мл", "нмоль/л")'),
            reference_min: z.number().finite().optional().describe('Lower reference range bound'),
            reference_max: z.number().finite().optional().describe('Upper reference range bound'),
            category: z.string().max(120).optional().describe('Optional category (e.g. "Гормоны", "ОАК")'),
            aliases: z
              .array(z.string().min(1).max(200))
              .optional()
              .describe('Optional alternative names/abbreviations used by other labs'),
            laboratory: z.string().max(200).optional().describe('Laboratory name (e.g. "Invitro", "KDL")'),
            notes: z.string().max(2000).optional().describe('Optional notes (fasting, cycle day, medication, etc.)'),
          }),
        )
        .min(1),
    },
    { readOnlyHint: false, destructiveHint: false },
    async ({ records }) => {
      try {
        const result = await logLabResults(
          db,
          userId,
          records.map((r) => ({ ...r, source: 'mcp_ai' })),
        );
        return mcpJsonResponse({ status: 'ok', ...result });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );

  server.tool(
    'merge_lab_biomarkers',
    'Merge a duplicate biomarker catalog entry into a target biomarker, moving all results and preserving aliases.',
    {
      source_biomarker_id: z.string().min(1).describe('Duplicate biomarker ID to merge from (will be removed)'),
      target_biomarker_id: z.string().min(1).describe('Canonical biomarker ID to merge into'),
    },
    { readOnlyHint: false, destructiveHint: true },
    async ({ source_biomarker_id, target_biomarker_id }) => {
      try {
        const result = await mergeLabBiomarkers(
          db,
          userId,
          source_biomarker_id,
          target_biomarker_id,
        );
        return mcpJsonResponse({ status: 'ok', ...result });
      } catch (err) {
        return mcpErrorResponse(err);
      }
    },
  );
  }
}
