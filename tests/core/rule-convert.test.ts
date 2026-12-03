import { describe, expect, it } from 'vitest';
import { emitRules, parseRules } from '../../src/core/render/rule-convert.ts';

describe('规则集转换：按 behavior 分派', () => {
  it('YAML payload 与文本行等价解析，注释/空行忽略', () => {
    const yaml = parseRules('payload:\n  - DOMAIN,example.com\n  - +.foo.com\n', 'clash-yaml', 'classical');
    expect(yaml.entries).toEqual([
      { type: 'DOMAIN', value: 'example.com', params: [] },
      { type: 'DOMAIN-SUFFIX', value: 'foo.com', params: [] },
    ]);
    const text = parseRules('# comment\nDOMAIN,example.com\n\n+.foo.com\n', 'text', 'classical');
    expect(text.entries.map((e) => `${e.type},${e.value}`)).toEqual(['DOMAIN,example.com', 'DOMAIN-SUFFIX,foo.com']);
    expect(text.dropped).toBe(0);
  });

  it('domain behavior：裸域名归一为后缀，IP 行丢弃并计数', () => {
    const parsed = parseRules('example.com\nIP-CIDR,1.2.3.0/24\nDOMAIN-SUFFIX,ok.com\n', 'text', 'domain');
    expect(parsed.entries.map((e) => e.value)).toEqual(['example.com', 'ok.com']);
    expect(parsed.dropped).toBe(1);
  });

  it('ipcidr behavior：按冒号区分 IP-CIDR / IP-CIDR6', () => {
    const parsed = parseRules('1.2.3.0/24\n2001:db8::/32\nnot-a-cidr\n', 'text', 'ipcidr');
    expect(parsed.entries.map((e) => `${e.type},${e.value}`)).toEqual(['IP-CIDR,1.2.3.0/24', 'IP-CIDR6,2001:db8::/32']);
    expect(parsed.dropped).toBe(1);
  });

  it('classical → list：PROCESS-NAME 丢弃计数，其余带类型输出', () => {
    const parsed = parseRules('payload:\n  - DOMAIN-SUFFIX,a.com\n  - PROCESS-NAME,chrome.exe\n', 'clash-yaml', 'classical');
    expect(parsed.entries).toHaveLength(2);
    const emitted = emitRules(parsed.entries, 'list', 'classical');
    expect(emitted.body).toBe('DOMAIN-SUFFIX,a.com\n');
    expect(emitted.kept).toBe(1);
    expect(emitted.dropped).toBe(1);
  });

  it('domain behavior → yaml 用 +. 形态；list 用带类型行', () => {
    const parsed = parseRules('+.a.com\nb.com\n', 'text', 'domain');
    expect(emitRules(parsed.entries, 'yaml', 'domain').body).toContain('- +.a.com');
    expect(emitRules(parsed.entries, 'list', 'domain').body).toBe('DOMAIN-SUFFIX,a.com\nDOMAIN-SUFFIX,b.com\n');
  });

  it('classical → yaml 保留类型行；空集可检测', () => {
    const parsed = parseRules('payload:\n  - IP-CIDR,1.2.3.0/24,no-resolve\n', 'clash-yaml', 'classical');
    expect(emitRules(parsed.entries, 'yaml', 'classical').body).toContain('- IP-CIDR,1.2.3.0/24,no-resolve');
    expect(parseRules('# only comment\n', 'text', 'classical').entries).toHaveLength(0);
  });
});

describe('格式推断', () => {
  it('payload 形态的 .txt 按 clash-yaml 处理（Loyalsoldier）', async () => {
    const { detectFormat } = await import('../../src/core/meta/format.ts');
    expect(detectFormat('https://example.com/direct.txt', "payload:\n  - 'a.com'\n")).toBe('clash-yaml');
    expect(detectFormat('https://example.com/geo.mrs', '')).toBe('mrs');
    expect(detectFormat('https://example.com/x.xyz', 'a.com\n')).toBe('unknown');
  });
});

