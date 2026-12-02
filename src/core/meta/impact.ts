import type { Meta } from './types.ts';
import { canUseType } from '../render/rule-types.ts';
import { targetFeasible } from './rule-sources.ts';
import { baseRuleSetRefs } from './base-refs.ts';
import { slugProblem } from './slug.ts';
import { standardRuleTargets } from './targets.ts';
import { validateProfileForTarget } from './profile-check.ts';

export type EntityKind = 'group' | 'ruleset' | 'rule' | 'profile';

export interface FieldIssue {
  entityKind: EntityKind;
  entityName: string;
  fieldPath: string;
  rowIndex?: number;
  reason: string;
}

export interface EntityStatus {
  ok: boolean;
  reasons: string[];
  issues: FieldIssue[];
}

export interface ImpactMap {
  [key: string]: EntityStatus;
}

const BUILTINS = new Set(['DIRECT', 'REJECT', 'REJECT-IMG', 'REJECT-DICT', 'REJECT-DROP', 'REJECT-ARRAY']);

export function entityKey(kind: EntityKind, id: string): string {
  return `${kind}:${id}`;
}

export function entityLabel(key: string): string {
  const i = key.indexOf(':');
  return i < 0 ? key : key.slice(i + 1);
}

function allGroups(meta: Meta) {
  return [...meta.groups, ...meta.profiles.flatMap((p) => p.localGroups ?? [])];
}

/** 每个实体直接依赖的实体 key（只表达元数据引用，不含节点全集） */
function dependencies(meta: Meta): Map<string, Set<string>> {
  const deps = new Map<string, Set<string>>();
  const add = (from: string, to: string | undefined): void => {
    if (!to) return;
    if (!deps.has(from)) deps.set(from, new Set());
    deps.get(from)!.add(to);
  };

  for (const group of allGroups(meta)) {
    const key = entityKey('group', group.name);
    deps.set(key, new Set());
    for (const member of group.members) {
      if ('group' in member) add(key, entityKey('group', member.group));
    }
  }
  for (const rs of meta.rulesets) deps.set(entityKey('ruleset', rs.slug), new Set());

  const standardRules = new Map((meta.rules ?? []).map((r) => [r.slug, r]));
  for (const rule of meta.rules ?? []) {
    const key = entityKey('rule', rule.slug);
    deps.set(key, new Set());
    if (rule.type === 'ruleset') add(key, entityKey('ruleset', rule.value));
    if (rule.defaultPolicy && !BUILTINS.has(rule.defaultPolicy)) add(key, entityKey('group', rule.defaultPolicy));
  }

  for (const profile of meta.profiles) {
    const key = entityKey('profile', profile.name);
    deps.set(key, new Set());
    const policyDep = (policy?: string): void => {
      if (policy && !BUILTINS.has(policy)) add(key, entityKey('group', policy));
    };
    for (const selected of profile.groups) add(key, entityKey('group', selected.group));
    // base 里 rule-set:<slug> 的引用同样是依赖
    for (const slug of baseRuleSetRefs(profile.base)) add(key, entityKey('ruleset', slug));
    for (const local of profile.localGroups ?? []) {
      for (const member of local.members) {
        if ('group' in member) add(key, entityKey('group', member.group));
      }
    }
    for (const entry of profile.rules) {
      if ('ruleset' in entry) {
        add(key, entityKey('ruleset', entry.ruleset));
        policyDep(entry.policy);
      } else if ('rule' in entry) {
        add(key, entityKey('rule', entry.rule));
        const standard = standardRules.get(entry.rule);
        if (standard?.defaultPolicy) policyDep(standard.defaultPolicy);
        policyDep(entry.policy);
      } else if ('type' in entry) {
        policyDep(entry.policy);
      } else if ('final' in entry) {
        policyDep(entry.final);
      }
    }
  }
  return deps;
}

