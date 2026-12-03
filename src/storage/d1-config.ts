import type { Meta, ProfileMeta, RuleSetMeta, GroupMeta } from '../core/meta/types.ts';
import type { SubscriptionSource } from '../core/types.ts';

/** nodes 表的一行（测试结果单独存，便于列表直接展示） */
interface NodeRow {
  id: number;
  source_tag: string;
  fingerprint: string | null;
  data: string;
  enabled: number;
  last_test_ms: number | null;
  last_test_at: string | null;
  last_test_ok: number | null;
}

export interface StoredNode {
  id: number;
  sourceTag: string;
  fingerprint: string | null;
  data: Record<string, unknown>;
  enabled: boolean;
  lastTest: { ms: number | null; at: string | null; ok: boolean } | null;
}

function toStoredNode(row: NodeRow): StoredNode {
  return {
    id: row.id,
    sourceTag: row.source_tag,
    fingerprint: row.fingerprint,
    data: JSON.parse(row.data) as Record<string, unknown>,
    enabled: row.enabled === 1,
    lastTest: row.last_test_at ? { ms: row.last_test_ms, at: row.last_test_at, ok: row.last_test_ok === 1 } : null,
  };
}

/** D1 中的配置主存储：元数据、订阅源、手动节点、API token、发布指针与审计（D14） */
export class D1ConfigStore {
  constructor(private db: D1Database) {}

