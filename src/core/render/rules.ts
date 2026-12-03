import type { Meta, RuleEntry, Target } from '../meta/types.ts';
import { RULE_TYPES, canUseType, targetRuleName } from './rule-types.ts';
import { targetFeasible } from '../meta/rule-sources.ts';
import { BUILTIN } from './groups.ts';

export interface ResolvedRule {
  line?: string;
  remote?: string;
  groups: string[];
  rulesets: string[];
  problem?: string;
}

/** 挂 no-resolve 有意义的 mihomo 规则名（IP 类规则与 RULE-SET 引用） */
const MIHOMO_NO_RESOLVE_NAMES = new Set(['IP-CIDR', 'IP-CIDR6', 'IP-SUFFIX', 'IP-ASN', 'GEOIP', 'RULE-SET']);
/** Loon 侧支持 no-resolve 的本地规则名 */
const LOON_IP_RULE_NAMES = new Set(['IP-CIDR', 'IP-CIDR6', 'IP-ASN', 'GEOIP']);
/** QX 侧支持 no-resolve 的本地规则名（规范全小写） */
const QX_IP_RULE_NAMES = new Set(['ip-cidr', 'ip6-cidr', 'ip-asn', 'geoip']);

interface RemoteSpec {
  /** 远程规则行所在段名，同时是 rule-types 里 ruleset 类型在该端的名称 */
  section: string;
  /** 提示文案里的端名 */
  label: string;
  /** 规则集下发的扩展名 */
  ext: 'list' | 'qx';
  /** 远程规则集绑定行；内容变体由 rulesUrl 决定 */
  line: (url: string, tag: string, policy: string) => string;
}

/** mihomo 的规则集是普通规则行（RULE-SET），只有 Loon / QX 有独立的远程规则段 */
const REMOTE: Record<Target, RemoteSpec | null> = {
  mihomo: null,
  loon: {
    section: '[Remote Rule]',
    label: 'Loon',
    ext: 'list',
    line: (url, tag, policy) => `${url}, policy = ${policy}, tag = ${tag}, enabled = true`,
  },
  qx: {
    section: '[filter_remote]',
    label: 'QuantumultX',
    ext: 'qx',
    // QX 的绑定行参数固定：没有 no-resolve（只能靠下发内容变体），也没有与缓存联动的测速周期
    line: (url, tag, policy) => `${url}, tag=${tag}, force-policy=${policy}, update-interval=86400, opt-parser=false, enabled=true`,
  },
};

function noResolveNames(target: Target): Set<string> {
  if (target === 'mihomo') return MIHOMO_NO_RESOLVE_NAMES;
  if (target === 'loon') return LOON_IP_RULE_NAMES;
  return QX_IP_RULE_NAMES;
}

/** 内置策略名映射到当前端的写法；组名 / 节点名等未知策略原样返回 */
export function policyNameFor(target: Target, name: string): string {
  return BUILTIN[target][name] ?? name;
}

/** 规则行字段分隔符：QX 官方 sample 与真实样本都用 `, `；mihomo / Loon 逐字保持 `,`（golden 快照守） */
function ruleSeparator(target: Target): string {
  return target === 'qx' ? ', ' : ',';
}

function withNoResolve(target: Target, line: string, noResolve: boolean | undefined, names: Set<string>): string {
  if (!noResolve) return line;
  const type = line.split(',')[0]?.trim() ?? '';
  if (!names.has(type)) return line;
  // QX 用 `, ` 分隔，幂等判断要容忍逗号后的空格
  if (/(^|,)\s*no-resolve\s*(,|$)/.test(line)) return line;
  return `${line}${ruleSeparator(target)}no-resolve`;
}

function paramsSuffix(target: Target, params?: string[]): string {
  const sep = ruleSeparator(target);
  return params?.length ? `${sep}${params.join(sep)}` : '';
}

