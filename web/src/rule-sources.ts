export type RuleTarget = 'mihomo' | 'loon';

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

/** 与 Worker targetFeasible 一致：mrs 只供 mihomo，Loon 需要可转换的文本源 */
export function rulesetFeasible(ruleset: RuleSetView, target: RuleTarget): boolean {
  // source.target 只是首选，文本类可互转；mrs 只 mihomo
  const candidates = ruleset.sources ?? [];
  return target === 'mihomo'
    ? candidates.length > 0
    : candidates.some((s) => inferFormat(s) !== 'mrs');
}
