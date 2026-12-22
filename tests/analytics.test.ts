import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

function loadFixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');
}

describe('Analytics Engine', () => {
  it('computes accurate deduplicated averages, sleep efficiency, weight delta, and avoids double-counting meals vs daily_sync', async () => {
    const ctx = await createTestApp();
    try {
      const user = await registerTestUser(ctx.app);
      const authHeaders = { Authorization: `Bearer ${user.access_token}` };

      for (const [type, name] of [
        ['nutrition', 'Nutrition.csv'],
        ['activity', 'Activity.csv'],
        ['sleep', 'Sleep.csv'],
        ['body_measurements', 'Body_Measurements.csv'],
      ] as const) {
        const res = await ctx.app.request(`/api/v1/import/csv?type=${type}`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'text/csv' },
          body: loadFixture(name),
        });
        expect(res.status).toBe(200);
      }

      // Check summary for imported 5 active days (2026-11-10..2026-11-12 and 2026-12-09..2026-12-10)
      const sumRes = await ctx.app.request(
        '/api/v1/analytics/summary?from=2026-11-10&to=2026-12-10&compare_previous_period=true',
        { headers: authHeaders },
      );
      expect(sumRes.status).toBe(200);
      const summary = await sumRes.json<{
        days_with_data: { nutrition: number; activity: number; sleep: number; body: number };
        nutrition: { avg_calories_kcal: number };
        activity: { avg_steps: number; total_steps: number; total_workouts: number };
        sleep: { avg_efficiency_pct: number; total_nap_min: number };
        body: { start_weight_kg: number; end_weight_kg: number; weight_delta_kg: number };
        energy_balance: { avg_daily_kcal: number };
      }>();

      // Exact deduplicated steps: (8500 + 10500 + 6000 + 9000 + 11500) / 5 = 9100
      expect(summary.days_with_data.activity).toBe(5);
      expect(summary.activity.total_steps).toBe(45500);
      expect(summary.activity.avg_steps).toBe(9100);
      expect(summary.activity.total_workouts).toBe(7);

      // Nutrition avg calories: (2100 + 2200 + 1900 + 2000 + 2150) / 5 = 2070
      expect(summary.nutrition.avg_calories_kcal).toBe(2070);

      // Weight delta: 80.4 - 82.4 = -2.0 kg
      expect(summary.body.start_weight_kg).toBe(82.4);
      expect(summary.body.end_weight_kg).toBe(80.4);
      expect(summary.body.weight_delta_kg).toBe(-2);

      // Energy balance avg: (2100-2400 + 2200-2600 + 1900-2100 + 2000-2450 + 2150-2700) / 5 = -380
      expect(summary.energy_balance.avg_daily_kcal).toBe(-380);
      expect(summary.sleep.total_nap_min).toBe(77);
      expect(summary.sleep.avg_efficiency_pct).toBeGreaterThan(90);

      // Add a detailed meal on 2026-12-10 -> should REPLACE daily_nutrition_sync (2150) for that day, NOT sum!
      const mealRes = await ctx.app.request('/api/v1/meals', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eaten_at: '2026-12-10T12:00:00+07:00',
          meal_type: 'lunch',
          title: 'Single logged meal',
          items: [
            {
              name: 'Turkey bowl',
              weight_g: 400,
              calories_kcal: 650,
              protein_g: 55,
              fat_g: 15,
              carbs_g: 70,
            },
          ],
        }),
      });
      expect(mealRes.status).toBe(201);

      const nutrRes = await ctx.app.request(
        '/api/v1/analytics/nutrition?from=2026-12-10&to=2026-12-10',
        { headers: authHeaders },
      );
      expect(nutrRes.status).toBe(200);
      const nutr = await nutrRes.json<{
        daily: Array<{ source: string; calories_kcal: number }>;
        top_by_protein: Array<{ name: string; protein_g: number }>;
      }>();
      expect(nutr.daily).toHaveLength(1);
      expect(nutr.daily[0]?.source).toBe('meals');
      expect(nutr.daily[0]?.calories_kcal).toBe(650);
      expect(nutr.top_by_protein[0]?.name).toBe('Turkey bowl');
    } finally {
      ctx.close();
    }
  });
});