/**
 * inline 行是 Surge / Loon 词表原文，QX 需要换词。
 * 按 RULE_TYPES 反查：三端任一同名即认定为该 common 类型，再取 QX 名。
 */
function qxInlineType(rawType: string): string | null {
  const upper = rawType.trim().toUpperCase();
  for (const def of RULE_TYPES) {
    const matched = def.mihomo.name === upper || def.loon.name === upper || def.qx.name.toUpperCase() === upper;
    if (!matched) continue;
    // QX 的内联规则只能是单条规则：内联 RULE-SET（convert）与不支持类型都无法表达
    return def.qx.level === 'direct' ? def.qx.name : null;
  }
  return null;
}

/** QX 的 geoip 值规范全小写，其它端保持原样 */
function valueFor(target: Target, name: string, value: string): string {
  return target === 'qx' && name === 'geoip' ? value.toLowerCase() : value;
}

/**
 * 把配置里的规则条目解析为某一端的实际规则行，并收集它依赖的组/规则集。
 * 规则决定配置拉进哪些组和规则集；节点永远全量内嵌。
 */
export function resolveRule(
  entry: RuleEntry,
  meta: Meta,
  target: Target,
  rulesUrl: (slug: string, options?: { noResolve?: boolean }) => string,
): ResolvedRule {
  const result: ResolvedRule = { groups: [], rulesets: [] };
  const remote = REMOTE[target];
  const addGroup = (policy?: string): void => {
    if (policy && meta.groups.some((g) => g.name === policy)) result.groups.push(policy);
  };

  if ('ruleset' in entry) {
    addGroup(entry.policy);
    result.rulesets.push(entry.ruleset);
    if (!remote) {
      const suffix = entry.noResolve ? ',no-resolve' : '';
      result.line = `RULE-SET,${entry.ruleset},${policyNameFor(target, entry.policy)}${suffix}`;
    } else {
      const rs = meta.rulesets.find((r) => r.slug === entry.ruleset);
      // 远程规则段用 name 作 tag；no-resolve 只能靠下发内容变体，两行同名即冲突
      const tag = entry.name?.trim() ?? '';
      if (!rs || !targetFeasible(rs.sources, target)) {
        result.problem = `规则集 ${entry.ruleset} 没有 ${remote.label} 可用源（mrs-only 不生成 .${remote.ext}）`;
      } else if (!tag) {
        result.problem = `规则集 ${entry.ruleset} 在 ${remote.label} 需要名称（作为 ${remote.section} 的 tag）`;
      } else {
        result.remote = remote.line(
          rulesUrl(entry.ruleset, { noResolve: entry.noResolve }),
          tag,
          policyNameFor(target, entry.policy),
        );
      }
    }
    return result;
  }

  if ('rule' in entry) {
    const standard = meta.rules.find((r) => r.slug === entry.rule);
    if (!standard) {
      result.problem = `标准规则不存在: ${entry.rule}`;
      return result;
    }
    const name = targetRuleName(standard.type, target);
    if (!name || !canUseType(standard.type, target, true)) {
      result.problem = `规则 ${standard.name} 的类型 ${standard.type} 不被 ${target} 支持`;
      return result;
    }
    const policy = entry.policy ?? standard.defaultPolicy ?? '';
    addGroup(policy);
    // 引用规则集时各端都算依赖：mihomo 要生成 rule-providers，Loon / QX 要生成远程规则行
    if (standard.type === 'ruleset') result.rulesets.push(standard.value);
    const value = standard.value;
    if (remote && name === remote.section) {
      const rs = meta.rulesets.find((r) => r.slug === value);
      if (!rs || !targetFeasible(rs.sources, target)) {
        result.problem = `规则集 ${value} 没有 ${remote.label} 可用源（mrs-only 不生成 .${remote.ext}）`;
      } else {
        // 标准规则行不可改名称，tag 取标准规则库的名称，缺失时回退到规则集 slug
        const tag = entry.name?.trim() || standard.name?.trim() || value;
        if (!tag) result.problem = `规则集 ${value} 在 ${remote.label} 需要名称（作为 ${remote.section} 的 tag）`;
        else result.remote = remote.line(rulesUrl(value, { noResolve: entry.noResolve }), tag, policyNameFor(target, policy));
      }
    } else {
      const line = [name, valueFor(target, name, value), policyNameFor(target, policy)].join(ruleSeparator(target))
        + paramsSuffix(target, standard.params);
      result.line = withNoResolve(target, line, entry.noResolve, noResolveNames(target));
    }
    return result;
  }

  if ('type' in entry) {
    const name = targetRuleName(entry.type, target);
    if (!name || !canUseType(entry.type, target, false)) {
      result.problem = `配置直接新增的规则类型 ${entry.type} 不被 ${target} 直接支持`;
      return result;
    }
    const policy = entry.policy ?? '';
    addGroup(policy);
    if (entry.type === 'ruleset') result.rulesets.push(entry.value);
    if (remote && name === remote.section) {
      const rs = meta.rulesets.find((r) => r.slug === entry.value);
      const tag = entry.name?.trim() ?? '';
      if (!rs || !targetFeasible(rs.sources, target)) {
        result.problem = `规则集 ${entry.value} 没有 ${remote.label} 可用源（mrs-only 不生成 .${remote.ext}）`;
      } else if (!tag) {
        result.problem = `规则集 ${entry.value} 在 ${remote.label} 需要名称（作为 ${remote.section} 的 tag）`;
      } else {
        result.remote = remote.line(rulesUrl(entry.value, { noResolve: entry.noResolve }), tag, policyNameFor(target, policy));
      }
    } else {
      const line = [name, valueFor(target, name, entry.value), policyNameFor(target, policy)].join(ruleSeparator(target))
        + paramsSuffix(target, entry.params);
      result.line = withNoResolve(target, line, entry.noResolve, noResolveNames(target));
    }
    return result;
  }

  if ('inline' in entry) {
    const parts = entry.inline.split(',').map((p) => p.trim());
    addGroup(parts[2]);
    // 旧格式可能直接写 RULE-SET,<slug>,POLICY（或 Loon 的 RULE-SET 引用），同样要收依赖
    if (parts[0]?.toUpperCase() === 'RULE-SET' && parts[1]) result.rulesets.push(parts[1]);
    if (target !== 'qx') {
      result.line = entry.inline;
      return result;
    }
    // QX 不认 Surge 词表，内联行必须换词；换不了就报错，不静默透传
    const name = qxInlineType(parts[0] ?? '');
    if (!name) {
      result.problem = `内联规则无法转换为 QuantumultX 语法: ${entry.inline}`;
      return result;
    }
    const mapped = [...parts];
    mapped[0] = name;
    if (mapped[1]) mapped[1] = valueFor(target, name, mapped[1]);
    if (mapped[2]) mapped[2] = policyNameFor(target, mapped[2]);
    result.line = mapped.join(ruleSeparator(target));
    return result;
  }

  addGroup(entry.final);
  if (target === 'mihomo') result.line = `MATCH,${policyNameFor(target, entry.final)}`;
  else if (target === 'loon') result.line = `FINAL, ${policyNameFor(target, entry.final)}`;
  else result.line = `final, ${policyNameFor(target, entry.final)}`;
  return result;
}

/** 规则引用的策略若指向组库，自动拉入配置（D9/D14 的新规则） */
export function collectRuleDependencies(profile: { rules: RuleEntry[] }, meta: Meta, target: Target): { groups: string[]; rulesets: string[] } {
  const groups: string[] = [];
  const rulesets: string[] = [];
  for (const entry of profile.rules) {
    if (entry.only && !entry.only.includes(target)) continue;
    const resolved = resolveRule(entry, meta, target, () => '');
    groups.push(...resolved.groups);
    rulesets.push(...resolved.rulesets);
  }
  return { groups: [...new Set(groups)], rulesets: [...new Set(rulesets)] };
}
