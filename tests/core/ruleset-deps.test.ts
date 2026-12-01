import { describe, expect, it } from 'vitest';
import { renderMihomo } from '../../src/core/render/mihomo.ts';
import { renderLoon } from '../../src/core/render/loon.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [] }],
  rulesets: [
    { slug: 'openai', name: 'OpenAI', behavior: 'domain', sources: [{ url: 'https://e.com/o.yaml', target: 'mihomo' }, { url: 'https://e.com/o.list', target: 'loon' }] },
    { slug: 'private', name: 'Private', behavior: 'ipcidr', sources: [{ url: 'https://e.com/p.yaml', target: 'mihomo' }] },
  ],
  rules: [
    { slug: 'std-rs', name: '标准规则集规则', type: 'ruleset', value: 'openai', defaultPolicy: 'PROXY' },
  ],
  profiles: [],
};

function profileWith(rules: any[], target: 'mihomo' | 'loon'): ProfileMeta {
  return { name: 'p', target, base: '', groups: [], localGroups: [], extra: {}, rules } as unknown as ProfileMeta;
}

describe('规则集依赖收集', () => {
  it('mihomo：标准规则引用规则集时生成 rule-providers', () => {
    const profile = profileWith([{ rule: 'std-rs' }, { final: 'PROXY' }], 'mihomo');
    const { text, report } = renderMihomo({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain('RULE-SET,openai,PROXY');
    expect(text).toMatch(/rule-providers:[\s\S]*openai:/);
  });

  it('mihomo：直接新增的 ruleset 类型行也生成 rule-providers', () => {
    const profile = profileWith([{ type: 'ruleset', value: 'private', policy: 'PROXY' }, { final: 'PROXY' }], 'mihomo');
    const { text, report } = renderMihomo({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toMatch(/rule-providers:[\s\S]*private:/);
  });

  it('mihomo：标准规则行的 no-resolve 作用到 RULE-SET', () => {
    const profile = profileWith([{ rule: 'std-rs', noResolve: true }, { final: 'PROXY' }], 'mihomo');
    const { text } = renderMihomo({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text).toContain('RULE-SET,openai,PROXY,no-resolve');
  });

  it('loon：标准规则引用规则集时生成 [Remote Rule]', () => {
    const profile = profileWith([{ rule: 'std-rs', name: 'openai' }, { final: 'PROXY' }], 'loon');
    const { text, report } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain('https://w.dev/rules/openai.list?token=t, policy = PROXY, tag = openai, enabled = true');
  });

  it('loon：旧 inline 写法里的 RULE-SET 也收依赖', () => {
    const profile = profileWith([{ inline: 'RULE-SET,openai,PROXY' }, { final: 'PROXY' }], 'loon');
    const { report } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems.some((p) => p.includes('规则集不存在'))).toBe(false);
  });
});
