import { describe, expect, it } from 'vitest';
import { matchesQuery, parseQuery } from '../../web/src/search.ts';
import {
  groupSearchFields, nodeSearchFields, profileRuleSearchFields, rulesetSearchFields, standardRuleSearchFields,
} from '../../web/src/search-fields.ts';

describe('搜索词解析', () => {
  it('按空白与全角空格切词、转小写、去重', () => {
    expect(parseQuery('  GitHub   Openai\u3000github ')).toEqual(['github', 'openai']);
    expect(parseQuery('')).toEqual([]);
    expect(parseQuery('   ')).toEqual([]);
  });
});

describe('多词匹配（词间 AND、字段间 OR）', () => {
  it('每个词都要命中某个字段', () => {
    const fields = ['github', 'DOMAIN-SUFFIX', 'example.com'];
    expect(matchesQuery(parseQuery('github'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('github example'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('github missing'), fields)).toBe(false);
    expect(matchesQuery([], fields)).toBe(true);
  });

  it('大小写与数字字段都按子串匹配', () => {
    expect(matchesQuery(parseQuery('DOMAIN'), ['domain-suffix'])).toBe(true);
    expect(matchesQuery(parseQuery('443'), ['hk.example.com', 443])).toBe(true);
    expect(matchesQuery(parseQuery('null'), [null, undefined])).toBe(false);
  });
});

describe('各页面搜索字段', () => {
  it('规则集：slug / 名称 / behavior / 源地址与目标端', () => {
    const fields = rulesetSearchFields({
      slug: 'github', name: 'GitHub', behavior: 'classical',
      sources: [{ url: 'https://x/GitHub.yaml', target: 'mihomo' }, { url: 'https://x/GitHub.list', target: 'qx' }],
    });
    expect(matchesQuery(parseQuery('github mihomo'), fields)).toBe(true);
    // host 不参与匹配：搜 raw.githubusercontent 不应命中
    expect(matchesQuery(parseQuery('raw.githubusercontent'), rulesetSearchFields({ slug: 'lan', name: 'LAN', behavior: 'classical', sources: [{ url: 'https://raw.githubusercontent.com/o/r/master/Lan/Lan.list', target: 'mihomo' }] }))).toBe(false);
    expect(matchesQuery(parseQuery('规则集'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('qx'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('qqq'), fields)).toBe(false);
  });

  it('策略组：名称 / 类型（中英文）/ 成员与 filter', () => {
    const fields = groupSearchFields({
      name: 'AUTO', type: 'url-test',
      members: [{ node: 'hk-01' }, { builtin: 'DIRECT' }, { filter: { include: 'hk|sg' } }],
    });
    expect(matchesQuery(parseQuery('url-test'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('自动'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('hk-01 direct'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('hk|sg'), fields)).toBe(true);
  });

  it('标准规则：名称 / 类型中英文 / 值 / 默认策略', () => {
    const fields = standardRuleSearchFields({ slug: 'cn', name: 'CN', type: 'geoip', value: 'CN', defaultPolicy: 'DIRECT' });
    expect(matchesQuery(parseQuery('geoip cn'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('GEOIP'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('direct'), fields)).toBe(true);
  });

  it('节点：名称 / 协议 / 地址 / 端口 / 所属源', () => {
    const fields = nodeSearchFields({ name: '🇭🇰 香港 01', type: 'vless', server: 'hk.example.com', port: 443 }, 'Kazke');
    expect(matchesQuery(parseQuery('香港'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('vless 443'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('kazke'), fields)).toBe(true);
    expect(matchesQuery(parseQuery('trojan'), fields)).toBe(false);
  });

  it('配置规则行：名称 / 类型 / 内容 / 策略（含规则集与标准规则解析值）', () => {
    const meta = {
      rulesets: [{ slug: 'github', name: 'GitHub' }],
      rules: [{ slug: 'cn', name: 'CN', type: 'geoip', value: 'CN' }],
    };
    expect(matchesQuery(parseQuery('github'), profileRuleSearchFields({ kind: 'ruleset', ruleset: 'github', policy: 'PROXY', name: 'github' }, meta))).toBe(true);
    expect(matchesQuery(parseQuery('geoip direct'), profileRuleSearchFields({ kind: 'standard', rule: 'cn', policy: 'DIRECT' }, meta))).toBe(true);
    expect(matchesQuery(parseQuery('domain-suffix example'), profileRuleSearchFields({ kind: 'direct', type: 'domain-suffix', value: 'example.com', policy: 'PROXY' }, meta))).toBe(true);
    // 界面里显示的是各端的规则名（mihomo/Loon 词表），按该名称也能搜到
    expect(matchesQuery(parseQuery('DOMAIN-SUFFIX'), profileRuleSearchFields({ kind: 'direct', type: 'domain-suffix', value: 'example.com', policy: 'PROXY' }, meta))).toBe(true);
    expect(matchesQuery(parseQuery('nope'), profileRuleSearchFields({ kind: 'direct', type: 'domain', value: 'a.com', policy: 'PROXY' }, meta))).toBe(false);
  });
});
