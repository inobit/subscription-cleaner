import { describe, expect, it } from 'vitest';
import { renderLoon } from '../../src/core/render/loon.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';
import { mockNodes } from '../fixtures/mock-nodes.ts';

/** .lsr 是 Loon 原生格式：登记了就该直接下发，而不是去拉不存在的 .list */
const meta: Meta = {
  groups: [{ name: 'PROXY', type: 'select', members: [{ builtin: 'DIRECT' }] }],
  rulesets: [
    {
      slug: 'lsr-only',
      name: 'lsr-only',
      behavior: 'classical',
      sources: [{ url: 'https://example.com/kelee.lsr', target: 'loon' }],
    },
    {
      slug: 'mixed',
      name: '混合源',
      behavior: 'classical',
      sources: [
        { url: 'https://example.com/a.lsr', target: 'loon' },
        { url: 'https://example.com/a.list', target: 'loon' },
      ],
    },
    {
      slug: 'mrs-only',
      name: 'mrs-only',
      behavior: 'classical',
      sources: [{ url: 'https://example.com/a.mrs', target: 'mihomo' }],
    },
  ],
  rules: [],
  profiles: [],
};

const profile = (rules: any[]): ProfileMeta => ({
  name: 'loon-lsr', target: 'loon', base: '[General]\n', groups: [], rules,
});

const remoteLine = (text: string): string[] =>
  text.split('\n').filter((line) => line.startsWith('https://') && /policy\s*=/.test(line));

describe('Loon 远程规则的下发扩展名', () => {
  it('只有 .lsr 源时下发 .lsr，且不带 no-resolve 变体', () => {
    const { text, report } = renderLoon({
      nodes: mockNodes.slice(0, 2),
      meta,
      profile: profile([
        { ruleset: 'lsr-only', policy: 'PROXY', name: 'kelee' },
        { final: 'PROXY' },
      ]),
      rulesBaseUrl: 'https://sub.example.com',
      token: 'tk',
    });
    const lines = remoteLine(text);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('/rules/lsr-only.lsr?token=tk');
    expect(lines[0]).not.toContain('nr=1');
    expect(report.problems).toEqual([]);
  });

  it('同时有 .list 可转源时仍优先 .list（保留 no-resolve 变体）', () => {
    const { text } = renderLoon({
      nodes: mockNodes.slice(0, 2),
      meta,
      profile: profile([
        { ruleset: 'mixed', policy: 'PROXY', name: 'mix', noResolve: true },
        { final: 'PROXY' },
      ]),
      rulesBaseUrl: 'https://sub.example.com',
      token: 'tk',
    });
    const lines = remoteLine(text);
    expect(lines[0]).toContain('/rules/mixed.list?token=tk&nr=1');
    expect(lines[0]).not.toContain('.lsr');
  });

  it('mrs-only 集仍然报 problem，绝不发一条会 404 的远程规则', () => {
    const { text, report } = renderLoon({
      nodes: mockNodes.slice(0, 2),
      meta,
      profile: profile([
        { ruleset: 'mrs-only', policy: 'PROXY', name: 'mrs' },
        { final: 'PROXY' },
      ]),
      rulesBaseUrl: 'https://sub.example.com',
      token: 'tk',
    });
    expect(remoteLine(text)).toHaveLength(0);
    expect(report.problems.join(' ')).toContain('没有 Loon 可用源');
  });
});
