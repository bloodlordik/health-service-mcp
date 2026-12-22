import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

function loadFixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');
}

describe('CSV Import & Deduplication', () => {
  it('imports all 4 Health Connect CSVs twice without creating duplicates and preserves workouts & naps', async () => {
    const ctx = await createTestApp();
    try {
      const user = await registerTestUser(ctx.app);
      const headers = {
        Authorization: `Bearer ${user.access_token}`,
        'Content-Type': 'text/csv',
      };

      const files: Array<[string, string]> = [
        ['nutrition', loadFixture('Nutrition.csv')],
        ['activity', loadFixture('Activity.csv')],
        ['sleep', loadFixture('Sleep.csv')],
        ['body_measurements', loadFixture('Body_Measurements.csv')],
      ];

      // First import -> inserts only
      for (const [type, csv] of files) {
        const res = await ctx.app.request(`/api/v1/import/csv?type=${type}`, {
          method: 'POST',
          headers,
          body: csv,
        });
        expect(res.status).toBe(200);
        const body = await res.json<{ totals: { inserted: number; updated: number } }>();
        expect(body.totals.inserted).toBeGreaterThan(0);
        expect(body.totals.updated).toBe(0);
      }

      // Second import -> updates only, zero new rows
      for (const [type, csv] of files) {
        const res = await ctx.app.request(`/api/v1/import/csv?type=${type}`, {
          method: 'POST',
          headers,
          body: csv,
        });
        expect(res.status).toBe(200);
        const body = await res.json<{ totals: { inserted: number; updated: number } }>();
        expect(body.totals.inserted).toBe(0);
        expect(body.totals.updated).toBeGreaterThan(0);
      }

      // Check deduplicated daily activity: 2026-11-10 has 3 shealth workout rows + 1 phone row
      // Steps MUST be 8500 (not 8500*3), and active_calories_kcal backfilled from phone (420)
      const actRes = await ctx.app.request(
        '/api/v1/activity/daily?from=2026-11-10&to=2026-11-10&deduplicate=true',
        { headers: { Authorization: `Bearer ${user.access_token}` } },
      );
      expect(actRes.status).toBe(200);
      const actData = await actRes.json<{
        activity: Array<{ steps: number; active_calories_kcal: number; source: string }>;
      }>();
      expect(actData.activity).toHaveLength(1);
      expect(actData.activity[0]?.source).toBe('com.sec.android.app.shealth');
      expect(actData.activity[0]?.steps).toBe(8500);
      expect(actData.activity[0]?.active_calories_kcal).toBe(420);

      // Workouts for 2026-11-10 must have all 3 distinct sessions
      const wRes = await ctx.app.request('/api/v1/workouts?from=2026-11-10&to=2026-11-10', {
        headers: { Authorization: `Bearer ${user.access_token}` },
      });
      const wData = await wRes.json<{ workouts: Array<{ exercise_name: string }> }>();
      expect(wData.workouts.map((w) => w.exercise_name).sort()).toEqual([
        '0 - Other Workout',
        '71 - Stretching',
        '79 - Walking',
      ]);

      // Sleep for 2026-11-10 must have both midnight-crossing night sleep and daytime nap
      const sRes = await ctx.app.request('/api/v1/sleep?from=2026-11-10&to=2026-11-10', {
        headers: { Authorization: `Bearer ${user.access_token}` },
      });
      const sData = await sRes.json<{
        sessions: Array<{ is_nap: boolean; started_at: string; ended_at: string; total_sleep_min: number }>;
      }>();
      expect(sData.sessions).toHaveLength(2);
      const night = sData.sessions.find((s) => !s.is_nap)!;
      const nap = sData.sessions.find((s) => s.is_nap)!;
      expect(new Date(night.started_at).getTime()).toBeLessThan(new Date(night.ended_at).getTime());
      expect(night.total_sleep_min).toBe(355);
      expect(nap.total_sleep_min).toBe(77);
    } finally {
      ctx.close();
    }
  });
});