/** 实体自身的问题，不做跨实体全局拦截 */
function ownProblems(meta: Meta): ImpactMap {
  const result: ImpactMap = {};
  const groups = allGroups(meta);
  const groupNames = new Set(groups.map((g) => g.name));
  const rulesets = new Set(meta.rulesets.map((r) => r.slug));
  const standards = new Map((meta.rules ?? []).map((r) => [r.slug, r]));
  const put = (kind: EntityKind, name: string, reason: string, fieldPath?: string, rowIndex?: number): void => {
    const key = entityKey(kind, name);
    const status = result[key] ?? { ok: true, reasons: [], issues: [] };
    // 同一 reason 不重复展示；issue 保留行号以支持精确红框，但同一位置不重复
    if (!status.reasons.includes(reason)) status.reasons.push(reason);
    if (fieldPath && !status.issues.some((issue) =>
      issue.fieldPath === fieldPath && issue.rowIndex === rowIndex && issue.reason === reason)) {
      status.issues.push({ entityKind: kind, entityName: name, fieldPath, rowIndex, reason });
    }
    status.ok = false;
    result[key] = status;
  };
  const missingPolicy = (policy?: string): boolean =>
    Boolean(policy && !BUILTINS.has(policy) && !groupNames.has(policy));

  for (const group of groups) {
    if (!group.name) put('group', group.name, '名称不能为空', 'name');
    if (!['select', 'url-test', 'fallback'].includes(group.type)) put('group', group.name, `类型 ${group.type} 不支持`, 'type');
    group.members.forEach((member, i) => {
      if ('group' in member && member.group && !groupNames.has(member.group)) {
        put('group', group.name, `子组 ${member.group} 不存在`, 'members[].group', i);
      }
    });
    result[entityKey('group', group.name)] ??= { ok: true, reasons: [], issues: [] };
  }

  const seenSlugs = new Map<string, number>();
  for (const rs of meta.rulesets) {
    const problem = slugProblem(rs.slug);
    if (problem) put('ruleset', rs.slug, problem, 'slug');
    if (rs.slug) seenSlugs.set(rs.slug, (seenSlugs.get(rs.slug) ?? 0) + 1);
    if (!rs.sources.length) put('ruleset', rs.slug, '没有可用源', 'sources');
    else if (!targetFeasible(rs.sources, 'mihomo') && !targetFeasible(rs.sources, 'loon')) {
      put('ruleset', rs.slug, '两端都没有可用源', 'sources');
    }
    result[entityKey('ruleset', rs.slug)] ??= { ok: true, reasons: [], issues: [] };
  }

  for (const [slug, count] of seenSlugs) {
    if (count > 1) put('ruleset', slug, `规则集 slug「${slug}」重复，引用会指向同一个 provider`, 'slug');
  }

  const seenRuleSlugs = new Map<string, number>();
  for (const rule of meta.rules ?? []) {
    const problem = slugProblem(rule.slug);
    if (problem) put('rule', rule.slug, problem, 'slug');
    if (rule.slug) seenRuleSlugs.set(rule.slug, (seenRuleSlugs.get(rule.slug) ?? 0) + 1);
    if (!rule.slug || !rule.value) put('rule', rule.slug, 'slug 和值不能为空', rule.slug ? 'value' : 'slug');
    if (!canUseType(rule.type, 'mihomo', true) && !canUseType(rule.type, 'loon', true)) {
      put('rule', rule.slug, `类型 ${rule.type} 不被支持`, 'type');
    }
    if (standardRuleTargets(rule, meta).length === 0) {
      put('rule', rule.slug, '该标准规则没有任何可用 target', 'targets');
    }
    if (rule.type === 'ruleset' && !rulesets.has(rule.value)) {
      put('rule', rule.slug, `规则集 ${rule.value} 不存在`, 'value');
    }
    if (missingPolicy(rule.defaultPolicy)) {
      put('rule', rule.slug, `默认策略组 ${rule.defaultPolicy} 不存在`, 'defaultPolicy');
    }
    result[entityKey('rule', rule.slug)] ??= { ok: true, reasons: [], issues: [] };
  }
  for (const [slug, count] of seenRuleSlugs) {
    if (count > 1) put('rule', slug, `标准规则 slug「${slug}」重复`, 'slug');
  }

  for (const profile of meta.profiles) {
    if (!profile.name) put('profile', profile.name, '名称不能为空', 'name');
    const visible = profile.rules.filter((r) => !r.only || r.only.includes(profile.target));
    const finals = visible.map((r, i) => ('final' in r ? i : -1)).filter((i) => i >= 0);
    if (finals.length !== 1) put('profile', profile.name, 'MATCH / FINAL 兜底规则必须恰好一条', 'rules[].final');
    else if (finals[0] !== visible.length - 1) put('profile', profile.name, '兜底规则必须固定在末尾', 'rules[].final');

    profile.groups.forEach((selected, i) => {
      if (!groupNames.has(selected.group)) {
        put('profile', profile.name, `策略组 ${selected.group} 不存在`, 'groups[].group', i);
      }
    });
    (profile.localGroups ?? []).forEach((local, gi) => {
      local.members.forEach((member, mi) => {
        if ('group' in member && !groupNames.has(member.group)) {
          put('profile', profile.name, `子组 ${member.group} 不存在`, `localGroups[${gi}].members[].group`, mi);
        }
      });
    });
    profile.rules.forEach((entry, i) => {
      if ('ruleset' in entry && !rulesets.has(entry.ruleset)) {
        put('profile', profile.name, `第 ${i + 1} 条规则引用的规则集「${entry.ruleset}」已被删除`, 'rules[].ruleset', i);
      }
      if ('rule' in entry && !standards.has(entry.rule)) {
        put('profile', profile.name, `第 ${i + 1} 条规则引用的标准规则「${entry.rule}」已被删除`, 'rules[].rule', i);
      }
      if ('ruleset' in entry && missingPolicy(entry.policy)) {
        put('profile', profile.name, `第 ${i + 1} 条规则的策略「${entry.policy}」已被删除`, 'rules[].policy', i);
      }
      if ('rule' in entry) {
        const standard = standards.get(entry.rule);
        const policy = entry.policy ?? standard?.defaultPolicy;
        if (missingPolicy(policy)) put('profile', profile.name, `第 ${i + 1} 条规则的策略「${policy}」已被删除`, 'rules[].policy', i);
      }
      if ('type' in entry && missingPolicy(entry.policy)) {
        put('profile', profile.name, `第 ${i + 1} 条规则的策略「${entry.policy}」已被删除`, 'rules[].policy', i);
      }
      if ('final' in entry && missingPolicy(entry.final)) {
        put('profile', profile.name, `兜底规则的策略「${entry.final}」已被删除`, 'rules[].final', i);
      }
    });
    for (const issue of validateProfileForTarget(meta, profile).issues) {
      put('profile', profile.name, issue.reason, issue.fieldPath, issue.rowIndex);
    }
    result[entityKey('profile', profile.name)] ??= { ok: true, reasons: [], issues: [] };
  }
  return result;
}

