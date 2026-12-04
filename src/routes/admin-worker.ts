import { Hono } from 'hono';
import { adminAuthMiddleware, csrfToken, sha256Hex, signSession } from '../middleware/admin-auth.ts';
import { D1ConfigStore } from '../storage/d1-config.ts';
import { safeEqual } from '../middleware/auth-worker.ts';
import { expandFilter } from '../core/render/groups.ts';
import { validateProfileForTarget } from '../core/meta/profile-check.ts';
import { affectedByChange, changedKeys, computeImpact, lightValidate } from '../core/meta/impact.ts';
import { profileNameProblems } from '../core/meta/slug.ts';
import { feasibilityMap, targetFeasible } from '../core/meta/rule-sources.ts';
import { renderMihomo } from '../core/render/mihomo.ts';
import { collectRuleDependencies } from '../core/render/rules.ts';
import { renderLoon, validateLoonConfig } from '../core/render/loon.ts';
import { renderQuantumultX, validateQuantumultXConfig } from '../core/render/qx.ts';
import { loadRenderNodes, syncAllSources, syncSource } from '../services/node-sync.ts';
import { parseProxyUri } from '../core/parser/uri.ts';
import { toShareLink } from '../core/render/share-link.ts';
import { nodesToYaml } from '../core/render/node-yaml.ts';
import { detectFormat } from '../core/meta/format.ts';
import { parseSubscriptionContent } from '../core/parser/auto.ts';
import { parseCacheKey, rulesetFingerprint } from '../core/meta/cache-keys.ts';

import type { WorkerEnv } from '../config-worker.ts';
import { publicOrigin } from '../utils/origin.ts';
import type { Meta, ProfileMeta, RenderOptions, RenderReport, RuleSetMeta, Target } from '../core/meta/types.ts';

interface Rendered {
  text: string;
  report: RenderReport;
}

/** 段结构校验的结果并进 problems，让预览与 /loon、/qx 出口的判断一致 */
function withSectionCheck(output: Rendered, validate: (text: string) => string[]): Rendered {
  output.report.problems.push(...validate(output.text));
  return output;
}

/** 预览用的 target → 渲染器（含各端的段结构校验）；新增 target 只在这里加一行 */
const PREVIEW_RENDERERS: Record<Target, (options: RenderOptions) => Rendered> = {
  mihomo: renderMihomo,
  loon: (options) => withSectionCheck(renderLoon(options), validateLoonConfig),
  qx: (options) => withSectionCheck(renderQuantumultX(options), validateQuantumultXConfig),
};

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** 管理界面提供的固定有效期选项；null 表示永不过期 */
const TOKEN_LIFETIMES: Record<string, number | null> = {
  '1h': 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
  '1m': 30 * 24 * 60 * 60 * 1000,
  '3m': 90 * 24 * 60 * 60 * 1000,
  '1y': 365 * 24 * 60 * 60 * 1000,
  never: null,
};

function tokenExpiry(lifetime: unknown): string | null | undefined {
  const key = String(lifetime ?? '');
  if (!Object.prototype.hasOwnProperty.call(TOKEN_LIFETIMES, key)) return undefined;
  const ttl = TOKEN_LIFETIMES[key];
  return ttl === null ? null : new Date(Date.now() + ttl).toISOString();
}

