import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { createConfigRouter } from '../../src/routes/config-worker.ts';
import { sha256Hex } from '../../src/middleware/admin-auth.ts';
import type { Meta } from '../../src/core/meta/types.ts';

/** 只实现 /qx 出口用到的 D1 语句，避免引入真实数据库 */
class FakeD1 {
  tokens: Array<{ id: string; hash: string; expires_at: string | null; revoked_at: string | null }> = [];
  tables: Record<string, string[]> = { groups: [], rulesets: [], rules: [], profiles: [], sources: [] };
  releases = new Map<string, string>();
  reads: Array<{ target: string; outcome: string }> = [];

  prepare(sql: string) {
    const db = this;
    const bound = (...params: any[]) => ({
      async run() {
        if (sql.startsWith('UPDATE api_tokens SET last_used_at')) return { meta: { changes: 1 } };
        if (sql.startsWith('INSERT OR REPLACE INTO releases')) {
          db.releases.set(String(params[0]), String(params[2]));
        } else if (sql.startsWith('INSERT INTO config_reads')) {
          db.reads.push({ target: String(params[1]), outcome: String(params[4]) });
        }
        return { meta: { changes: 1 } };
      },
      async first() {
        if (sql.includes('FROM api_tokens')) {
          return db.tokens.find((t) => t.hash === params[0] && !t.revoked_at) ?? null;
        }
        if (sql.includes('FROM releases')) {
          const rendered = db.releases.get(String(params[0]));
          return rendered === undefined ? null : { rendered, version: 1 };
        }
        return null;
      },
      async all() {
        if (sql.includes('FROM groups')) return { results: db.tables.groups.map((data) => ({ data })) };
        if (sql.includes('FROM rulesets')) return { results: db.tables.rulesets.map((data) => ({ data })) };
        if (sql.includes('FROM rules')) return { results: db.tables.rules.map((data) => ({ data })) };
        if (sql.includes('FROM profiles')) return { results: db.tables.profiles.map((data) => ({ data })) };
        if (sql.includes('FROM sources')) return { results: db.tables.sources.map((data) => ({ data })) };
        return { results: [] };
      },
    });
    return { bind: bound, ...bound() };
  }
}

const goodMeta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [{ builtin: 'DIRECT' }] }],
  rulesets: [],
  rules: [],
  profiles: [
    { name: 'qx-main', target: 'qx', base: '[general]\nserver_check_url = http://x/204\n', groups: [{ group: 'PROXY' }], rules: [{ final: 'PROXY' }] },
    // base 里出现 [policy]，QX 视角下就是格式非法，用来触发自检失败
    { name: 'qx-bad', target: 'qx', base: '[policy]\nstatic=A, direct\n', groups: [], rules: [{ final: 'PROXY' }] },
  ],
};

function seed(db: FakeD1, meta: Meta): void {
  db.tables.groups = meta.groups.map((data) => JSON.stringify(data));
  db.tables.rulesets = meta.rulesets.map((data) => JSON.stringify(data));
  db.tables.rules = meta.rules.map((data) => JSON.stringify(data));
  db.tables.profiles = meta.profiles.map((data) => JSON.stringify(data));
}

async function envWith(db: FakeD1, token = 'read-token'): Promise<Record<string, unknown>> {
  db.tokens.push({ id: 't1', hash: await sha256Hex(token), expires_at: null, revoked_at: null });
  return { CONFIG_DB: db as unknown as D1Database };
}

describe('QX 整份配置出口', () => {
  const app = new Hono();
  app.route('/', createConfigRouter());

  it('/<配置名> 与 /<配置名>.conf 都能取到同一份配置，并保存 release、写请求记录', async () => {
    for (const path of ['/qx-main?token=read-token', '/qx-main.conf?token=read-token']) {
      const db = new FakeD1();
      seed(db, goodMeta);
      const res = await app.request(path, {}, await envWith(db));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      const text = await res.text();
      expect(text).toContain('[server_local]');
      expect(text.trimEnd().endsWith('final, PROXY')).toBe(true);
      expect(db.releases.get('qx:qx-main')).toBe(text);
      expect(db.reads).toEqual([{ target: 'qx', outcome: 'ok' }]);
    }
  });

  it('渲染自检失败且有 last-good 时返回旧版本并标注', async () => {
    const db = new FakeD1();
    seed(db, { ...goodMeta, profiles: [goodMeta.profiles[1]] });
    db.releases.set('qx:qx-bad', '; last good\n[filter_local]\nfinal, PROXY\n');
    const res = await app.request('/qx-bad?token=read-token', {}, await envWith(db));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-last-good')).toBe('true');
    expect(await res.text()).toBe('; last good\n[filter_local]\nfinal, PROXY\n');
    expect(db.reads).toEqual([{ target: 'qx', outcome: 'last-good' }]);
  });

  it('自检失败且没有 last-good 时返回 500 JSON', async () => {
    const db = new FakeD1();
    seed(db, { ...goodMeta, profiles: [goodMeta.profiles[1]] });
    const res = await app.request('/qx-bad?token=read-token', {}, await envWith(db));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; problems: string[] };
    expect(body.problems).toContain('base 不得定义组装器拥有的段落: [policy]');
  });

  it('没有 token 时 401，名称不存在时 404', async () => {
    const db = new FakeD1();
    seed(db, goodMeta);
    expect((await app.request('/qx-main', {}, await envWith(db))).status).toBe(401);
    expect((await app.request('/nope?token=read-token', {}, await envWith(db))).status).toBe(404);
  });

  it('配置名就叫 target 时 /qx 按名称命中该配置（不做 target 兜底）', async () => {
    const db = new FakeD1();
    seed(db, {
      ...goodMeta,
      profiles: [{ ...goodMeta.profiles[0], name: 'qx' }],
    });
    for (const path of ['/qx?token=read-token', '/qx.conf?token=read-token']) {
      const res = await app.request(path, {}, await envWith(db));
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('[server_local]');
    }
    expect(db.releases.get('qx:qx')).toBeDefined();
  });

  it('last-good 先按配置名查，再退回旧的按 target 记录', async () => {
    const db = new FakeD1();
    seed(db, { ...goodMeta, profiles: [goodMeta.profiles[1]] });
    // 旧版本按 target 存的兜底记录
    db.releases.set('qx', '; legacy last good\n');
    const res = await app.request('/qx-bad?token=read-token', {}, await envWith(db));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-last-good')).toBe('true');
    expect(await res.text()).toBe('; legacy last good\n');
  });
});
