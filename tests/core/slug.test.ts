import { describe, expect, it } from 'vitest';
import { profileNameProblem, profileNameProblems, slugProblem } from '../../src/core/meta/slug.ts';
import { computeImpact } from '../../src/core/meta/impact.ts';
import { lightValidate } from '../../src/core/meta/impact.ts';
import type { Meta } from '../../src/core/meta/types.ts';

describe('slug 写法校验', () => {
  it('接受常见写法', () => {
    for (const slug of ['private', 'ads-list', 'open_ai', 'rule.v2', 'a1']) {
      expect(slugProblem(slug), slug).toBeNull();
    }
  });

  it('拒绝非法写法', () => {
    for (const slug of ['', 'addd/asdf', 'Foo', 'foo bar', '_foo', '.foo', '-foo', 'a'.repeat(65), 'foo@bar']) {
      expect(slugProblem(slug), slug).not.toBeNull();
    }
  });

  it('重复 slug 会让规则集与标准规则各自报错', () => {
    const meta: Meta = {
      groups: [],
      rulesets: [
        { slug: 'dup', name: 'A', behavior: 'domain', sources: [{ url: 'https://e.com/a.yaml', target: 'mihomo' }] },
        { slug: 'dup', name: 'B', behavior: 'domain', sources: [{ url: 'https://e.com/b.yaml', target: 'mihomo' }] },
      ],
      rules: [
        { slug: 'rdup', name: 'A', type: 'domain-suffix', value: 'a.com' },
        { slug: 'rdup', name: 'B', type: 'domain-suffix', value: 'b.com' },
      ],
      profiles: [],
    } as Meta;
    const impact = computeImpact(meta);
    expect(impact['ruleset:dup'].reasons.some((r) => r.includes('重复'))).toBe(true);
    expect(impact['rule:rdup'].reasons.some((r) => r.includes('重复'))).toBe(true);
    const problems = lightValidate(meta, ['ruleset:dup', 'rule:rdup']);
    expect(problems.some((p) => p.includes('重复'))).toBe(true);
  });

  it('非法 slug 在保存轻校验阶段被拦下', () => {
    const meta: Meta = {
      groups: [],
      rulesets: [{ slug: 'addd/asdf', name: 'X', behavior: 'domain', sources: [{ url: 'https://e.com/a.yaml', target: 'mihomo' }] }],
      rules: [],
      profiles: [],
    } as unknown as Meta;
    const problems = lightValidate(meta, ['ruleset:addd/asdf']);
    expect(problems.some((p) => p.includes('slug 只能'))).toBe(true);
  });
});

describe('配置名规范', () => {
  it('slug 形态且不撞固定路由的名字通过', () => {
    for (const name of ['qx-home', 'loon.main', 'mihomo_x', 'a1']) {
      expect(profileNameProblem(name), name).toBeNull();
    }
  });

  it('大写/空格/中文/路由保留字/.conf 后缀都拒绝', () => {
    for (const name of ['QX', 'qx home', '主配置', 'admin', 'api', 'rules', 'subscription', 'home.conf']) {
      expect(profileNameProblem(name), name).not.toBeNull();
    }
  });

  it('配置名可以直接用 target 名', () => {
    for (const name of ['mihomo', 'loon', 'qx']) {
      expect(profileNameProblem(name), name).toBeNull();
    }
  });

  it('集合校验拦重复名', () => {
    expect(profileNameProblems([{ name: 'a' }, { name: 'a' }]).join(' ')).toContain('重复');
    expect(profileNameProblems([{ name: 'a' }, { name: 'b' }])).toEqual([]);
  });
});
