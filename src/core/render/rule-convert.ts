import * as yaml from 'js-yaml';
import type { RuleBehavior } from '../meta/types.ts';

export type SourceFormat = 'clash-yaml' | 'text' | 'loon-list';
export type TargetExt = 'yaml' | 'list' | 'qx';

export interface RuleEntry {
  type: string;
  value: string;
  params: string[];
}

export interface ParseResult {
  entries: RuleEntry[];
  dropped: number;
}

const TYPED_LINE = /^([A-Za-z][A-Za-z0-9-]*),(.*)$/;
const BARE_DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const IPV4_CIDR = /^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/;
const IPV6_CIDR = /^[0-9a-f:]+\/\d{1,3}$/i;

/** behavior 允许的条目类型（规格 §2 / §6） */
const BEHAVIOR_TYPES: Record<RuleBehavior, string[]> = {
  domain: ['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD'],
  ipcidr: ['IP-CIDR', 'IP-CIDR6', 'IP-ASN'],
  classical: ['DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'IP-CIDR', 'IP-CIDR6', 'IP-ASN', 'USER-AGENT', 'PROCESS-NAME', 'URL-REGEX'],
};

/** 目标端无法发射的类型（规格 §5）：.yaml 走 mihomo classical，.list 走 Loon，.qx 走 QuantumultX */
const NOT_EMITTABLE: Record<TargetExt, string[]> = {
  yaml: ['URL-REGEX'],
  list: ['PROCESS-NAME'],
  qx: ['PROCESS-NAME', 'URL-REGEX', 'GEOSITE'],
};

/** 内部 canonical 类型 → QX 词表（QX 规范全小写）；未列出的落到小写原名 */
const QX_TYPE_NAMES: Record<string, string> = {
  DOMAIN: 'host',
  'DOMAIN-SUFFIX': 'host-suffix',
  'DOMAIN-KEYWORD': 'host-keyword',
  'DOMAIN-WILDCARD': 'host-wildcard',
  'IP-CIDR': 'ip-cidr',
  'IP-CIDR6': 'ip6-cidr',
  'IP-ASN': 'ip-asn',
  'USER-AGENT': 'user-agent',
};

/** QX 原生规则集的类型别名 → 内部 canonical 类型；会按 behavior 过滤，无等价的自然被丢弃计数 */
const TYPE_ALIASES: Record<string, string> = {
  HOST: 'DOMAIN',
  'HOST-SUFFIX': 'DOMAIN-SUFFIX',
  'HOST-KEYWORD': 'DOMAIN-KEYWORD',
  'IP6-CIDR': 'IP-CIDR6',
};

const KEEP_PARAMS = new Set(['no-resolve']);

function rawLines(text: string, format: SourceFormat): string[] {
  // *.txt 也可能就是 payload 形态（Loyalsoldier），按内容兜底
  if (format === 'clash-yaml' || /^payload\s*:/m.test(text)) {
    const parsed = yaml.load(text);
    const payload = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).payload)
        ? (parsed as any).payload
        : null;
    if (payload) return (payload as unknown[]).map((item) => String(item).trim());
  }
  return text.split(/\r?\n/).map((line) => line.trim());
}

function splitTyped(line: string): { type: string; value: string; params: string[] } | null {
  const match = TYPED_LINE.exec(line);
  if (!match) return null;
  const parts = match[2].split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const type = match[1].toUpperCase();
  return { type: TYPE_ALIASES[type] ?? type, value: parts[0], params: parts.slice(1) };
}

function cidrType(value: string): 'IP-CIDR' | 'IP-CIDR6' | null {
  if (IPV4_CIDR.test(value)) return 'IP-CIDR';
  if (IPV6_CIDR.test(value) && value.includes(':')) return 'IP-CIDR6';
  return null;
}

