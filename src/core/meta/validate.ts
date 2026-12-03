import type { Meta, Target } from './types.ts';
import type { ProxyNode } from '../types.ts';
import { expandFilter } from '../render/groups.ts';
import { canUseType } from '../render/rule-types.ts';
import { targetFeasible } from './rule-sources.ts';
import { finalRuleName } from './targets.ts';
import { profileNameProblems } from './slug.ts';

export interface ValidationResult {
  problems: string[];
  warnings: string[];
}



function groupRefs(groups: Array<{ name: string; members: Array<Record<string, unknown>> }>): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const group of groups) {
    map.set(group.name, new Set(group.members.flatMap((m) => ('group' in m ? [String(m.group)] : []))));
  }
  return map;
}

/** D12：保存 / 预览 / 生成共用同一套判断，UI 不另写一套 */
export function validateMeta(meta: Meta, nodes: ProxyNode[] = []): ValidationResult {
  const problems: string[] = [...profileNameProblems(meta.profiles)];
  const warnings: string[] = [];
  const rulesets = new Map(meta.rulesets.map((r) => [r.slug, r]));
  const standardRules = new Map((meta.rules ?? []).map((r) => [r.slug, r]));
  const selectedGroups = new Set(meta.profiles.flatMap((p) => p.groups.map((g) => g.group)));
  const localGroups = meta.profiles.flatMap((p) => p.localGroups ?? []);
  const allGroups = [...meta.groups, ...localGroups];
  const groupIndex = new Map(allGroups.map((g) => [g.name, g]));
  const refs = groupRefs(allGroups);
  const libraryNames = new Set(meta.groups.map((g) => g.name));
  for (const local of localGroups) {
    if (libraryNames.has(local.name)) problems.push(`本配置专用策略组 ${local.name} 与标准策略组重名`);
  }

  for (const rs of meta.rulesets) {
    if (rs.sources.length === 0) problems.push(`规则集 ${rs.slug} 没有配置任何源`);
    else if (!targetFeasible(rs.sources, 'loon')) warnings.push(`规则集 ${rs.slug} 没有 Loon 可用源，只可供 mihomo 使用`);
  }

  for (const profile of meta.profiles) {
    const target: Target = profile.target;
    const mrsOnlyRefs = new Set<string>();
    const finalEntries = profile.rules.filter((r) =>
      (!r.only || r.only.includes(target)) &&
      (('final' in r) || ('type' in r && r.type === 'final') || ('rule' in r && standardRules.get(r.rule)?.type === 'final'))
    );
    if (finalEntries.length === 0) problems.push(`配置 ${profile.name} 缺少 ${finalRuleName(target)} 兜底规则`);
    if (finalEntries.length > 1) problems.push(`配置 ${profile.name} 的兜底规则必须恰好一条`);
    const visible = profile.rules.filter((r) => !r.only || r.only.includes(target));
    if (finalEntries.length && visible[visible.length - 1] !== finalEntries[0]) {
      problems.push(`配置 ${profile.name} 的兜底规则必须固定在末尾，不可拖动`);
    }

    for (const entry of profile.rules) {
      if (entry.only && !entry.only.includes(target)) continue;
      if ('rule' in entry) {
        const standard = standardRules.get(entry.rule);
        if (!standard) { problems.push(`配置 ${profile.name} 引用了不存在的标准规则 ${entry.rule}`); continue; }
        if (!canUseType(standard.type, target, true)) {
          problems.push(`标准规则 ${standard.name} 的类型 ${standard.type} 不被 ${target} 支持（直接或转换）`);
        }
        if (standard.type === 'ruleset') {
          const referenced = rulesets.get(standard.value);
          if (!referenced) problems.push(`标准规则 ${standard.name} 引用了不存在的规则集 ${standard.value}`);
          else if (!targetFeasible(referenced.sources, 'loon')) mrsOnlyRefs.add(referenced.slug);
        }
      }
      if ('type' in entry && !canUseType(entry.type, target, false)) {
        problems.push(`配置 ${profile.name} 直接新增的规则类型 ${entry.type} 不被 ${target} 直接支持`);
      }
      if (!('ruleset' in entry) || (entry.only && !entry.only.includes(target))) continue;
      const rs = rulesets.get(entry.ruleset);
      if (!rs) {
        problems.push(`配置 ${profile.name} 引用了不存在的规则集 ${entry.ruleset}`);
        continue;
      }
      if (rs.sources.length === 0) problems.push(`规则集 ${rs.slug} 无源，配置 ${profile.name} 不可用`);
      // D12 硬错误：只有 mrs 源的规则集不能再被任何配置引用，即使标了 only: ['mihomo']
      if (!targetFeasible(rs.sources, 'loon')) mrsOnlyRefs.add(rs.slug);
    }
    for (const slug of mrsOnlyRefs) {
      problems.push(`规则集 ${slug} 只有 mihomo 的 mrs 源，却被配置 ${profile.name} 引用：补一个 loon 可用源或移除该引用`);
    }

    for (const selected of profile.groups) {
      if (!groupIndex.has(selected.group)) problems.push(`配置 ${profile.name} 引用了不存在的组 ${selected.group}`);
    }

    const used = new Set<string>();
    const visit = (name: string, stack: string[] = []): void => {
      if (stack.includes(name)) {
        problems.push(`组循环引用: ${stack.concat(name).join(' -> ')}`);
        return;
      }
      if (used.has(name)) return;
      const group = groupIndex.get(name);
      if (!group) {
        problems.push(`组悬空引用: ${name}`);
        return;
      }
      used.add(name);
      for (const child of refs.get(name) ?? []) visit(child, stack.concat(name));
      if (nodes.length > 0 && group.members.length > 0) {
        const total = group.members.reduce((count, member) => {
          if ('filter' in member) return count + expandFilter(member.filter.include, member.filter.exclude, nodes).length;
          return count + 1;
        }, 0);
        if (total === 0) problems.push(`组 ${name} 在当前节点全集上展开为空`);
      }
    };
    for (const local of profile.localGroups ?? []) visit(local.name);
    for (const selected of profile.groups) visit(selected.group);
  }

  for (const name of selectedGroups) {
    if (!groupIndex.has(name)) problems.push(`选组记录引用了不存在的组 ${name}`);
  }
  return { problems, warnings };
}
