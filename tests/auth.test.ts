import { describe, expect, it } from 'vitest';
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

  it('creates, uses, lists, and revokes long-lived hh_live_ API tokens', async () => {
    const ctx = await createTestApp();
    try {
      const reg = await registerTestUser(ctx.app);

      const createRes = await ctx.app.request('/api/v1/auth/tokens', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reg.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Pixel Sync', scopes: ['read', 'write', 'mcp'] }),
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json<{ token: string; token_info: { id: string } }>();
      expect(created.token.startsWith('hh_live_')).toBe(true);

      // Access /me via API token
      const meRes = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${created.token}` },
      });
      expect(meRes.status).toBe(200);

      // List tokens
      const listRes = await ctx.app.request('/api/v1/auth/tokens', {
        headers: { Authorization: `Bearer ${reg.access_token}` },
      });
      expect(listRes.status).toBe(200);
      const listData = await listRes.json<{ tokens: Array<{ id: string; last_used_at: string | null }> }>();
      expect(listData.tokens.length).toBe(1);
      expect(listData.tokens[0]?.last_used_at).toBeTruthy();

      // Revoke token
      const delRes = await ctx.app.request(`/api/v1/auth/tokens/${created.token_info.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${reg.access_token}` },
      });
      expect(delRes.status).toBe(200);

      // Revoked API token -> 401
      const meAfter = await ctx.app.request('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${created.token}` },
      });
      expect(meAfter.status).toBe(401);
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
