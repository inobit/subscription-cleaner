import type { Meta, RuleEntry, Target } from '../meta/types.ts';
import { canUseType, targetRuleName } from './rule-types.ts';
import { targetFeasible } from '../meta/rule-sources.ts';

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

function withNoResolve(line: string, noResolve: boolean | undefined, names: Set<string>): string {
  if (!noResolve) return line;
  const type = line.split(',')[0]?.trim() ?? '';
  if (!names.has(type)) return line;
  if (/(^|,)no-resolve(,|$)/.test(line)) return line;
  return `${line},no-resolve`;
}

function paramsSuffix(params?: string[]): string {
  return params?.length ? `,${params.join(',')}` : '';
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
  const addGroup = (policy?: string): void => {
    if (policy && meta.groups.some((g) => g.name === policy)) result.groups.push(policy);
  };

  if ('ruleset' in entry) {
    addGroup(entry.policy);
    result.rulesets.push(entry.ruleset);
    if (target === 'mihomo') {
      const suffix = entry.noResolve ? ',no-resolve' : '';
      result.line = `RULE-SET,${entry.ruleset},${entry.policy}${suffix}`;
    } else {
      const rs = meta.rulesets.find((r) => r.slug === entry.ruleset);
      // Loon 的 [Remote Rule] 用 name 作 tag；no-resolve 只能靠下发内容变体，两行同名即冲突
      const tag = entry.name?.trim() ?? '';
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${entry.ruleset} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else if (!tag) {
        result.problem = `规则集 ${entry.ruleset} 在 Loon 需要名称（作为 [Remote Rule] 的 tag）`;
      } else {
        result.remote = `${rulesUrl(entry.ruleset, { noResolve: entry.noResolve })}, policy = ${entry.policy}, tag = ${tag}, enabled = true`;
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
    // 引用规则集时两端都算依赖：mihomo 要生成 rule-providers，Loon 要生成 [Remote Rule]
    if (standard.type === 'ruleset') result.rulesets.push(standard.value);
    const value = standard.value;
    if (target === 'loon' && name === '[Remote Rule]') {
      const rs = meta.rulesets.find((r) => r.slug === value);
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${value} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else {
        // 标准规则行不可改名称，tag 取标准规则库的名称，缺失时回退到规则集 slug
        const tag = entry.name?.trim() || standard.name?.trim() || value;
        if (!tag) result.problem = `规则集 ${value} 在 Loon 需要名称（作为 [Remote Rule] 的 tag）`;
        else result.remote = `${rulesUrl(value, { noResolve: entry.noResolve })}, policy = ${policy}, tag = ${tag}, enabled = true`;
      }
    } else {
      const line = `${name},${value},${policy}${paramsSuffix(standard.params)}`;
      result.line = withNoResolve(line, entry.noResolve, target === 'loon' ? LOON_IP_RULE_NAMES : MIHOMO_NO_RESOLVE_NAMES);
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
    if (target === 'loon' && name === '[Remote Rule]') {
      const rs = meta.rulesets.find((r) => r.slug === entry.value);
      const tag = entry.name?.trim() ?? '';
      if (!rs || !targetFeasible(rs.sources, 'loon')) {
        result.problem = `规则集 ${entry.value} 没有 Loon 可用源（mrs-only 不生成 .list）`;
      } else if (!tag) {
        result.problem = `规则集 ${entry.value} 在 Loon 需要名称（作为 [Remote Rule] 的 tag）`;
      } else {
        result.remote = `${rulesUrl(entry.value, { noResolve: entry.noResolve })}, policy = ${policy}, tag = ${tag}, enabled = true`;
      }
    } else {
      const line = `${name},${entry.value},${policy}${paramsSuffix(entry.params)}`;
      result.line = withNoResolve(line, entry.noResolve, target === 'loon' ? LOON_IP_RULE_NAMES : MIHOMO_NO_RESOLVE_NAMES);
    }
    return result;
  }

  if ('inline' in entry) {
    const parts = entry.inline.split(',').map((p) => p.trim());
    addGroup(parts[2]);
    // 旧格式可能直接写 RULE-SET,<slug>,POLICY（或 Loon 的 RULE-SET 引用），同样要收依赖
    if (parts[0]?.toUpperCase() === 'RULE-SET' && parts[1]) result.rulesets.push(parts[1]);
    result.line = entry.inline;
    return result;
  }

  addGroup(entry.final);
  result.line = target === 'mihomo' ? `MATCH,${entry.final}` : `FINAL, ${entry.final}`;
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
