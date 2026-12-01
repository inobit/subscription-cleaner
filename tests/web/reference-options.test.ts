import { describe, expect, it } from 'vitest';
import { withStaleOption } from '../../web/src/reference-options.ts';
import { hasIssue } from '../../web/src/impact.ts';
import { computeImpact } from '../../src/core/meta/impact.ts';
import type { Meta } from '../../src/core/meta/types.ts';

describe('失效引用选项', () => {
  it('旧值不在选项中时显式保留，并标注已失效', () => {
    const options = withStaleOption([
      { value: 'wechat-new', label: 'WeChat' },
      { value: 'DIRECT', label: 'DIRECT' },
    ], 'wechat-old');
    expect(options[0]).toEqual({ value: 'wechat-old', label: '旧值：wechat-old（已失效）' });
    expect(options.some((o) => o.value === 'wechat-new')).toBe(true);
  });

  it('重命名规则集后，配置行仍保留旧引用且可精确标红', () => {
    const after: Meta = {
      groups: [],
      rulesets: [{ slug: 'wechat-new', name: 'WeChat', behavior: 'classical', sources: [{ url: 'https://example.com/a.yaml', target: 'mihomo' }] }],
      rules: [],
      profiles: [{
        name: 'C', target: 'mihomo', base: '', groups: [],
        rules: [{ ruleset: 'wechat-old', policy: 'DIRECT' }, { final: 'DIRECT' }],
      }],
    };
    const options = withStaleOption(after.rulesets.map((r) => ({ value: r.slug, label: r.name })), 'wechat-old');
    expect(options.some((o) => o.value === 'wechat-old')).toBe(true);
    const impact = computeImpact(after);
    expect(hasIssue(impact, 'profile', 'C', 'rules[].ruleset', 0)).toBe(true);
  });

  it('旧值仍有效时不重复添加，也不改标签', () => {
    const options = withStaleOption([{ value: 'Proxy', label: 'Proxy' }], 'Proxy');
    expect(options).toEqual([{ value: 'Proxy', label: 'Proxy' }]);
  });
});