describe('domain 目标无法表达的条目', () => {
  it('classical → domain yaml：DOMAIN-KEYWORD / 精确 DOMAIN 丢弃并计数', async () => {
    const { parseRules, emitRules } = await import('../../src/core/render/rule-convert.ts');
    const parsed = parseRules('payload:\n  - DOMAIN-KEYWORD,openai\n  - DOMAIN,exact.com\n  - DOMAIN-SUFFIX,ok.com\n', 'clash-yaml', 'domain');
    const emitted = emitRules(parsed.entries, 'yaml', 'domain');
    expect(emitted.body).toContain('- +.ok.com');
    expect(emitted.body).not.toContain('openai');
    expect(emitted.dropped).toBe(2);
  });

  it('同样的条目发 Loon list 时保留关键词类型', async () => {
    const { parseRules, emitRules } = await import('../../src/core/render/rule-convert.ts');
    const parsed = parseRules('payload:\n  - DOMAIN-KEYWORD,openai\n', 'clash-yaml', 'domain');
    expect(emitRules(parsed.entries, 'list', 'domain').body).toBe('DOMAIN-KEYWORD,openai\n');
  });
});

describe('no-resolve 变体', () => {
  it('只给 IP 类行幂等追加 no-resolve', async () => {
    const { applyNoResolve } = await import('../../src/core/render/rule-convert.ts');
    const input = [
      'IP-CIDR,1.2.3.0/24',
      'IP-CIDR6,2001:db8::/32',
      'IP-ASN,13335',
      'GEOIP,CN',
      'DOMAIN-SUFFIX,a.com',
      'DOMAIN-KEYWORD,openai',
      'IP-CIDR,9.9.9.0/24,no-resolve',
    ].join('\n');
    const out = applyNoResolve(input).split('\n');
    expect(out[0]).toBe('IP-CIDR,1.2.3.0/24,no-resolve');
    expect(out[1]).toBe('IP-CIDR6,2001:db8::/32,no-resolve');
    expect(out[2]).toBe('IP-ASN,13335,no-resolve');
    expect(out[3]).toBe('GEOIP,CN,no-resolve');
    expect(out[4]).toBe('DOMAIN-SUFFIX,a.com');
    expect(out[5]).toBe('DOMAIN-KEYWORD,openai');
    // 已带的不能重复追加
    expect(out[6]).toBe('IP-CIDR,9.9.9.0/24,no-resolve');
    // QX 的 ip6-cidr 写法同样要挂 no-resolve
    expect(applyNoResolve('ip6-cidr,2001:db8::/32,proxy').split('\n')[0])
      .toBe('ip6-cidr,2001:db8::/32,proxy,no-resolve');
  });
});

describe('域名后缀标记与行为不匹配', () => {
  it('+.gov 这类单级后缀也能解析（domain / classical）', () => {
    const text = 'payload:\n  - "+.gov"\n  - "+.mil"\n';
    for (const behavior of ['domain', 'classical'] as const) {
      const parsed = parseRules(text, 'clash-yaml', behavior);
      expect(parsed.entries.map((e) => `${e.type},${e.value}`)).toEqual(['DOMAIN-SUFFIX,gov', 'DOMAIN-SUFFIX,mil']);
      expect(parsed.dropped).toBe(0);
      const emitted = emitRules(parsed.entries, 'yaml', behavior);
      expect(emitted.kept).toBe(2);
    }
  });

  it('PROCESS-NAME 只在 classical 下保留，domain 全部丢弃', () => {
    const text = 'payload:\n  - PROCESS-NAME,frpc\n  - PROCESS-NAME,frps\n';
    expect(parseRules(text, 'clash-yaml', 'domain').entries).toHaveLength(0);
    expect(parseRules(text, 'clash-yaml', 'domain').dropped).toBe(2);
    expect(parseRules(text, 'clash-yaml', 'classical').entries).toHaveLength(2);
  });
});

