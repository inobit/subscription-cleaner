import { Hono } from 'hono';
import { readAuthMiddleware } from '../middleware/read-auth.ts';
import { D1ConfigStore } from '../storage/d1-config.ts';
import type { WorkerEnv } from '../config-worker.ts';
import type { RuleSetMeta } from '../core/meta/types.ts';
import { detectFormat, rankedSources } from '../core/meta/rule-sources.ts';
import { rulesCacheKey, rulesLastGoodKey } from '../core/meta/cache-keys.ts';
import { labelFromUrl } from '../core/meta/format.ts';
import { applyNoResolve, emitRules, parseRules, type SourceFormat, type TargetExt } from '../core/render/rule-convert.ts';

/** 默认缓存时长：规则集未指定 cacheTtlHours 时使用 */
const DEFAULT_TTL_HOURS = 24;
/** 转换语义变更时递增，避免旧语义的缓存继续供货 */
const HISTORY_LIMIT = 10;

export type SupplyMode = 'passthrough' | 'convert' | 'extract';
export type Outcome = 'ok' | 'stale' | 'error';

/** 一次真实回源的完整记录（规格 §2.2） */
export interface ProvLast {
  at: number;
  sourceUrl: string | null;
  sourceFormat: string | null;
  mode: SupplyMode;
  kept: number;
  dropped: number;
  outcome: Outcome;
  error?: string;
}

export interface ProvHistoryItem {
  at: number;
  kept: number;
  dropped: number;
  outcome: Outcome;
}

export interface ProvEntry {
  last: ProvLast;
  history: ProvHistoryItem[];
}

const provKey = (slug: string, ext: string, variant?: string): string =>
  variant ? `prov:${slug}:${ext}:${variant}` : `prov:${slug}:${ext}`;

