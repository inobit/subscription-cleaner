/** 各列表参与搜索的字段：以条目的主要内容为准（名称 / 类型 / 内容 / 策略等） */
import { ruleTypeLabel, ruleTypeName } from './rule-types';
import { inferFormat } from './rule-sources';

const GROUP_TYPES: Record<string, string> = {
  select: '手动选择 select',
  'url-test': '自动测试 url-test',
  fallback: '故障转移 fallback',
};

const BEHAVIORS: Record<string, string> = {
  classical: '规则集 classical',
  domain: '域名 domain',
  ipcidr: 'IP 段 ipcidr',
};

/** 源地址去掉 https://host 只留路径：否则搜 github 会命中所有 raw.githubusercontent.com 的源 */
function sourcePath(url: string | undefined): string {
  return String(url ?? '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//i, '');
}

/** 规则集：slug / 名称 / behavior / 源路径与目标端 */
export function rulesetSearchFields(rs: any): string[] {
  return [
    rs?.slug,
    rs?.name,
    rs?.behavior,
    BEHAVIORS[rs?.behavior],
    ...(rs?.sources ?? []).flatMap((source: any) => [sourcePath(source?.url), source?.target, inferFormat(source)]),
  ].filter((field): field is string => Boolean(field));
}

/** 策略组：名称 / 类型 / 成员（节点、组、内置策略、filter 正则） */
export function groupSearchFields(group: any): string[] {
  return [
    group?.name,
    group?.type,
    GROUP_TYPES[group?.type],
    ...(group?.members ?? []).flatMap((member: any) => [
      member?.node,
      member?.group,
      member?.builtin,
      member?.filter?.include,
      member?.filter?.exclude,
    ]),
  ].filter((field): field is string => Boolean(field));
}

/** 标准规则：名称 / slug / 类型（中英文）/ 值 / 默认策略 */
export function standardRuleSearchFields(rule: any): string[] {
  return [
    rule?.name,
    rule?.slug,
    rule?.type,
    rule?.type ? ruleTypeName(rule.type) : '',
    rule?.type ? ruleTypeLabel(rule.type) : '',
    rule?.value,
    rule?.defaultPolicy,
    rule?.noResolve ? 'no-resolve' : '',
  ].filter((field): field is string => Boolean(field));
}

/** 节点：名称 / 协议 / 地址 / 端口 / 所属节点源 */
export function nodeSearchFields(node: any, sourceTag = ''): string[] {
  return [node?.name, node?.type, node?.server, node?.port, sourceTag]
    .filter((field): field is string => Boolean(field))
    .map(String);
}

/** 配置规则行：名称 / 类型 / 内容 / 策略（规则集与标准规则取库里能看懂的展示值） */
export function profileRuleSearchFields(row: any, meta: { rules?: any[]; rulesets?: any[] }): string[] {
  const fields: Array<string | number | undefined> = [row?.name, row?.policy, row?.kind];
  if (row?.kind === 'ruleset') {
    const rs = (meta.rulesets ?? []).find((item) => item.slug === row.ruleset);
    fields.push(row.ruleset, rs?.name, 'ruleset', '规则集');
  } else if (row?.kind === 'standard') {
    const standard = (meta.rules ?? []).find((item) => item.slug === row.rule);
    fields.push(
      row.rule,
      standard?.name,
      standard?.type,
      standard?.type ? ruleTypeName(standard.type) : '',
      standard?.type ? ruleTypeLabel(standard.type) : '',
      standard?.value,
    );
  } else if (row?.kind === 'direct') {
    fields.push(
      row.type,
      row.type ? ruleTypeName(row.type) : '',
      row.type ? ruleTypeLabel(row.type) : '',
      row.value,
      row.noResolve ? 'no-resolve' : '',
    );
  }
  return fields
    .filter((field) => field !== null && field !== undefined && field !== '')
    .map(String);
}