describe('QuantumultX 变体', () => {
  it('类型换 QX 词表并转小写，第三字段固定 proxy', () => {
    const parsed = parseRules('payload:\n  - DOMAIN-SUFFIX,a.com\n  - IP-CIDR6,2001:db8::/32\n  - DOMAIN-KEYWORD,openai\n', 'clash-yaml', 'classical');
    expect(emitRules(parsed.entries, 'qx', 'classical').body)
      .toBe('host-suffix,a.com,proxy\nip6-cidr,2001:db8::/32,proxy\nhost-keyword,openai,proxy\n');
  });

  it('GEOIP 的国家码在 .qx 里写小写，与本地规则同口径', () => {
    // parse 阶段不产出 GEOIP（behavior 表里没有），这里直接测发射层
    const entries = [{ type: 'GEOIP', value: 'CN', params: [] }];
    expect(emitRules(entries, 'qx', 'classical').body).toBe('geoip,cn,proxy\n');
    // 其它端与其它类型保持原样
    expect(emitRules(entries, 'list', 'classical').body).toBe('GEOIP,CN\n');
    expect(emitRules([{ type: 'DOMAIN', value: 'B.com', params: [] }], 'qx', 'classical').body).toBe('host,B.com,proxy\n');
  });

  it('PROCESS-NAME / URL-REGEX 丢弃且 droppedTypes 可见', () => {
    const parsed = parseRules('payload:\n  - PROCESS-NAME,curl\n  - URL-REGEX,^http://a\n  - DOMAIN,b.com\n', 'clash-yaml', 'classical');
    const emitted = emitRules(parsed.entries, 'qx', 'classical');
    expect(emitted.body).toBe('host,b.com,proxy\n');
    expect(emitted.dropped).toBe(2);
    expect(emitted.droppedTypes.sort()).toEqual(['PROCESS-NAME', 'URL-REGEX']);
  });

  it('QX 原生源（HOST-SUFFIX / IP6-CIDR / 行内策略）归一后 → .qx 与 → .list 都正确', () => {
    const text = 'HOST-SUFFIX,bm7.example,Lan\nIP6-CIDR,2001:db8::/32,Direct\nHOST-WILDCARD,*.x.com,proxy\nIP-CIDR,9.9.9.0/24,direct,no-resolve\n';
    const parsed = parseRules(text, 'text', 'classical');
    expect(parsed.entries.map((e) => `${e.type},${e.value}`)).toEqual([
      'DOMAIN-SUFFIX,bm7.example',
      'IP-CIDR6,2001:db8::/32',
      'IP-CIDR,9.9.9.0/24',
    ]);
    // HOST-WILDCARD 无内部等价类型，丢弃计数
    expect(parsed.dropped).toBe(1);
    expect(emitRules(parsed.entries, 'qx', 'classical').body)
      .toBe('host-suffix,bm7.example,proxy\nip6-cidr,2001:db8::/32,proxy\nip-cidr,9.9.9.0/24,proxy,no-resolve\n');
    expect(emitRules(parsed.entries, 'list', 'classical').body)
      .toBe('DOMAIN-SUFFIX,bm7.example\nIP-CIDR6,2001:db8::/32\nIP-CIDR,9.9.9.0/24,no-resolve\n');
  });

  it('nr 变体在 .qx 行尾追加 no-resolve（第三字段之后）', async () => {
    const { applyNoResolve } = await import('../../src/core/render/rule-convert.ts');
    const parsed = parseRules('payload:\n  - IP-CIDR,1.2.3.0/24\n  - DOMAIN,b.com\n', 'clash-yaml', 'classical');
    const body = emitRules(parsed.entries, 'qx', 'classical').body;
    expect(applyNoResolve(body).trimEnd().split('\n')).toEqual([
      'ip-cidr,1.2.3.0/24,proxy,no-resolve',
      'host,b.com,proxy',
    ]);
  });
});
