import { describe, expect, it } from 'vitest';
import { appendLoonExtra, configNodeExtra, mergeMihomoNode, normalizeExtra } from '../../src/core/render/extra.ts';
import { expandGroups } from '../../src/core/render/groups.ts';
import type { Meta, ProfileMeta } from '../../src/core/meta/types.ts';

const profile: ProfileMeta = {
  name: 'p', target: 'loon', base: '', groups: [], rules: [{ final: 'DIRECT' }],
};

describe('节点默认参数 extra', () => {
  it('丢弃旧参数和 default，仅保留可写字段', () => {
    expect(normalizeExtra({
      'parser-enabled': true, 'vmess-aead': true, 'flexible-sni': true, token: 'abc',
      'skip-cert-verify': 'default', udp: true,
    })).toEqual({ udp: true });
  });

  it('Loon 未配置时使用 Remote Proxy 默认值', () => {
    expect(configNodeExtra(profile, 'loon')).toEqual({
      udp: true, 'block-quic': true, 'fast-open': false,
    });
  });

  it('mihomo 节点自身字段优先，extra 只补已有字段', () => {
    const node = { name: 'n', type: 'vless', server: 'x', port: 443, udp: false } as any;
    expect(mergeMihomoNode(node, { udp: true, unknown: 'x' })).toMatchObject({ udp: false });
    expect('unknown' in mergeMihomoNode(node, { unknown: 'x' })).toBe(false);
  });

  it('Loon 追加参数时不覆盖节点已有字段', () => {
    const parts = ['transport=tcp', 'udp=false'];
    appendLoonExtra(parts, { udp: true, 'block-quic': true });
    expect(parts).toEqual(['transport=tcp', 'udp=false', 'block-quic=true']);
  });

  it('组 extra 优先级：公共定义 < 组自身 target extra < 配置选组 extra', () => {
    const meta: Meta = {
      groups: [{
        name: 'G', type: 'select', members: [{ builtin: 'DIRECT' }], interval: 300,
        extra: { mihomo: { 'max-timeout': 1000, 'interface-name': 'eth0' } },
      }],
      rulesets: [], rules: [], profiles: [],
    };
    const result = expandGroups([], meta.groups, [{ group: 'G', extra: { 'max-timeout': 2000 } }], 'mihomo', { problems: [], warnings: [], groupCounts: {} });
    expect(result[0].params).toMatchObject({ interval: 300, 'max-timeout': 2000, 'interface-name': 'eth0' });
  });
});
