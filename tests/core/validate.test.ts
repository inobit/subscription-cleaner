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
