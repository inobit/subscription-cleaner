/** 规则集转换缓存的键结构：改版本号即整体失效 */
export const CACHE_VERSION = 'v9';

/** 单个规则集缓存键 */
export function rulesCacheKey(slug: string, ext: string, fingerprint: string, noResolve: boolean): string {
  return `rules:${CACHE_VERSION}:${slug}:${ext}:${fingerprint}${noResolve ? ':nr' : ''}`;
}

/** 某个规则集的所有缓存键前缀（用于清除） */
export function rulesCachePrefix(slug: string): string {
  return `rules:${CACHE_VERSION}:${slug}:`;
}

/** 上次成功结果的兜底键（不随版本失效，也不参与清除） */
export function rulesLastGoodKey(slug: string, ext: string): string {
  return `rules:lastgood:${slug}:${ext}`;
}
