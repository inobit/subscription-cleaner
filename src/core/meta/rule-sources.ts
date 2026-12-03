import type { RuleFormat, RuleSetMeta, RuleSource, Target } from './types.ts';
import { inferFormat } from './format.ts';
import { rulesetTargetList } from './targets.ts';

export { detectFormat, inferFormat } from './format.ts';

/** 供 /rules 选源：source.target 是首选，不再硬排除；按扩展名与偏好排序 */
export function rankedSources(sources: RuleSource[], ext: 'yaml' | 'list' | 'qx' | 'mrs' | 'lsr'): RuleSource[] {
  // .qx 与 .list 一样是「类型,值」文本，Loon list 源最贴近
  const preferredTarget: Target = ext === 'list' || ext === 'lsr' ? 'loon' : ext === 'qx' ? 'qx' : 'mihomo';
  const order: RuleFormat[] = ext === 'mrs'
    ? ['mrs']
    : ext === 'lsr'
      ? ['lsr']
      : ext === 'yaml'
        ? ['clash-yaml', 'text', 'loon-list']
        : ['loon-list', 'text', 'clash-yaml'];
  return sources
    .map((source) => ({ source, format: inferFormat(source) }))
    .filter(({ format }) => order.includes(format))
    .sort((a, b) => {
      const formatDiff = order.indexOf(a.format) - order.indexOf(b.format);
      if (formatDiff) return formatDiff;
      const pref = (s: RuleSource): number => (s.target === preferredTarget ? 0 : s.target ? 1 : 2);
      return pref(a.source) - pref(b.source);
    })
    .map(({ source }) => source);
}

export function targetFeasible(sources: RuleSource[], target: Target): boolean {
  return rulesetTargetList(sources).includes(target);
}

/** 一次算出所有规则集对三端的可行性，前端只负责渲染结果 */
export function feasibilityMap(rulesets: RuleSetMeta[]): Record<string, Record<Target, boolean>> {
  return Object.fromEntries(rulesets.map((rs) => [rs.slug, {
    mihomo: targetFeasible(rs.sources, 'mihomo'),
    loon: targetFeasible(rs.sources, 'loon'),
    qx: targetFeasible(rs.sources, 'qx'),
  }]));
}
