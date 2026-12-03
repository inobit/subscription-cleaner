import { describe, expect, it } from 'vitest';
import type { ProxyNode } from '../../src/core/types.ts';
import type { GroupMeta, Meta, ProfileMeta } from '../../src/core/meta/types.ts';
import { emitQxProxy, renderQuantumultX, validateQuantumultXConfig } from '../../src/core/render/qx.ts';
import { mockNodes } from '../fixtures/mock-nodes.ts';

const UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PUBLIC_KEY = 'UO-bGL_Q6O6w7T_OSF8X9GupG30Rkb6g_RcjpgrO5fc';

const base = `[general]
server_check_url = http://www.gstatic.com/generate_204
server_check_timeout = 3000

[dns]
no-ipv6
server = 223.5.5.5

[rewrite_remote]
https://example.com/rewrite.conf, tag=rw, enabled=true

[rewrite_local]
^http://example\\.com/resource url reject

[task_local]
;0 0 * * * https://example.com/task.js, tag=task

[http_backend]
;backend = type=http-request, pattern=^http://127\\.0\\.0\\.1:9999/, script-path=https://example.com/b.js

[mitm]
passphrase = MOCK_PASSPHRASE
`;

const ss: ProxyNode = {
  name: 'ss-obfs',
  type: 'ss',
  server: 'ss.example.com',
  port: 8080,
  cipher: 'chacha20-ietf-poly1305',
  password: 'pwd',
  udp: true,
  plugin: 'obfs',
  'plugin-opts': { mode: 'http', host: 'bing.com', path: '/resource/file' },
};

const vlessReality: ProxyNode = {
  name: 'vless-reality',
  type: 'vless',
  server: 'reality.example.com',
  port: 443,
  uuid: UUID,
  network: 'tcp',
  tls: true,
  servername: 'www.microsoft.com',
  flow: 'xtls-rprx-vision',
  udp: true,
  'reality-opts': { 'public-key': PUBLIC_KEY, 'short-id': '10bd7bdc691e638a' },
};

const vmessWs: ProxyNode = {
  name: 'vmess-ws',
  type: 'vmess',
  server: 'vm.example.com',
  port: 443,
  uuid: UUID,
  cipher: 'auto',
  network: 'ws',
  tls: true,
  servername: 'cdn.example.com',
  udp: true,
  'ws-opts': { path: '/ws', headers: { Host: 'cdn.example.com' } },
};

const trojanWs: ProxyNode = {
  name: 'trojan-ws',
  type: 'trojan',
  server: 'tj.example.com',
  port: 443,
  password: 'pwd',
  network: 'ws',
  tls: true,
  servername: 'tj.example.com',
  udp: true,
  'ws-opts': { path: '/path', headers: { Host: 'tj.example.com' } },
};

const hy2 = mockNodes[0];

const meta: Meta = {
  groups: [
    { name: 'PROXY', type: 'select', members: [{ builtin: 'DIRECT' }] },
    { name: '自动', type: 'url-test', interval: 600, tolerance: 80, members: [{ filter: { include: 'ss-obfs' } }] },
    { name: '故障', type: 'fallback', members: [{ node: 'ss-obfs' }, { builtin: 'REJECT' }] },
  ],
  rulesets: [
    { slug: 'openai', name: 'OpenAI', behavior: 'classical', sources: [{ url: 'https://example.com/openai.list', format: 'loon-list' }] },
  ],
  rules: [{ slug: 'cn', name: 'CN', type: 'geoip', value: 'CN', defaultPolicy: 'DIRECT' }],
  profiles: [],
};

function profile(overrides: Partial<ProfileMeta> = {}): ProfileMeta {
  return {
    name: 'qx-test',
    target: 'qx',
    base,
    groups: [],
    rules: [{ final: 'PROXY' }],
    ...overrides,
  };
}

