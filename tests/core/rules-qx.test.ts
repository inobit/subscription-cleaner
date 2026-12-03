import { describe, expect, it } from 'vitest';
import { policyNameFor, resolveRule } from '../../src/core/render/rules.ts';
import { validateProfileForTarget } from '../../src/core/meta/profile-check.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [{ builtin: 'DIRECT' }] }],
  rulesets: [
    {
      slug: 'ads',
      name: 'Ads',
      behavior: 'classical',
      sources: [
        { url: 'https://example.com/ads.list', target: 'loon' },
        { url: 'https://example.com/ads.yaml', target: 'mihomo' },
      ],
    },
    {
      slug: 'mrs-only',
      name: 'MRS',
      behavior: 'classical',
      sources: [{ url: 'https://example.com/a.mrs', target: 'mihomo' }],
    },
  ],
  rules: [
    { slug: 'std-rs', name: '标准规则集规则', type: 'ruleset', value: 'ads', defaultPolicy: 'PROXY' },
    { slug: 'cn', name: 'CN', type: 'geoip', value: 'CN', defaultPolicy: 'DIRECT' },
  ],
  profiles: [],
};

const profile = (rules: any[]): ProfileMeta => ({
  name: 'qx', target: 'qx', base: '', groups: [], rules,
}) as ProfileMeta;

const url = (slug: string, options?: { noResolve?: boolean }): string =>
  `https://w.dev/rules/${slug}.qx?token=t${options?.noResolve ? '&nr=1' : ''}`;

