import { describe, expect, it } from 'vitest';
import { groupTargets, rulesetTargets, standardRuleTargets } from '../../src/core/meta/targets.ts';
import type { Meta } from '../../src/core/meta/types.ts';

describe('target 能力矩阵', () => {
  it('mihomo-only 内置策略限制策略组 target', () => {
    expect(groupTargets({ name: 'G', type: 'select', members: [{ builtin: 'REJECT-IMG' }] })).toEqual(['loon']);
    expect(groupTargets({ name: 'G', type: 'select', members: [{ builtin: 'DIRECT' }] })).toEqual(['mihomo', 'loon', 'qx']);
    expect(groupTargets({ name: 'G', type: 'select', members: [{ builtin: 'REJECT-DROP' }] })).toEqual(['mihomo', 'loon']);
  });

  it('source.target 只是首选，文本类可互转，mrs 只 mihomo', () => {
    expect(rulesetTargets([{ url: 'https://example.com/a.yaml', target: 'mihomo' }])).toEqual({ mihomo: 'direct', loon: 'convert', qx: 'convert' });
    expect(rulesetTargets([{ url: 'https://example.com/b.list', target: 'loon' }])).toEqual({ mihomo: 'convert', loon: 'direct', qx: 'convert' });
    expect(rulesetTargets([{ url: 'https://example.com/c.mrs', target: 'mihomo' }])).toEqual({ mihomo: 'direct', loon: null, qx: null });
    expect(rulesetTargets([{ url: 'https://example.com/c.lsr', target: 'loon' }])).toEqual({ mihomo: null, loon: 'direct', qx: null });
    expect(rulesetTargets([{ url: 'https://example.com/c.unknown' }])).toEqual({ mihomo: null, loon: null, qx: null });
  });

  it('qx 源是首选，文本源三端互转', () => {
    expect(rulesetTargets([{ url: 'https://example.com/bm7.list', target: 'qx' }])).toEqual({ mihomo: 'convert', loon: 'convert', qx: 'direct' });
    expect(rulesetTargets([{ url: 'https://example.com/rules.mrs' }])).toEqual({ mihomo: 'direct', loon: null, qx: null });
  });

  it('标准规则取类型与依赖的最小 target 交集', () => {
    const meta: Meta = {
      groups: [], rulesets: [], rules: [], profiles: [],
    };
    expect(standardRuleTargets({ slug: 'g', name: 'G', type: 'geosite', value: 'cn' }, meta)).toEqual(['mihomo']);
    expect(standardRuleTargets({ slug: 'd', name: 'D', type: 'domain-suffix', value: 'a.com' }, meta)).toEqual(['mihomo', 'loon', 'qx']);
    expect(standardRuleTargets({ slug: 'r', name: 'R', type: 'ruleset', value: 'missing' }, meta)).toEqual([]);
  });
});