function render(nodes: ProxyNode[], p: ProfileMeta, m: Meta = meta) {
  return renderQuantumultX({ nodes, meta: m, profile: p, rulesBaseUrl: 'https://w.dev', token: 't' });
}

describe('QX 节点行字段映射', () => {
  it('ss + obfs(http) plugin 翻译成 obfs / obfs-host / obfs-uri', () => {
    expect(emitQxProxy(ss).line).toBe(
      'shadowsocks=ss.example.com:8080, method=chacha20-ietf-poly1305, password=pwd, obfs=http, obfs-host=bing.com, obfs-uri=/resource/file, udp-relay=true, tag=ss-obfs',
    );
  });

  it('vless + reality + flow：method=none、obfs=over-tls、reality 两参数与 vless-flow', () => {
    const line = emitQxProxy(vlessReality).line;
    expect(line).toBe(
      `vless=reality.example.com:443, method=none, password=${UUID}, obfs=over-tls, obfs-host=www.microsoft.com, reality-base64-pubkey=${PUBLIC_KEY}, reality-hex-shortid=10bd7bdc691e638a, vless-flow=xtls-rprx-vision, udp-relay=true, tag=vless-reality`,
    );
  });

  it('vmess + ws + tls：cipher auto → method=none，obfs=wss', () => {
    expect(emitQxProxy(vmessWs).line).toBe(
      `vmess=vm.example.com:443, method=none, password=${UUID}, obfs=wss, obfs-host=cdn.example.com, obfs-uri=/ws, udp-relay=true, tag=vmess-ws`,
    );
  });

  it('trojan + ws + tls：只写 obfs=wss，不再写 over-tls / tls-host', () => {
    const line = emitQxProxy(trojanWs).line;
    expect(line).toBe(
      'trojan=tj.example.com:443, password=pwd, obfs=wss, obfs-host=tj.example.com, obfs-uri=/path, udp-relay=true, tag=trojan-ws',
    );
    expect(line).not.toContain('over-tls');
    expect(line).not.toContain('tls-host');
  });

  it('skip-cert-verify 反向映射成 tls-verification=false', () => {
    const line = emitQxProxy({ ...ss, plugin: undefined, 'plugin-opts': undefined, 'skip-cert-verify': true }).line;
    expect(line).toContain('tls-verification=false');
  });

  it('hy2 节点落成注释行，且标记为未发射', () => {
    const result = emitQxProxy(hy2);
    expect(result.emitted).toBe(false);
    expect(result.line.startsWith(';hysteria2=hy2.example.com:443, ')).toBe(true);
    expect(result.line).toContain('tag=mine-hy2');
    expect(result.line).toContain('QX 不支持 hysteria2，已原样保留');
  });

  it('vmess + http 混淆 + tls 落注释行：QX 没有「TLS + obfs=http」组合', () => {
    const node: ProxyNode = {
      name: 'vmess-http-tls',
      type: 'vmess',
      server: 'h.example.com',
      port: 80,
      uuid: UUID,
      network: 'http',
      tls: true,
      'http-opts': { path: ['/'], headers: { Host: 'h.example.com' } },
    };
    const result = emitQxProxy(node);
    expect(result.emitted).toBe(false);
    const { report } = render([node], profile());
    expect(report.warnings.some((w) => w.includes('vmess-http-tls'))).toBe(true);
  });

  it('ss 缺 password 直接抛错，不下发空 password', () => {
    expect(() => emitQxProxy({ ...ss, password: undefined })).toThrow(/SS 节点 ss-obfs 缺少 password/);
  });

  it('节点名含逗号 / 缺 server 或 port 时抛错，不静默丢节点', () => {
    expect(() => emitQxProxy({ ...ss, name: 'a,b' })).toThrow(/逗号/);
    expect(() => emitQxProxy({ ...ss, port: Number.NaN })).toThrow(/缺少 server\/port/);
  });
});

