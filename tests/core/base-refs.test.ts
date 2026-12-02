import { describe, expect, it } from 'vitest';
import { baseRuleSetRefs, validateBaseRuleSets } from '../../src/core/meta/base-refs.ts';
import { renderMihomo } from '../../src/core/render/mihomo.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [] }],
  rulesets: [
    { slug: 'private', name: 'Private', behavior: 'domain', sources: [{ url: 'https://e.com/p.yaml', target: 'mihomo' }] },
    { slug: 'direct', name: 'Direct', behavior: 'domain', sources: [{ url: 'https://e.com/d.yaml', target: 'mihomo' }] },
  ],
  rules: [],
  profiles: [],
};

const base = `dns:
  enhanced-mode: fake-ip
  fake-ip-filter:
    - "rule-set:private"
    - "rule-set:direct"
    - "geosite:private"
  nameserver-policy:
    'rule-set:private,direct': https://doh.pub/dns-query
`;

function profileWith(baseText: string): ProfileMeta {
  return {
    name: 'p', target: 'mihomo', base: baseText, groups: [], localGroups: [], extra: {},
    rules: [{ final: 'PROXY' }],
  } as unknown as ProfileMeta;
}

describe('base 里的 rule-set 引用', () => {
  it('抽出 fake-ip-filter 与 nameserver-policy 里的引用并去重', () => {
    expect(baseRuleSetRefs(base)).toEqual(['private', 'direct']);
  });

  it('渲染时把这些规则集写进 rule-providers', () => {
    const { text, report } = renderMihomo({ nodes: [], meta, profile: profileWith(base), rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toMatch(/rule-providers:[\s\S]*private:/);
    expect(text).toMatch(/rule-providers:[\s\S]*direct:/);
  });

  it('引用了不存在的规则集时报错', () => {
    const issues = validateBaseRuleSets(meta, profileWith('fake-ip-filter:\n  - "rule-set:gone"\n'));
    expect(issues).toHaveLength(1);
    expect(issues[0].reason).toContain('base');
    expect(issues[0].reason).toContain('gone');
    expect(issues[0].fieldPath).toBe('base');
  });

  it('loon 配置不参与该校验', () => {
    const loon = { ...profileWith('rule-set:gone'), target: 'loon' } as unknown as ProfileMeta;
    expect(validateBaseRuleSets(meta, loon)).toEqual([]);
  });
});

import { computeImpact } from '../../src/core/meta/impact.ts';

describe('base 引用参与影响面', () => {
  it('base 引用的规则集不存在时该配置被标记为待校验', () => {
    const dangling: Meta = {
      ...meta,
      rulesets: [], // private 被删掉
      profiles: [profileWith('fake-ip-filter:\n  - "rule-set:private"\n')],
    };
    const profileImpact = computeImpact(dangling)['profile:p'];
    expect(profileImpact.ok).toBe(false);
    expect(profileImpact.reasons.some((r) => r.includes('private'))).toBe(true);
  });
});
