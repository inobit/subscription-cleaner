import { describe, expect, it } from 'vitest';
import { renderLoon } from '../../src/core/render/loon.ts';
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

const profile = {
  ...base,
  rules: [
    { ruleset: 'ads', policy: 'PROXY' },
    { ruleset: 'ads', policy: 'REJECT', noResolve: true },
    { final: 'PROXY' },
  ],
} as unknown as ProfileMeta;

describe('Loon 规则集 no-resolve 变体', () => {
  it('同一规则集两种变体用不同 tag', () => {
    const { text, report } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain('https://w.dev/rules/ads.list?token=t, policy = PROXY, tag = ads, enabled = true');
    expect(text).toContain('https://w.dev/rules/ads.list?token=t&nr=1, policy = REJECT, tag = ads-nr, enabled = true');
  });

  it('完全相同的远程规则行合并为一条', () => {
    const dup = {
      ...profile,
      rules: [
        { ruleset: 'ads', policy: 'PROXY' },
        { ruleset: 'ads', policy: 'PROXY' },
        { final: 'PROXY' },
      ],
    } as unknown as ProfileMeta;
    const { text } = renderLoon({ nodes: [], meta, profile: dup, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text.split('tag = ads, enabled = true').length - 1).toBe(1);
  });
});

import { loonTagConflicts } from '../../src/core/meta/rule-tags.ts';
import { validateProfileForTarget } from '../../src/core/meta/profile-check.ts';

describe('Loon 远程规则 tag 冲突校验', () => {
  it('同一变体被两行引用时报冲突', () => {
    const dup = {
      ...profile,
      rules: [
        { ruleset: 'ads', policy: 'PROXY' },
        { ruleset: 'ads', policy: 'PROXY' },
        { final: 'PROXY' },
      ],
    } as unknown as ProfileMeta;
    expect(loonTagConflicts(meta, dup)).toHaveLength(1);
    const result = validateProfileForTarget(meta, dup);
    expect(result.issues.some((i) => i.reason.startsWith('远程规则 tag 冲突') && i.rowIndex === 1)).toBe(true);
  });

  it('slug 与 <slug>-nr 同时存在时报冲突', () => {
    const collide: Meta = {
      ...meta,
      rulesets: [
        ...meta.rulesets,
        { slug: 'ads-nr', name: 'Ads NR', behavior: 'classical', sources: [{ url: 'https://example.com/x.list', target: 'loon' }] },
      ] as Meta['rulesets'],
    };
    const p = {
      ...profile,
      rules: [
        { ruleset: 'ads', policy: 'PROXY', noResolve: true },
        { ruleset: 'ads-nr', policy: 'PROXY' },
        { final: 'PROXY' },
      ],
    } as unknown as ProfileMeta;
    const conflicts = loonTagConflicts(collide, p);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].tag).toBe('ads-nr');
  });

  it('不同变体不算冲突', () => {
    expect(loonTagConflicts(meta, profile)).toHaveLength(0);
    expect(validateProfileForTarget(meta, profile).issues.filter((i) => i.reason.startsWith('远程规则 tag'))).toEqual([]);
  });
});
