import { describe, expect, it } from 'vitest';
import { builtinsForTarget, policyOptions } from '../../web/src/policies.ts';
import { ruleTypeLabel, ruleTypesForTarget } from '../../web/src/rule-types.ts';
import { rulesetFeasible } from '../../web/src/rule-sources.ts';

describe('策略与目标过滤', () => {
  it('内置策略按 target 过滤', () => {
    expect(builtinsForTarget('mihomo').map((b) => b.value)).not.toContain('REJECT-IMG');
    expect(builtinsForTarget('loon').map((b) => b.value)).toContain('REJECT-IMG');
    const mihomo = policyOptions([], [], false, 'mihomo');
    expect(mihomo.some((o) => o.value === 'REJECT-ARRAY')).toBe(false);
  });

  it('mrs-only 规则集对 Loon 不可选，文本源对两端可选', () => {
    const mrs = { slug: 'a', sources: [{ url: 'https://example.com/a.mrs', target: 'mihomo' as const }] };
    const text = { slug: 'b', sources: [{ url: 'https://example.com/b.yaml', target: 'loon' as const }] };
    expect(rulesetFeasible(mrs, 'mihomo')).toBe(true);
    expect(rulesetFeasible(mrs, 'loon')).toBe(false);
    expect(rulesetFeasible(text, 'loon')).toBe(true);
  });

  it('规则类型按 target 过滤，专属类型带说明', () => {
    expect(ruleTypeLabel('geosite')).toBe('GEOSITE (mihomo)');
    expect(ruleTypeLabel('domain-suffix')).toBe('DOMAIN-SUFFIX');
    const loonTypes = ruleTypesForTarget('loon').map((t) => t.value);
    expect(loonTypes).not.toContain('geosite');
    expect(loonTypes).not.toContain('process-name');
    expect(ruleTypesForTarget('mihomo').some((t) => t.value === 'geosite')).toBe(true);
  });
});
