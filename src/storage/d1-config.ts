import type { Meta, ProfileMeta, RuleSetMeta, GroupMeta } from '../core/meta/types.ts';
import type { ManualProxyEntry, SubscriptionSource } from '../core/types.ts';

/** D1 中的配置主存储：元数据、订阅源、手动节点、API token、发布指针与审计（D14） */
export class D1ConfigStore {
  constructor(private db: D1Database) {}

  async getMeta(): Promise<Meta | null> {
    const [groups, rulesets, rules, profiles] = await Promise.all([
      this.db.prepare('SELECT data FROM groups').all<{ data: string }>(),
      this.db.prepare('SELECT data FROM rulesets').all<{ data: string }>(),
      this.db.prepare('SELECT data FROM rules').all<{ data: string }>(),
      this.db.prepare('SELECT data FROM profiles').all<{ data: string }>(),
    ]);
    if (!groups.results.length && !rulesets.results.length && !rules.results.length && !profiles.results.length) return null;
    return {
      groups: groups.results.map((r: { data: string }) => JSON.parse(r.data) as GroupMeta),
      rulesets: rulesets.results.map((r: { data: string }) => JSON.parse(r.data) as RuleSetMeta),
      rules: rules.results.map((r: { data: string }) => JSON.parse(r.data)),
      profiles: profiles.results.map((r: { data: string }) => JSON.parse(r.data) as ProfileMeta),
    };
  }

  async saveMeta(meta: Meta): Promise<void> {
    const statements = [
      this.db.prepare('DELETE FROM groups'),
      this.db.prepare('DELETE FROM rulesets'),
      this.db.prepare('DELETE FROM rules'),
      this.db.prepare('DELETE FROM profiles'),
      ...(meta.rules ?? []).map((r: any) => this.db.prepare('INSERT INTO rules (slug, data) VALUES (?, ?)').bind(r.slug, JSON.stringify(r))),
      ...meta.groups.map((g) => this.db.prepare('INSERT INTO groups (name, data) VALUES (?, ?)').bind(g.name, JSON.stringify(g))),
      ...meta.rulesets.map((r) => this.db.prepare('INSERT INTO rulesets (slug, data) VALUES (?, ?)').bind(r.slug, JSON.stringify(r))),
      ...meta.profiles.map((p) => this.db.prepare('INSERT INTO profiles (name, target, data) VALUES (?, ?, ?)').bind(p.name, p.target, JSON.stringify(p))),
    ];
    await this.db.batch(statements);
  }

  async getSources(): Promise<SubscriptionSource[]> {
    const rows = await this.db.prepare('SELECT data FROM sources').all<{ data: string }>();
    return rows.results.map((r: { data: string }) => JSON.parse(r.data) as SubscriptionSource);
  }

  async listProxiesWithIds(): Promise<Array<{ id: number; data: ManualProxyEntry }>> {
    const rows = await this.db.prepare('SELECT id, data FROM proxies ORDER BY id').all<{ id: number; data: string }>();
    return rows.results.map((r) => ({ id: r.id, data: JSON.parse(r.data) as ManualProxyEntry }));
  }

  async addSource(source: SubscriptionSource): Promise<void> {
    await this.db.prepare('INSERT OR REPLACE INTO sources (tag, data) VALUES (?, ?)')
      .bind(source.tag, JSON.stringify(source)).run();
  }

  async updateSource(tag: string, source: SubscriptionSource): Promise<boolean> {
    const result = await this.db.prepare('UPDATE sources SET data = ? WHERE tag = ?')
      .bind(JSON.stringify(source), tag).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async deleteSource(tag: string): Promise<boolean> {
    const result = await this.db.prepare('DELETE FROM sources WHERE tag = ?').bind(tag).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async addProxy(entry: ManualProxyEntry): Promise<number> {
    await this.db.prepare('INSERT INTO proxies (data) VALUES (?)').bind(JSON.stringify(entry)).run();
    const row = await this.db.prepare('SELECT MAX(id) AS id FROM proxies').first<{ id: number }>();
    return Number(row?.id ?? 0);
  }

  async updateProxy(id: number, entry: ManualProxyEntry): Promise<boolean> {
    const result = await this.db.prepare('UPDATE proxies SET data = ? WHERE id = ?')
      .bind(JSON.stringify(entry), id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async deleteProxy(id: number): Promise<boolean> {
    const result = await this.db.prepare('DELETE FROM proxies WHERE id = ?').bind(id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async saveSources(sources: SubscriptionSource[]): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM sources'),
      ...sources.map((s) => this.db.prepare('INSERT INTO sources (tag, data) VALUES (?, ?)').bind(s.tag, JSON.stringify(s))),
    ]);
  }

  async getProxies(): Promise<ManualProxyEntry[]> {
    const rows = await this.db.prepare('SELECT data FROM proxies ORDER BY id').all<{ data: string }>();
    return rows.results.map((r: { data: string }) => JSON.parse(r.data) as ManualProxyEntry);
  }

  async saveProxies(proxies: ManualProxyEntry[]): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM proxies'),
      ...proxies.map((p) => this.db.prepare('INSERT INTO proxies (data) VALUES (?)').bind(JSON.stringify(p))),
    ]);
  }

  /** 多条 API token：列表只返回元信息，明文仅在创建时返回一次 */
  async listTokens(): Promise<Array<{ id: string; label: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null }>> {
    const rows = await this.db
      .prepare('SELECT id, label, created_at, expires_at, last_used_at FROM api_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC')
      .all<{ id: string; label: string; created_at: string; expires_at: string | null; last_used_at: string | null }>();
    return rows.results.map((row) => ({
      id: row.id, label: row.label, createdAt: row.created_at,
      expiresAt: row.expires_at, lastUsedAt: row.last_used_at,
    }));
  }

  async createToken(id: string, label: string, hash: string, expiresAt: string | null): Promise<void> {
    await this.db
      .prepare('INSERT INTO api_tokens (id, label, hash, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, label, hash, 'admin', new Date().toISOString(), expiresAt)
      .run();
  }

  async revokeToken(id: string): Promise<boolean> {
    const result = await this.db.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .bind(new Date().toISOString(), id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async tokenExists(hash: string): Promise<boolean> {
    const row = await this.db
      .prepare('SELECT expires_at FROM api_tokens WHERE hash = ? AND revoked_at IS NULL')
      .bind(hash)
      .first<{ expires_at: string | null }>();
    return Boolean(row && (!row.expires_at || Date.parse(row.expires_at) > Date.now()));
  }

  async saveRelease(target: string, profile: string, rendered: string): Promise<void> {
    const current = await this.db.prepare('SELECT version FROM releases WHERE target = ?').bind(target).first<{ version: number }>();
    const version = (current?.version ?? 0) + 1;
    await this.db
      .prepare('INSERT OR REPLACE INTO releases (target, profile, rendered, version, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(target, profile, rendered, version, new Date().toISOString())
      .run();
  }

  async getRelease(target: string): Promise<string | null> {
    const row = await this.db.prepare('SELECT rendered FROM releases WHERE target = ?').bind(target).first<{ rendered: string }>();
    return row?.rendered ?? null;
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await this.db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
    return row?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, value)
      .run();
  }

  async audit(actor: string, action: string, target: string, summary = ''): Promise<void> {
    await this.db
      .prepare('INSERT INTO audit (actor, action, target, at, summary) VALUES (?, ?, ?, ?, ?)')
      .bind(actor, action, target, new Date().toISOString(), summary)
      .run();
  }
}
