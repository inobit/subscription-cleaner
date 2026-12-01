import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { sha256Hex, signSession, adminAuthMiddleware } from '../../src/middleware/admin-auth.ts';

const SECRET = 'test-session-secret';

class TokenDB {
  rows: Array<{ id: string; hash: string; expires_at: string | null; revoked_at: string | null }> = [];
  prepare(sql: string) {
    const db = this;
    const bound = (...params: any[]) => ({
      async first() {
        if (sql.includes('SELECT id, expires_at')) {
          const row = db.rows.find((r) => r.hash === params[0] && !r.revoked_at);
          return row ? { id: row.id, expires_at: row.expires_at } : null;
        }
        return null;
      },
      async run() { return { meta: { changes: 1 } }; },
    });
    return { bind: bound, ...bound() };
  }
}

const envWith = (db: TokenDB) => ({
  ADMIN_PASSWORD: 'pw', SESSION_SECRET: SECRET, AUTH_TOKEN: 'static', CONFIG_DB: db as unknown as D1Database,
});

async function appWith(): Promise<Hono> {
  const app = new Hono();
  app.use('*', adminAuthMiddleware);
  app.post('/write', (c) => c.json({ ok: true }));
  app.get('/read', (c) => c.json({ ok: true }));
  return app;
}

async function headers(): Promise<Record<string, string>> {
  return {
    cookie: `session=${await signSession(SECRET, Date.now() + 3600_000)}; csrf=csrf-value`,
    'x-csrf-token': 'csrf-value',
    'content-type': 'application/json',
  };
}

describe('管理 API 同源校验', () => {
  it('浏览器 Origin 与 Host 头一致时放行（即使 Worker 内部 URL 是反向代理地址）', async () => {
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST',
      headers: {
        ...(await headers()),
        host: '8787-agrbdoettlgvtc5qh54ml77ntu.instabox.tech',
        origin: 'https://8787-agrbdoettlgvtc5qh54ml77ntu.instabox.tech',
      },
      body: '{}',
    }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
  });

  it('Host 被反向代理改写时，X-Forwarded-Host 提供公开主机并放行', async () => {
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST',
      headers: {
        ...(await headers()),
        host: '127.0.0.1:8787',
        'x-forwarded-host': '8787-agrbdoettlgvtc5qh54ml77ntu.instabox.tech',
        origin: 'https://8787-agrbdoettlgvtc5qh54ml77ntu.instabox.tech',
      },
      body: '{}',
    }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
  });

  it('PUBLIC_BASE_URL 声明的公开主机也放行', async () => {
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST',
      headers: { ...(await headers()), host: '127.0.0.1:8787', origin: 'https://public.example.com' },
      body: '{}',
    }, { ...envWith(new TokenDB()), PUBLIC_BASE_URL: 'https://public.example.com' });
    expect(res.status).toBe(200);
  });

  it('真正跨站 Origin 仍然拒绝', async () => {
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST',
      headers: { ...(await headers()), host: 'public.example.com', origin: 'https://evil.example.com' },
      body: '{}',
    }, envWith(new TokenDB()));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('Origin 校验失败');
  });

  it('没有 Origin 头的同站请求不受影响', async () => {
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST', headers: { ...(await headers()), host: 'public.example.com' }, body: '{}',
    }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
  });
});

describe('管理 API 接受 API token', () => {
  const plaintext = 'api-token-plaintext';

  it('Bearer token 可以写节点/配置，无需 CSRF/Origin', async () => {
    const db = new TokenDB();
    db.rows.push({ id: 't1', hash: await sha256Hex(plaintext), expires_at: null, revoked_at: null });
    const app = await appWith();
    const res = await app.request('/write', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintext}`,
        origin: 'https://evil.example.com',
        'content-type': 'application/json',
      },
      body: '{}',
    }, envWith(db));
    expect(res.status).toBe(200);
  });

  it('query token 同样可用于管理写操作', async () => {
    const db = new TokenDB();
    db.rows.push({ id: 't1', hash: await sha256Hex(plaintext), expires_at: null, revoked_at: null });
    const app = await appWith();
    const res = await app.request('/write?token=' + plaintext, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    }, envWith(db));
    expect(res.status).toBe(200);
  });

  it('过期或撤销的 token 不能访问管理 API', async () => {
    const db = new TokenDB();
    const hash = await sha256Hex(plaintext);
    db.rows.push({ id: 't1', hash, expires_at: new Date(Date.now() - 1000).toISOString(), revoked_at: null });
    const app = await appWith();
    expect((await app.request('/read', { headers: { authorization: `Bearer ${plaintext}` } }, envWith(db))).status).toBe(401);
    db.rows[0].expires_at = null;
    db.rows[0].revoked_at = new Date().toISOString();
    expect((await app.request('/read', { headers: { authorization: `Bearer ${plaintext}` } }, envWith(db))).status).toBe(401);
  });
});
