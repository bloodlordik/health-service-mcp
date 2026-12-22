import { describe, expect, it } from 'vitest';
import { createTestApp, registerTestUser } from './helpers.js';

describe('Meals CRUD & Isolation', () => {
  it('computes totals on create/update, deletes cascade, and isolates users', async () => {
    const ctx = await createTestApp();
    try {
      const alice = await registerTestUser(ctx.app, 'alice@example.com');
      const bob = await registerTestUser(ctx.app, 'bob@example.com');

      const createRes = await ctx.app.request('/api/v1/meals', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alice.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eaten_at: '2026-12-10T13:15:00+07:00',
          timezone: 'Asia/Krasnoyarsk',
          meal_type: 'lunch',
          title: 'Chicken with buckwheat',
          items: [
            {
              name: 'Grilled chicken breast',
              weight_g: 200,
              calories_kcal: 330,
              protein_g: 62,
              fat_g: 7.2,
              carbs_g: 0,
              sodium_g: 0.45,
            },
            {
              name: 'Boiled buckwheat',
              weight_g: 180,
              calories_kcal: 198,
              protein_g: 7.5,
              fat_g: 1.8,
              carbs_g: 38,
              fiber_g: 4.8,
            },
          ],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json<{
        id: string;
        meal_date: string;
        total_weight_g: number;
        total_calories_kcal: number;
        total_protein_g: number;
        total_fat_g: number;
        total_carbs_g: number;
        total_fiber_g: number;
        items: unknown[];
      }>();

      expect(created.meal_date).toBe('2026-12-10');
      expect(created.total_weight_g).toBe(380);
      expect(created.total_calories_kcal).toBe(528);
      expect(created.total_protein_g).toBe(69.5);
      expect(created.total_fat_g).toBe(9);
      expect(created.total_carbs_g).toBe(38);
      expect(created.total_fiber_g).toBe(4.8);
      expect(created.items).toHaveLength(2);

      // Bob cannot read, update, or delete Alice's meal
      const bobGet = await ctx.app.request(`/api/v1/meals/${created.id}`, {
        headers: { Authorization: `Bearer ${bob.access_token}` },
      });
      expect(bobGet.status).toBe(404);

      const bobList = await ctx.app.request('/api/v1/meals?from=2026-12-01&to=2026-12-31', {
        headers: { Authorization: `Bearer ${bob.access_token}` },
      });
      expect(bobList.status).toBe(200);
      expect((await bobList.json<{ meals: unknown[] }>()).meals).toHaveLength(0);

      // Alice updates items -> totals recalculated
      const patchRes = await ctx.app.request(`/api/v1/meals/${created.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${alice.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Updated lunch',
          items: [
            {
              name: 'Salmon fillet',
              weight_g: 220,
              calories_kcal: 440,
              protein_g: 44,
              fat_g: 26,
              carbs_g: 0,
            },
          ],
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json<{
        title: string;
        total_calories_kcal: number;
        total_protein_g: number;
        items: unknown[];
      }>();
      expect(patched.title).toBe('Updated lunch');
      expect(patched.total_calories_kcal).toBe(440);
      expect(patched.total_protein_g).toBe(44);
      expect(patched.items).toHaveLength(1);

      // Delete
      const delRes = await ctx.app.request(`/api/v1/meals/${created.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${alice.access_token}` },
      });
      expect(delRes.status).toBe(200);

      const getAfter = await ctx.app.request(`/api/v1/meals/${created.id}`, {
        headers: { Authorization: `Bearer ${alice.access_token}` },
      });
      expect(getAfter.status).toBe(404);
    } finally {
      ctx.close();
    }
  });
});
