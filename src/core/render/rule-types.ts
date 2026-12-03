import type { Target } from '../meta/types.ts';

/** 三端语义相同的规则类型抽象；生成时使用各端具体名称 */
export type CommonRuleType =
  | 'domain'
  | 'domain-suffix'
  | 'domain-keyword'
  | 'ip-cidr'
  | 'ip-cidr6'
  | 'ip-asn'
  | 'geoip'
  | 'geosite'
  | 'user-agent'
  | 'url-regex'
  | 'process-name'
  | 'ruleset'
  | 'final';

export type SupportLevel = 'direct' | 'convert' | 'unsupported';

interface TargetType {
  name: string;
  level: SupportLevel;
}

/** 每个 common 类型都按 Target 同名列出，取值直接 `def[target]` 查表 */
interface TypeDef extends Record<Target, TargetType> {
  common: CommonRuleType;
  label: string;
}

/** 依据 mihomo wiki/config/rules、Loon 官方文档与 QX 官方 sample.conf 整理（见 docs/DEVELOPMENT.md §5.5） */
export const RULE_TYPES: TypeDef[] = [
  { common: 'ruleset', label: '规则集', mihomo: { name: 'RULE-SET', level: 'direct' }, loon: { name: '[Remote Rule]', level: 'convert' }, qx: { name: '[filter_remote]', level: 'convert' } },
  { common: 'domain', label: '完整域名', mihomo: { name: 'DOMAIN', level: 'direct' }, loon: { name: 'DOMAIN', level: 'direct' }, qx: { name: 'host', level: 'direct' } },
  { common: 'domain-suffix', label: '域名后缀', mihomo: { name: 'DOMAIN-SUFFIX', level: 'direct' }, loon: { name: 'DOMAIN-SUFFIX', level: 'direct' }, qx: { name: 'host-suffix', level: 'direct' } },
  { common: 'domain-keyword', label: '域名关键字', mihomo: { name: 'DOMAIN-KEYWORD', level: 'direct' }, loon: { name: 'DOMAIN-KEYWORD', level: 'direct' }, qx: { name: 'host-keyword', level: 'direct' } },
  { common: 'ip-cidr', label: 'IPv4 段', mihomo: { name: 'IP-CIDR', level: 'direct' }, loon: { name: 'IP-CIDR', level: 'direct' }, qx: { name: 'ip-cidr', level: 'direct' } },
  { common: 'ip-cidr6', label: 'IPv6 段', mihomo: { name: 'IP-CIDR6', level: 'direct' }, loon: { name: 'IP-CIDR6', level: 'direct' }, qx: { name: 'ip6-cidr', level: 'direct' } },
  { common: 'ip-asn', label: 'ASN', mihomo: { name: 'IP-ASN', level: 'direct' }, loon: { name: 'IP-ASN', level: 'direct' }, qx: { name: 'ip-asn', level: 'direct' } },
  { common: 'geoip', label: 'GEOIP', mihomo: { name: 'GEOIP', level: 'direct' }, loon: { name: 'GEOIP', level: 'direct' }, qx: { name: 'geoip', level: 'direct' } },
  { common: 'geosite', label: 'GEOSITE', mihomo: { name: 'GEOSITE', level: 'direct' }, loon: { name: 'GEOSITE', level: 'unsupported' }, qx: { name: 'GEOSITE', level: 'unsupported' } },
  { common: 'user-agent', label: 'User-Agent', mihomo: { name: 'USER-AGENT', level: 'direct' }, loon: { name: 'USER-AGENT', level: 'direct' }, qx: { name: 'user-agent', level: 'direct' } },
  { common: 'url-regex', label: 'URL 正则', mihomo: { name: 'URL-REGEX', level: 'direct' }, loon: { name: 'URL-REGEX', level: 'direct' }, qx: { name: 'URL-REGEX', level: 'unsupported' } },
  { common: 'process-name', label: '进程名', mihomo: { name: 'PROCESS-NAME', level: 'direct' }, loon: { name: 'PROCESS-NAME', level: 'unsupported' }, qx: { name: 'PROCESS-NAME', level: 'unsupported' } },
  { common: 'final', label: '兜底', mihomo: { name: 'MATCH', level: 'direct' }, loon: { name: 'FINAL', level: 'direct' }, qx: { name: 'final', level: 'direct' } },
];

const byCommon = new Map(RULE_TYPES.map((t) => [t.common, t]));

export function ruleTypeDef(type: string): TypeDef | undefined {
  return byCommon.get(type as CommonRuleType);
}

export function targetRuleName(type: string, target: Target): string | null {
  const def = byCommon.get(type as CommonRuleType);
  if (!def) return null;
  const entry = def[target];
  return entry.level === 'unsupported' ? null : entry.name;
}

export function supportLevel(type: string, target: Target): SupportLevel {
  const def = byCommon.get(type as CommonRuleType);
  if (!def) return 'unsupported';
  return def[target].level;
}

/** 配置里直接新增规则时只能选直接支持的类型；引用规则库时允许可转换类型 */
export function canUseType(type: string, target: Target, indirect: boolean): boolean {
  const level = supportLevel(type, target);
  return level === 'direct' || (indirect && level === 'convert');
}
