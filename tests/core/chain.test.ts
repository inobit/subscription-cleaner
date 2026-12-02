import { describe, expect, it } from 'vitest';
import { chainFront, loonChainName, resolveChainIn } from '../../src/core/render/chain.ts';
import { renderMihomo } from '../../src/core/render/mihomo.ts';
import { renderLoon } from '../../src/core/render/loon.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';
import type { ProxyNode } from '../../src/core/types.ts';

const nodeA: ProxyNode = { name: 'A', type: 'vless', server: '1.1.1.1', port: 443, uuid: 'a' };
const nodeB: ProxyNode = { name: 'B', type: 'vless', server: '2.2.2.2', port: 443, uuid: 'b', 'dialer-proxy': 'A' };
const nodeC: ProxyNode = { name: 'C', type: 'vless', server: '3.3.3.3', port: 443, uuid: 'c', 'dialer-proxy': 'B' };

const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [] }],
  rulesets: [],
  rules: [],
  profiles: [],
};

function profileWith(target: 'mihomo' | 'loon'): ProfileMeta {
  return {
    name: 'p', target, base: '', groups: [], localGroups: [], extra: {},
    rules: [{ type: 'domain-suffix', value: 'a.com', policy: 'PROXY' }, { final: 'PROXY' }],
  } as unknown as ProfileMeta;
}

describe('节点链式代理', () => {
  it('沿 dialer-proxy 追溯出完整链路', () => {
    expect(chainFront(nodeB)).toBe('A');
    expect(resolveChainIn(nodeB, [nodeA, nodeB, nodeC]).hops).toEqual(['A', 'B']);
    expect(resolveChainIn(nodeC, [nodeA, nodeB, nodeC]).hops).toEqual(['A', 'B', 'C']);
    expect(resolveChainIn(nodeA, [nodeA, nodeB]).hops).toEqual([]);
  });

  it('前置不存在或成环时报错', () => {
    const missing: ProxyNode = { name: 'X', type: 'ss', server: 'x', port: 1, cipher: 'a', password: 'p', 'dialer-proxy': 'nope' };
    expect(resolveChainIn(missing, [missing]).problem).toContain('不存在');

    const loopA: ProxyNode = { name: 'L1', type: 'ss', server: 'x', port: 1, cipher: 'a', password: 'p', 'dialer-proxy': 'L2' };
    const loopB: ProxyNode = { name: 'L2', type: 'ss', server: 'y', port: 1, cipher: 'a', password: 'p', 'dialer-proxy': 'L1' };
    expect(resolveChainIn(loopA, [loopA, loopB]).problem).toContain('环');
  });

  it('mihomo 原样输出 dialer-proxy', () => {
    const { text } = renderMihomo({ nodes: [nodeA, nodeB], meta, profile: profileWith('mihomo'), rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(text).toContain('dialer-proxy: A');
    expect(text).toContain('name: B');
  });

  it('Loon 生成 [Proxy Chain]，引用处替换成链名', () => {
    const hyA: ProxyNode = { name: 'A', type: 'hysteria2', server: '1.1.1.1', port: 443, password: 'pa', sni: 'a.example' };
    const hyB: ProxyNode = { name: 'B', type: 'hysteria2', server: '2.2.2.2', port: 443, password: 'pb', sni: 'b.example', 'dialer-proxy': 'A' };
    const loonProfile = {
      ...profileWith('loon'),
      rules: [{ type: 'domain-suffix', value: 'a.com', policy: 'B' }, { final: 'PROXY' }],
    } as unknown as ProfileMeta;
    const { text, report } = renderLoon({ nodes: [hyA, hyB], meta, profile: loonProfile, rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems).toEqual([]);
    expect(text).toContain(`[Proxy Chain]`);
    expect(text).toContain(`${loonChainName('B')} = A,B, udp=true`);
    expect(text).toContain(`DOMAIN-SUFFIX,a.com,${loonChainName('B')}`);
  });

  it('Loon 链式不能用策略组做前置', () => {
    const withGroup: ProxyNode = { name: 'G', type: 'hysteria2', server: '4.4.4.4', port: 443, password: 'pg', sni: 'g.example', 'dialer-proxy': 'PROXY' };
    const { report } = renderLoon({ nodes: [withGroup], meta, profile: profileWith('loon'), rulesBaseUrl: 'https://w.dev', token: 't' });
    expect(report.problems.some((p) => p.includes('PROXY'))).toBe(true);
  });
});
