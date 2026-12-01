import { describe, expect, it } from 'vitest';
import { groupTargets, rulesetTargets, standardRuleTargets } from '../../src/core/meta/targets.ts';
import type { Meta } from '../../src/core/meta/types.ts';

describe('target 能力矩阵', () => {
  it('mihomo-only 内置策略限制策略组 target', () => {
    expect(groupTargets({ name: 'G', type: 'select', members: [{ builtin: 'REJECT-IMG' }] })).toEqual(['loon']);
    expect(groupTargets({ name: 'G', type: 'select', members: [{ builtin: 'DIRECT' }] })).toEqual(['mihomo', 'loon']);
  });

  it('source.target 只是首选，文本类可互转，mrs 只 mihomo', () => {
    expect(rulesetTargets([{ url: 'https://example.com/a.yaml', target: 'mihomo' }])).toEqual({ mihomo: 'direct', loon: 'convert' });
    expect(rulesetTargets([{ url: 'https://example.com/b.list', target: 'loon' }])).toEqual({ mihomo: 'convert', loon: 'direct' });
    expect(rulesetTargets([{ url: 'https://example.com/c.mrs', target: 'mihomo' }])).toEqual({ mihomo: 'direct', loon: null });
    expect(rulesetTargets([{ url: 'https://example.com/c.lsr', target: 'loon' }])).toEqual({ mihomo: null, loon: 'direct' });
    expect(rulesetTargets([{ url: 'https://example.com/c.unknown' }])).toEqual({ mihomo: null, loon: null });
  });

  it('标准规则取类型与依赖的最小 target 交集', () => {
    const meta: Meta = {
      groups: [], rulesets: [], rules: [], profiles: [],
    };
    expect(standardRuleTargets({ slug: 'g', name: 'G', type: 'geosite', value: 'cn' }, meta)).toEqual(['mihomo']);
    expect(standardRuleTargets({ slug: 'r', name: 'R', type: 'ruleset', value: 'missing' }, meta)).toEqual([]);
  });
});
