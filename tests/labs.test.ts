import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

describe('Lab Results & Biomarker Catalog', () => {
  it('supports upsert, normalization, catalog deduplication/merge, CRUD, cross-user isolation, batch sync, CSV import, analytics, and OpenAPI schema', async () => {
    const ctx = await createTestApp();
    try {
      const alice = await registerTestUser(ctx.app, 'alice@example.com');
      const bob = await registerTestUser(ctx.app, 'bob@example.com');
      const aliceHeaders = {
        Authorization: `Bearer ${alice.access_token}`,
        'Content-Type': 'application/json',
      };
      const bobHeaders = {
        Authorization: `Bearer ${bob.access_token}`,
        'Content-Type': 'application/json',
      };

      // OpenAPI spec renders cleanly and contains all lab & analytics endpoints
      const openApiRes = await ctx.app.request('/openapi.json');
      expect(openApiRes.status).toBe(200);
      const openApiJson = await openApiRes.json<{ paths: Record<string, unknown> }>();
      expect(openApiJson.paths['/api/v1/lab-results']).toBeDefined();
      expect(openApiJson.paths['/api/v1/lab-results/catalog']).toBeDefined();
      expect(openApiJson.paths['/api/v1/lab-results/catalog/{id}']).toBeDefined();
      expect(openApiJson.paths['/api/v1/lab-results/catalog/merge']).toBeDefined();
      expect(openApiJson.paths['/api/v1/lab-results/{id}']).toBeDefined();
      expect(openApiJson.paths['/api/v1/analytics/labs']).toBeDefined();

      // Initial upsert: timezone crosses midnight UTC -> local date 2026-10-01
      const upsert1 = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: 'Тестостерон свободный',
              tested_at: '2026-10-01T01:30:00+07:00',
              timezone: 'Asia/Krasnoyarsk',
              value: 15.2,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              category: 'Гормоны',
              laboratory: 'Invitro',
              notes: 'Натощак',
            },
            {
              name: 'ЛГ',
              tested_at: '2026-10-01T01:30:00+07:00',
              timezone: 'Asia/Krasnoyarsk',
              value: 4.5,
              unit: 'мМЕ/мл',
              reference_min: 1.7,
              reference_max: 8.6,
              category: 'Гормоны',
              laboratory: 'Invitro',
            },
          ],
        }),
      });
      expect(upsert1.status).toBe(200);
      expect(await upsert1.json()).toEqual({ inserted: 2, updated: 0, skipped: 0 });

      // Normalization match (case + extra whitespace) updates same reading idempotently
      const upsertNorm = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: '  тестостерон   свободный  ',
              tested_at: '2026-10-01T01:30:00+07:00',
              timezone: 'Asia/Krasnoyarsk',
              value: 15.5,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              laboratory: 'Invitro',
            },
          ],
        }),
      });
      expect(upsertNorm.status).toBe(200);
      expect(await upsertNorm.json()).toEqual({ inserted: 0, updated: 1, skipped: 0 });

      // Inspect catalog
      const catRes1 = await ctx.app.request('/api/v1/lab-results/catalog', {
        headers: aliceHeaders,
      });
      expect(catRes1.status).toBe(200);
      const cat1 = await catRes1.json<{
        biomarkers: Array<{
          id: string;
          biomarker_id: string;
          canonical_name: string;
          aliases: string[];
          category: string | null;
          default_unit: string;
          results_count: number;
          latest_value: number | null;
          latest_test_date: string | null;
          latest_status: string | null;
        }>;
      }>();
      expect(cat1.biomarkers).toHaveLength(2);
      const lhEntry = cat1.biomarkers.find((b) => b.canonical_name === 'ЛГ')!;
      const freeTEntry = cat1.biomarkers.find((b) => b.canonical_name === 'Тестостерон свободный')!;
      expect(freeTEntry.latest_value).toBe(15.5);
      expect(freeTEntry.latest_test_date).toBe('2026-10-01');
      expect(freeTEntry.latest_status).toBe('normal');

      // Reusing biomarker_id with a different lab name auto-adds alias
      const upsertAlias1 = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              biomarker_id: freeTEntry.id,
              name: 'Free Testosterone (direct)',
              tested_at: '2026-11-01T08:00:00+07:00',
              value: 20.0,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              laboratory: 'KDL',
            },
          ],
        }),
      });
      expect(upsertAlias1.status).toBe(200);
      expect(await upsertAlias1.json()).toEqual({ inserted: 1, updated: 0, skipped: 0 });

      // Subsequent recording by alias WITHOUT biomarker_id auto-links to existing biomarker
      const upsertAlias2 = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: 'free testosterone (direct)',
              tested_at: '2026-12-01T08:00:00+07:00',
              value: 27.5,
              unit: 'пг/мл',
              reference_min: 5.0,
              reference_max: 25.0,
              laboratory: 'Helix',
            },
          ],
        }),
      });
      expect(upsertAlias2.status).toBe(200);
      expect(await upsertAlias2.json()).toEqual({ inserted: 1, updated: 0, skipped: 0 });

      // Check ё -> е normalization for biomarker matching
      const upsertYo1 = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: 'Щёлочная фосфатаза',
              tested_at: '2026-11-15T09:00:00+07:00',
              value: 75,
              unit: 'Ед/л',
              reference_min: 40,
              reference_max: 129,
              category: 'Биохимия',
            },
          ],
        }),
      });
      expect(upsertYo1.status).toBe(200);
      const upsertYo2 = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: 'Щелочная фосфатаза',
              tested_at: '2026-12-15T09:00:00+07:00',
              value: 80,
              unit: 'Ед/л',
              reference_min: 40,
              reference_max: 129,
            },
          ],
        }),
      });
      expect(upsertYo2.status).toBe(200);

      // Catalog search by q and category
      const catSearch = await ctx.app.request(
        '/api/v1/lab-results/catalog?q=free%20testosterone&category=гормоны',
        { headers: aliceHeaders },
      );
      expect(catSearch.status).toBe(200);
      const catSearchJson = await catSearch.json<{
        biomarkers: Array<{ id: string; aliases: string[]; results_count: number; latest_status: string }>;
      }>();
      expect(catSearchJson.biomarkers).toHaveLength(1);
      expect(catSearchJson.biomarkers[0]?.id).toBe(freeTEntry.id);
      expect(catSearchJson.biomarkers[0]?.aliases).toContain('Free Testosterone (direct)');
      expect(catSearchJson.biomarkers[0]?.results_count).toBe(3);
      expect(catSearchJson.biomarkers[0]?.latest_status).toBe('high');

      // Create duplicate biomarker for LH under different lab name, then merge
      const dupLhRes = await ctx.app.request('/api/v1/lab-results', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              name: 'Лютеинизирующий гормон',
              tested_at: '2026-11-10T09:00:00+07:00',
              value: 5.2,
              unit: 'мМЕ/мл',
              reference_min: 1.7,
              reference_max: 8.6,
              laboratory: 'Gemotest',
            },
            // Same timestamp collision as existing LH reading -> skipped on merge
            {
              name: 'Лютеинизирующий гормон',
              tested_at: '2026-10-01T01:30:00+07:00',
              value: 4.9,
              unit: 'мМЕ/мл',
            },
          ],
        }),
      });
      expect(dupLhRes.status).toBe(200);

      const catBeforeMerge = await (
        await ctx.app.request('/api/v1/lab-results/catalog?q=лютеинизирующий', {
          headers: aliceHeaders,
        })
      ).json<{ biomarkers: Array<{ id: string }> }>();
      const dupLhId = catBeforeMerge.biomarkers[0]!.id;
      expect(dupLhId).not.toBe(lhEntry.id);

      // Self-merge -> 422
      const selfMerge = await ctx.app.request('/api/v1/lab-results/catalog/merge', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          source_biomarker_id: lhEntry.id,
          target_biomarker_id: lhEntry.id,
        }),
      });
      expect(selfMerge.status).toBe(422);

      // Valid merge
      const mergeRes = await ctx.app.request('/api/v1/lab-results/catalog/merge', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          source_biomarker_id: dupLhId,
          target_biomarker_id: lhEntry.id,
        }),
      });
      expect(mergeRes.status).toBe(200);
      const mergeJson = await mergeRes.json<{
        merged_results: number;
        skipped_collisions: number;
        target: { id: string; aliases: string[]; results_count: number };
      }>();
      expect(mergeJson.merged_results).toBe(1);
      expect(mergeJson.skipped_collisions).toBe(1);
      expect(mergeJson.target.id).toBe(lhEntry.id);
      expect(mergeJson.target.aliases).toContain('Лютеинизирующий гормон');
      expect(mergeJson.target.results_count).toBe(2);

      // PATCH catalog biomarker (update notes & check 409 name collision)
      const patchBioOk = await ctx.app.request(`/api/v1/lab-results/catalog/${lhEntry.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ notes: 'Luteinizing hormone', category: 'Гормоны' }),
      });
      expect(patchBioOk.status).toBe(200);
      expect((await patchBioOk.json<{ notes: string }>()).notes).toBe('Luteinizing hormone');

      const patchBioConflict = await ctx.app.request(`/api/v1/lab-results/catalog/${lhEntry.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ canonical_name: 'Тестостерон свободный' }),
      });
      expect(patchBioConflict.status).toBe(409);

      // Validation errors (422)
      for (const bad of [
        { value: 10, unit: 'нг/мл' }, // missing both biomarker_id and name
        { name: 'X', value: 10, unit: '' }, // empty unit
        { name: 'X', value: 10, unit: 'нг/мл', reference_min: 20, reference_max: 10 }, // inverted range
      ]) {
        const res = await ctx.app.request('/api/v1/lab-results', {
          method: 'POST',
          headers: aliceHeaders,
          body: JSON.stringify({ records: [bad] }),
        });
        expect(res.status).toBe(422);
      }

      // List, GET by id, PATCH (409 conflict + valid update), DELETE
      const listRes = await ctx.app.request(
        `/api/v1/lab-results?biomarker_id=${freeTEntry.id}`,
        { headers: aliceHeaders },
      );
      expect(listRes.status).toBe(200);
      const listJson = await listRes.json<{
        records: Array<{ id: string; tested_at: string; value: number; status: string }>;
      }>();
      expect(listJson.records).toHaveLength(3);
      const firstRec = listJson.records[0]!;
      const secondRec = listJson.records[1]!;

      const getByIdRes = await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, {
        headers: aliceHeaders,
      });
      expect(getByIdRes.status).toBe(200);

      const patchRes = await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ value: 15.0, notes: 'Updated note' }),
      });
      expect(patchRes.status).toBe(200);
      expect((await patchRes.json<{ value: number }>()).value).toBe(15.0);

      const conflictPatch = await ctx.app.request(`/api/v1/lab-results/${secondRec.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ tested_at: firstRec.tested_at }),
      });
      expect(conflictPatch.status).toBe(409);

      // Cross-user isolation: Bob sees nothing and gets 404 on Alice's data
      expect(
        (
          await (
            await ctx.app.request('/api/v1/lab-results', { headers: bobHeaders })
          ).json<{ records: unknown[] }>()
        ).records,
      ).toHaveLength(0);
      expect(
        (
          await (
            await ctx.app.request('/api/v1/lab-results/catalog', { headers: bobHeaders })
          ).json<{ biomarkers: unknown[] }>()
        ).biomarkers,
      ).toHaveLength(0);
      expect(
        (await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, { headers: bobHeaders }))
          .status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, {
            method: 'PATCH',
            headers: bobHeaders,
            body: JSON.stringify({ value: 1 }),
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, {
            method: 'DELETE',
            headers: bobHeaders,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/lab-results/catalog/${lhEntry.id}`, {
            method: 'PATCH',
            headers: bobHeaders,
            body: JSON.stringify({ notes: 'hacked' }),
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request('/api/v1/lab-results/catalog/merge', {
            method: 'POST',
            headers: bobHeaders,
            body: JSON.stringify({
              source_biomarker_id: lhEntry.id,
              target_biomarker_id: freeTEntry.id,
            }),
          })
        ).status,
      ).toBe(404);

      // Batch sync with mixed-unit biomarker (Vitamin D in ng/mL and nmol/L)
      const batchRes = await ctx.app.request('/api/v1/sync/batch', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          lab_results: [
            {
              name: 'Витамин D',
              tested_at: '2026-09-01T09:00:00+07:00',
              value: 32,
              unit: 'нг/мл',
              reference_min: 30,
              reference_max: 100,
              category: 'Витамины',
            },
            {
              name: 'Витамин D',
              tested_at: '2026-12-10T09:00:00+07:00',
              value: 95,
              unit: 'нмоль/л',
              reference_min: 75,
              reference_max: 250,
              category: 'Витамины',
            },
          ],
        }),
      });
      expect(batchRes.status).toBe(200);
      const batchJson = await batchRes.json<{
        details: { lab_results: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(batchJson.details.lab_results).toEqual({ inserted: 2, updated: 0, skipped: 0 });

      // CSV import (2 valid, 2 invalid rows) + idempotency
      const csv = [
        'Date/Time,Time Zone,Name,Value,Unit,Reference Min,Reference Max,Category,Laboratory,Notes',
        '2026-12-11 08:30,Asia/Krasnoyarsk,Ферритин,42.5,нг/мл,30,400,Биохимия,Invitro,Утром',
        '2026-12-12 08:30,Asia/Krasnoyarsk,Железо,12,мкмоль/л,11.6,31.3,Биохимия,KDL,',
        'bad-date,Asia/Krasnoyarsk,Ферритин,40,нг/мл,30,400,Биохимия,Invitro,',
        '2026-12-13 08:30,Asia/Krasnoyarsk,Ферритин,40,нг/мл,500,100,Биохимия,Invitro,Bad range',
      ].join('\n');

      const csvRes1 = await ctx.app.request('/api/v1/import/csv?type=lab_results', {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.access_token}`, 'Content-Type': 'text/csv' },
        body: csv,
      });
      expect(csvRes1.status).toBe(200);
      const csvJson1 = await csvRes1.json<{
        details: { lab_results: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(csvJson1.details.lab_results).toEqual({ inserted: 2, updated: 0, skipped: 2 });

      const csvRes2 = await ctx.app.request('/api/v1/import/csv?type=lab_results', {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.access_token}`, 'Content-Type': 'text/csv' },
        body: csv,
      });
      expect(csvRes2.status).toBe(200);
      const csvJson2 = await csvRes2.json<{
        details: { lab_results: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(csvJson2.details.lab_results).toEqual({ inserted: 0, updated: 2, skipped: 2 });

      // Analytics: full history for Free Testosterone by alias (no date bounds)
      const analyticsRes = await ctx.app.request(
        '/api/v1/analytics/labs?names=free%20testosterone%20(direct)',
        { headers: aliceHeaders },
      );
      expect(analyticsRes.status).toBe(200);
      const analyticsJson = await analyticsRes.json<{
        from: string | null;
        to: string | null;
        biomarkers_count: number;
        total_results: number;
        biomarkers: Array<{
          biomarker_id: string;
          unit_consistent: boolean;
          results_count: number;
          stats: {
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
          };
          history: Array<{ value: number; status: string | null }>;
        }>;
      }>();
      expect(analyticsJson.from).toBe('2026-10-01');
      expect(analyticsJson.to).toBe('2026-12-01');
      expect(analyticsJson.biomarkers_count).toBe(1);
      expect(analyticsJson.total_results).toBe(3);
      const ftAnalytics = analyticsJson.biomarkers[0]!;
      expect(ftAnalytics.biomarker_id).toBe(freeTEntry.id);
      expect(ftAnalytics.unit_consistent).toBe(true);
      expect(ftAnalytics.stats.unit).toBe('пг/мл');
      expect(ftAnalytics.stats.min_value).toBe(15);
      expect(ftAnalytics.stats.max_value).toBe(27.5);
      expect(ftAnalytics.stats.avg_value).toBe(20.833);
      expect(ftAnalytics.stats.delta_from_first).toBe(12.5);
      expect(ftAnalytics.stats.delta_from_previous).toBe(7.5);
      expect(ftAnalytics.stats.pct_change_from_first).toBe(83.3);
      expect(ftAnalytics.stats.pct_change_from_previous).toBe(37.5);
      expect(ftAnalytics.history.map((h) => h.status)).toEqual(['normal', 'normal', 'high']);

      // Analytics: limit_per_biomarker=2 keeps latest 2 points
      const limitedRes = await ctx.app.request(
        `/api/v1/analytics/labs?biomarker_ids=${freeTEntry.id}&limit_per_biomarker=2`,
        { headers: aliceHeaders },
      );
      const limitedJson = await limitedRes.json<{
        biomarkers: Array<{ results_count: number; history: Array<{ value: number }> }>;
      }>();
      expect(limitedJson.biomarkers[0]?.results_count).toBe(2);
      expect(limitedJson.biomarkers[0]?.history.map((h) => h.value)).toEqual([20, 27.5]);

      // Analytics: mixed-unit safety for Vitamin D
      const vitDRes = await ctx.app.request(
        '/api/v1/analytics/labs?names=Витамин%20D',
        { headers: aliceHeaders },
      );
      const vitDJson = await vitDRes.json<{
        biomarkers: Array<{
          unit_consistent: boolean;
          units_used: string[];
          stats: { avg_value: number | null; delta_from_first: number | null; unit: string | null };
          history: Array<{ value: number; unit: string }>;
        }>;
      }>();
      const vitD = vitDJson.biomarkers[0]!;
      expect(vitD.unit_consistent).toBe(false);
      expect(vitD.units_used).toEqual(['нг/мл', 'нмоль/л']);
      expect(vitD.stats.unit).toBeNull();
      expect(vitD.stats.avg_value).toBeNull();
      expect(vitD.stats.delta_from_first).toBeNull();
      expect(vitD.history).toHaveLength(2);

      // Analytics summary includes labs overview block
      const sumRes = await ctx.app.request(
        '/api/v1/analytics/summary?from=2026-10-01&to=2026-12-31',
        { headers: aliceHeaders },
      );
      expect(sumRes.status).toBe(200);
      const sumJson = await sumRes.json<{
        labs: {
          total_results: number;
          distinct_biomarkers: number;
          abnormal_count: number;
          test_dates: string[];
        };
      }>();
      expect(sumJson.labs.abnormal_count).toBe(1);
      expect(sumJson.labs.distinct_biomarkers).toBe(6);
      expect(sumJson.labs.total_results).toBe(10);
      expect(sumJson.labs.test_dates).toContain('2026-12-01');

      // Delete a single result, then delete a biomarker catalog entry
      const delResultRes = await ctx.app.request(`/api/v1/lab-results/${firstRec.id}`, {
        method: 'DELETE',
        headers: aliceHeaders,
      });
      expect(delResultRes.status).toBe(200);
      expect(await delResultRes.json()).toEqual({ deleted: true, id: firstRec.id });

      const delBioRes = await ctx.app.request(`/api/v1/lab-results/catalog/${lhEntry.id}`, {
        method: 'DELETE',
        headers: aliceHeaders,
      });
      expect(delBioRes.status).toBe(200);
      expect(await delBioRes.json()).toEqual({ deleted: true, id: lhEntry.id });
    } finally {
      ctx.close();
    }
  });
});
