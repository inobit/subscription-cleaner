import { describe, expect, it } from 'vitest';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';
import { renderMihomo } from '../../src/core/render/mihomo.ts';
import { renderLoon } from '../../src/core/render/loon.ts';
import { mockNodes } from '../fixtures/mock-nodes.ts';

/**
 * 全量文本快照：新增 target 时 mihomo / Loon 的输出必须逐字不变。
 * 现有断言多是 toContain，只有整份文本快照能守住“零变化”这条红线。
 */

const meta: Meta = {
  groups: [
    {
      name: '香港',
      type: 'url-test',
      icon: 'https://example.com/hk.png',
      testUrl: 'https://example.com/204',
      interval: 300,
      tolerance: 50,
      members: [{ filter: { include: '港' } }],
    },
    {
      name: 'PROXY',
      type: 'select',
      members: [{ group: '香港' }, { node: 'mine-cf-ws' }, { builtin: 'DIRECT' }],
    },
    {
      name: 'FALLBACK',
      type: 'fallback',
      members: [{ node: 'mine-reality' }, { builtin: 'REJECT' }, { builtin: 'REJECT-IMG' }],
    },
  ],
  rulesets: [
    {
      slug: 'openai',
      name: 'OpenAI',
      behavior: 'classical',
      sources: [{ url: 'https://example.com/openai.list', format: 'loon-list' }],
    },
    {
      slug: 'cn-ip',
      name: 'CNIP',
      behavior: 'ipcidr',
      sources: [{ url: 'https://example.com/cn.txt', format: 'text' }],
    },
  ],
  rules: [
    { slug: 'cn', name: 'CN', type: 'geoip', value: 'CN', defaultPolicy: 'DIRECT' },
    { slug: 'cn-ip-rule', name: 'CNIP', type: 'ruleset', value: 'cn-ip', defaultPolicy: 'PROXY' },
  ],
  profiles: [],
};

const base = {
  mihomo: '# mihomo base\nport: 7890\nmode: rule\n',
  loon: '[General]\nport = 12345\nipv6-vif = off\n\n[MITM]\nhostname = example.com\n',
};

const groups = [{ group: 'PROXY', extra: { 'img-url': 'https://example.com/proxy.png' } }];

const rules = [
  { ruleset: 'openai', policy: 'PROXY', name: 'openai' },
  { rule: 'cn', policy: 'DIRECT' },
  { rule: 'cn-ip-rule', noResolve: true },
  { type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', noResolve: true },
  { type: 'domain-suffix', value: 'ads.example', policy: 'REJECT' },
  { inline: 'DOMAIN-SUFFIX,example.com,PROXY' },
  { final: 'PROXY' },
] as const;

const profileFor = (target: 'mihomo' | 'loon'): ProfileMeta => ({
  name: `${target}-golden`,
  target,
  base: base[target],
  extra: { [target]: target === 'loon' ? { udp: true } : { udp: true } },
  groups,
  rules: rules.map((r) => ({ ...r })),
});

describe('渲染输出 golden 快照', () => {
  it('renderMihomo 全量文本不变', () => {
    const { text, report } = renderMihomo({
      nodes: mockNodes,
      meta,
      profile: profileFor('mihomo'),
      rulesBaseUrl: 'https://worker.example.com',
      token: 'read-token',
    });
    expect(report.problems).toEqual([]);
    expect(text).toMatchSnapshot();
  });

  it('renderLoon 全量文本不变', () => {
    const { text, report } = renderLoon({
      nodes: mockNodes,
      meta,
      profile: profileFor('loon'),
      rulesBaseUrl: 'https://worker.example.com',
      token: 'read-token',
    });
    expect(report.problems).toEqual([]);
    expect(text).toMatchSnapshot();
  });
});