describe('QX 整份配置', () => {
  it('hy2 节点只产生注释行与一条 warning，不阻断渲染', () => {
    const { text, report } = render([hy2], profile());
    expect(report.problems).toEqual([]);
    expect(report.warnings.filter((w) => w.includes('不受支持'))).toHaveLength(1);
    expect(text).toContain(';hysteria2=hy2.example.com:443');
    expect(validateQuantumultXConfig(text)).toEqual([]);
  });

  it('组里引用 hy2 节点时剔除成员并提示，组不空则无 problem', () => {
    const m: Meta = {
      ...meta,
      groups: [{ name: 'MIX', type: 'select', members: [{ node: 'mine-hy2' }, { node: 'ss-obfs' }] }],
    };
    const { text, report } = render([hy2, ss], profile({ groups: [{ group: 'MIX' }] }), m);
    expect(report.problems).toEqual([]);
    expect(report.warnings.some((w) => w.includes('组 MIX 的成员 mine-hy2') && w.includes('已剔除'))).toBe(true);
    expect(text).toContain('static=MIX, ss-obfs');
    expect(text).not.toContain('MIX, mine-hy2');
  });

  it('组内成员全被剔除时报 problem', () => {
    const m: Meta = {
      ...meta,
      groups: [{ name: 'ONLYHY2', type: 'select', members: [{ node: 'mine-hy2' }] }],
    };
    const { report } = render([hy2], profile({ groups: [{ group: 'ONLYHY2' }] }), m);
    expect(report.problems.some((p) => p.includes('ONLYHY2') && p.includes('为空'))).toBe(true);
  });

  it('[policy] 三种组类型映射，且组上没有 url 参数', () => {
    const { text, report } = render([ss], profile({ groups: [{ group: 'PROXY' }, { group: '自动' }, { group: '故障' }] }));
    expect(report.problems).toEqual([]);
    expect(text).toContain('static=PROXY, direct');
    expect(text).toContain('url-latency-benchmark=自动, ss-obfs, check-interval=600, tolerance=80');
    expect(text).toContain('available=故障, ss-obfs, reject');
    expect(text).not.toMatch(/^.*, url=/m);
  });

  it('规则集引用落成 [filter_remote] 绑定行', () => {
    const { text, report } = render([], profile({
      rules: [{ ruleset: 'openai', policy: 'PROXY', name: 'openai' }, { final: 'PROXY' }],
    }));
    expect(report.problems).toEqual([]);
    expect(text).toContain('https://w.dev/rules/openai.qx?token=t, tag=openai, force-policy=PROXY, update-interval=86400, opt-parser=false, enabled=true');
  });

  it('单条规则与 final 落成 [filter_local]，内置策略映射小写，IP 类带 no-resolve', () => {
    const { text, report } = render([], profile({
      rules: [
        { rule: 'cn', policy: 'DIRECT' },
        { type: 'ip-cidr', value: '1.2.3.0/24', policy: 'DIRECT', noResolve: true },
        { inline: 'DOMAIN-SUFFIX,example.com,PROXY' },
        { final: 'DIRECT' },
      ],
    }));
    expect(report.problems).toEqual([]);
    expect(text).toContain('geoip, cn, direct');
    expect(text).toContain('ip-cidr, 1.2.3.0/24, direct, no-resolve');
    expect(text).toContain('host-suffix, example.com, PROXY');
    // final 恒在 [filter_local] 末尾（base 的其余段本来就跟在后面）
    const filterLocal = text.slice(text.indexOf('\n[filter_local]\n')).split('\n\n')[0].split('\n');
    expect(filterLocal[filterLocal.length - 1]).toBe('final, direct');
  });

  it('inline 里的 QX 表达不了的类型报 problem，不静默透传', () => {
    const { report } = render([], profile({
      rules: [{ inline: 'PROCESS-NAME,curl,DIRECT' }, { final: 'PROXY' }],
    }));
    expect(report.problems.some((p) => p.includes('内联规则无法转换为 QuantumultX 语法'))).toBe(true);
  });

  it('base 定义自有段落时报 problem', () => {
    const { report } = render([], profile({ base: `${base}\n[policy]\nstatic=A, direct\n` }));
    expect(report.problems).toContain('base 不得定义组装器拥有的段落: [policy]');
  });

  it('base 各段逐字保留，[server_remote] 输出空段与说明注释', () => {
    const { text } = render([], profile());
    expect(text).toContain('server_check_url = http://www.gstatic.com/generate_204');
    expect(text).toContain('[rewrite_local]');
    expect(text).toContain('^http://example\\.com/resource url reject');
    expect(text).toContain('[mitm]\npassphrase = MOCK_PASSPHRASE');
    expect(text).toContain('[server_remote]\n; 节点内嵌在 [server_local]，本段有意留空');
    // 固定段序：只认行首的段名，避免命中注释里的同名串
    expect(text.match(/^\[.*\]$/gm)?.slice(0, 8)).toEqual([
      '[general]', '[dns]', '[policy]', '[server_remote]', '[filter_remote]',
      '[rewrite_remote]', '[server_local]', '[filter_local]',
    ]);
  });

  it('本地规则与规则集引用交错时提示 QX 本地优先', () => {
    const { report } = render([], profile({
      rules: [
        { ruleset: 'openai', policy: 'PROXY', name: 'openai' },
        { type: 'domain-suffix', value: 'late.example', policy: 'PROXY' },
        { final: 'PROXY' },
      ],
    }));
    expect(report.warnings.some((w) => w.includes('本地规则') && w.includes('优先'))).toBe(true);
  });

  it('组名含逗号、节点缺少 server/port 都报 problem', () => {
    const m: Meta = { ...meta, groups: [{ name: 'A,B', type: 'select', members: [{ node: 'ss-obfs' }] }] };
    const bad = render([ss, { name: 'no-port', type: 'ss', server: 'x.example.com', cipher: 'aes-128-gcm', password: 'p' } as unknown as ProxyNode],
      profile({ groups: [{ group: 'A,B' }] }), m);
    expect(bad.report.problems.some((p) => p.includes('策略组名不能为空或含逗号/换行'))).toBe(true);
    expect(bad.report.problems.some((p) => p.includes('缺少 server/port'))).toBe(true);
  });

  it('mrs-only 规则集在 QX 下报 problem，不生成 .qx 行', () => {
    const m: Meta = {
      ...meta,
      rulesets: [{ slug: 'mrs', name: 'MRS', behavior: 'classical', sources: [{ url: 'https://example.com/a.mrs', target: 'mihomo' }] }],
    };
    const { text, report } = render([], profile({
      rules: [{ ruleset: 'mrs', policy: 'PROXY', name: 'mrs' }, { final: 'PROXY' }],
    }), m);
    expect(report.problems.some((p) => p.includes('mrs-only') && p.includes('QuantumultX'))).toBe(true);
    expect(text).not.toContain('/rules/mrs.qx');
  });
});

