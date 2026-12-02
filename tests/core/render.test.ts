import { describe, expect, it } from 'vitest';
import * as yaml from 'js-yaml';
import type { ProxyNode } from '../../src/core/types.ts';
import type { Meta } from '../../src/core/meta/types.ts';
import { renderMihomo } from '../../src/core/render/mihomo.ts';
import { emitLoonProxy, renderLoon } from '../../src/core/render/loon.ts';
import { mockNodes } from '../fixtures/mock-nodes.ts';

const nodes: ProxyNode[] = [
  {
    name: 'master-香港-01',
    type: 'vless',
    server: 'hk.example.com',
    port: 443,
    uuid: '11111111-2222-3333-4444-555555555555',
    network: 'tcp',
    tls: true,
    flow: 'xtls-rprx-vision',
    servername: 'hk.example.com',
    udp: true,
    'reality-opts': { 'public-key': 'pk', 'short-id': 'sid' },
  },
  {
    name: 'mine-01',
    type: 'vless',
    server: 'ws.example.com',
    port: 443,
    uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    network: 'ws',
    tls: true,
    servername: 'ws.example.com',
    'ws-opts': { path: '/ws', headers: { Host: 'ws.example.com' } },
    udp: true,
  },
  {
    name: 'master-美国-01',
    type: 'hysteria2',
    server: 'us.example.com',
    port: 8443,
    password: 'secret',
    servername: 'us.example.com',
    down: '50',
    udp: true,
  },
];

const meta: Meta = {
  rules: [],
  groups: [
    { name: '香港', type: 'url-test', interval: 300, members: [{ filter: { include: '港' } }] },
    {
      name: 'PROXY',
      type: 'select',
      members: [{ group: '香港' }, { node: 'mine-01' }, { builtin: 'DIRECT' }],
    },
  ],
  rulesets: [
    {
      slug: 'openai',
      name: 'OpenAI',
      behavior: 'classical',
      sources: [{ url: 'https://example.com/openai.list', format: 'loon-list' }],
    },
  ],
  profiles: [],
};

const base = { mihomo: 'port: 7890\n', loon: '[General]\nport = 12345\n' };

