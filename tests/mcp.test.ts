import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

async function rpc(
  app: Awaited<ReturnType<typeof createTestApp>>['app'],
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  return app.request('/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    }),
  });
}

describe('Embedded MCP Server', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const ctx = await createTestApp();
    try {
      const res = await ctx.app.request('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      expect(res.status).toBe(401);
    } finally {
      ctx.close();
    }
  });

  it('supports initialize, tools/list, tools/call (log_meal/get_meals/get_health_summary/get_nutrition_analytics), and resources/read', async () => {
    const ctx = await createTestApp();
    try {
      const user = await registerTestUser(ctx.app);
      const token = user.access_token;

      // initialize
      const initRes = await rpc(ctx.app, token, 'initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '1.0.0' },
      });
      expect(initRes.status).toBe(200);
      const initJson = await initRes.json<{ result: { serverInfo: { name: string } } }>();
      expect(initJson.result.serverInfo.name).toBe('health-hub-mcp');

      // tools/list
      const toolsRes = await rpc(ctx.app, token, 'tools/list');
      expect(toolsRes.status).toBe(200);
      const toolsJson = await toolsRes.json<{ result: { tools: Array<{ name: string }> } }>();
      const toolNames = toolsJson.result.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        'delete_meal',
        'get_health_period',
        'get_health_summary',
        'get_lab_analytics',
        'get_lab_catalog',
        'get_meals',
        'get_nutrition_analytics',
        'log_activity',
        'log_blood_pressure',
        'log_body_measurement',
        'log_lab_results',
        'log_meal',
        'log_sleep',
        'merge_lab_biomarkers',
        'update_meal',
      ]);

      // tools/call -> log_meal
      const logRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'log_meal',
        arguments: {
          eaten_at: '2026-12-10T08:30:00+07:00',
          meal_type: 'breakfast',
          title: 'Oatmeal with eggs',
          items: [
            {
              name: 'Oatmeal',
              weight_g: 250,
              calories_kcal: 300,
              protein_g: 10,
              fat_g: 6,
              carbs_g: 50,
              fiber_g: 6,
            },
            {
              name: 'Boiled eggs',
              weight_g: 110,
              calories_kcal: 155,
              protein_g: 13,
              fat_g: 10.5,
              carbs_g: 1,
            },
          ],
        },
      });
      expect(logRes.status).toBe(200);
      const logJson = await logRes.json<{ result: { content: Array<{ text: string }> } }>();
      const loggedMeal = JSON.parse(logJson.result.content[0]!.text) as {
        id: string;
        total_calories_kcal: number;
      };
      expect(loggedMeal.total_calories_kcal).toBe(455);

      // tools/call -> get_meals
      const getMealsRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_meals',
        arguments: { from: '2026-12-10', to: '2026-12-10' },
      });
      expect(getMealsRes.status).toBe(200);
      const gmJson = await getMealsRes.json<{ result: { content: Array<{ text: string }> } }>();
      const gmData = JSON.parse(gmJson.result.content[0]!.text) as { count: number };
      expect(gmData.count).toBe(1);

      // tools/call -> log_blood_pressure
      const bpLogRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'log_blood_pressure',
        arguments: {
          measured_at: '2026-12-10T09:00:00+07:00',
          systolic_mmhg: 119,
          diastolic_mmhg: 77,
          pulse_bpm: 66,
          notes: 'Resting morning measurement',
        },
      });
      expect(bpLogRes.status).toBe(200);
      const bpLogJson = await bpLogRes.json<{ result: { content: Array<{ text: string }> } }>();
      const bpLogData = JSON.parse(bpLogJson.result.content[0]!.text) as {
        status: string;
        action: string;
        record: { systolic_mmhg: number; diastolic_mmhg: number; pulse_bpm: number };
      };
      expect(bpLogData.status).toBe('ok');
      expect(bpLogData.action).toBe('inserted');
      expect(bpLogData.record.systolic_mmhg).toBe(119);
      expect(bpLogData.record.diastolic_mmhg).toBe(77);
      expect(bpLogData.record.pulse_bpm).toBe(66);

      // tools/call -> get_health_period (blood_pressure)
      const periodRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_health_period',
        arguments: {
          from: '2026-12-10',
          to: '2026-12-10',
          categories: ['blood_pressure'],
        },
      });
      expect(periodRes.status).toBe(200);
      const periodJson = await periodRes.json<{ result: { content: Array<{ text: string }> } }>();
      const periodData = JSON.parse(periodJson.result.content[0]!.text) as {
        blood_pressure: Array<{ systolic_mmhg: number; diastolic_mmhg: number; pulse_bpm: number }>;
      };
      expect(periodData.blood_pressure).toHaveLength(1);
      expect(periodData.blood_pressure[0]?.systolic_mmhg).toBe(119);

      // tools/call -> get_health_summary
      const sumRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_health_summary',
        arguments: { from: '2026-12-10', to: '2026-12-10' },
      });
      expect(sumRes.status).toBe(200);
      const sumJson = await sumRes.json<{ result: { content: Array<{ text: string }> } }>();
      const sumData = JSON.parse(sumJson.result.content[0]!.text) as {
        nutrition: { avg_calories_kcal: number };
        blood_pressure: {
          avg_systolic_mmhg: number;
          avg_diastolic_mmhg: number;
          avg_pulse_bpm: number;
        };
      };
      expect(sumData.nutrition.avg_calories_kcal).toBe(455);
      expect(sumData.blood_pressure.avg_systolic_mmhg).toBe(119);
      expect(sumData.blood_pressure.avg_diastolic_mmhg).toBe(77);
      expect(sumData.blood_pressure.avg_pulse_bpm).toBe(66);

      // tools/call -> get_nutrition_analytics
      const nutRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_nutrition_analytics',
        arguments: { from: '2026-12-10', to: '2026-12-10' },
      });
      expect(nutRes.status).toBe(200);
      const nutJson = await nutRes.json<{ result: { content: Array<{ text: string }> } }>();
      const nutData = JSON.parse(nutJson.result.content[0]!.text) as {
        averages: { calories_kcal: number };
      };
      expect(nutData.averages.calories_kcal).toBe(455);

      // resources/read -> health://profile
      const profRes = await rpc(ctx.app, token, 'resources/read', {
        uri: 'health://profile',
      });
      expect(profRes.status).toBe(200);
      const profJson = await profRes.json<{ result: { contents: Array<{ text: string }> } }>();
      const profile = JSON.parse(profJson.result.contents[0]!.text) as {
        default_timezone: string;
        latest_systolic_mmhg: number;
        latest_diastolic_mmhg: number;
        latest_pulse_bpm: number;
      };
      expect(profile.default_timezone).toBe('Asia/Krasnoyarsk');
      expect(profile.latest_systolic_mmhg).toBe(119);
      expect(profile.latest_diastolic_mmhg).toBe(77);
      expect(profile.latest_pulse_bpm).toBe(66);

      // tools/call -> log_lab_results (2 entries that we will then merge)
      const labLogRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'log_lab_results',
        arguments: {
          records: [
            {
              name: 'Тестостерон свободный',
              tested_at: '2026-11-10T08:00:00+07:00',
              value: 16.4,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              category: 'Гормоны',
              laboratory: 'Invitro',
            },
            {
              name: 'Free Testosterone',
              tested_at: '2026-12-10T08:00:00+07:00',
              value: 19.8,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              category: 'Гормоны',
              laboratory: 'KDL',
            },
          ],
        },
      });
      expect(labLogRes.status).toBe(200);
      const labLogJson = await labLogRes.json<{ result: { content: Array<{ text: string }> } }>();
      const labLogData = JSON.parse(labLogJson.result.content[0]!.text) as {
        status: string;
        inserted: number;
        records: Array<{ biomarker_id: string; canonical_name: string }>;
      };
      expect(labLogData.status).toBe('ok');
      expect(labLogData.inserted).toBe(2);
      const targetBioId = labLogData.records[0]!.biomarker_id;
      const sourceBioId = labLogData.records[1]!.biomarker_id;

      // tools/call -> get_lab_catalog
      const catalogRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_lab_catalog',
        arguments: {},
      });
      expect(catalogRes.status).toBe(200);
      const catalogJson = await catalogRes.json<{ result: { content: Array<{ text: string }> } }>();
      const catalogData = JSON.parse(catalogJson.result.content[0]!.text) as {
        count: number;
        biomarkers: Array<{ biomarker_id: string }>;
      };
      expect(catalogData.count).toBe(2);

      // tools/call -> merge_lab_biomarkers
      const mergeRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'merge_lab_biomarkers',
        arguments: {
          source_biomarker_id: sourceBioId,
          target_biomarker_id: targetBioId,
        },
      });
      expect(mergeRes.status).toBe(200);
      const mergeJson = await mergeRes.json<{ result: { content: Array<{ text: string }> } }>();
      const mergeData = JSON.parse(mergeJson.result.content[0]!.text) as {
        status: string;
        merged_results: number;
        target: { results_count: number; aliases: string[] };
      };
      expect(mergeData.status).toBe('ok');
      expect(mergeData.merged_results).toBe(1);
      expect(mergeData.target.results_count).toBe(2);
      expect(mergeData.target.aliases).toContain('Free Testosterone');

      // tools/call -> get_lab_analytics
      const labAnalyticsRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_lab_analytics',
        arguments: { names: ['Free Testosterone'] },
      });
      expect(labAnalyticsRes.status).toBe(200);
      const labAnalyticsJson = await labAnalyticsRes.json<{
        result: { content: Array<{ text: string }> };
      }>();
      const labAnalyticsData = JSON.parse(labAnalyticsJson.result.content[0]!.text) as {
        biomarkers_count: number;
        total_results: number;
        biomarkers: Array<{
          biomarker_id: string;
          stats: { delta_from_first: number };
        }>;
      };
      expect(labAnalyticsData.biomarkers_count).toBe(1);
      expect(labAnalyticsData.total_results).toBe(2);
      expect(labAnalyticsData.biomarkers[0]?.biomarker_id).toBe(targetBioId);
      expect(labAnalyticsData.biomarkers[0]?.stats.delta_from_first).toBe(3.4);

      // tools/call -> get_health_period (labs)
      const periodLabsRes = await rpc(ctx.app, token, 'tools/call', {
        name: 'get_health_period',
        arguments: {
          from: '2026-12-10',
          to: '2026-12-10',
          categories: ['labs'],
        },
      });
      expect(periodLabsRes.status).toBe(200);
      const periodLabsJson = await periodLabsRes.json<{
        result: { content: Array<{ text: string }> };
      }>();
      const periodLabsData = JSON.parse(periodLabsJson.result.content[0]!.text) as {
        labs: Array<{ biomarker_id: string; value: number }>;
      };
      expect(periodLabsData.labs).toHaveLength(1);
      expect(periodLabsData.labs[0]?.value).toBe(19.8);

      // resources/read -> health://lab-catalog
      const labCatRes = await rpc(ctx.app, token, 'resources/read', {
        uri: 'health://lab-catalog',
      });
      expect(labCatRes.status).toBe(200);
      const labCatJson = await labCatRes.json<{ result: { contents: Array<{ text: string }> } }>();
      const labCatData = JSON.parse(labCatJson.result.contents[0]!.text) as {
        count: number;
        biomarkers: Array<{ canonical_name: string }>;
      };
      expect(labCatData.count).toBe(1);
      expect(labCatData.biomarkers[0]?.canonical_name).toBe('Тестостерон свободный');
    } finally {
      ctx.close();
    }
  });

  it('enforces mcp and write scopes on /mcp endpoint and mutating tools', async () => {
    const ctx = await createTestApp();
    try {
      const user = await registerTestUser(ctx.app, 'mcp-scopes@example.com', 'Password123!');
      const makeToken = async (name: string, scopes: string[]) => {
        const res = await ctx.app.request('/api/v1/auth/tokens', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${user.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name, scopes }),
        });
        expect(res.status).toBe(201);
        return (await res.json<{ token: string }>()).token;
      };

      const noMcpToken = await makeToken('NoMcp', ['read', 'write']);
      const mcpReadToken = await makeToken('McpRead', ['mcp']);
      const mcpWriteToken = await makeToken('McpWrite', ['mcp', 'write']);

      // Token without mcp scope -> 403
      const deniedRes = await rpc(ctx.app, noMcpToken, 'tools/list');
      expect(deniedRes.status).toBe(403);

      // Token with ['mcp'] only -> only 6 read-only tools exposed
      const readListRes = await rpc(ctx.app, mcpReadToken, 'tools/list');
      expect(readListRes.status).toBe(200);
      const readListJson = await readListRes.json<{ result: { tools: Array<{ name: string }> } }>();
      expect(readListJson.result.tools.map((t) => t.name).sort()).toEqual([
        'get_health_period',
        'get_health_summary',
        'get_lab_analytics',
        'get_lab_catalog',
        'get_meals',
        'get_nutrition_analytics',
      ]);

      // Read tool and resource succeed
      expect(
        (
          await rpc(ctx.app, mcpReadToken, 'tools/call', {
            name: 'get_health_summary',
            arguments: { days: 7 },
          })
        ).status,
      ).toBe(200);
      expect(
        (await rpc(ctx.app, mcpReadToken, 'resources/read', { uri: 'health://profile' })).status,
      ).toBe(200);

      // Calling mutating tool with read-only mcp token returns JSON-RPC error / isError
      const blockedWriteRes = await rpc(ctx.app, mcpReadToken, 'tools/call', {
        name: 'log_meal',
        arguments: {
          meal_type: 'snack',
          items: [{ name: 'Apple', weight_g: 150, calories_kcal: 78, protein_g: 0, fat_g: 0, carbs_g: 21 }],
        },
      });
      const blockedWriteJson = await blockedWriteRes.json<{
        error?: unknown;
        result?: { isError?: boolean };
      }>();
      expect(Boolean(blockedWriteJson.error || blockedWriteJson.result?.isError)).toBe(true);

      // Token with ['mcp', 'write'] -> all 15 tools exposed and log_meal succeeds
      const writeListRes = await rpc(ctx.app, mcpWriteToken, 'tools/list');
      expect(writeListRes.status).toBe(200);
      const writeListJson = await writeListRes.json<{ result: { tools: Array<{ name: string }> } }>();
      expect(writeListJson.result.tools).toHaveLength(15);

      const okWriteRes = await rpc(ctx.app, mcpWriteToken, 'tools/call', {
        name: 'log_meal',
        arguments: {
          meal_type: 'snack',
          items: [{ name: 'Banana', weight_g: 120, calories_kcal: 105, protein_g: 1.3, fat_g: 0.4, carbs_g: 27 }],
        },
      });
      expect(okWriteRes.status).toBe(200);
      const okWriteJson = await okWriteRes.json<{ result?: { isError?: boolean; content?: Array<{ text: string }> } }>();
      expect(okWriteJson.result?.isError).not.toBe(true);
    } finally {
      ctx.close();
    }
  });
});
