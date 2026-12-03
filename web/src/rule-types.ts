import type { Target } from './targets';

/** 配置中的公共类型键与 src/core/render/rule-types.ts 一致；UI 只展示配置文件里的真实名称。 */
export type RuleTarget = Target;
const MIHOMO_ONLY = new Set(['geosite', 'process-name']);
const LOON_ONLY = new Set<string>();
const QX_ONLY = new Set<string>();
/** QX 没有的类型：GEOSITE / 进程名 / URL 正则 */
const QX_UNSUPPORTED = new Set(['geosite', 'process-name', 'url-regex']);
export const RULE_TYPES = [
  { value: 'ruleset', label: 'RULE-SET' },
  { value: 'domain', label: 'DOMAIN' },
  { value: 'domain-suffix', label: 'DOMAIN-SUFFIX' },
  { value: 'domain-keyword', label: 'DOMAIN-KEYWORD' },
  { value: 'ip-cidr', label: 'IP-CIDR' },
  { value: 'ip-cidr6', label: 'IP-CIDR6' },
  { value: 'ip-asn', label: 'IP-ASN' },
  { value: 'geoip', label: 'GEOIP' },
  { value: 'geosite', label: 'GEOSITE' },
  { value: 'user-agent', label: 'USER-AGENT' },
  { value: 'url-regex', label: 'URL-REGEX' },
  { value: 'process-name', label: 'PROCESS-NAME' },
  { value: 'final', label: 'MATCH / FINAL' },
] as const;

const labels = new Map<string, string>(RULE_TYPES.map((t) => [t.value, t.label]));
const valuesByName = new Map<string, string>(RULE_TYPES.flatMap((t) => [
  [t.label, t.value] as const,
  [t.value, t.value] as const,
]));

/** 兼容旧数据：把 `DOMAIN-SUFFIX,example.com,PROXY` 拆成三列结构 */
export function inlineToRule(line: string): { type: string; value: string; policy: string } {
  const parts = line.split(',').map((p) => p.trim());
  const name = parts[0] ?? '';
  return {
    type: valuesByName.get(name) ?? name.toLowerCase(),
    value: parts[1] ?? '',
    policy: parts[2] ?? '',
  };
}

/** 目标端专属类型带说明；双端支持的类型不标注。 */
export function ruleTypeLabel(value: string): string {
  const name = labels.get(value) ?? value.toUpperCase();
  if (MIHOMO_ONLY.has(value)) return `${name} (mihomo)`;
  if (LOON_ONLY.has(value)) return `${name} (loon)`;
  return name;
}

/** 配置里新增 / 修改规则时只列当前 target 支持的类型。 */
export function ruleTypesForTarget(target: RuleTarget, includeFinal = false): Array<{ value: string; label: string }> {
  return RULE_TYPES.filter((t) => {
    if (!includeFinal && t.value === 'final') return false;
    if (target === 'loon' && MIHOMO_ONLY.has(t.value)) return false;
    if (target === 'qx' && QX_UNSUPPORTED.has(t.value)) return false;
    if (target === 'mihomo' && (LOON_ONLY.has(t.value) || QX_ONLY.has(t.value))) return false;
    return true;
  }).map((t) => ({ value: t.value, label: ruleTypeLabel(t.value) }));
}

/** 显示标准规则与配置规则的类型名称，不显示中文别名。 */
export function ruleTypeName(value: string): string {
  return labels.get(value) ?? value.toUpperCase();
}