/** 源指纹：源地址/目标/behavior 变了就换缓存，避免继续发旧源内容 */
export function sourceFingerprint(ruleset: RuleSetMeta): string {
  const raw = JSON.stringify({
    behavior: ruleset.behavior,
    sources: (ruleset.sources ?? []).map((s) => ({ url: s.url, target: s.target ?? null })),
  });
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) hash = ((hash * 33) ^ raw.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/** 只有真实回源才写；缓存命中不写。历史保留最近 10 条 */
async function writeProv(
  kv: KVNamespace,
  slug: string,
  ext: string,
  last: ProvLast,
  variant?: string,
): Promise<void> {
  const previous = await kv.get<ProvEntry>(provKey(slug, ext, variant), 'json');
  const history: ProvHistoryItem[] = previous?.last
    ? [
      { at: previous.last.at, kept: previous.last.kept, dropped: previous.last.dropped, outcome: previous.last.outcome },
      ...(previous.history ?? []),
    ].slice(0, HISTORY_LIMIT)
    : (previous?.history ?? []).slice(0, HISTORY_LIMIT);
  await kv.put(provKey(slug, ext, variant), JSON.stringify({ last, history } satisfies ProvEntry));
}

interface CacheEntry {
  body: string;
  sourceUrl: string;
  via: string;
  fetchedAt: number;
  binary?: boolean;
}

/** 规则集惰性服务：扩展名即格式契约；只在请求时转换，缓存沿用 24h/stale */
export function createRulesRouter(): Hono {
  const router = new Hono();

  /** 所有规则集的取源记录：按 slug × 目标格式返回 last + history */
  router.get('/rulesets/provenance', readAuthMiddleware, async (c) => {
    const env = c.env as WorkerEnv;
    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = (await store.getMeta());
    const rulesets = meta?.rulesets ?? [];
    const result: Record<string, Record<string, ProvEntry>> = {};
    for (const ruleset of rulesets) {
      for (const ext of ['yaml', 'list', 'mrs', 'lsr']) {
        for (const variant of [undefined, 'nr']) {
          const entry = await env.SUBSCRIPTION_KV.get<ProvEntry>(provKey(ruleset.slug, ext, variant), 'json');
          if (!entry) continue;
          result[ruleset.slug] = result[ruleset.slug] ?? {};
          result[ruleset.slug][variant ? `${ext}:nr` : ext] = entry;
        }
      }
    }
    return c.json({ provenance: result });
  });

  router.get('/rules/:file', readAuthMiddleware, async (c) => {
    const env = c.env as WorkerEnv;
    const file = c.req.param('file');
    const match = /^(.+)\.(yaml|list|mrs|lsr)$/.exec(file);
    if (!match) return c.json({ error: '扩展名必须是 yaml / list / mrs / lsr' }, 400);
    const slug = decodeURIComponent(match[1]);
    const ext = match[2] as 'yaml' | 'list' | 'mrs' | 'lsr';
    // Loon 的 no-resolve 只能体现在下发内容里，用查询参数区分变体
    const noResolve = c.req.query('nr') === '1';
    const variant = noResolve ? 'nr' : undefined;

    const store = new D1ConfigStore(env.CONFIG_DB);
    const meta = (await store.getMeta());
    const ruleset = meta?.rulesets.find((r: RuleSetMeta) => r.slug === slug);
    if (!ruleset) return c.json({ error: `规则集不存在: ${slug}` }, 404);

    const fingerprint = sourceFingerprint(ruleset);
    const cacheKey = rulesCacheKey(slug, ext, fingerprint, noResolve);
    const lastGoodKey = rulesLastGoodKey(slug, ext);
    // ?refresh=1 跳过读取（仍会写回），用于手工强制刷新
    const forceRefresh = c.req.query('refresh') === '1';
    const cached = forceRefresh ? null : await env.SUBSCRIPTION_KV.get<CacheEntry>(cacheKey, 'json');
    const candidates = rankedSources(ruleset.sources, ext);
    if (!candidates.length) {
      await writeProv(env.SUBSCRIPTION_KV, slug, ext, {
        at: Date.now(), sourceUrl: null, sourceFormat: null, mode: 'passthrough',
        kept: 0, dropped: 0, outcome: 'error', error: `没有可供给 .${ext} 的源`,
      }, variant);
      return c.json({ error: `${slug} 没有可供给 .${ext} 的源` }, 422);
    }

    // 缓存命中：直接供货，不写取源记录
    const ttlMs = (ruleset.cacheTtlHours ?? DEFAULT_TTL_HOURS) * 3600 * 1000;
    if (cached && Date.now() - cached.fetchedAt < ttlMs) {
      return respond(c, ext, cached, noResolve);
    }

    let entry: CacheEntry | undefined;
    let lastError: unknown;
    let failure: ProvLast | undefined;

    for (const source of candidates) {
      try {
        const response = await fetch(source.url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        if (ext === 'mrs') {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (!bytes.length) throw new Error('空正文');
          let binary = '';
          for (const b of bytes) binary += String.fromCharCode(b);
          entry = { body: btoa(binary), sourceUrl: source.url, via: 'direct', fetchedAt: Date.now(), binary: true };
          await writeProv(env.SUBSCRIPTION_KV, slug, ext, {
            at: Date.now(), sourceUrl: source.url, sourceFormat: 'mrs', mode: 'passthrough',
            kept: 1, dropped: 0, outcome: 'ok',
          }, variant);
          break;
        }

        const text = await response.text();
        if (!text.trim()) throw new Error('空正文');

        if (ext === 'lsr') {
          const kept = text.split(/\r?\n/).filter((line) => line.trim()).length;
          entry = { body: text, sourceUrl: source.url, via: 'direct', fetchedAt: Date.now() };
          await writeProv(env.SUBSCRIPTION_KV, slug, ext, {
            at: Date.now(), sourceUrl: source.url, sourceFormat: 'lsr', mode: 'passthrough',
            kept, dropped: 0, outcome: 'ok',
          }, variant);
          break;
        }

        const format = detectFormat(source.url, text, source.format);
        if (format === 'mrs' || format === 'lsr' || format === 'unknown') {
          throw new Error(`源格式不可转换: ${format}`);
        }
        const parsed = parseRules(text, format as SourceFormat, ruleset.behavior);
        const emitted = emitRules(parsed.entries, ext as TargetExt, ruleset.behavior);
        const droppedTotal = parsed.dropped + emitted.dropped;

        if (!emitted.kept) {
          failure = {
            at: Date.now(), sourceUrl: source.url, sourceFormat: format,
            mode: droppedTotal > 0 ? 'extract' : 'convert',
            kept: 0, dropped: droppedTotal, outcome: 'error',
            error: parsed.entries.length ? '目标端没有可发射的条目' : '转换后为空集',
          };
          throw new Error(failure.error);
        }

        const sameFormat =
          (ext === 'yaml' && format === 'clash-yaml') ||
          (ext === 'list' && format === 'loon-list');
        const preferred = source.target === (ext === 'list' ? 'loon' : 'mihomo');
        const extracted = droppedTotal > 0 && ruleset.behavior !== 'classical';
        const mode: SupplyMode = extracted ? 'extract' : sameFormat && preferred ? 'passthrough' : 'convert';

        entry = {
          body: emitted.body,
          sourceUrl: source.url,
          via: mode === 'passthrough' ? 'direct' : `${mode}:${format}`,
          fetchedAt: Date.now(),
        };
        await writeProv(env.SUBSCRIPTION_KV, slug, ext, {
          at: Date.now(), sourceUrl: source.url, sourceFormat: labelFromUrl(source.url), mode,
          kept: emitted.kept, dropped: droppedTotal, outcome: 'ok',
        }, variant);
        break;
      } catch (error) {
        lastError = error;
        // 网络错误也要留下尝试的源与格式，便于溯源
        if (!failure) {
          failure = {
            at: Date.now(), sourceUrl: source.url, sourceFormat: labelFromUrl(source.url),
            mode: 'passthrough', kept: 0, dropped: 0, outcome: 'error',
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }
    }

    if (!entry) {
      const detail = lastError instanceof Error ? lastError.message : String(lastError);
      const lastGood = cached ? null : await env.SUBSCRIPTION_KV.get<CacheEntry & { fingerprint?: string }>(lastGoodKey, 'json');
      // 源变了就不再发旧源内容，避免“改了源还发旧缓存”
      const usableStale = lastGood && lastGood.fingerprint === fingerprint ? lastGood : null;
      if (!cached && !usableStale) {
        await writeProv(env.SUBSCRIPTION_KV, slug, ext, failure ?? {
          at: Date.now(), sourceUrl: null, sourceFormat: null, mode: 'passthrough',
          kept: 0, dropped: 0, outcome: 'error', error: detail,
        }, variant);
        return c.json({ error: `回源失败且无缓存: ${detail}` }, 502);
      }
      const staleEntry = cached ?? usableStale!;
      // 回源失败但发了旧缓存：必须记录，这是最需要被看见的一类
      await writeProv(env.SUBSCRIPTION_KV, slug, ext, failure ?? {
        at: Date.now(), sourceUrl: staleEntry.sourceUrl, sourceFormat: labelFromUrl(staleEntry.sourceUrl),
        mode: 'passthrough', kept: 0, dropped: 0, outcome: 'stale', error: detail,
      }, variant);
      if (!failure) {
        const stored = await env.SUBSCRIPTION_KV.get<ProvEntry>(provKey(slug, ext, variant), 'json');
        if (stored?.last) {
          await env.SUBSCRIPTION_KV.put(provKey(slug, ext, variant), JSON.stringify({
            last: { ...stored.last, outcome: 'stale', error: detail },
            history: stored.history,
          } satisfies ProvEntry));
        }
      }
      return respond(c, ext, staleEntry, noResolve);
    }

    // KV 侧也带上同样的过期时间，避免过期缓存长期占空间
    await env.SUBSCRIPTION_KV.put(cacheKey, JSON.stringify(entry), {
      expirationTtl: Math.max(60, Math.round(ttlMs / 1000)),
    });
    await env.SUBSCRIPTION_KV.put(lastGoodKey, JSON.stringify({ ...entry, fingerprint }));
    return respond(c, ext, entry, noResolve);
  });

  return router;
}

function respond(c: any, ext: string, entry: CacheEntry, noResolve = false): Response {
  c.header('X-Rule-Source', entry.sourceUrl);
  c.header('X-Rule-Via', entry.via);
  if (entry.binary) {
    const binary = atob(entry.body);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    c.header('Content-Type', 'application/octet-stream');
    return c.body(bytes.buffer as ArrayBuffer);
  }
  c.header('Content-Type', ext === 'yaml' ? 'text/yaml; charset=utf-8' : 'text/plain; charset=utf-8');
  // no-resolve 变体只改 Loon 的 .list 内容
  const body = noResolve && ext === 'list' ? applyNoResolve(entry.body) : entry.body;
  return c.body(body);
}
