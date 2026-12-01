import { describe, expect, it } from 'vitest';
import { renderLoon } from '../../src/core/render/loon.ts';
import { validateProfileForTarget } from '../../src/core/meta/profile-check.ts';
import { loonTagConflicts } from '../../src/core/meta/rule-tags.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [] }],
  rulesets: [{
    slug: 'ads',
    name: 'Ads',
    behavior: 'classical',
    sources: [
      { url: 'https://example.com/ads.list', target: 'loon' },
      { url: 'https://example.com/ads.yaml', target: 'mihomo' },
    ],
  }],
  rules: [],
  profiles: [],
};

const base = {
  name: 'loon-test', target: 'loon', base: '', groups: [], localGroups: [], extra: {},
} as unknown as ProfileMeta;

function profileWith(rules: any[]): ProfileMeta {
  return { ...base, rules } as unknown as ProfileMeta;
}

describe('Loon 规则集名称即 tag', () => {
  it('同一规则集两种变体用各自名称作为 tag', () => {
    const profile = profileWith([
      { ruleset: 'ads', policy: 'PROXY', name: 'ads' },
      { ruleset: 'ads', policy: 'REJECT', noResolve: true, name: 'ads-nr' },
      { final: 'PROXY' },
    ]);
    const { text, report } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain('https://w.dev/rules/ads.list?token=t, policy = PROXY, tag = ads, enabled = true');
    expect(text).toContain('https://w.dev/rules/ads.list?token=t&nr=1, policy = REJECT, tag = ads-nr, enabled = true');
  });

  it('未填名称时报错并定位到行', () => {
    const profile = profileWith([{ ruleset: 'ads', policy: 'PROXY' }, { final: 'PROXY' }]);
    const { report } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems.some((p) => p.includes('在 Loon 需要名称'))).toBe(true);
    const issues = validateProfileForTarget(meta, profile).issues;
    expect(issues.some((i) => i.fieldPath === 'rules[].name' && i.rowIndex === 0)).toBe(true);
  });

  it('同名两行报 tag 冲突', () => {
    const profile = profileWith([
      { ruleset: 'ads', policy: 'PROXY', name: 'same' },
      { ruleset: 'ads', policy: 'REJECT', noResolve: true, name: 'same' },
      { final: 'PROXY' },
    ]);
    expect(loonTagConflicts(meta, profile)).toHaveLength(1);
    expect(validateProfileForTarget(meta, profile).issues.some((i) => i.reason.startsWith('远程规则 tag 冲突'))).toBe(true);
  });

  it('不同名称不算冲突', () => {
    const profile = profileWith([
      { ruleset: 'ads', policy: 'PROXY', name: 'a' },
      { ruleset: 'ads', policy: 'REJECT', noResolve: true, name: 'b' },
      { final: 'PROXY' },
    ]);
    expect(loonTagConflicts(meta, profile)).toHaveLength(0);
    expect(validateProfileForTarget(meta, profile).issues.filter((i) => i.reason.startsWith('远程规则 tag'))).toEqual([]);
  });

  it('mihomo 不需要名称，也不受名称影响', () => {
    const mihomoMeta = { ...meta };
    const profile = { ...base, target: 'mihomo', rules: [{ ruleset: 'ads', policy: 'PROXY' }, { final: 'PROXY' }] } as unknown as ProfileMeta;
    const result = validateProfileForTarget(mihomoMeta as Meta, profile);
    expect(result.issues.filter((i) => i.reason.includes('在 Loon 需要名称'))).toEqual([]);
  });
});

describe('标准规则行的 tag 回退', () => {
  const stdMeta: Meta = {
    ...meta,
    rules: [{ slug: 'std-rs', name: '标准规则集规则', type: 'ruleset', value: 'ads', defaultPolicy: 'PROXY' }],
  };

  it('标准规则行不填 name 时用标准规则名称作 tag', () => {
    const profile = profileWith([{ rule: 'std-rs' }, { final: 'PROXY' }]);
    const { text, report } = renderLoon({ nodes: [], meta: stdMeta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain('tag = 标准规则集规则, enabled = true');
    expect(validateProfileForTarget(stdMeta, profile).issues.filter((i) => i.reason.includes('需要名称'))).toEqual([]);
  });

  it('标准规则名称缺失时回退到规则集 slug', () => {
    const noName: Meta = {
      ...stdMeta,
      rules: [{ slug: 'std-rs', name: '', type: 'ruleset', value: 'ads', defaultPolicy: 'PROXY' }],
    };
    const profile = profileWith([{ rule: 'std-rs' }, { final: 'PROXY' }]);
    const { text } = renderLoon({ nodes: [], meta: noName, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text).toContain('tag = ads, enabled = true');
  });

  it('标准规则行显式给了 name 时用 name 作 tag', () => {
    const profile = profileWith([{ rule: 'std-rs', name: 'custom-tag' }, { final: 'PROXY' }]);
    const { text } = renderLoon({ nodes: [], meta: stdMeta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text).toContain('tag = custom-tag, enabled = true');
  });
});