describe('QX base 与配置级策略组', () => {
  it('localGroups 的 filter 成员含 hy2：组员剔除 + 组级/节点级提示，成品仍可校验', () => {
    const localGroups: GroupMeta[] = [
      { name: 'MIX', type: 'select', members: [{ filter: { include: 'hy' } }, { node: 'ss-obfs' }] },
      { name: 'OUTER', type: 'select', members: [{ group: 'MIX' }] },
    ];
    const { text, report } = render([hy2, ss], profile({ localGroups }));
    expect(report.problems).toEqual([]);
    expect(report.warnings.some((w) => w.includes('节点 mine-hy2') && w.includes('不受支持'))).toBe(true);
    expect(report.warnings.some((w) => w.includes('组 MIX 的成员 mine-hy2') && w.includes('已剔除'))).toBe(true);
    expect(text).toContain('static=MIX, ss-obfs');
    expect(text).toContain('static=OUTER, MIX');
    expect(validateQuantumultXConfig(text)).toEqual([]);
  });

  it('base 段名大小写归一：大写的 [General] 输出为 [general] 并通过校验', () => {
    const { text } = render([ss], profile({ base: '[General]\nserver_check_url = http://x/204\n' }));
    expect(text).toContain('[general]\nserver_check_url = http://x/204');
    expect(text).not.toContain('[General]');
    expect(validateQuantumultXConfig(text)).toEqual([]);
  });

  it('base 首个段之前的注释出现在产物最前', () => {
    const { text } = render([ss], profile({ base: '#! QX 头注释\n; 第二行\n\n[general]\nserver_check_url = http://x/204\n' }));
    expect(text.startsWith('#! QX 头注释\n; 第二行\n\n[general]\n')).toBe(true);
  });

  it('only 排除 qx 的规则不能静默消失，要给 warning', () => {
    const { text, report } = render([ss], profile({
      rules: [
        { type: 'geoip', value: 'CN', policy: 'DIRECT', only: ['mihomo', 'loon'] },
        { final: 'PROXY' },
      ],
    }));
    expect(text).not.toContain('geoip,');
    expect(report.problems).toEqual([]);
    expect(report.warnings.join(' ')).toContain('只对 mihomo、loon 生效');
  });

  it('base 含 [server_remote] 时该段内容不输出，只留空段与提示', () => {
    const baseRemote = `${base}\n[server_remote]\nhttps://example.com/remote.list, tag=r, force-policy=proxy, enabled=true\n`;
    const { text, report } = render([ss], profile({ base: baseRemote }));
    expect(report.warnings).toContain('base 的 [server_remote] 不会被输出：节点内嵌在 [server_local]');
    expect(text).toContain('[server_remote]\n; 节点内嵌在 [server_local]，本段有意留空');
    expect(text).not.toContain('https://example.com/remote.list');
  });
});

