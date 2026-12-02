import { describe, expect, it } from 'vitest';
import { affectedByChange, changedKeys, computeImpact, lightValidate } from '../../src/core/meta/impact.ts';
import type { Meta } from '../../src/core/meta/types.ts';

const meta: Meta = {
  groups: [{ name: 'B', type: 'select', members: [{ builtin: 'DIRECT' }] }],
  rulesets: [],
  rules: [{
    slug: 'A', name: '规则 A', type: 'domain-suffix', value: 'example.com', defaultPolicy: 'B',
  }],
  profiles: [{
    name: 'C', target: 'mihomo', base: '', groups: [],
    rules: [{ rule: 'A', policy: 'B' }, { final: 'DIRECT' }],
  }],
};

describe('编辑与发布解耦的影响面', () => {
  it('删除组 B 后，规则 A 与配置 C 传递受影响', () => {
    const after: Meta = { ...meta, groups: [] };
    const impact = computeImpact(after);
    expect(impact['rule:A']?.ok).toBe(false);
    expect(impact['rule:A']?.reasons.join(' ')).toContain('B');
    expect(impact['profile:C']?.ok).toBe(false);
    expect(impact['profile:C']?.reasons.join(' ')).toContain('A');
    expect(impact['rule:A']?.issues.some((i) => i.fieldPath === 'defaultPolicy')).toBe(true);
    expect(impact['profile:C']?.issues.some((i) => i.fieldPath === 'rules[].policy' && i.rowIndex === 0)).toBe(true);
    expect(changedKeys(meta, after)).toContain('group:B');
    expect(affectedByChange(meta, after)).toEqual(['profile:C', 'rule:A']);
  });

  it('轻校验不因共享引用阻止保存', () => {
    const after: Meta = { ...meta, groups: [] };
    expect(lightValidate(after, changedKeys(meta, after))).toEqual([]);
  });

  it('同一 reason 去重，但不同行的 issue 仍保留用于精确红框', () => {
    const duplicated: Meta = {
      groups: [], rulesets: [], rules: [],
      profiles: [{
        name: 'P', target: 'mihomo', base: '', groups: [],
        rules: [
          { ruleset: 'missing', policy: 'DIRECT' },
          { ruleset: 'missing', policy: 'DIRECT' },
          { final: 'DIRECT' },
        ],
      }],
    };
    const status = computeImpact(duplicated)['profile:P'];
    expect(status.reasons.filter((r) => r === '第 1 条规则引用的规则集「missing」已被删除')).toHaveLength(1);
    expect(status.issues.filter((i) => i.fieldPath === 'rules[].ruleset')).toHaveLength(2);
  });

  it('实体自身结构非法仍然拒绝', () => {
    const after: Meta = {
      ...meta,
      rules: [{ ...meta.rules[0], value: '' }],
    };
    const problems = lightValidate(after, changedKeys(meta, after));
    expect(problems.some((p) => p.includes('A') && p.includes('值'))).toBe(true);
  });
});
