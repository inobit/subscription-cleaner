import type { Target } from './targets';

/** Worker 侧的 Target 别名：沿用旧名字，避免所有引用点一起改 */
export type RuleTarget = Target;

export interface RuleSourceView {
  url: string;
  target?: RuleTarget;
  format?: string;
}

export interface RuleSetView {
  slug: string;
  name?: string;
  sources: RuleSourceView[];
}

export function inferFormat(source: RuleSourceView): string {
  const path = source.url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.mrs')) return 'mrs';
  if (path.endsWith('.lsr')) return 'lsr';
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'clash-yaml';
  if (path.endsWith('.list') || path.endsWith('.txt')) return 'text';
  const hint = source.format ?? '';
  return ['clash-yaml', 'text', 'loon-list', 'mrs', 'lsr'].includes(hint) ? hint : 'unknown';
}

/** 与 Worker targetFeasible 一致：mrs 只供 mihomo、lsr 只供 Loon，QX 只吃文本源 */
export function rulesetFeasible(ruleset: RuleSetView, target: RuleTarget): boolean {
  // source.target 只是首选，文本类可互转
  const candidates = ruleset.sources ?? [];
  if (target === 'mihomo') return candidates.length > 0;
  if (target === 'qx') return candidates.some((s) => !['mrs', 'lsr'].includes(inferFormat(s)));
  return candidates.some((s) => inferFormat(s) !== 'mrs');
}