describe('validateQuantumultXConfig', () => {
  const valid = () => render([ss], profile({
    groups: [{ group: 'PROXY' }, { group: '自动' }],
    rules: [
      { ruleset: 'openai', policy: 'PROXY', name: 'openai' },
      { type: 'ip-cidr', value: '1.2.3.0/24', policy: 'PROXY', noResolve: true },
      { final: 'PROXY' },
    ],
  })).text;

  it('合法成品无错误', () => {
    expect(validateQuantumultXConfig(valid())).toEqual([]);
  });

  it('组类型非法 / tag 重复 / 缺 final 各报一条', () => {
    const badType = valid().replace('static=PROXY', 'select=PROXY');
    expect(validateQuantumultXConfig(badType).filter((e) => e.includes('[policy] 类型非法'))).toHaveLength(1);

    const dupTag = valid().replace(/^(shadowsocks=.*)$/m, '$1\n$1');
    expect(validateQuantumultXConfig(dupTag).filter((e) => e.includes('tag 重复'))).toHaveLength(1);

    const noFinal = valid().replace(/^final, .*$/m, '');
    expect(validateQuantumultXConfig(noFinal).filter((e) => e.includes('final 兜底规则必须恰好一条'))).toHaveLength(1);
  });

  it('[filter_remote] 的 force-policy 必须可解析，节点 tag 放行', () => {
    expect(validateQuantumultXConfig(valid().replace('force-policy=PROXY', 'force-policy=ss-obfs'))).toEqual([]);
    expect(validateQuantumultXConfig(valid().replace('force-policy=PROXY', 'force-policy=NOPE')))
      .toContain('[filter_remote] force-policy 无法解析: NOPE');
  });

  it('大写段名报错', () => {
    const errors = validateQuantumultXConfig(valid().replace('[dns]', '[DNS]'));
    expect(errors).toContain('段名必须全小写: [DNS]');
  });
});
