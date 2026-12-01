import { describe, expect, it } from 'vitest';
import { validateProfileForTarget } from '../../src/core/meta/profile-check.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const baseProfile: ProfileMeta = {
  name: 'P', target: 'loon', base: '', groups: [],
  rules: [{ type: 'geosite', value: 'cn', policy: 'DIRECT' }, { final: 'DIRECT' }],
};
const meta: Meta = { groups: [], rulesets: [], rules: [], profiles: [baseProfile] };

describe('配置按 target 严格校验', () => {
  it('不兼容类型返回明确问题与字段位置', () => {
    const result = validateProfileForTarget(meta, baseProfile);
    expect(result.problems.some((p) => p.includes('geosite') && p.includes('loon'))).toBe(true);
    expect(result.issues.some((i) => i.fieldPath === 'rules[].type' && i.rowIndex === 0)).toBe(true);
  });

  it('兼容规则无问题', () => {
    const ok: ProfileMeta = { ...baseProfile, rules: [{ type: 'domain-suffix', value: 'example.com', policy: 'DIRECT' }, { final: 'DIRECT' }] };
    expect(validateProfileForTarget({ ...meta, profiles: [ok] }, ok).problems).toEqual([]);
  });

  it('额外规则集只声明，mrs-only 对 loon 报错', () => {
    const rsMeta: Meta = {
      ...meta,
      rulesets: [{ slug: 'private', name: 'Private', behavior: 'classical', sources: [{ url: 'https://example.com/p.mrs', target: 'mihomo' }] }],
    };
    const p: ProfileMeta = { ...baseProfile, rules: [{ final: 'DIRECT' }], extraRulesets: ['private'] };
    const result = validateProfileForTarget({ ...rsMeta, profiles: [p] }, p);
    expect(result.issues.some((i) => i.fieldPath === 'extraRulesets[]')).toBe(true);
  });
});
