import { describe, expect, it } from 'vitest';
import { CACHE_VERSION, rulesCacheKey, rulesCachePrefix, rulesLastGoodKey } from '../../src/core/meta/cache-keys.ts';

describe('规则集缓存键', () => {
  it('普通与 no-resolve 变体分开', () => {
    expect(rulesCacheKey('ads', 'yaml', 'fp', false)).toBe(`rules:${CACHE_VERSION}:ads:yaml:fp`);
    expect(rulesCacheKey('ads', 'list', 'fp', true)).toBe(`rules:${CACHE_VERSION}:ads:list:fp:nr`);
  });

  it('前缀只覆盖该规则集的正常缓存', () => {
    const prefix = rulesCachePrefix('ads');
    expect(prefix).toBe(`rules:${CACHE_VERSION}:ads:`);
    expect(rulesCacheKey('ads', 'yaml', 'fp', false).startsWith(prefix)).toBe(true);
    expect(rulesLastGoodKey('ads', 'yaml').startsWith(prefix)).toBe(false);
    expect(rulesCacheKey('adsx', 'yaml', 'fp', false).startsWith(prefix)).toBe(false);
  });
});
