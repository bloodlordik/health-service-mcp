import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

describe('Blood Pressure', () => {
  it('supports upsert, validation, CRUD, cross-user isolation, batch sync, CSV import, analytics, and OpenAPI schema', async () => {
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

      // OpenAPI spec renders properly and contains blood pressure endpoints
      const openApiRes = await ctx.app.request('/openapi.json');
      expect(openApiRes.status).toBe(200);
      const openApiJson = await openApiRes.json<{ paths: Record<string, unknown> }>();
      expect(openApiJson.paths['/api/v1/blood-pressure']).toBeDefined();
      expect(openApiJson.paths['/api/v1/blood-pressure/{id}']).toBeDefined();

      // Insert records (one with pulse and notes, one without pulse, timezone crosses midnight UTC -> local date)
      const upsertRes = await ctx.app.request('/api/v1/blood-pressure', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              measured_at: '2026-12-10T01:30:00+07:00', // 2026-12-09T18:30:00Z, local date 2026-12-10
              timezone: 'Asia/Krasnoyarsk',
              systolic_mmhg: 122,
              diastolic_mmhg: 78,
              pulse_bpm: 64,
              notes: 'Morning seated, left arm',
            },
            {
              measured_at: '2026-12-10T20:00:00+07:00',
              timezone: 'Asia/Krasnoyarsk',
              systolic_mmhg: 128,
              diastolic_mmhg: 82,
            },
          ],
        }),
      });
      expect(upsertRes.status).toBe(200);
      expect(await upsertRes.json()).toEqual({ inserted: 2, updated: 0, skipped: 0 });

      // Idempotent upsert updates existing record for same (source, measured_at)
      const upsertRes2 = await ctx.app.request('/api/v1/blood-pressure', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          records: [
            {
              measured_at: '2026-12-10T01:30:00+07:00',
              timezone: 'Asia/Krasnoyarsk',
              systolic_mmhg: 120,
              diastolic_mmhg: 76,
              pulse_bpm: 62,
              notes: 'Corrected reading',
            },
          ],
        }),
      });
      expect(upsertRes2.status).toBe(200);
      expect(await upsertRes2.json()).toEqual({ inserted: 0, updated: 1, skipped: 0 });

      // Validation errors (422)
      for (const badRecord of [
        { systolic_mmhg: 80, diastolic_mmhg: 80, pulse_bpm: 70 },
        { systolic_mmhg: 75, diastolic_mmhg: 85, pulse_bpm: 70 },
        { systolic_mmhg: 350, diastolic_mmhg: 90, pulse_bpm: 70 },
        { systolic_mmhg: 120, diastolic_mmhg: 15, pulse_bpm: 70 },
        { systolic_mmhg: 120, diastolic_mmhg: 80, pulse_bpm: 350 },
        { systolic_mmhg: 120.5, diastolic_mmhg: 80, pulse_bpm: 70 },
      ]) {
        const res = await ctx.app.request('/api/v1/blood-pressure', {
          method: 'POST',
          headers: aliceHeaders,
          body: JSON.stringify({ records: [badRecord] }),
        });
        expect(res.status).toBe(422);
      }

      // List records chronologically with date filter
      const listRes = await ctx.app.request(
        '/api/v1/blood-pressure?from=2026-12-10&to=2026-12-10',
        { headers: aliceHeaders },
      );
      expect(listRes.status).toBe(200);
      const listData = await listRes.json<{
        records: Array<{
          id: string;
          measure_date: string;
          systolic_mmhg: number;
          diastolic_mmhg: number;
          pulse_bpm: number | null;
          notes: string | null;
        }>;
      }>();
      expect(listData.records).toHaveLength(2);
      const first = listData.records[0]!;
      const second = listData.records[1]!;
      expect(first.measure_date).toBe('2026-12-10');
      expect(first.systolic_mmhg).toBe(120);
      expect(first.diastolic_mmhg).toBe(76);
      expect(first.pulse_bpm).toBe(62);
      expect(first.notes).toBe('Corrected reading');
      expect(second.pulse_bpm).toBeNull();

      // GET by id
      const getRes = await ctx.app.request(`/api/v1/blood-pressure/${first.id}`, {
        headers: aliceHeaders,
      });
      expect(getRes.status).toBe(200);
      expect((await getRes.json<{ id: string }>()).id).toBe(first.id);

      // PATCH partial update
      const patchRes = await ctx.app.request(`/api/v1/blood-pressure/${second.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ pulse_bpm: 74, notes: 'Evening reading' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json<{
        systolic_mmhg: number;
        diastolic_mmhg: number;
        pulse_bpm: number | null;
        notes: string | null;
      }>();
      expect(patched.systolic_mmhg).toBe(128);
      expect(patched.diastolic_mmhg).toBe(82);
      expect(patched.pulse_bpm).toBe(74);
      expect(patched.notes).toBe('Evening reading');

      // PATCH resulting in systolic <= diastolic -> 422
      const badPatchRes = await ctx.app.request(`/api/v1/blood-pressure/${second.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ diastolic_mmhg: 130 }),
      });
      expect(badPatchRes.status).toBe(422);

      // PATCH timestamp collision with same source -> 409
      const conflictPatchRes = await ctx.app.request(`/api/v1/blood-pressure/${second.id}`, {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ measured_at: '2026-12-10T01:30:00+07:00' }),
      });
      expect(conflictPatchRes.status).toBe(409);

      // Cross-user isolation: Bob sees nothing and gets 404 on Alice's records
      const bobListRes = await ctx.app.request('/api/v1/blood-pressure', {
        headers: bobHeaders,
      });
      expect(bobListRes.status).toBe(200);
      expect((await bobListRes.json<{ records: unknown[] }>()).records).toHaveLength(0);

      expect(
        (await ctx.app.request(`/api/v1/blood-pressure/${first.id}`, { headers: bobHeaders }))
          .status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/blood-pressure/${first.id}`, {
            method: 'PATCH',
            headers: bobHeaders,
            body: JSON.stringify({ systolic_mmhg: 130 }),
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/blood-pressure/${first.id}`, {
            method: 'DELETE',
            headers: bobHeaders,
          })
        ).status,
      ).toBe(404);

      // DELETE record
      const delRes = await ctx.app.request(`/api/v1/blood-pressure/${second.id}`, {
        method: 'DELETE',
        headers: aliceHeaders,
      });
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({ deleted: true, id: second.id });
      expect(
        (await ctx.app.request(`/api/v1/blood-pressure/${second.id}`, { headers: aliceHeaders }))
          .status,
      ).toBe(404);

      // Batch sync with blood_pressure (previous period reading on 2026-12-09)
      const batchRes = await ctx.app.request('/api/v1/sync/batch', {
        method: 'POST',
        headers: aliceHeaders,
        body: JSON.stringify({
          blood_pressure: [
            {
              measured_at: '2026-12-09T08:00:00+07:00',
              source: 'omron_app',
              systolic_mmhg: 130,
              diastolic_mmhg: 86,
              pulse_bpm: 72,
            },
          ],
        }),
      });
      expect(batchRes.status).toBe(200);
      const batchJson = await batchRes.json<{
        details: { blood_pressure: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(batchJson.details.blood_pressure).toEqual({ inserted: 1, updated: 0, skipped: 0 });

      // CSV import (2 valid, 2 invalid rows)
      const csv = [
        'Date/Time,Time Zone,Source,Systolic (mmHg),Diastolic (mmHg),Pulse (bpm),Notes',
        '2026-12-10 14:00,Asia/Krasnoyarsk,health_connect,124,80,68,After lunch',
        '2026-12-10 16:00,Asia/Krasnoyarsk,health_connect,118,74,,No pulse',
        '2026-12-10 17:00,Asia/Krasnoyarsk,health_connect,70,90,65,Invalid ordering',
        'bad-date,Asia/Krasnoyarsk,health_connect,120,80,65,Invalid date',
      ].join('\n');

      const csvRes1 = await ctx.app.request('/api/v1/import/csv?type=blood_pressure', {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.access_token}`, 'Content-Type': 'text/csv' },
        body: csv,
      });
      expect(csvRes1.status).toBe(200);
      const csvJson1 = await csvRes1.json<{
        details: { blood_pressure: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(csvJson1.details.blood_pressure).toEqual({ inserted: 2, updated: 0, skipped: 2 });

      // Second CSV import is idempotent
      const csvRes2 = await ctx.app.request('/api/v1/import/csv?type=blood_pressure', {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.access_token}`, 'Content-Type': 'text/csv' },
        body: csv,
      });
      expect(csvRes2.status).toBe(200);
      const csvJson2 = await csvRes2.json<{
        details: { blood_pressure: { inserted: number; updated: number; skipped: number } };
      }>();
      expect(csvJson2.details.blood_pressure).toEqual({ inserted: 0, updated: 2, skipped: 2 });

      // Analytics daily-series
      const seriesRes = await ctx.app.request(
        '/api/v1/analytics/daily-series?from=2026-12-10&to=2026-12-10',
        { headers: aliceHeaders },
      );
      expect(seriesRes.status).toBe(200);
      const seriesJson = await seriesRes.json<{
        series: Array<{
          systolic_avg_mmhg: number;
          diastolic_avg_mmhg: number;
          pulse_avg_bpm: number;
          blood_pressure_readings_count: number;
        }>;
      }>();
      // 2026-12-10 has 3 readings: (120/76/62), (124/80/68), (118/74/null)
      expect(seriesJson.series[0]?.blood_pressure_readings_count).toBe(3);
      expect(seriesJson.series[0]?.systolic_avg_mmhg).toBe(120.7);
      expect(seriesJson.series[0]?.diastolic_avg_mmhg).toBe(76.7);
      expect(seriesJson.series[0]?.pulse_avg_bpm).toBe(65);

      // Analytics summary with previous period comparison (2026-12-10 vs 2026-12-09)
      const sumRes = await ctx.app.request(
        '/api/v1/analytics/summary?from=2026-12-10&to=2026-12-10&compare_previous_period=true',
        { headers: aliceHeaders },
      );
      expect(sumRes.status).toBe(200);
      const sumJson = await sumRes.json<{
        days_with_data: { blood_pressure: number };
        blood_pressure: {
          total_readings: number;
          avg_systolic_mmhg: number;
          avg_diastolic_mmhg: number;
          avg_pulse_bpm: number;
        };
        previous_period: {
          deltas: {
            avg_systolic_mmhg: number;
            avg_diastolic_mmhg: number;
            avg_pulse_bpm: number;
          };
        };
      }>();
      expect(sumJson.days_with_data.blood_pressure).toBe(1);
      expect(sumJson.blood_pressure.total_readings).toBe(3);
      expect(sumJson.blood_pressure.avg_systolic_mmhg).toBe(120.7);
      expect(sumJson.blood_pressure.avg_diastolic_mmhg).toBe(76.7);
      expect(sumJson.blood_pressure.avg_pulse_bpm).toBe(65);
      expect(sumJson.previous_period.deltas.avg_systolic_mmhg).toBe(-9.3);
      expect(sumJson.previous_period.deltas.avg_diastolic_mmhg).toBe(-9.3);
      expect(sumJson.previous_period.deltas.avg_pulse_bpm).toBe(-7);
    } finally {
      ctx.close();
    }
  });
});