function newTokenPlaintext(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function cookieOptions(secure: boolean, maxAge: number): string {
  return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function createAdminRouter(): Hono {
  const router = new Hono();

  router.post('/login', async (c) => {
    const env = c.env as WorkerEnv;
    if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return c.json({ error: '管理凭据未配置' }, 500);
    const body = await c.req.json().catch(() => ({}));
    const password = String((body as { password?: string }).password ?? '');
    if (!password || !(await safeEqual(password, env.ADMIN_PASSWORD))) {
      return c.json({ error: '密码错误' }, 401);
    }
    const secure = publicOrigin(c).startsWith('https://');
    const expires = Date.now() + SESSION_TTL_MS;
    const session = await signSession(env.SESSION_SECRET, expires);
    const csrf = csrfToken();
    c.res.headers.append('Set-Cookie', `session=${session}; ${cookieOptions(secure, SESSION_TTL_MS / 1000)}`);
    c.res.headers.append('Set-Cookie', `csrf=${csrf}; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Strict${secure ? '; Secure' : ''}`);
    return c.json({ ok: true, csrf });
  });

  const admin = new Hono();
  admin.use('*', adminAuthMiddleware);

  admin.post('/logout', (c) => {
    c.res.headers.append('Set-Cookie', 'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict');
    c.res.headers.append('Set-Cookie', 'csrf=; Path=/; Max-Age=0; SameSite=Strict');
    return c.json({ ok: true });
  });

  admin.get('/session', (c) => c.json({ authenticated: true }));

  const emptyMeta = (): Meta => ({ groups: [], rulesets: [], rules: [], profiles: [] });
  const loadMeta = async (store: D1ConfigStore): Promise<Meta> =>
    (await store.getMeta()) ?? emptyMeta();

  admin.get('/meta', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    return c.json(await loadMeta(store));
  });

  admin.get('/impact', async (c) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    return c.json({ impact: computeImpact(await loadMeta(store)) });
  });

  admin.put('/meta', async (c) => {
    const env = c.env as WorkerEnv;
    const meta = await c.req.json() as Meta;
    if (!Array.isArray(meta.groups) || !Array.isArray(meta.rulesets) || !Array.isArray(meta.profiles) || !Array.isArray(meta.rules ?? [])) {
      return c.json({ error: 'meta 结构非法' }, 400);
    }
    // 配置名是下载链接的路径段：slug 规范 + 全局唯一，整集合校验（重命名同样拦）
    const nameProblems = profileNameProblems(meta.profiles);
    if (nameProblems.length > 0) {
      return c.json({ error: '配置名不合法，未写入', problems: nameProblems }, 400);
    }
    const store = new D1ConfigStore(env.CONFIG_DB);
    const before = await loadMeta(store);
    // 编辑与发布解耦：保存只做被改实体的轻校验，不再用全局 validateMeta 阻挡共享实体
    const changed = changedKeys(before, meta);
    const problems = lightValidate(meta, changed);
    if (problems.length > 0) {
      return c.json({ error: '实体自身校验未通过，未写入', problems }, 400);
    }
    // 配置保存严格按自身 target 校验；不兼容返回明确错误与字段位置
    const strictIssues: Array<{ fieldPath: string; rowIndex?: number; reason: string }> = [];
    const strictProblems: string[] = [];
    for (const profile of meta.profiles) {
      if (!changed.includes(`profile:${profile.name}`)) continue;
      const result = validateProfileForTarget(meta, profile);
      strictProblems.push(...result.problems);
      strictIssues.push(...result.issues);
    }
    if (strictProblems.length > 0) {
      return c.json({ error: '配置与当前 target 不兼容，未写入', problems: [...new Set(strictProblems)], issues: strictIssues }, 400);
    }
    const affected = affectedByChange(before, meta);
    await store.saveMeta(meta);
    await store.audit('admin', 'save', 'config:meta', `affected=${affected.length}`);
    return c.json({ ok: true, warnings: [], affected });
  });

  const store = (c: any): D1ConfigStore => new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
  // 节点源不再要求指定协议：内容按 Clash YAML / 分享链接 / base64 自动识别
  const validSource = (s: any): boolean =>
    Boolean(s && typeof s.tag === 'string' && s.tag && typeof s.url === 'string' && s.url);

  admin.get('/sources', async (c) => c.json({ sources: await store(c).getSources() }));
  admin.post('/sources', async (c) => {
    const source = await c.req.json().catch(() => null) as any;
    if (!validSource(source)) return c.json({ error: '节点源需要 tag / url' }, 400);
    await store(c).addSource(source);
    return c.json({ ok: true }, 201);
  });
  admin.put('/sources/:tag', async (c) => {
    const tag = decodeURIComponent(c.req.param('tag'));
    const source = await c.req.json().catch(() => null) as any;
    if (!validSource(source)) return c.json({ error: '节点源需要 tag / url' }, 400);
    if (!(await store(c).updateSource(tag, source))) return c.json({ error: `订阅源不存在: ${tag}` }, 404);
    return c.json({ ok: true });
  });
  admin.delete('/sources/:tag', async (c) => {
    const tag = decodeURIComponent(c.req.param('tag'));
    if (!(await store(c).deleteSource(tag))) return c.json({ error: `订阅源不存在: ${tag}` }, 404);
    return c.json({ ok: true });
  });
  admin.put('/sources', async (c) => {
    const body = await c.req.json() as { sources: Parameters<D1ConfigStore['saveSources']>[0] };
    await store(c).saveSources(body.sources ?? []);
    return c.json({ ok: true });
  });

  /** 统一节点清单：手动节点 + 节点源节点，附带来源与最近测速结果 */
  admin.get('/nodes', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const nodes = await store.listNodes();
    const sources = await store.getSources();
    const syncStatus: Record<string, unknown> = {};
    for (const source of sources) {
      const raw = await store.getSetting(`sync:${source.tag}`);
      if (raw) {
        try { syncStatus[source.tag] = JSON.parse(raw); } catch { /* 忽略损坏的状态 */ }
      }
    }
    return c.json({ nodes, sources, syncStatus });
  });

  admin.post('/nodes', async (c) => {
    const data = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!data || !data.name || !data.type || !data.server || !data.port) {
      return c.json({ error: '节点需要 name / type / server / port' }, 400);
    }
    const id = await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB).addNode(data);
    return c.json({ ok: true, id }, 201);
  });

  admin.put('/nodes/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => ({})) as { data?: Record<string, unknown>; enabled?: boolean };
    if (!Number.isInteger(id)) return c.json({ error: 'id 非法' }, 400);
    const ok = await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB).updateNode(id, body);
    if (!ok) return c.json({ error: `节点不存在: ${id}` }, 404);
    return c.json({ ok: true });
  });

  admin.delete('/nodes/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id)) return c.json({ error: 'id 非法' }, 400);
    const ok = await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB).deleteNode(id);
    if (!ok) return c.json({ error: `节点不存在: ${id}` }, 404);
    return c.json({ ok: true });
  });

  /** 记录一次连通性测试结果，列表里展示“上次测速” */
  admin.put('/nodes/:id/test', async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => ({})) as { ms?: number | null; ok?: boolean };
    if (!Number.isInteger(id)) return c.json({ error: 'id 非法' }, 400);
    await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB)
      .recordNodeTest(id, body.ms === undefined || body.ms === null ? null : Number(body.ms), Boolean(body.ok));
    return c.json({ ok: true });
  });

  /** 同步全部节点源；`?tag=` 只同步一个 */
  admin.post('/nodes/sync', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const tag = c.req.query('tag');
    if (tag) {
      const source = (await store.getSources()).find((s) => s.tag === tag);
      if (!source) return c.json({ error: `节点源不存在: ${tag}` }, 404);
      return c.json({ results: [await syncSource(store, source)] });
    }
    return c.json({ results: await syncAllSources(store) });
  });

  /** 分享链接 → 节点对象（与后端聚合走同一套解析器，避免前端重复实现导致丢字段） */
  admin.post('/nodes/parse', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { link?: string };
    const link = String(body.link ?? '').trim();
    if (!link) return c.json({ error: '链接为空' }, 400);
    const node = parseProxyUri(link);
    if (!node) return c.json({ error: '链接无法解析（协议不支持或缺少关键参数）' }, 400);
    return c.json({ node });
  });

  /** 节点对象 → 分享链接（与解析器互为逆运算；协议表达不了时返回 400） */
  admin.post('/nodes/link', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { node?: Record<string, unknown> };
    const link = toShareLink(body.node as any);
    if (!link) return c.json({ error: '该节点无法用分享链接完整表达' }, 400);
    return c.json({ link });
  });

  const listApiTokens = async (c: any) => c.json({
    tokens: await new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB).listTokens(),
  });
  admin.get('/tokens', listApiTokens);

  /**
   * 订阅源预览：抓一次上游，把内容归一化成节点并输出 Clash YAML
   * 支持三种上游形态：裸分享链接、base64(分享链接换行分隔)、Clash YAML
   */
  admin.get('/sources/:tag/preview', async (c) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const tag = decodeURIComponent(c.req.param('tag'));
    const source = (await store.getSources()).find((s) => s.tag === tag);
    if (!source) return c.json({ error: `订阅源不存在: ${tag}` }, 404);

    const started = Date.now();
    let text = '';
    let status = 0;
    try {
      const res = await fetch(source.url, {
        headers: { 'User-Agent': 'clash-verge/1.0', Accept: '*/*' },
        redirect: 'follow',
      });
      status = res.status;
      text = await res.text();
    } catch (error) {
      return c.json({ ok: false, status, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) }, 502);
    }

    const parsed = parseSubscriptionContent(text);
    const nodes = parsed.nodes as unknown as Array<Record<string, unknown>>;
    const detected = parsed.detected;

    return c.json({
      ok: status >= 200 && status < 300,
      status,
      ms: Date.now() - started,
      bytes: text.length,
      detected,
      nodeCount: nodes.length,
      yaml: nodes.length ? nodesToYaml(nodes as any) : '',
      // 供前端逐个测连通性：只暴露探测需要的字段
      targets: nodes.map((n, i) => ({
        index: i,
        name: String(n.name ?? ''),
        type: String(n.type ?? ''),
        server: String(n.server ?? ''),
        port: Number(n.port ?? 0),
      })),
      raw: text.length > 4000 ? `${text.slice(0, 4000)}\n…（共 ${text.length} 字节）` : text,
    });
  });

  /**
   * 规则集来源预览：抓一次该 URL，原样返回内容与元信息
   * 只读操作：不转换、不写 KV 缓存与取源记录
   */
  admin.post('/rulesets/source-preview', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { url?: string };
    const url = String(body.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) return c.json({ error: '来源地址必须是 http(s) URL' }, 400);

    const started = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'clash-verge/1.0', Accept: '*/*' }, redirect: 'follow' });
      const buffer = await res.arrayBuffer();
      const ms = Date.now() - started;
      const bytes = buffer.byteLength;
      if (!res.ok) return c.json({ ok: false, status: res.status, ms, bytes, error: `上游返回 ${res.status}` }, 502);

      const format = detectFormat(url, undefined, undefined);
      // mrs 是二进制，原样展示没有意义，给 base64 片段并标注
      if (format === 'mrs') {
        const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer).slice(0, 4096)));
        return c.json({
          ok: true, status: res.status, ms, bytes, format,
          body: `（mrs 二进制，${bytes} 字节）\n${base64}`,
        });
      }

      const text = new TextDecoder().decode(buffer);
      const limit = 200_000;
      return c.json({
        ok: true, status: res.status, ms, bytes, format,
        body: text.length > limit ? `${text.slice(0, limit)}\n…（已截断，共 ${text.length} 字符）` : text,
      });
    } catch (error) {
      return c.json({ ok: false, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) }, 502);
    }
  });

  /** 节点连通性测试：Worker 直连 server:port，只判断可达性与握手耗时，不经过代理 */
  admin.post('/latency', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { server?: string; port?: number };
    const server = String(body.server ?? '').trim();
    const port = Number(body.port);
    if (!server || !Number.isInteger(port)) return c.json({ error: '缺少 server / port' }, 400);
    const schemes = port === 443 ? ['https', 'http'] : ['http', 'https'];
    let lastError = '';
    for (const scheme of schemes) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        await fetch(`${scheme}://${server}:${port}/`, { method: 'GET', signal: controller.signal, redirect: 'manual' });
        clearTimeout(timer);
        return c.json({ ok: true, ms: Date.now() - started, scheme });
      } catch (error) {
        clearTimeout(timer);
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return c.json({ ok: false, error: lastError || '连接失败' }, 502);
  });


  /** 规则集取源记录：按 slug × 目标格式返回 { last, history } */
  // 兼容早期单点接口的路径，返回同一份多 token 列表
  admin.get('/token', listApiTokens);

  admin.post('/tokens', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { label?: string; lifetime?: string };
    const expiresAt = tokenExpiry(body.lifetime ?? 'never');
    if (expiresAt === undefined) return c.json({ error: '未知的有效期选项' }, 400);
    const label = String(body.label ?? '').trim();
    if (!label) return c.json({ error: '名称必填' }, 400);
    const db = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    if ((await db.listTokens()).some((t) => t.label === label)) {
      return c.json({ error: '名称已存在' }, 409);
    }
    const plain = newTokenPlaintext();
    const id = crypto.randomUUID();
    await db.createToken(id, label, await sha256Hex(plain), expiresAt);
    await db.audit('admin', 'create', `api_token:${id}`, `label=${label}`);
    return c.json({ id, token: plain, expiresAt }, 201);
  });

  admin.post('/tokens/:id/rotate', async (c) => {
    const id = c.req.param('id');
    const db = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const plain = newTokenPlaintext();
    if (!(await db.rotateToken(id, await sha256Hex(plain)))) {
      return c.json({ error: 'token 不存在' }, 404);
    }
    await db.audit('admin', 'rotate', `api_token:${id}`);
    return c.json({ ok: true, token: plain });
  });

  admin.delete('/tokens/:id', async (c) => {
    const id = c.req.param('id');
    const db = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    if (!(await db.revokeToken(id))) return c.json({ error: 'token 不存在' }, 404);
    await db.audit('admin', 'revoke', `api_token:${id}`);
    return c.json({ ok: true });
  });

  /** 配置规则策略下拉用的轻量节点名清单，避免让用户在 UI 手输节点名 */
  admin.get('/node-names', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const nodes = await loadRenderNodes(store);
    const target = c.req.query('target');
    // 各端发射器支持的协议不同；mihomo 支持全部解析出的节点
    const visible = target === 'loon'
      ? nodes.filter((n) => ['vless', 'hysteria2', 'hy2'].includes(String(n.type).toLowerCase()))
      : target === 'qx'
        ? nodes.filter((n) => ['ss', 'shadowsocks', 'vmess', 'vless', 'trojan', 'http', 'socks5', 'hysteria2', 'hy2'].includes(String(n.type).toLowerCase()))
        : nodes;
    return c.json({ names: visible.map((n) => n.name) });
  });

  /**
   * 清除某个规则集的转换缓存（保留 last-good 兜底）
   * 下次请求 /rules/<slug>.<ext> 时会重新拉取并转换
   */
  admin.post('/rulesets/:slug/cache/purge', async (c) => {
    const env = c.env as WorkerEnv;
    const slug = decodeURIComponent(c.req.param('slug'));
    // 覆盖历史版本遗留键与 last-good；prov:* 取源记录保留
    const matches = (name: string): boolean => {
      const parts = name.split(':');
      if (parts[0] !== 'rules') return false;
      const slugPart = parts[1] === 'lastgood' ? parts[2] : (/^v\d+$/.test(parts[1]) ? parts[2] : parts[1]);
      return slugPart === slug;
    };
    let cursor: string | undefined;
    let deleted = 0;
    do {
      const listed = await env.SUBSCRIPTION_KV.list({ prefix: 'rules:', cursor });
      for (const key of listed.keys) {
        if (!matches(key.name)) continue;
        await env.SUBSCRIPTION_KV.delete(key.name);
        deleted += 1;
      }
      cursor = listed.list_complete ? undefined : listed.cursor;
    } while (cursor);
    if (!deleted) return c.json({ ok: true, deleted, message: '没有缓存需要清除' });
    return c.json({ ok: true, deleted });
  });

  /** 所有规则集的取源记录，附带每个规则集是否已有可用缓存 */
  admin.get('/rulesets/provenance', async (c) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = await store.getMeta();
    const provenance: Record<string, Record<string, unknown>> = {};
    for (const ruleset of meta?.rulesets ?? []) {
      for (const ext of ['yaml', 'list', 'qx', 'mrs', 'lsr']) {
        for (const variant of [undefined, 'nr']) {
          const key = variant ? `prov:${ruleset.slug}:${ext}:${variant}` : `prov:${ruleset.slug}:${ext}`;
          const entry = await env.SUBSCRIPTION_KV.get<unknown>(key, 'json');
          if (!entry) continue;
          provenance[ruleset.slug] = provenance[ruleset.slug] ?? {};
          provenance[ruleset.slug][variant ? `${ext}:nr` : ext] = entry;
        }
      }
    }

    // 精确统计：只算「当前指纹」下的缓存，并区分 yaml / list / list:nr / mrs / lsr
    const present = new Map<string, Set<string>>();
    let cursor: string | undefined;
    do {
      const listed = await env.SUBSCRIPTION_KV.list({ prefix: 'rules:', cursor });
      for (const key of listed.keys) {
        const parsed = parseCacheKey(key.name);
        if (!parsed) continue;
        const bucket = present.get(parsed.slug) ?? new Set<string>();
        bucket.add(`${parsed.variant}@${parsed.fingerprint}`);
        present.set(parsed.slug, bucket);
      }
      cursor = listed.list_complete ? undefined : listed.cursor;
    } while (cursor);

    // 只报告实际已缓存的内容（当前指纹下），不预估将来会缓存什么
    const cache: Record<string, string[]> = {};
    for (const ruleset of meta?.rulesets ?? []) {
      const fingerprint = rulesetFingerprint(ruleset);
      cache[ruleset.slug] = [...(present.get(ruleset.slug) ?? [])]
        .filter((item) => item.endsWith(`@${fingerprint}`))
        .map((item) => item.slice(0, item.lastIndexOf('@')))
        .sort();
    }

    return c.json({ provenance, cache });
  });

  /** 最近的配置拉取记录（mihomo / loon / 订阅），供管理界面右侧卡片展示 */
  admin.get('/reads', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') ?? 20) || 20));
    const reads = await store.listConfigReads(limit);
    await store.pruneConfigReads(200);
    return c.json({ reads });
  });

  /** 每个配置实际进入产出的数量（规则 / 策略组 / 规则集），供列表与概览展示 */
  admin.get('/profile-summaries', async (c) => {
    const store = new D1ConfigStore((c.env as WorkerEnv).CONFIG_DB);
    const meta = await store.getMeta();
    const summaries: Record<string, { target: string; rules: number; groups: number; rulesets: number }> = {};
    if (!meta) return c.json({ summaries });

    const byName = new Map<string, any>([
      ...meta.groups.map((g: any) => [String(g.name), g] as [string, any]),
      ...meta.profiles.flatMap((p: any) => (p.localGroups ?? []).map((g: any) => [String(g.name), g] as [string, any])),
    ]);
    for (const profile of meta.profiles) {
      const deps = collectRuleDependencies(profile, meta, profile.target);
      const groups = new Set(deps.groups);
      const stack = [...groups];
      while (stack.length) {
        const group = byName.get(stack.pop()!);
        for (const member of group?.members ?? []) {
          const child = 'group' in member ? String(member.group) : '';
          if (child && !groups.has(child)) { groups.add(child); stack.push(child); }
        }
      }
      const rules = profile.rules.filter((r: any) => !r.only || r.only.includes(profile.target)).length;
      summaries[profile.name] = { target: profile.target, rules, groups: groups.size, rulesets: deps.rulesets.length };
    }
    return c.json({ summaries });
  });

  admin.post('/preview', async (c) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = (await store.getMeta());
    const body = await c.req.json().catch(() => ({})) as Record<string, any>;
    const scope = String(body.scope ?? 'config');

    if (scope === 'filter' && meta) {
      const nodes = await loadRenderNodes(store);
      const names = expandFilter(body.include, body.exclude, nodes);
      return c.json({ total: nodes.length, matched: names.length, names, error: null });
    }
    if (scope === 'rulesets' && meta) {
      return c.json({ feasibility: feasibilityMap(meta.rulesets) });
    }
    if (scope === 'ruleset' && meta) {
      // body.ruleset 让保存前的草稿也能做同样的可行性校验
      const rs = (body.ruleset as RuleSetMeta | undefined) ?? meta.rulesets.find((r: RuleSetMeta) => r.slug === body.slug);
      if (!rs) return c.json({ error: '规则集不存在' }, 404);
      const target = String(body.target ?? 'mihomo') as Target;
      const feasible = targetFeasible(rs.sources, target);
      return c.json({ feasible, problems: feasible ? [] : [`规则集 ${rs.slug} 在 ${target} 无可用源`], warnings: [], source: rs.sources[0] ?? null });
    }
    if (scope === 'config' && meta) {
      const profile = (body.profile ?? meta.profiles.find((p: ProfileMeta) => p.target === (body.target ?? 'mihomo'))) as ProfileMeta | undefined;
      if (!profile) return c.json({ error: '没有可预览的配置' }, 404);
      const nodes = await loadRenderNodes(store);
      const token = String(body.token ?? '<your api token>') || '<your api token>';
      const options = { nodes, meta, profile, rulesBaseUrl: publicOrigin(c), token };
      const renderer = PREVIEW_RENDERERS[profile.target] ?? PREVIEW_RENDERERS.mihomo;
      const result = renderer(options);
      const validated = validateProfileForTarget(meta, profile);
      const problems = [...result.report.problems, ...validated.problems];
      return c.json({ rendered: result.text, report: { ...result.report, problems, warnings: result.report.warnings } });
    }
    return c.json({ error: '尚未初始化 meta' }, 503);
  });

  router.route('/', admin);
  return router;
}
