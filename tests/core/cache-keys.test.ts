import { describe, expect, it } from 'vitest';
import {
  CACHE_VERSION, parseCacheKey, rulesCacheKey, rulesCachePrefix, rulesLastGoodKey, rulesetFingerprint,
} from '../../src/core/meta/cache-keys.ts';
import type { RuleSetMeta } from '../../src/core/meta/types.ts';

const textRuleset: RuleSetMeta = {
  slug: 'ads', name: 'Ads', behavior: 'domain',
  sources: [{ url: 'https://e.com/a.txt', target: 'mihomo' }],
};

describe('缓存键', () => {
  it('键包含版本、slug、变体、指纹', () => {
    expect(rulesCacheKey('ads', 'yaml', 'fp')).toBe(`rules:${CACHE_VERSION}:ads:yaml:fp`);
    expect(rulesCacheKey('ads', 'list:nr', 'fp')).toBe(`rules:${CACHE_VERSION}:ads:list:nr:fp`);
  });

  it('前缀只覆盖该规则集，last-good 不受影响', () => {
    const prefix = rulesCachePrefix('ads');
    expect(rulesCacheKey('ads', 'yaml', 'fp').startsWith(prefix)).toBe(true);
    expect(rulesLastGoodKey('ads', 'yaml').startsWith(prefix)).toBe(false);
    expect(rulesCacheKey('adsx', 'yaml', 'fp').startsWith(prefix)).toBe(false);
  });

  it('能从键名解析出 slug / 变体 / 指纹', () => {
    expect(parseCacheKey(rulesCacheKey('ads', 'list:nr', 'abc123')))
      .toEqual({ slug: 'ads', variant: 'list:nr', fingerprint: 'abc123' });
    expect(parseCacheKey(`rules:${CACHE_VERSION}:ads:yaml:abc`))
      .toEqual({ slug: 'ads', variant: 'yaml', fingerprint: 'abc' });
    expect(parseCacheKey('rules:v9:x:qx:nr:fp'))
      .toEqual({ slug: 'x', variant: 'qx:nr', fingerprint: 'fp' });
    expect(parseCacheKey(rulesCacheKey('ads', 'qx', 'fp')))
      .toEqual({ slug: 'ads', variant: 'qx', fingerprint: 'fp' });
    expect(parseCacheKey(`rules:lastgood:ads:yaml`)).toBeNull();
  });

  it('指纹随源与 behavior 变化', () => {
    const a = rulesetFingerprint(textRuleset);
    expect(a).not.toBe(rulesetFingerprint({ ...textRuleset, behavior: 'classical' }));
    expect(a).not.toBe(rulesetFingerprint({ ...textRuleset, sources: [{ url: 'https://e.com/b.txt', target: 'mihomo' }] }));
    expect(a).toBe(rulesetFingerprint({ ...textRuleset }));
  });
});