describe('配置渲染器', () => {
  it('生成可被 js-yaml 解析的 mihomo 配置，且 MATCH 在末尾', () => {
    const profile = {
      name: 'm',
      target: 'mihomo' as const,
      base: base.mihomo,
      groups: [{ group: 'PROXY' }],
      rules: [
        { ruleset: 'openai', policy: 'PROXY' } as const,
        { inline: 'GEOIP,CN,DIRECT' } as const,
        { final: 'PROXY' } as const,
      ],
    };
    const { text, report } = renderMihomo({
      nodes,
      meta,
      profile,
      rulesBaseUrl: 'https://worker.example.com',
      token: 'read-token',
    });
    expect(report.problems).toEqual([]);
    const parsed = yaml.load(text) as Record<string, unknown>;
    expect(parsed.port).toBe(7890);
    expect((parsed.proxies as ProxyNode[]).length).toBe(3);
    const groups = parsed['proxy-groups'] as Array<{ name: string; proxies: string[] }>;
    expect(groups.map((g) => g.name)).toEqual(['香港', 'PROXY']);
    expect(groups[0].proxies).toEqual(['master-香港-01']);
    expect(groups[1].proxies).toEqual(['香港', 'mine-01', 'DIRECT']);
    const rules = parsed.rules as string[];
    expect(rules[rules.length - 1]).toBe('MATCH,PROXY');
    expect(JSON.stringify(parsed['rule-providers'])).toContain('/rules/openai.yaml?token=read-token');
  });

  it('生成 Loon 段落格式与规则顺序', () => {
    const profile = {
      name: 'l',
      target: 'loon' as const,
      base: base.loon,
      groups: [{ group: 'PROXY', extra: { 'img-url': 'https://example.com/i.png' } }],
      rules: [
        { ruleset: 'openai', policy: 'PROXY', name: 'openai' } as const,
        { inline: 'DOMAIN-SUFFIX,example.com,DIRECT' } as const,
        { final: 'PROXY' } as const,
      ],
    };
    const { text, report } = renderLoon({
      nodes,
      meta,
      profile,
      rulesBaseUrl: 'https://worker.example.com',
    });
    expect(report.problems).toEqual([]);
    expect(text.indexOf('[General]')).toBeLessThan(text.indexOf('[Proxy]'));
    expect(text.indexOf('[Proxy]')).toBeLessThan(text.indexOf('[Proxy Group]'));
    expect(text).toContain('master-香港-01 = VLESS,hk.example.com,443,"11111111-2222-3333-4444-555555555555",transport=tcp');
    expect(text).toContain('PROXY = select, 香港, mine-01, DIRECT, img-url = https://example.com/i.png');
    expect(text).toContain('FINAL, PROXY');
    expect(text).toContain('policy = PROXY, tag = openai, enabled = true');
  });

  it('同一个组 icon 转换为 mihomo icon 与 Loon img-url', () => {
    const withIcon = {
      ...meta,
      groups: meta.groups.map((g) => g.name === 'PROXY' ? { ...g, icon: 'https://example.com/proxy.png' } : g),
    };
    const profile = {
      name: 'icon', target: 'mihomo' as const, base: base.mihomo, groups: [{ group: 'PROXY' }],
      rules: [{ inline: 'DOMAIN,example.com,DIRECT' } as const, { final: 'PROXY' } as const],
    };
    const mihomo = renderMihomo({ nodes, meta: withIcon, profile, rulesBaseUrl: 'https://worker.example.com' });
    const groups = (yaml.load(mihomo.text) as Record<string, any>)['proxy-groups'] as Array<Record<string, unknown>>;
    expect(groups.find((g) => g.name === 'PROXY')?.icon).toBe('https://example.com/proxy.png');
    expect(JSON.stringify(groups)).not.toContain('img-url');

    const loon = renderLoon({ nodes, meta: withIcon, profile: { ...profile, target: 'loon', base: base.loon }, rulesBaseUrl: 'https://worker.example.com' });
    expect(loon.text).toContain('img-url = https://example.com/proxy.png');
    expect(loon.text).not.toContain('icon =');
    expect(loon.report.problems).toEqual([]);
  });

  it('标准规则的 policy 覆盖默认策略，最终仍以 MATCH/FINAL 收尾', () => {
    const withRule = {
      ...meta,
      rules: [{ slug: 'cn', name: 'CN', type: 'geoip', value: 'CN', defaultPolicy: 'DIRECT' }],
    };
    const mihomo = renderMihomo({
      nodes, meta: withRule,
      profile: {
        name: 'override', target: 'mihomo', base: base.mihomo, groups: [],
        rules: [{ rule: 'cn', policy: 'PROXY' } as const, { final: 'PROXY' } as const],
      },
      rulesBaseUrl: 'https://worker.example.com',
    });
    expect((yaml.load(mihomo.text) as Record<string, any>).rules).toEqual(['GEOIP,CN,PROXY', 'MATCH,PROXY']);
  });

  it('16 个真实形态 mock 节点全量发射，hy2 的 up 被直接丢弃', () => {
    const lines = mockNodes.map((n) => emitLoonProxy(n));
    expect(lines).toHaveLength(16);
    expect(lines.filter((l) => l.includes('= VLESS,') && l.includes('public-key='))).toHaveLength(8);
    expect(lines.filter((l) => l.includes('= VLESS,') && l.includes('transport=ws'))).toHaveLength(7);
    expect(lines.filter((l) => l.includes('= Hysteria2,'))).toHaveLength(1);
    const hy2 = lines.find((l) => l.includes('= Hysteria2,'))!;
    expect(hy2).toContain('download-bandwidth=50');
    expect(hy2).not.toContain('upload');
  });

  it('Reality 缺少 sni 时报错，不静默生成不可连节点', () => {
    expect(() => emitLoonProxy({ ...nodes[0], servername: '' })).toThrow(/缺少 sni/);
  });

  it('未知协议必须报错而不是丢节点', () => {
    expect(() => emitLoonProxy({ name: 'bad', type: 'trojan', server: 'x', port: 443, password: 'p' })).toThrow(/不支持协议/);
    expect(() => emitLoonProxy({ name: 'bad,name', type: 'vless', server: 'x', port: 443, uuid: 'u' })).toThrow(/逗号/);
  });

  it('mihomo base 原文透传，不重序列化', () => {
    const rawBase = "# 注释保留\nport: 7890   # trailing comment\nmode: rule\n";
    const result = renderMihomo({
      nodes: [], meta,
      profile: { name: 'raw', target: 'mihomo', base: rawBase, groups: [], rules: [{ final: 'DIRECT' }] },
      rulesBaseUrl: 'https://worker.example.com',
    });
    expect(result.text.startsWith(rawBase.trimEnd())).toBe(true);
    expect(result.text).toContain('port: 7890   # trailing comment');
  });

  it('Loon 空成员组不输出多余逗号', () => {
    const withEmpty: Meta = {
      ...meta,
      groups: [{ name: 'EMPTY', type: 'select', members: [] }],
    };
    const result = renderLoon({
      nodes: [], meta: withEmpty,
      profile: {
        name: 'l', target: 'loon', base: base.loon,
        groups: [{ group: 'EMPTY' }], rules: [{ final: 'DIRECT' }],
      },
      rulesBaseUrl: 'https://worker.example.com',
    });
    expect(result.text).toContain('EMPTY = select\n');
    expect(result.text).not.toContain('EMPTY = select, ');
  });

  it('mrs-only 规则集在 Loon 不生成伪造 .list Remote Rule', () => {
    const mrsMeta: Meta = {
      ...meta,
      rulesets: [{ slug: 'mrs', name: 'MRS', behavior: 'classical', sources: [{ url: 'https://example.com/a.mrs', target: 'mihomo' }] }],
    };
    const result = renderLoon({
      nodes: [], meta: mrsMeta,
      profile: {
        name: 'l', target: 'loon', base: base.loon, groups: [],
        rules: [{ ruleset: 'mrs', policy: 'DIRECT' }, { final: 'DIRECT' }],
      },
      rulesBaseUrl: 'https://worker.example.com',
    });
    expect(result.report.problems.some((p) => p.includes('mrs-only'))).toBe(true);
    expect(result.text).not.toContain('/rules/mrs.list');
  });
});

