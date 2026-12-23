import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { apiTokens } from '../src/db/schema.js';
import { createTestApp, registerTestUser } from './helpers.js';

describe('Auth & Tokens', () => {
  it('registers, prevents duplicate email, logs in, rejects wrong password, and rotates refresh token', async () => {
    const ctx = await createTestApp();
    try {
      // Register
      const reg = await registerTestUser(ctx.app, 'alice@example.com', 'Password123!');
      expect(reg.access_token).toBeTruthy();
      expect(reg.refresh_token).toBeTruthy();

      // Duplicate email -> 409
      const dup = await ctx.app.request('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ALICE@example.com', password: 'Password123!' }),
      });
      expect(dup.status).toBe(409);

      // Login valid
      const loginOk = await ctx.app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!' }),
      });
      expect(loginOk.status).toBe(200);

      // Wrong password -> 401
      const loginBad = await ctx.app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@example.com', password: 'WrongPassword!' }),
      });
      expect(loginBad.status).toBe(401);

      // /me with JWT
      const meJwt = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${reg.access_token}` },
      });
      expect(meJwt.status).toBe(200);
      const meData = await meJwt.json<{ user: { email: string } }>();
      expect(meData.user.email).toBe('alice@example.com');

      // Refresh rotation
      const refreshRes = await ctx.app.request('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: reg.refresh_token }),
      });
      expect(refreshRes.status).toBe(200);
      const rotated = await refreshRes.json<{ access_token: string; refresh_token: string }>();
      expect(rotated.refresh_token).not.toBe(reg.refresh_token);

      // Reusing revoked refresh token -> 401
      const reuseRes = await ctx.app.request('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: reg.refresh_token }),
      });
      expect(reuseRes.status).toBe(401);

      // Logout revokes current refresh token
      const logoutRes = await ctx.app.request('/api/v1/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rotated.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: rotated.refresh_token }),
      });
      expect(logoutRes.status).toBe(200);
      expect((await logoutRes.json<{ revoked: boolean }>()).revoked).toBe(true);

      const afterLogout = await ctx.app.request('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rotated.refresh_token }),
      });
      expect(afterLogout.status).toBe(401);
    } finally {
      ctx.close();
    }
  });

  it('creates, lists, updates, rotates, revokes, and permanently deletes API tokens', async () => {
    const ctx = await createTestApp();
    try {
      const reg = await registerTestUser(ctx.app);
      const jwtAuth = { Authorization: `Bearer ${reg.access_token}` };

      // Create with explicit expires_at in the future
      const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
      const createRes = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Pixel Sync',
          scopes: ['read', 'write', 'mcp'],
          expires_at: futureIso,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json<{
        token: string;
        token_info: {
          id: string;
          name: string;
          token_prefix: string | null;
          scopes: string[];
          status: string;
          expires_at: string | null;
          updated_at: string | null;
        };
      }>();
      expect(created.token.startsWith('hh_live_')).toBe(true);
      expect(created.token_info.token_prefix).toBe(created.token.slice(0, 16));
      expect(created.token_info.status).toBe('active');
      expect(created.token_info.expires_at).toBe(futureIso);
      expect(created.token_info.updated_at).toBeTruthy();

      // Reject past expires_at and both expires_in_days + expires_at
      const pastRes = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Past',
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        }),
      });
      expect(pastRes.status).toBe(400);

      const bothRes = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Both',
          expires_in_days: 30,
          expires_at: futureIso,
        }),
      });
      expect(bothRes.status).toBe(400);

      // Access /me via API token updates last_used_at
      const meRes = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${created.token}` },
      });
      expect(meRes.status).toBe(200);

      // Get single token info
      const getOneRes = await ctx.app.request(`/api/v1/auth/tokens/${created.token_info.id}`, {
        headers: jwtAuth,
      });
      expect(getOneRes.status).toBe(200);
      const getOne = await getOneRes.json<{
        token_info: { id: string; last_used_at: string | null; status: string };
      }>();
      expect(getOne.token_info.last_used_at).toBeTruthy();
      expect(getOne.token_info.status).toBe('active');

      // Update name and scopes
      const patchRes = await ctx.app.request(`/api/v1/auth/tokens/${created.token_info.id}`, {
        method: 'PATCH',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Pixel Sync Renamed', scopes: ['read', 'mcp'] }),
      });
      expect(patchRes.status).toBe(200);
      const patched = await patchRes.json<{
        token_info: { name: string; scopes: string[] };
      }>();
      expect(patched.token_info.name).toBe('Pixel Sync Renamed');
      expect(patched.token_info.scopes).toEqual(['read', 'mcp']);

      // Rotate token: issues replacement and revokes old one
      const rotateRes = await ctx.app.request(
        `/api/v1/auth/tokens/${created.token_info.id}/rotate`,
        {
          method: 'POST',
          headers: jwtAuth,
        },
      );
      expect(rotateRes.status).toBe(201);
      const rotated = await rotateRes.json<{
        token: string;
        revoked_token_id: string;
        token_info: {
          id: string;
          name: string;
          scopes: string[];
          status: string;
          expires_at: string | null;
        };
      }>();
      expect(rotated.token.startsWith('hh_live_')).toBe(true);
      expect(rotated.token).not.toBe(created.token);
      expect(rotated.revoked_token_id).toBe(created.token_info.id);
      expect(rotated.token_info.name).toBe('Pixel Sync Renamed');
      expect(rotated.token_info.scopes).toEqual(['read', 'mcp']);
      expect(rotated.token_info.status).toBe('active');
      expect(rotated.token_info.expires_at).toBeTruthy();

      // Old token fails immediately, new token works
      const oldAfterRotate = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${created.token}` },
      });
      expect(oldAfterRotate.status).toBe(401);

      const newAfterRotate = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${rotated.token}` },
      });
      expect(newAfterRotate.status).toBe(200);

      // Cannot update or rotate a revoked token -> 409
      const patchRevoked = await ctx.app.request(`/api/v1/auth/tokens/${created.token_info.id}`, {
        method: 'PATCH',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Should Fail' }),
      });
      expect(patchRevoked.status).toBe(409);

      const rotateRevoked = await ctx.app.request(
        `/api/v1/auth/tokens/${created.token_info.id}/rotate`,
        { method: 'POST', headers: jwtAuth },
      );
      expect(rotateRevoked.status).toBe(409);

      // Filter by status
      const revokedListRes = await ctx.app.request('/api/v1/auth/tokens?status=revoked', {
        headers: jwtAuth,
      });
      expect(revokedListRes.status).toBe(200);
      const revokedList = await revokedListRes.json<{
        tokens: Array<{ id: string; status: string }>;
      }>();
      expect(revokedList.tokens.map((t) => t.id)).toEqual([created.token_info.id]);

      // Soft revoke via POST /:id/revoke keeps token in history with status='revoked'
      const revokeRes = await ctx.app.request(
        `/api/v1/auth/tokens/${rotated.token_info.id}/revoke`,
        { method: 'POST', headers: jwtAuth },
      );
      expect(revokeRes.status).toBe(200);
      const revokeData = await revokeRes.json<{ id: string; status: string; revoked_at: string }>();
      expect(revokeData.status).toBe('revoked');
      expect(revokeData.revoked_at).toBeTruthy();

      const meAfterRevoke = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${rotated.token}` },
      });
      expect(meAfterRevoke.status).toBe(401);

      // Create an active token and test hard DELETE (immediately stops working & removed from DB)
      const toDeleteRes = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Temporary Key', scopes: ['read'] }),
      });
      const toDelete = await toDeleteRes.json<{ token: string; token_info: { id: string } }>();

      const delRes = await ctx.app.request(`/api/v1/auth/tokens/${toDelete.token_info.id}`, {
        method: 'DELETE',
        headers: jwtAuth,
      });
      expect(delRes.status).toBe(200);
      expect(await delRes.json<{ id: string; deleted: boolean }>()).toEqual({
        id: toDelete.token_info.id,
        deleted: true,
      });

      const deletedMe = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${toDelete.token}` },
      });
      expect(deletedMe.status).toBe(401);

      const getDeleted = await ctx.app.request(`/api/v1/auth/tokens/${toDelete.token_info.id}`, {
        headers: jwtAuth,
      });
      expect(getDeleted.status).toBe(404);

      // Expired status filter works
      const expCreate = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: { ...jwtAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Soon Expired', scopes: ['read'], expires_in_days: 1 }),
      });
      const expData = await expCreate.json<{ token: string; token_info: { id: string } }>();
      await ctx.handle.db
        .update(apiTokens)
        .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
        .where(eq(apiTokens.id, expData.token_info.id));

      const expiredListRes = await ctx.app.request('/api/v1/auth/tokens?status=expired', {
        headers: jwtAuth,
      });
      expect(expiredListRes.status).toBe(200);
      const expiredList = await expiredListRes.json<{
        tokens: Array<{ id: string; status: string }>;
      }>();
      expect(expiredList.tokens.map((t) => t.id)).toEqual([expData.token_info.id]);
    } finally {
      ctx.close();
    }
  });

  it('enforces JWT-only token management, cross-user isolation, and REST scopes', async () => {
    const ctx = await createTestApp();
    try {
      const alice = await registerTestUser(ctx.app, 'alice-sec@example.com', 'Password123!');
      const bob = await registerTestUser(ctx.app, 'bob-sec@example.com', 'Password123!');

      const createToken = async (jwt: string, name: string, scopes: string[]) => {
        const res = await ctx.app.request('/api/v1/auth/tokens', {
          method: 'POST',
          headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, scopes }),
        });
        expect(res.status).toBe(201);
        return res.json<{ token: string; token_info: { id: string } }>();
      };

      const fullTok = await createToken(alice.access_token, 'Full', ['read', 'write', 'mcp']);
      const readTok = await createToken(alice.access_token, 'ReadOnly', ['read']);
      const writeTok = await createToken(alice.access_token, 'WriteOnly', ['write']);
      const mcpTok = await createToken(alice.access_token, 'McpOnly', ['mcp']);

      // API tokens cannot manage tokens (403 even with full scopes)
      const apiAuth = { Authorization: `Bearer ${fullTok.token}` };
      expect((await ctx.app.request('/api/v1/auth/tokens', { headers: apiAuth })).status).toBe(403);
      expect(
        (
          await ctx.app.request('/api/v1/auth/tokens', {
            method: 'POST',
            headers: { ...apiAuth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Escalation' }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}`, {
            method: 'PATCH',
            headers: { ...apiAuth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Hacked' }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}/revoke`, {
            method: 'POST',
            headers: apiAuth,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}/rotate`, {
            method: 'POST',
            headers: apiAuth,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}`, {
            method: 'DELETE',
            headers: apiAuth,
          })
        ).status,
      ).toBe(403);

      // Cross-user isolation: Bob gets 404 on Alice's token
      const bobAuth = { Authorization: `Bearer ${bob.access_token}` };
      expect(
        (await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}`, { headers: bobAuth }))
          .status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}`, {
            method: 'PATCH',
            headers: { ...bobAuth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Bob Edit' }),
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}/revoke`, {
            method: 'POST',
            headers: bobAuth,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}/rotate`, {
            method: 'POST',
            headers: bobAuth,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await ctx.app.request(`/api/v1/auth/tokens/${readTok.token_info.id}`, {
            method: 'DELETE',
            headers: bobAuth,
          })
        ).status,
      ).toBe(404);

      const sampleMeal = JSON.stringify({
        eaten_at: '2026-12-10T12:00:00+07:00',
        meal_type: 'lunch',
        items: [{ name: 'Apple', weight_g: 150, calories_kcal: 78, protein_g: 0.4, fat_g: 0.2, carbs_g: 21 }],
      });

      // read-only: GET ok (200), POST forbidden (403)
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            headers: { Authorization: `Bearer ${readTok.token}` },
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await ctx.app.request('/api/v1/analytics/summary?days=7', {
            headers: { Authorization: `Bearer ${readTok.token}` },
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            method: 'POST',
            headers: { Authorization: `Bearer ${readTok.token}`, 'Content-Type': 'application/json' },
            body: sampleMeal,
          })
        ).status,
      ).toBe(403);

      // write-only: POST ok (201), GET forbidden (403)
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            method: 'POST',
            headers: { Authorization: `Bearer ${writeTok.token}`, 'Content-Type': 'application/json' },
            body: sampleMeal,
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            headers: { Authorization: `Bearer ${writeTok.token}` },
          })
        ).status,
      ).toBe(403);

      // mcp-only: both GET and POST on REST forbidden (403)
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            headers: { Authorization: `Bearer ${mcpTok.token}` },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request('/api/v1/meals', {
            method: 'POST',
            headers: { Authorization: `Bearer ${mcpTok.token}`, 'Content-Type': 'application/json' },
            body: sampleMeal,
          })
        ).status,
      ).toBe(403);

      // Embedded Web UI routes return HTML with valid inline JavaScript
      for (const path of ['/', '/tokens']) {
        const uiRes = await ctx.app.request(path);
        expect(uiRes.status).toBe(200);
        expect(uiRes.headers.get('content-type')).toContain('text/html');
        const html = await uiRes.text();
        expect(html).toContain('Health Hub');
        const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
        expect(scriptMatch?.[1]).toBeTruthy();
        expect(() => new Function(scriptMatch![1]!)).not.toThrow();
      }
    } finally {
      ctx.close();
    }
  });

  it('enforces ALLOW_REGISTRATION=false and INVITE_CODE', async () => {
    const disabledCtx = await createTestApp({ ALLOW_REGISTRATION: 'false' });
    try {
      const res = await disabledCtx.app.request('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bob@example.com', password: 'Password123!' }),
      });
      expect(res.status).toBe(403);
    } finally {
      disabledCtx.close();
    }

    const inviteCtx = await createTestApp({ INVITE_CODE: 'SECRET-42' });
    try {
      const badInvite = await inviteCtx.app.request('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'bob@example.com',
          password: 'Password123!',
          invite_code: 'WRONG',
        }),
      });
      expect(badInvite.status).toBe(403);

      const goodInvite = await inviteCtx.app.request('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'bob@example.com',
          password: 'Password123!',
          invite_code: 'SECRET-42',
        }),
      });
      expect(goodInvite.status).toBe(201);
    } finally {
      inviteCtx.close();
    }
  });
});
