import type { ProxyNode } from '../types.ts';
import type { GroupMeta, Member, RenderReport, SelectedGroup, Target } from '../meta/types.ts';
import { normalizeExtra } from './extra.ts';

/** 内置策略在各端的写法；键里没有的一律视为不支持 */
export const BUILTIN: Record<Target, Record<string, string>> = {
  mihomo: {
    DIRECT: 'DIRECT',
    REJECT: 'REJECT',
    'REJECT-DROP': 'REJECT-DROP',
  },
  loon: {
    DIRECT: 'DIRECT',
    // REJECT 保持原样：Loon 的 REJECT 与 mihomo 语义一致；
    // 想要返回图片/空字典等行为请显式选择 REJECT-IMG / REJECT-DICT / REJECT-ARRAY
    REJECT: 'REJECT',
    'REJECT-IMG': 'REJECT-IMG',
    'REJECT-DICT': 'REJECT-DICT',
    'REJECT-DROP': 'REJECT-DROP',
    'REJECT-ARRAY': 'REJECT-ARRAY',
  },
  // QX 的内置策略规范全小写；REJECT-* 变体在 QX 只是 rewrite 动作，不是分流策略
  qx: {
    DIRECT: 'direct',
    REJECT: 'reject',
  },
};

export interface ExpandedGroup {
  name: string;
  type: string;
  members: string[];
  params: Record<string, string | number | boolean>;
  /** 目标端字段名不同，由各发射器转换：mihomo icon / Loon img-url */
  icon?: string;
}

/** 展开 filter 成员；只做只读展开，不修改节点全集 */
export function expandFilter(
  include: string | undefined,
  exclude: string | undefined,
  nodes: ProxyNode[]
): string[] {
  let reInclude: RegExp | undefined;
  let reExclude: RegExp | undefined;
  // Loon 过滤器用 (?i) 前缀表示忽略大小写，JS 正则不支持该语法，登记/展开时统一剥掉
  const normalize = (pattern: string): string => pattern.replace(/^\(\?i\)/, '');
  if (include) reInclude = new RegExp(normalize(include), 'i');
  if (exclude) reExclude = new RegExp(normalize(exclude), 'i');
  return nodes
    .map((node) => String(node.name ?? ''))
    .filter((name) => (!reInclude || reInclude.test(name)) && !(reExclude && reExclude.test(name)));
}

function memberNames(member: Member, nodes: ProxyNode[], target: Target, report: RenderReport): string[] {
  if ('node' in member) {
    if (!nodes.some((n) => n.name === member.node)) {
      report.problems.push(`节点不存在: ${member.node}`);
      return [];
    }
    return [member.node];
  }
  if ('group' in member) return [member.group];
  if ('builtin' in member) {
    const mapped = BUILTIN[target][member.builtin];
    if (!mapped) {
      report.problems.push(`${target} 不支持内置策略: ${member.builtin}`);
      return [];
    }
    return [mapped];
  }
  const names = expandFilter(member.filter.include, member.filter.exclude, nodes);
  if (names.length === 0) report.problems.push(`filter 命中为空: ${member.filter.include ?? ''}`);
  return names;
}

/**
 * 按配置里的选组清单展开组，自动带入子组依赖闭包。
 * 成员永远来自组库，选组记录只能覆盖 type/interval/tolerance/extra（D6）。
 */
export function expandGroups(
  nodes: ProxyNode[],
  allGroups: GroupMeta[],
  selected: SelectedGroup[],
  target: Target,
  report: RenderReport
): ExpandedGroup[] {
  const byName = new Map(allGroups.map((g) => [g.name, g]));
  const needed = new Set<string>();
  const visit = (name: string, stack: string[] = []): void => {
    if (needed.has(name)) return;
    if (stack.includes(name)) {
      report.problems.push(`组循环引用: ${stack.concat(name).join(' -> ')}`);
      return;
    }
    const group = byName.get(name);
    if (!group) {
      report.problems.push(`组不存在: ${name}`);
      return;
    }
    needed.add(name);
    for (const member of group.members) {
      if ('group' in member) visit(member.group, stack.concat(name));
    }
  };
  for (const item of selected) visit(item.group);

  // 先定义后引用：依赖组排在被引用组之前
  const ordered: GroupMeta[] = [];
  const done = new Set<string>();
  const emit = (name: string): void => {
    if (done.has(name)) return;
    const group = byName.get(name);
    if (!group) return;
    for (const member of group.members) {
      if ('group' in member && needed.has(member.group)) emit(member.group);
    }
    ordered.push(group);
    done.add(name);
  };
  for (const name of needed) emit(name);

  return ordered.map((group) => {
    const override = selected.find((s) => s.group === group.name);
    const members = group.members.flatMap((m) => memberNames(m, nodes, target, report));
    const params: Record<string, string | number | boolean> = {
      ...(group.testUrl ? { url: group.testUrl } : {}),
      ...(group.interval !== undefined ? { interval: group.interval } : {}),
      ...(group.tolerance !== undefined ? { tolerance: group.tolerance } : {}),
      ...(override?.interval !== undefined ? { interval: override.interval } : {}),
      ...(override?.tolerance !== undefined ? { tolerance: override.tolerance } : {}),
      // 优先级：公共定义 < 组自身 target extra < 配置选组记录 extra
      ...normalizeExtra(group.extra?.[target]),
      ...(override?.extra ?? {}),
    };
    report.groupCounts[group.name] = members.length;
    return {
      name: group.name,
      type: override?.type ?? group.type,
      members,
      params,
      ...(group.icon ? { icon: group.icon } : {}),
    };
  });
}
