import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { createAdminRouter } from '../../src/routes/admin-worker.ts';
import { signSession } from '../../src/middleware/admin-auth.ts';
import { readAuthMiddleware } from '../../src/middleware/read-auth.ts';

/** 只实现 token 路由实际用到的 D1 语句，避免引入真实数据库。 */
class FakeD1 {
  rows: Array<Record<string, any>> = [];

  prepare(sql: string) {
    const db = this;
    const bound = (...params: any[]) => ({
      async run() {
        if (sql.startsWith('INSERT INTO api_tokens')) {
          const [id, label, hash, scope, createdAt, expiresAt] = params;
          db.rows.push({ id, label, hash, scope, created_at: createdAt, expires_at: expiresAt, revoked_at: null, last_used_at: null });
        } else if (sql.startsWith('UPDATE api_tokens SET revoked_at')) {
          const [revokedAt, id] = params;
          const row = db.rows.find((r) => r.id === id && !r.revoked_at);
          if (row) row.revoked_at = revokedAt;
        } else if (sql.startsWith('UPDATE api_tokens SET last_used_at')) {
          const [at, id] = params;
          const row = db.rows.find((r) => r.id === id);
          if (row) row.last_used_at = at;
        }
        return { meta: { changes: 1 } };
      },
      async first() {
        if (sql.includes('SELECT id, expires_at')) {
          const row = db.rows.find((r) => r.hash === params[0] && !r.revoked_at);
          return row ? { id: row.id, expires_at: row.expires_at } : null;
        }
        return null;
      },
      async all() {
        if (sql.includes('SELECT id, label, created_at')) {
          return { results: db.rows.filter((r) => !r.revoked_at).map((r) => ({
            id: r.id, label: r.label, created_at: r.created_at, expires_at: r.expires_at, last_used_at: r.last_used_at,
          })) };
        }
        return { results: [] };
      },
    });
    return { bind: bound, ...bound() };
  }
}

const env = (db: FakeD1) => ({
  ADMIN_PASSWORD: 'test-password',
  SESSION_SECRET: 'test-session-secret',
  AUTH_TOKEN: 'smoke-token',
  CONFIG_DB: db as unknown as D1Database,
});

describe('多条 API token 管理接口', () => {
  let db: FakeD1;
  let admin: Hono;
  let headers: Record<string, string>;

  beforeEach(async () => {
    db = new FakeD1();
    admin = createAdminRouter();
    const session = await signSession('test-session-secret', Date.now() + 3600_000);
    headers = { cookie: `session=${session}; csrf=csrf-value`, 'x-csrf-token': 'csrf-value' };
  });

  it('可创建多条 token，列表只含元信息不含明文', async () => {
    for (const label of ['家里 Loon', '手机']) {
      const res = await admin.request('/tokens', {
        method: 'POST', headers, body: JSON.stringify({ label, lifetime: '1d' }),
      }, env(db));
      expect(res.status).toBe(201);
      const body = (await res.json()) as { token: string; expiresAt: string };
      expect(body.token).toHaveLength(48);
      expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    }
    const list = await admin.request('/tokens', { headers }, env(db));
    const body = (await list.json()) as { tokens: Array<{ id: string; label: string }> };
    expect(body.tokens).toHaveLength(2);
    expect(body.tokens.map((t) => t.label)).toEqual(['家里 Loon', '手机']);
    expect(JSON.stringify(body)).not.toContain('token":');
  });

  it('名称重复时拒绝创建，删除后列表不再出现', async () => {
    const created = await admin.request('/tokens', {
      method: 'POST', headers, body: JSON.stringify({ label: 'A', lifetime: 'never' }),
    }, env(db));
    const first = (await created.json()) as { id: string; token: string };
    expect(first.token).toHaveLength(48);

    const duplicate = await admin.request('/tokens', {
      method: 'POST', headers, body: JSON.stringify({ label: 'A', lifetime: '1d' }),
    }, env(db));
    expect(duplicate.status).toBe(409);
    expect(((await duplicate.json()) as { error: string }).error).toBe('名称已存在');

    const removed = await admin.request(`/tokens/${first.id}`, { method: 'DELETE', headers }, env(db));
    expect(removed.status).toBe(200);
    const list = await admin.request('/tokens', { headers }, env(db));
    expect(((await list.json()) as { tokens: unknown[] }).tokens).toHaveLength(0);
  });

  it('读取鉴权兼容静态 token、任意 D1 token，并拒绝过期与未知 token', async () => {
    const created = await admin.request('/tokens', {
      method: 'POST', headers, body: JSON.stringify({ label: 'reader', lifetime: 'never' }),
    }, env(db));
    const { token } = (await created.json()) as { token: string };

    const reader = new Hono();
    reader.get('/read', readAuthMiddleware, (c) => c.json({ ok: true }));

    expect((await reader.request('/read?token=smoke-token', {}, env(db))).status).toBe(200);
    expect((await reader.request(`/read?token=${token}`, {}, env(db))).status).toBe(200);
    expect((await reader.request('/read?token=wrong', {}, env(db))).status).toBe(401);

    db.rows[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await reader.request(`/read?token=${token}`, {}, env(db))).status).toBe(401);
    expect((await reader.request('/read?token=smoke-token', {}, env(db))).status).toBe(200);
  });

  it('未知有效期选项返回 400', async () => {
    const res = await admin.request('/tokens', {
      method: 'POST', headers, body: JSON.stringify({ label: 'x', lifetime: '10y' }),
    }, env(db));
    expect(res.status).toBe(400);
  });
});