describe('规则 URL token 形态', () => {
  it('占位符保持裸 <your api token>，真实 token 才编码', async () => {
    const { ruleUrl } = await import('../../src/core/render/mihomo.ts');
    expect(ruleUrl('https://x.test', 'openai', 'yaml', '<your api token>'))
      .toBe('https://x.test/rules/openai.yaml?token=<your api token>');
    expect(ruleUrl('https://x.test', 'openai', 'list', 'a b')).toBe('https://x.test/rules/openai.list?token=a%20b');
  });
});

const noResolveMeta: Meta = {
  rules: [
    { slug: 'ip-list', name: 'IPList', type: 'ruleset', value: 'openai', defaultPolicy: 'PROXY' },
  ],
  groups: [{ name: 'PROXY', type: 'select', members: [{ builtin: 'DIRECT' }] }],
  rulesets: [
    { slug: 'openai', name: 'OpenAI', behavior: 'ipcidr', sources: [{ url: 'https://example.com/ip.txt', format: 'text' }] },
  ],
  profiles: [],
};

describe('no-resolve 开关', () => {
  it('mihomo：RULE-SET 行与 IP 本地规则都追加，DOMAIN 不追加', () => {
    const profile = {
      name: 'nr', target: 'mihomo' as const, base: 'port: 7890\n',
      groups: [], rules: [
        { ruleset: 'openai', policy: 'PROXY', noResolve: true } as const,
        { type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', noResolve: true } as const,
        { type: 'domain-suffix', value: 'a.com', policy: 'PROXY', noResolve: true } as const,
        { final: 'PROXY' } as const,
      ],
    };
    const { text } = renderMihomo({ nodes: [], meta: noResolveMeta, profile, rulesBaseUrl: 'https://x.test' });
    expect(text).toContain('RULE-SET,openai,PROXY,no-resolve');
    expect(text).toContain('IP-CIDR,1.2.3.0/24,PROXY,no-resolve');
    expect(text).toContain('DOMAIN-SUFFIX,a.com,PROXY');
    expect(text).not.toContain('DOMAIN-SUFFIX,a.com,PROXY,no-resolve');
  });

  it('loon：本地 IP 规则追加，规则集用 nr=1 变体链接', () => {
    const profile = {
      name: 'nr', target: 'loon' as const, base: '[General]\nipv6-vif = off\n',
      groups: [], rules: [
        { ruleset: 'openai', policy: 'PROXY', noResolve: true, name: 'openai' } as const,
        { type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', noResolve: true } as const,
        { final: 'PROXY' } as const,
      ],
    };
    const { text } = renderLoon({ nodes: [], meta: noResolveMeta, profile, rulesBaseUrl: 'https://x.test' });
    expect(text).toContain('IP-CIDR,1.2.3.0/24,PROXY,no-resolve');
    expect(text).toContain('/rules/openai.list?nr=1');
    expect(text).toContain('policy = PROXY, tag = openai');
  });
});

describe('Loon 内置策略映射', () => {
  it('REJECT 保持 REJECT，不自动改成 REJECT-IMG', () => {
    const profile = {
      name: 'p', target: 'loon' as const, base: '', groups: [{ group: 'REJ' }], localGroups: [], extra: {},
      rules: [{ type: 'domain-suffix', value: 'ads.example', policy: 'REJECT' }, { final: 'DIRECT' }],
    };
    const meta: any = {
      groups: [{ name: 'REJ', type: 'select', members: [{ builtin: 'REJECT' }] }],
      rulesets: [], rules: [], profiles: [],
    };
    const { text } = renderLoon({ nodes: [], meta, profile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text).toContain('DOMAIN-SUFFIX,ads.example,REJECT');
    expect(text).not.toContain('REJECT-IMG');
    expect(text).toContain('REJ = select, REJECT');
  });
});