/** 基于当前 meta 计算全部实体的状态，并把上游依赖问题传递下去 */
export function computeImpact(meta: Meta): ImpactMap {
  const status = ownProblems(meta);
  const deps = dependencies(meta);
  for (let pass = 0; pass < Object.keys(status).length + 1; pass += 1) {
    let changed = false;
    for (const [key, entry] of Object.entries(status)) {
      for (const dep of deps.get(key) ?? []) {
        const upstream = status[dep];
        if (upstream && !upstream.ok && !entry.reasons.some((r) => r.includes(`依赖 ${entityLabel(dep)}`))) {
          entry.reasons.push(`依赖 ${entityLabel(dep)} 不可用`);
          changed = true;
        }
      }
      if (entry.reasons.length) entry.ok = false;
    }
    if (!changed) break;
  }
  return status;
}

function snapshot(meta: Meta): Map<string, string> {
  const map = new Map<string, string>();
  for (const group of [...meta.groups, ...meta.profiles.flatMap((p) => p.localGroups ?? [])]) {
    map.set(entityKey('group', group.name), JSON.stringify(group));
  }
  for (const rs of meta.rulesets) map.set(entityKey('ruleset', rs.slug), JSON.stringify(rs));
  for (const rule of meta.rules ?? []) map.set(entityKey('rule', rule.slug), JSON.stringify(rule));
  for (const profile of meta.profiles) map.set(entityKey('profile', profile.name), JSON.stringify(profile));
  return map;
}

export function changedKeys(before: Meta, after: Meta): string[] {
  const oldMap = snapshot(before);
  const newMap = snapshot(after);
  return [...new Set([...oldMap.keys(), ...newMap.keys()])].filter((key) => oldMap.get(key) !== newMap.get(key));
}

/** 变更/删除的实体 + 所有直接或传递引用它的上游实体 */
export function affectedByChange(before: Meta, after: Meta): string[] {
  const changed = new Set(changedKeys(before, after));
  const reverse = new Map<string, Set<string>>();
  for (const [key, deps] of [...dependencies(before), ...dependencies(after)]) {
    for (const dep of deps) {
      if (!reverse.has(dep)) reverse.set(dep, new Set());
      reverse.get(dep)!.add(key);
    }
  }
  const affected = new Set<string>();
  const queue = [...changed];
  while (queue.length) {
    const key = queue.shift()!;
    for (const upstream of reverse.get(key) ?? []) {
      if (changed.has(upstream) || affected.has(upstream)) continue;
      affected.add(upstream);
      queue.push(upstream);
    }
  }
  return [...affected].sort();
}

/** 轻校验：只检查被改实体自身的结构字段，不因共享引用拒绝保存 */
export function lightValidate(meta: Meta, keys?: string[]): string[] {
  const impact = ownProblems(meta);
  const structural = new Set(['名称不能为空', 'slug 和值不能为空', '没有可用源', '类型 不支持']);
  const problems: string[] = [];
  for (const [key, status] of Object.entries(impact)) {
    if (keys && !keys.includes(key)) continue;
    for (const issue of status.issues) {
      if (structural.has(issue.reason) || issue.reason.startsWith('类型 ')
        || issue.reason.startsWith('远程规则 tag') || issue.reason.includes('在 Loon 需要名称')
        || issue.fieldPath === 'slug') {
        problems.push(`${entityLabel(key)}: ${issue.reason}`);
      }
    }
  }
  return problems;
}
