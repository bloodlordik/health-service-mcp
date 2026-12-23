import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthScope } from '../core/types.js';
import type { DbClient } from '../db/client.js';
import { getHealthSummary } from '../services/analytics.service.js';
import { getUserProfile } from '../services/auth.service.js';
import { listBloodPressureRecords } from '../services/blood-pressure.service.js';
import { listBodyMeasurements } from '../services/body.service.js';
import { getLabCatalog } from '../services/labs.service.js';
import { compactJson } from './format.js';
import { registerAnalyticsTools } from './tools/analytics.tools.js';
import { registerHealthTools } from './tools/health.tools.js';
import { registerLabTools } from './tools/labs.tools.js';
import { registerMealTools } from './tools/meals.tools.js';

export function createHealthMcpServer(
  db: DbClient,
  userId: string,
  scopes: AuthScope[] = ['read', 'write', 'mcp'],
): McpServer {
  const server = new McpServer({
    name: 'health-hub-mcp',
    version: '1.0.0',
  });

  const canWrite = scopes.includes('write');

  // Register tools (mutating tools require 'write' scope)
  registerMealTools(server, db, userId, canWrite);
  registerHealthTools(server, db, userId, canWrite);
  registerLabTools(server, db, userId, canWrite);
  registerAnalyticsTools(server, db, userId);

  // Register all 4 resources
  server.resource(
    'summary-last-7-days',
    'health://summary/last-7-days',
    {
      description: 'Health summary analytics for the last 7 days',
      mimeType: 'application/json',
    },
    async (uri) => {
      const data = await getHealthSummary(db, userId, { days: 7 });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(compactJson(data)),
          },
        ],
      };
    },
  );

  server.resource(
    'summary-last-30-days',
    'health://summary/last-30-days',
    {
      description: 'Health summary analytics for the last 30 days',
      mimeType: 'application/json',
    },
    async (uri) => {
      const data = await getHealthSummary(db, userId, { days: 30 });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(compactJson(data)),
          },
        ],
      };
    },
  );

  server.resource(
    'profile',
    'health://profile',
    {
      description: 'User timezone and latest recorded weight/height/body fat and blood pressure',
      mimeType: 'application/json',
    },
    async (uri) => {
      const [profile, measurements, bpRecords] = await Promise.all([
        getUserProfile(db, userId),
        listBodyMeasurements(db, userId),
        listBloodPressureRecords(db, userId),
      ]);
      const latestWeight = [...measurements].reverse().find((m) => m.weight_kg !== null);
      const latestHeight = [...measurements].reverse().find((m) => m.height_m !== null);
      const latestFat = [...measurements].reverse().find((m) => m.body_fat_pct !== null);
      const latestBp = bpRecords[bpRecords.length - 1];

      const data = {
        user_id: profile.id,
        display_name: profile.display_name,
        default_timezone: profile.default_timezone,
        latest_weight_kg: latestWeight?.weight_kg ?? null,
        latest_weight_date: latestWeight?.measure_date ?? null,
        latest_height_m: latestHeight?.height_m ?? null,
        latest_body_fat_pct: latestFat?.body_fat_pct ?? null,
        latest_bmi: latestWeight?.bmi ?? null,
        latest_systolic_mmhg: latestBp?.systolic_mmhg ?? null,
        latest_diastolic_mmhg: latestBp?.diastolic_mmhg ?? null,
        latest_pulse_bpm: latestBp?.pulse_bpm ?? null,
        latest_blood_pressure_at: latestBp?.measured_at ?? null,
      };

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(compactJson(data)),
          },
        ],
      };
    },
  );

  server.resource(
    'lab-catalog',
    'health://lab-catalog',
    {
      description: 'Deduplicated catalog of recorded laboratory biomarkers with aliases, units, and latest values',
      mimeType: 'application/json',
    },
    async (uri) => {
      const biomarkers = await getLabCatalog(db, userId, { include_empty: true });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(compactJson({ count: biomarkers.length, biomarkers })),
          },
        ],
      };
    },
  );

  return server;
}