/** 解析：按 (源格式, behavior) 分派，产出统一条目；越界行丢弃并计数 */
export function parseRules(text: string, format: SourceFormat, behavior: RuleBehavior): ParseResult {
  const allowed = new Set(BEHAVIOR_TYPES[behavior]);
  const entries: RuleEntry[] = [];
  let dropped = 0;

  for (const line of rawLines(text, format)) {
    if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('//')) continue;

    const typed = splitTyped(line);
    if (typed) {
      if (!allowed.has(typed.type)) { dropped++; continue; }
      entries.push({ type: typed.type, value: typed.value, params: typed.params.filter((p) => KEEP_PARAMS.has(p)) });
      continue;
    }

    // 域名后缀标记：`+.gov` / `.gov` 都表示后缀匹配（TLD 只有一级，不能靠裸域名正则识别）
    const suffixMarked = /^\+\.|^\./.test(line);
    const value = line.replace(/^\+\./, '').replace(/^\./, '');
    if (!value) { dropped++; continue; }

    if (suffixMarked && behavior !== 'ipcidr') {
      entries.push({ type: 'DOMAIN-SUFFIX', value, params: [] });
      continue;
    }

    if (behavior === 'ipcidr') {
      const type = cidrType(value);
      if (!type) { dropped++; continue; }
      entries.push({ type, value, params: [] });
      continue;
    }

    // domain / classical 的裸域名都归一为后缀匹配
    if (BARE_DOMAIN.test(value)) {
      entries.push({ type: 'DOMAIN-SUFFIX', value, params: [] });
      continue;
    }
    if (behavior === 'classical') {
      const type = cidrType(value);
      if (type) {
        entries.push({ type, value, params: [] });
        continue;
      }
    }
    dropped++;
  }

  return { entries, dropped };
}

/** Loon 下发内容：给 IP 类行尾幂等追加 no-resolve */
// IP6-CIDR 是 QX 对 IPv6 段的写法（内部 canonical 是 IP-CIDR6），两种都要认
const NO_RESOLVE_TYPES = new Set(['IP-CIDR', 'IP-CIDR6', 'IP6-CIDR', 'IP-ASN', 'GEOIP']);

export function applyNoResolve(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;
      const type = trimmed.split(',')[0]?.trim().toUpperCase() ?? '';
      if (!NO_RESOLVE_TYPES.has(type)) return line;
      if (/(^|,)\s*no-resolve\s*(,|$)/i.test(trimmed)) return line;
      return `${line.trimEnd()},no-resolve`;
    })
    .join('\n');
}

export interface EmitResult {
  body: string;
  kept: number;
  dropped: number;
  /** 被目标端丢弃的类型（去重），用于给出可读的失败原因 */
  droppedTypes: string[];
}

/** 发射：按 (目标格式, behavior) 分派；目标端不支持的类型丢弃并计数 */
export function emitRules(entries: RuleEntry[], ext: TargetExt, behavior: RuleBehavior): EmitResult {
  const banned = new Set(NOT_EMITTABLE[ext]);
  const kept: RuleEntry[] = [];
  const droppedTypes = new Set<string>();
  let dropped = 0;
  for (const entry of entries) {
    // domain behavior 的 yaml payload 只能表达后缀匹配：精确/关键词会被降格，直接丢弃并计数
    if (ext === 'yaml' && behavior === 'domain' && entry.type !== 'DOMAIN-SUFFIX') {
      dropped++; droppedTypes.add(entry.type); continue;
    }
    if (banned.has(entry.type)) { dropped++; droppedTypes.add(entry.type); continue; }
    kept.push(entry);
  }

  const lines = kept.map((entry) => {
    if (ext === 'yaml') {
      // domain behavior 的 provider 用上游通用的 +. 形态
      if (behavior === 'domain') return `+.${entry.value}`;
      if (behavior === 'ipcidr') return entry.value;
    }
    const params = entry.params.length ? `,${entry.params.join(',')}` : '';
    if (ext === 'qx') {
      // QX 规则行第三字段是策略：这里固定写 proxy 占位，实际策略由 [filter_remote] 的 force-policy 覆盖
      // geoip 的国家码与本地规则同口径写小写（docs/qx.md §4 / §13）
      const value = entry.type === 'GEOIP' ? entry.value.toLowerCase() : entry.value;
      return `${QX_TYPE_NAMES[entry.type] ?? entry.type.toLowerCase()},${value},proxy${params}`;
    }
    return `${entry.type},${entry.value}${params}`;
  });

  const body = ext === 'yaml'
    ? yaml.dump({ payload: lines }, { lineWidth: -1, noRefs: true })
    : lines.join('\n') + '\n';
  return { body, kept: kept.length, dropped, droppedTypes: [...droppedTypes] };
}
