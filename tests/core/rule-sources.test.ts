import { describe, expect, it } from 'vitest';
import { feasibilityMap, inferFormat, rankedSources, targetFeasible } from '../../src/core/meta/rule-sources.ts';
import { rulesetTargetList, rulesetTargets } from '../../src/core/meta/targets.ts';
import type { RuleSource } from '../../src/core/meta/types.ts';

const sources: RuleSource[] = [
  { url: 'https://example.com/mihomo.yaml', target: 'mihomo' },
  { url: 'https://example.com/loon.list', target: 'loon' },
  { url: 'https://example.com/rules.mrs', target: 'mihomo' },
];

describe('规则集源按 target 选源', () => {
  it('旧数据没有 target 时三端通用，format 只作为格式兜底提示', () => {
    const legacy: RuleSource[] = [{ url: 'https://example.com/rules', format: 'clash-yaml' }];
    expect(inferFormat(legacy[0])).toBe('clash-yaml');
    expect(targetFeasible(legacy, 'loon')).toBe(true);
    expect(targetFeasible(legacy, 'qx')).toBe(true);
    expect(rulesetTargetList(legacy)).toEqual(['mihomo', 'loon', 'qx']);
  });

  it('target 只是首选，可转换格式跨 target；mrs 只 mihomo', () => {
    expect(rankedSources(sources, 'list')[0].url).toBe('https://example.com/loon.list');
    expect(rankedSources(sources, 'list').map((s) => s.url)).toContain('https://example.com/mihomo.yaml');
    expect(rankedSources(sources, 'mrs').map((s) => s.url)).toEqual(['https://example.com/rules.mrs']);
    expect(rulesetTargets([{ url: 'https://example.com/a.yaml', target: 'mihomo' }])).toEqual({ mihomo: 'direct', loon: 'convert', qx: 'convert' });
    expect(targetFeasible(sources, 'loon')).toBe(true);
    expect(targetFeasible(sources, 'qx')).toBe(true);
  });

  it('批量可行性一次返回所有规则集对三端的结果', () => {
    const map = feasibilityMap([
      { slug: 'a', name: 'A', behavior: 'classical', sources: [{ url: 'https://example.com/a.yaml', target: 'mihomo' }, { url: 'https://example.com/a.list', target: 'loon' }] },
      { slug: 'b', name: 'B', behavior: 'classical', sources: [{ url: 'https://example.com/b.mrs', target: 'mihomo' }] },
    ]);
    expect(map).toEqual({
      a: { mihomo: true, loon: true, qx: true },
      b: { mihomo: true, loon: false, qx: false },
    });
  });

  it('只有 mrs 的规则集对 Loon / QX 都不可用', () => {
    const mrsOnly: RuleSource[] = [{ url: 'https://example.com/rules.mrs', target: 'mihomo' }];
    expect(targetFeasible(mrsOnly, 'mihomo')).toBe(true);
    expect(targetFeasible(mrsOnly, 'loon')).toBe(false);
    expect(targetFeasible(mrsOnly, 'qx')).toBe(false);
    expect(rankedSources(mrsOnly, 'list')).toEqual([]);
    expect(rankedSources(mrsOnly, 'qx')).toEqual([]);
  });
});

describe('源指纹（缓存与源解耦）', () => {
  it('源地址变化会得到不同的缓存键', async () => {
    const { sourceFingerprint } = await import('../../src/routes/rules-worker.ts');
    const a = sourceFingerprint({ slug: 's', name: 's', behavior: 'domain', sources: [{ url: 'https://a/x.txt', target: 'mihomo' }] });
    const b = sourceFingerprint({ slug: 's', name: 's', behavior: 'domain', sources: [{ url: 'https://b/x.txt', target: 'mihomo' }] });
    const c = sourceFingerprint({ slug: 's', name: 's', behavior: 'domain', sources: [{ url: 'https://a/x.txt', target: 'mihomo' }] });
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });
});
