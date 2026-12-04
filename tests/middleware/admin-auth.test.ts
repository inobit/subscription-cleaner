import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { sha256Hex, signSession, adminAuthMiddleware, SESSION_TTL_MS, SESSION_MAX_MS } from '../../src/middleware/admin-auth.ts';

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
  const now = Date.now();
  return {
    cookie: `session=${await signSession(SECRET, { expiresAt: now + 3600_000, issuedAt: now })}; csrf=csrf-value`,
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

describe('管理会话滑动续期与 7 天绝对上限', () => {
  /** issuedAt 固定为 1 小时前，expiresAt 随 remainingMs 变化 */
  const sessionCookie = async (remainingMs: number, issuedMsAgo = 3_600_000) => {
    const now = Date.now();
    return `session=${await signSession(SECRET, { expiresAt: now + remainingMs, issuedAt: now - issuedMsAgo })}; csrf=csrf-value`;
  };

  it('剩余不足 23.5h 时重签，新过期时间接近 now + 24h', async () => {
    const app = await appWith();
    const res = await app.request('/read', { headers: { cookie: await sessionCookie(SESSION_TTL_MS - 3_600_000) } }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`);
    expect(setCookie).toContain('csrf=csrf-value');
    const renewedExpiry = Number(setCookie.match(/session=(\d+)\./)?.[1]);
    expect(renewedExpiry).toBeGreaterThan(Date.now() + SESSION_TTL_MS - 5_000);
  });

  it('剩余充足时不下发 Set-Cookie', async () => {
    const app = await appWith();
    const res = await app.request('/read', { headers: { cookie: await sessionCookie(SESSION_TTL_MS - 60_000) } }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('续期保持 issuedAt 不变，新过期时间被夹在 issuedAt + 7d 以内', async () => {
    const app = await appWith();
    // 已登录 6.9 天，闲置未到 24h，但绝对上限只剩 0.1 天
    const res = await app.request('/read', { headers: { cookie: await sessionCookie(5 * 3_600_000, SESSION_MAX_MS - 2.4 * 3_600_000) } }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    const renewedExpiry = Number(setCookie.match(/session=(\d+)\./)?.[1]);
    expect(renewedExpiry).toBeLessThanOrEqual(Date.now() + 2.4 * 3_600_000 + 5_000);
    expect(setCookie).toContain(`Max-Age=${Math.round(2.4 * 3_600)}`);
  });

  it('登录超过 7 天即使 cookie 未闲置过期也 401，且不续期', async () => {
    const app = await appWith();
    const res = await app.request('/read', { headers: { cookie: await sessionCookie(3_600_000, SESSION_MAX_MS + 60_000) } }, envWith(new TokenDB()));
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('写请求续期后 CSRF 仍可继续使用同一个值', async () => {
    const app = await appWith();
    const res = await app.request('/write', { method: 'POST', headers: { ...(await headers()), host: 'public.example.com' }, body: '{}' }, envWith(new TokenDB()));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie') ?? '').toContain('csrf=csrf-value');
  });

  it('闲置过期（expiresAt 已过）直接 401，不续期', async () => {
    const app = await appWith();
    const res = await app.request('/read', { headers: { cookie: await sessionCookie(-1000) } }, envWith(new TokenDB()));
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('旧格式（单时间戳）cookie 失效，需要重新登录', async () => {
    const app = await appWith();
    const legacy = `${Date.now() + 3_600_000}.legacy-signature`;
    const res = await app.request('/read', { headers: { cookie: `session=${legacy}; csrf=csrf-value` } }, envWith(new TokenDB()));
    expect(res.status).toBe(401);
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
