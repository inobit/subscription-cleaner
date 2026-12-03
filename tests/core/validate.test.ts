import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/core/meta/validate.ts';
import type { Meta } from '../../src/core/meta/types.ts';

const base: Meta = {
  groups: [],
  rulesets: [],
  rules: [],
  profiles: [{
    name: 'm', target: 'mihomo', base: '', groups: [],
    rules: [{ final: 'DIRECT' }],
  }],
};

describe('validateMeta 硬错误', () => {
  it('mrs-only 规则集被配置引用时必须返回 problems', () => {
    const meta: Meta = {
      ...base,
      rulesets: [{
        slug: 'geo', name: 'Geo', behavior: 'classical',
        sources: [{ url: 'https://example.com/geo.mrs', format: 'mrs', target: 'mihomo' }],
      }],
      profiles: [{
        ...base.profiles[0],
        rules: [{ ruleset: 'geo', policy: 'DIRECT', only: ['mihomo'] }, { final: 'DIRECT' }],
      }],
    };
    const result = validateMeta(meta);
    expect(result.problems.some((p) => p.includes('geo') && p.includes('mrs'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('geo'))).toBe(true);
  });

  it('配置名不合规或重名是硬错误（名称即下载链接路径段）', () => {
    const dup: Meta = {
      ...base,
      profiles: [base.profiles[0], { ...base.profiles[0] }],
    };
    expect(validateMeta(dup).problems.join(' ')).toContain('重复');

    const bad: Meta = {
      ...base,
      profiles: [{ ...base.profiles[0], name: '主配置' }],
    };
    expect(validateMeta(bad).problems.join(' ')).toContain('配置名');

    const reserved: Meta = {
      ...base,
      profiles: [{ ...base.profiles[0], name: 'admin' }],
    };
    expect(validateMeta(reserved).problems.join(' ')).toContain('冲突');
  });

  it('mrs-only 规则集未被引用时只是警告', () => {
    const meta: Meta = {
      ...base,
      rulesets: [{
        slug: 'geo', name: 'Geo', behavior: 'classical',
        sources: [{ url: 'https://example.com/geo.mrs', format: 'mrs', target: 'mihomo' }],
      }],
    };
    const result = validateMeta(meta);
    expect(result.problems).toEqual([]);
    expect(result.warnings.some((w) => w.includes('geo'))).toBe(true);
  });
});
