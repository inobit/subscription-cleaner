import type { RuleSetMeta } from './types.ts';

/** 规则集转换缓存的键结构：改版本号即整体失效 */
export const CACHE_VERSION = 'v9';

/** 缓存键里的变体名（ext 或 ext:nr） */
export type CacheVariant = string;

/** 源指纹：源地址/目标/behavior 变了就换缓存，避免继续发旧源内容 */
export function rulesetFingerprint(ruleset: RuleSetMeta): string {
  const raw = JSON.stringify({
    behavior: ruleset.behavior,
    sources: (ruleset.sources ?? []).map((s) => ({ url: s.url, target: s.target ?? null })),
  });
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) hash = ((hash * 33) ^ raw.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/** 单个规则集缓存键 */
export function rulesCacheKey(slug: string, variant: CacheVariant, fingerprint: string): string {
  return `rules:${CACHE_VERSION}:${slug}:${variant}:${fingerprint}`;
}

/** 某个规则集的所有缓存键前缀（用于清除） */
export function rulesCachePrefix(slug: string): string {
  return `rules:${CACHE_VERSION}:${slug}:`;
}

/** 上次成功结果的兜底键（不随版本失效，也不参与清除） */
export function rulesLastGoodKey(slug: string, ext: string): string {
  return `rules:lastgood:${slug}:${ext}`;
}

/**
 * 从缓存键名解析出 (slug, variant, fingerprint)
 * @param name KV 键名
 */
export function parseCacheKey(name: string): { slug: string; variant: CacheVariant; fingerprint: string } | null {
  const parts = name.split(':');
  if (parts[0] !== 'rules' || parts[1] === 'lastgood') return null;
  // 兼容无版本号的旧键：rules:<slug>:<ext>:<fp>
  const offset = /^v\d+$/.test(parts[1]) ? 1 : 0;
  const slug = parts[offset + 1];
  const ext = parts[offset + 2];
  // 变体可能是 list:nr，多占一段
  const hasNr = parts[offset + 3] === 'nr';
  const variant = hasNr ? `${ext}:nr` : ext;
  const fingerprint = parts[offset + (hasNr ? 4 : 3)];
  if (!slug || !ext || !fingerprint) return null;
  return { slug, variant, fingerprint };
}