  async getMeta(): Promise<Meta | null> {
    const [groups, rulesets, rules, profiles] = await Promise.all([
      this.db.prepare('SELECT data FROM groups').all<{ data: string }>(),
      this.db.prepare('SELECT data FROM rulesets').all<{ data: string }>(),
      // rules 表没有排序列：顺序由 saveMeta 的 DELETE + 按数组顺序批量 INSERT 决定，
      // 这里显式按 rowid 取，保证规则列表的上下移动刷新后仍然有序
      this.db.prepare('SELECT data FROM rules ORDER BY rowid').all<{ data: string }>(),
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

  async saveSources(sources: SubscriptionSource[]): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM sources'),
      ...sources.map((s) => this.db.prepare('INSERT INTO sources (tag, data) VALUES (?, ?)').bind(s.tag, JSON.stringify(s))),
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

  /** 轮换 token：同一行换新 hash，名称/有效期/创建时间保持不变 */
  async rotateToken(id: string, hash: string): Promise<boolean> {
    const result = await this.db
      .prepare('UPDATE api_tokens SET hash = ? WHERE id = ? AND revoked_at IS NULL')
      .bind(hash, id).run();
    return (result.meta?.changes ?? 0) > 0;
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

  async listNodes(): Promise<StoredNode[]> {
    const rows = await this.db
      .prepare('SELECT id, source_tag, fingerprint, data, enabled, last_test_ms, last_test_at, last_test_ok FROM nodes ORDER BY id')
      .all<NodeRow>();
    return rows.results.map(toStoredNode);
  }

  async addNode(data: Record<string, unknown>, sourceTag = '', fingerprint: string | null = null): Promise<number> {
    const result = await this.db
      .prepare('INSERT INTO nodes (source_tag, fingerprint, data, enabled, updated_at) VALUES (?, ?, ?, 1, ?)')
      .bind(sourceTag, fingerprint, JSON.stringify(data), new Date().toISOString())
      .run();
    return Number(result.meta.last_row_id);
  }

  async updateNode(id: number, patch: { data?: Record<string, unknown>; enabled?: boolean }): Promise<boolean> {
    const row = await this.db.prepare('SELECT data, enabled FROM nodes WHERE id = ?').bind(id).first<{ data: string; enabled: number }>();
    if (!row) return false;
    const data = patch.data ? JSON.stringify(patch.data) : row.data;
    const enabled = patch.enabled === undefined ? row.enabled : (patch.enabled ? 1 : 0);
    await this.db
      .prepare('UPDATE nodes SET data = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .bind(data, enabled, new Date().toISOString(), id)
      .run();
    return true;
  }

  async recordNodeTest(id: number, ms: number | null, ok: boolean): Promise<void> {
    await this.db
      .prepare('UPDATE nodes SET last_test_ms = ?, last_test_ok = ?, last_test_at = ? WHERE id = ?')
      .bind(ms, ok ? 1 : 0, new Date().toISOString(), id)
      .run();
  }

  async deleteNode(id: number): Promise<boolean> {
    const result = await this.db.prepare('DELETE FROM nodes WHERE id = ?').bind(id).run();
    return Number(result.meta.changes ?? 0) > 0;
  }

  /** 同步一个节点源：按 fingerprint 新增/合并，源里已消失的自动删除 */
  async syncSourceNodes(
    sourceTag: string,
    incoming: Array<{ fingerprint: string; data: Record<string, unknown> }>
  ): Promise<{ added: number; updated: number; removed: number }> {
    const rows = await this.db
      .prepare('SELECT id, fingerprint, data FROM nodes WHERE source_tag = ?')
      .bind(sourceTag)
      .all<{ id: number; fingerprint: string | null; data: string }>();
    const existing = new Map(rows.results.filter((r) => r.fingerprint).map((r) => [r.fingerprint as string, r]));

    let added = 0;
    let updated = 0;
    const now = new Date().toISOString();
    for (const item of incoming) {
      const prev = existing.get(item.fingerprint);
      if (prev) {
        // 上游同名字段覆盖，用户额外加的字段保留
        const merged = { ...(JSON.parse(prev.data) as Record<string, unknown>), ...item.data };
        await this.db.prepare('UPDATE nodes SET data = ?, updated_at = ? WHERE id = ?')
          .bind(JSON.stringify(merged), now, prev.id).run();
        existing.delete(item.fingerprint);
        updated += 1;
      } else {
        await this.db
          .prepare('INSERT INTO nodes (source_tag, fingerprint, data, enabled, updated_at) VALUES (?, ?, ?, 1, ?)')
          .bind(sourceTag, item.fingerprint, JSON.stringify(item.data), now)
          .run();
        added += 1;
      }
    }

    // 剩下的是源里已经消失的节点，直接删掉
    let removed = 0;
    for (const stale of existing.values()) {
      await this.db.prepare('DELETE FROM nodes WHERE id = ?').bind(stale.id).run();
      removed += 1;
    }
    return { added, updated, removed };
  }

  /** 记录一次配置拉取（失败不影响下发，由调用方吞掉异常） */
  async recordConfigRead(entry: { at: string; target: string; profile: string; ip: string; outcome: string }): Promise<void> {
    await this.db
      .prepare('INSERT INTO config_reads (at, target, profile, ip, outcome) VALUES (?, ?, ?, ?, ?)')
      .bind(entry.at, entry.target, entry.profile, entry.ip, entry.outcome)
      .run();
  }

  async listConfigReads(limit = 20): Promise<Array<{ at: string; target: string; profile: string; ip: string; outcome: string }>> {
    const rows = await this.db
      .prepare('SELECT at, target, profile, ip, outcome FROM config_reads ORDER BY id DESC LIMIT ?')
      .bind(limit)
      .all<{ at: string; target: string; profile: string; ip: string; outcome: string }>();
    return rows.results;
  }

  /** 只保留最近 keep 条，避免拉取记录无限增长（每张大表以外只在管理端读取时调用） */
  async pruneConfigReads(keep = 200): Promise<void> {
    const row = await this.db.prepare('SELECT COUNT(*) AS total FROM config_reads').first<{ total: number }>();
    if (!row || Number(row.total) <= keep + 100) return;
    await this.db
      .prepare('DELETE FROM config_reads WHERE id <= (SELECT MAX(id) FROM config_reads) - ?')
      .bind(keep)
      .run();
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