describe('QX 规则解析', () => {
  it('规则集引用落成 [filter_remote] 绑定行', () => {
    const resolved = resolveRule({ ruleset: 'ads', policy: 'PROXY', name: 'ads' }, meta, 'qx', url);
    expect(resolved.problem).toBeUndefined();
    expect(resolved.remote).toBe(
      'https://w.dev/rules/ads.qx?token=t, tag=ads, force-policy=PROXY, update-interval=86400, opt-parser=false, enabled=true',
    );
    expect(resolved.line).toBeUndefined();
  });

  it('no-resolve 只改下发内容变体，绑定行不带该参数', () => {
    const resolved = resolveRule({ ruleset: 'ads', policy: 'PROXY', name: 'ads', noResolve: true }, meta, 'qx', url);
    expect(resolved.remote).toContain('/rules/ads.qx?token=t&nr=1');
    expect(resolved.remote).not.toContain('no-resolve');
  });

  it('type=ruleset 是 convert 级，与 Loon 一样不能作为配置直加行', () => {
    const resolved = resolveRule({ type: 'ruleset', value: 'ads', policy: 'PROXY', name: 'ads' }, meta, 'qx', url);
    expect(resolved.problem).toBe('配置直接新增的规则类型 ruleset 不被 qx 直接支持');
    expect(resolved.remote).toBeUndefined();
  });

  it('标准规则引用规则集时 tag 回退到标准规则名称', () => {
    const resolved = resolveRule({ rule: 'std-rs' }, meta, 'qx', url);
    expect(resolved.remote).toContain('tag=标准规则集规则, force-policy=PROXY');
  });

  it('缺 tag / mrs-only 都报 problem，文案带端名', () => {
    expect(resolveRule({ ruleset: 'ads', policy: 'PROXY' }, meta, 'qx', url).problem)
      .toBe('规则集 ads 在 QuantumultX 需要名称（作为 [filter_remote] 的 tag）');
    expect(resolveRule({ ruleset: 'mrs-only', policy: 'PROXY', name: 'mrs' }, meta, 'qx', url).problem)
      .toBe('规则集 mrs-only 没有 QuantumultX 可用源（mrs-only 不生成 .qx）');
  });

  it('final / ECHO 内置策略映射成 QX 小写，最终行是 final, X', () => {
    expect(resolveRule({ final: 'DIRECT' }, meta, 'qx', url).line).toBe('final, direct');
    expect(resolveRule({ final: 'PROXY' }, meta, 'qx', url).line).toBe('final, PROXY');
    expect(resolveRule({ type: 'domain-suffix', value: 'a.com', policy: 'REJECT' }, meta, 'qx', url).line)
      .toBe('host-suffix, a.com, reject');
  });

  it('geoip 值在 QX 下转小写，IP 类挂 no-resolve', () => {
    expect(resolveRule({ rule: 'cn' }, meta, 'qx', url).line).toBe('geoip, cn, direct');
    expect(resolveRule({ type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', noResolve: true }, meta, 'qx', url).line)
      .toBe('ip-cidr, 1.2.3.0/24, PROXY, no-resolve');
    expect(resolveRule({ type: 'ip-cidr6', value: '2001:db8::/32', policy: 'PROXY', noResolve: true }, meta, 'qx', url).line)
      .toBe('ip6-cidr, 2001:db8::/32, PROXY, no-resolve');
  });

  it('已带 no-resolve 的行不再重复追加（QX 分隔符含空格）', () => {
    expect(resolveRule({ type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', params: ['no-resolve'], noResolve: true }, meta, 'qx', url).line)
      .toBe('ip-cidr, 1.2.3.0/24, PROXY, no-resolve');
  });

  it('inline 行按 QX 词表换词', () => {
    expect(resolveRule({ inline: 'DOMAIN,example.com,DIRECT' }, meta, 'qx', url).line).toBe('host, example.com, direct');
    expect(resolveRule({ inline: 'IP-CIDR6,2001:db8::/32,PROXY' }, meta, 'qx', url).line).toBe('ip6-cidr, 2001:db8::/32, PROXY');
    expect(resolveRule({ inline: 'GEOIP,CN,DIRECT' }, meta, 'qx', url).line).toBe('geoip, cn, direct');
  });

  it('QX 不支持的类型在解析层就被拦住，不落成 Loon 语法', () => {
    expect(resolveRule({ type: 'geosite', value: 'cn', policy: 'PROXY' }, meta, 'qx', url).problem)
      .toContain('不被 qx 直接支持');
    expect(resolveRule({ inline: 'PROCESS-NAME,curl,PROXY' }, meta, 'qx', url).problem)
      .toContain('内联规则无法转换为 QuantumultX 语法');
  });

  it('两行同 tag 被 tag 冲突校验拦住', () => {
    const p = profile([
      { ruleset: 'ads', policy: 'PROXY', name: 'same' },
      { ruleset: 'ads', policy: 'REJECT', name: 'same' },
      { final: 'PROXY' },
    ]);
    const result = validateProfileForTarget(meta, p);
    expect(result.issues.some((i) => i.reason.includes('QuantumultX 远程规则名「same」重复'))).toBe(true);
  });

  it('规则集行缺名称时配置校验也要求补名称', () => {
    const p = profile([{ ruleset: 'ads', policy: 'PROXY' }, { final: 'PROXY' }]);
    expect(validateProfileForTarget(meta, p).issues.some((i) => i.fieldPath === 'rules[].name')).toBe(true);
  });

  it('Loon 输出不受 QX 分支影响', () => {
    const loonUrl = (slug: string, options?: { noResolve?: boolean }) =>
      `https://w.dev/rules/${slug}.list?token=t${options?.noResolve ? '&nr=1' : ''}`;
    expect(resolveRule({ ruleset: 'ads', policy: 'PROXY', name: 'ads' }, meta, 'loon', loonUrl).remote)
      .toBe('https://w.dev/rules/ads.list?token=t, policy = PROXY, tag = ads, enabled = true');
    expect(resolveRule({ inline: 'DOMAIN-SUFFIX,example.com,PROXY' }, meta, 'loon', loonUrl).line)
      .toBe('DOMAIN-SUFFIX,example.com,PROXY');
    expect(resolveRule({ final: 'PROXY' }, meta, 'loon', loonUrl).line).toBe('FINAL, PROXY');
  });
});

describe('内置策略名映射', () => {
  it('各端写法不同，未知名字原样返回', () => {
    expect(policyNameFor('mihomo', 'DIRECT')).toBe('DIRECT');
    expect(policyNameFor('loon', 'REJECT-IMG')).toBe('REJECT-IMG');
    expect(policyNameFor('qx', 'DIRECT')).toBe('direct');
    expect(policyNameFor('qx', 'REJECT')).toBe('reject');
    expect(policyNameFor('qx', 'MyGroup')).toBe('MyGroup');
  });
});
