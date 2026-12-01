import type { RuleTarget } from './rule-sources';

export interface BadgeView {
  text: string;
  className: string;
  title: string;
}

/** 只显示可用的 target 名称；是否转换属于内部实现，不向用户解释。 */
export function targetBadges(targets: RuleTarget[]): BadgeView[] {
  if (!targets.length) {
    return [{ text: '无可用 target', className: 'target unusable', title: '该实体没有任何可用 target' }];
  }
  return targets.map((target) => ({
    text: target,
    className: `target ${target}`,
    title: target,
  }));
}
