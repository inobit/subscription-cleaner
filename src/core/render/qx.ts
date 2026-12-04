import type { ProxyNode } from '../types.ts';
import type { ExtraValue, RenderOptions, RenderReport, SelectedGroup } from '../meta/types.ts';
import { expandGroups, type ExpandedGroup } from './groups.ts';
import { ruleUrl } from './mihomo.ts';
import { collectRuleDependencies, resolveRule } from './rules.ts';
import { appendNodeExtra, configNodeExtra } from './extra.ts';
import { chainFront } from './chain.ts';
import { parseSections, type Sections } from './sections.ts';

/** 组装器拥有的段；base 出现即 problem */
const OWNED_SECTIONS = ['policy', 'filter_remote', 'server_local', 'filter_local'];
/** 固定段序（docs/qx.md §13） */
const SECTION_ORDER = [
  'general', 'dns', 'policy', 'server_remote', 'filter_remote', 'rewrite_remote',
  'server_local', 'filter_local', 'rewrite_local', 'task_local', 'http_backend', 'mitm',
];

/** 组类型：QX 词表与 mihomo / Loon 不同（docs/qx.md §2.1） */
const GROUP_TYPES: Record<string, string> = {
  select: 'static',
  'url-test': 'url-latency-benchmark',
  fallback: 'available',
};

/** [server_local] 支持的协议键 */
const QX_SERVER_KEYS = new Set(['shadowsocks', 'vmess', 'vless', 'trojan', 'http', 'socks5', 'hysteria2']);
const QX_POLICY_TYPES = new Set(['static', 'url-latency-benchmark', 'available', 'round-robin', 'dest-hash', 'ssid']);
const QX_FILTER_TYPES = new Set(['host', 'host-suffix', 'host-keyword', 'host-wildcard', 'user-agent', 'ip-cidr', 'ip6-cidr', 'ip-asn', 'geoip', 'final']);
/** QX 的三个内置策略全小写；proxy 是 QX 伪策略（首页手动选中的节点） */
const QX_BUILTIN_POLICIES = new Set(['direct', 'reject', 'proxy']);

export interface QxProxyLine {
  line: string;
  /** false 表示该节点不会真正出现在 QX 里（注释行），组引用必须剔除 */
  emitted: boolean;
}

/** 节点上可写成 k=v 的扁平标量字段，注释行用它保留信息 */
function flatParams(node: ProxyNode): string[] {
  const params: string[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'name' || key === 'type' || key === 'server' || key === 'port') continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    params.push(`${key}=${String(value).replace(/[\r\n]+/g, ' ')}`);
  }
  return params;
}

/**
 * QX 不支持的节点：整行注释掉原样保留（docs/qx.md 部署决策 D1）。
 * 配置仍可被 QX 加载，将来 QX 支持该协议时取消注释即可；措辞与开关只此一处。
 */
function emitQxPassthrough(node: ProxyNode, reason: string): QxProxyLine {
  const name = String(node.name ?? '');
  const head = `${String(node.type)}=${String(node.server ?? '')}:${String(node.port ?? '')}`;
  const params = [...flatParams(node), `tag=${name}`];
  return { line: `;${head}, ${params.join(', ')}   ; ${reason}`, emitted: false };
}

/**
 * QX 的端口跳跃写法：`port-hopping=443,5000-6000`（逗号/分号分隔，非端口项丢弃）
 */
function hoppedPorts(value: unknown): string {
  return String(value ?? '')
    .trim()
    .split(/[,;/]/)
    .map((item) => item.trim())
    .filter((item) => /^\d+(?:-\d+)?$/.test(item))
    .join(',');
}

/** QX 的带宽参数只收纯数字 Mbps；带单位的值跳过，避免写出它解析不了的内容 */
function bandwidthMbps(value: unknown): string {
  const raw = String(value ?? '').trim();
  return /^\d+(?:\.\d+)?$/.test(raw) ? raw : '';
}

/** ss 的 plugin 映射到 QX 的 obfs 家族；QX 表达不了的 plugin 返回 null */
function ssObfsParams(node: ProxyNode): string[] | null {
  const plugin = String(node.plugin ?? '');
  if (!plugin) return [];
  const opts = (node['plugin-opts'] ?? {}) as { mode?: string; host?: string; path?: string; tls?: boolean };
  const mode = String(opts.mode ?? '').toLowerCase();
  if (plugin === 'obfs' || plugin === 'obfs-local') {
    if (mode !== 'http' && mode !== 'tls') return null;
    const params = [`obfs=${mode}`];
    if (opts.host) params.push(`obfs-host=${opts.host}`);
    // 只有 obfs=http / ws / wss 能带 obfs-uri
    if (mode === 'http' && opts.path) params.push(`obfs-uri=${opts.path}`);
    return params;
  }
  if (plugin === 'v2ray-plugin') {
    if (mode !== 'websocket') return null;
    const params = [`obfs=${opts.tls ? 'wss' : 'ws'}`];
    params.push(`obfs-host=${opts.host ?? String(node.server ?? '')}`);
    params.push(`obfs-uri=${opts.path ?? '/'}`);
    return params;
  }
  return null;
}

/** vmess 加密方式：QX 的 none 对应 Clash 的 auto */
function vmessMethod(cipher: string): string {
  const value = cipher.trim().toLowerCase();
  if (!value || value === 'auto') return 'none';
  if (value === 'chacha20-ietf-poly1305') return 'chacha20-poly1305';
  return value;
}

/** vmess / vless 的传输层 → obfs 参数；QX 表达不了的传输返回 null */
function transportParams(node: ProxyNode): string[] | null {
  const network = String(node.network ?? 'tcp').toLowerCase();
  const tls = node.tls === true;
  const sni = String(node.servername ?? node.sni ?? node.server ?? '');
  if (network === 'tcp') {
    if (!tls) return [];
    return ['obfs=over-tls', `obfs-host=${sni}`];
  }
  if (network === 'ws') {
    const ws = node['ws-opts'] as { path?: string; headers?: { Host?: string } } | undefined;
    const host = String(ws?.headers?.Host ?? node.servername ?? node.server ?? '');
    return [`obfs=${tls ? 'wss' : 'ws'}`, `obfs-host=${host}`, `obfs-uri=${ws?.path ?? '/'}`];
  }
  if (network === 'http') {
    // QX 的 obfs=http 是 V2Ray 的 http 混淆，没有「TLS + obfs=http」这种组合：
    // 静默丢掉 tls 会产出一行能加载但连不上的正常配置，故整节点落注释透传
    if (tls) return null;
    const http = node['http-opts'] as { path?: string[]; headers?: { Host?: string | string[] } } | undefined;
    const rawHost = http?.headers?.Host;
    const host = String(Array.isArray(rawHost) ? rawHost[0] : rawHost ?? node.servername ?? node.server ?? '');
    return ['obfs=http', `obfs-host=${host}`, `obfs-uri=${http?.path?.[0] ?? '/'}`];
  }
  return null;
}

/**
 * 只支持 docs/qx.md §4 列出的形态；QX 表达不了的协议/传输/插件落成注释行并返回 null 之外的标记，
 * 语义上与 Loon 一致：绝不静默丢节点。
 */
export function emitQxProxy(node: ProxyNode, extra: Record<string, ExtraValue> = {}): QxProxyLine {
  const name = String(node.name ?? '');
  if (!name || name.includes(',') || /[\r\n]/.test(name)) throw new Error(`节点名不能为空或含逗号/换行: ${name}`);
  const server = String(node.server ?? '');
  const port = Number(node.port);
  if (!server || !Number.isInteger(port)) throw new Error(`节点 ${name} 缺少 server/port`);
  const type = String(node.type ?? '').toLowerCase();

  const tagged = (parts: string[], nodeExtra: Record<string, ExtraValue> = extra): QxProxyLine => {
    appendNodeExtra(parts, nodeExtra);
    parts.push(`tag=${name}`);
    return { line: parts.join(', '), emitted: true };
  };
  /** 通用参数：QX 的 udp-relay / tls-verification 默认值都与 mihomo 相反，需要显式写 */
  const relayParams = (): string[] => {
    const params: string[] = [];
    if (node.udp === true) params.push('udp-relay=true');
    if (node['skip-cert-verify'] === true) params.push('tls-verification=false');
    return params;
  };
  const head = (protocol: string): string => `${protocol}=${server}:${port}`;
  const passthrough = (reason: string): QxProxyLine => emitQxPassthrough(node, reason);

  if (type === 'ss' || type === 'shadowsocks') {
    const method = String(node.cipher ?? node.method ?? '');
    if (!method) throw new Error(`SS 节点 ${name} 缺少 cipher`);
    const password = String(node.password ?? '');
    if (!password) throw new Error(`SS 节点 ${name} 缺少 password`);
    const obfs = ssObfsParams(node);
    if (!obfs) return passthrough(`QX 不支持该 Shadowsocks plugin（${String(node.plugin)}），已原样保留`);
    return tagged([head('shadowsocks'), `method=${method}`, `password=${password}`, ...obfs, ...relayParams()]);
  }

  if (type === 'vmess') {
    const uuid = String(node.uuid ?? '');
    if (!uuid) throw new Error(`VMess 节点 ${name} 缺少 uuid`);
    const transport = transportParams(node);
    if (!transport) return passthrough(`QX 不支持该传输方式（network=${String(node.network)}），已原样保留`);
    const params = [`method=${vmessMethod(String(node.cipher ?? ''))}`, `password=${uuid}`, ...transport];
    const reality = realityParams(node);
    if (reality) params.push(...reality);
    return tagged([head('vmess'), ...params, ...relayParams()]);
  }

  if (type === 'vless') {
    const uuid = String(node.uuid ?? '');
    if (!uuid) throw new Error(`VLESS 节点 ${name} 缺少 uuid`);
    const transport = transportParams(node);
    if (!transport) return passthrough(`QX 不支持该传输方式（network=${String(node.network)}），已原样保留`);
    const reality = realityParams(node);
    // QX 的 Reality 只能叠加在 obfs=over-tls / obfs=wss 上，独占无法表达
    if (reality && !transport.some((p) => p.startsWith('obfs=over-tls') || p.startsWith('obfs=wss'))) {
      return passthrough('QX 的 Reality 必须与 obfs=over-tls 或 obfs=wss 同时出现，已原样保留');
    }
    const params = ['method=none', `password=${uuid}`, ...transport];
    if (reality) params.push(...reality);
    if (node.flow) params.push(`vless-flow=${String(node.flow)}`);
    return tagged([head('vless'), ...params, ...relayParams()]);
  }

  if (type === 'trojan') {
    const password = String(node.password ?? '');
    if (!password) throw new Error(`Trojan 节点 ${name} 缺少 password`);
    const network = String(node.network ?? 'tcp').toLowerCase();
    const sni = String(node.servername ?? node.sni ?? '');
    const params: string[] = [`password=${password}`];
    if (network === 'ws') {
      const ws = node['ws-opts'] as { path?: string; headers?: { Host?: string } } | undefined;
      // QX 官方约束：obfs=wss 时不得再写 over-tls / tls-host
      params.push('obfs=wss', `obfs-host=${String(ws?.headers?.Host ?? sni ?? server)}`, `obfs-uri=${ws?.path ?? '/'}`);
    } else if (network === 'tcp') {
      params.push('over-tls=true');
      if (sni) params.push(`tls-host=${sni}`);
    } else {
      return passthrough(`QX 不支持 trojan 的该传输方式（network=${network}），已原样保留`);
    }
    return tagged([head('trojan'), ...params, ...relayParams()]);
  }

  if (type === 'hysteria2' || type === 'hy2') {
    const password = String(node.password ?? '');
    if (!password) throw new Error(`Hysteria2 节点 ${name} 缺少 password`);
    // QX 的 Hysteria2 行：TLS 恒开（不写 over-tls），Salamander 混淆只写 salamander-password（不写 obfs=）
    const params: string[] = [`password=${password}`];
    const sni = String(node.servername ?? node.sni ?? '');
    if (sni) params.push(`tls-host=${sni}`);
    // QX 的 hy2 只有内建 h3 ALPN，自定义 ALPN 表达不了：有额外值就整节点落注释，不静默丢
    const alpn = Array.isArray(node.alpn) ? node.alpn.map((item) => String(item)) : [];
    const extraAlpn = alpn.filter((item) => item.toLowerCase() !== 'h3');
    if (extraAlpn.length) {
      return passthrough(`QX 的 Hysteria2 不支持自定义 ALPN（${extraAlpn.join(', ')}），已原样保留`);
    }
    const obfs = String(node.obfs ?? '').toLowerCase();
    if (obfs && obfs !== 'salamander') {
      return passthrough(`QX 的 Hysteria2 只支持 Salamander 混淆（当前 ${String(node.obfs)}），已原样保留`);
    }
    const obfsPassword = String(node['obfs-password'] ?? '');
    if (obfsPassword) params.push(`salamander-password=${obfsPassword}`);
    const ports = hoppedPorts(node.ports);
    if (ports) params.push(`port-hopping=${ports}`);
    const down = bandwidthMbps(node.down);
    if (down) params.push(`download-bandwidth=${down}`);
    // hysteria2 URI 的 pinSHA256 是证书指纹，对应 QX 的 tls-cert-sha256
    const pin = String(node.fingerprint ?? '');
    if (/^[0-9a-f]{64}$/i.test(pin)) params.push(`tls-cert-sha256=${pin}`);
    // fast-open 是 TCP 参数，QX 的 hysteria2 行没有它：不从配置级 extra 追加
    const hy2Extra = Object.fromEntries(Object.entries(extra).filter(([key]) => key !== 'fast-open'));
    return tagged([head('hysteria2'), ...params, ...relayParams()], hy2Extra);
  }

  if (type === 'http' || type === 'socks5') {
    const params: string[] = [];
    if (node.username) params.push(`username=${String(node.username)}`);
    if (node.password) params.push(`password=${String(node.password)}`);
    if (node.tls === true) {
      params.push('over-tls=true');
      const sni = String(node.servername ?? node.sni ?? '');
      if (sni) params.push(`tls-host=${sni}`);
    }
    return tagged([head(type), ...params]);
  }

  return passthrough(`QX 不支持 ${String(node.type)}，已原样保留`);
}

/** Reality 参数；QX 用 base64 公钥 + hex shortid 两个字段 */
function realityParams(node: ProxyNode): string[] | null {
  const reality = node['reality-opts'] as { 'public-key'?: string; 'short-id'?: string } | undefined;
  if (!reality) return null;
  const params: string[] = [];
  if (reality['public-key']) params.push(`reality-base64-pubkey=${reality['public-key']}`);
  if (reality['short-id']) params.push(`reality-hex-shortid=${reality['short-id']}`);
  return params.length ? params : null;
}

function findSection(sections: Sections, name: string): string | undefined {
  return sections.order.find((key) => key.toLowerCase() === name);
}

function sectionBody(sections: Sections, name: string): string[] {
  const key = findSection(sections, name);
  return key ? sections.body.get(key) ?? [] : [];
}

/** base 首个段之前的行（`#!` 头注释等）原样放最前；没有内容就不占行 */
function preambleLines(sections: Sections): string[] {
  const preamble = [...sections.preamble];
  while (preamble.length && !preamble[preamble.length - 1].trim()) preamble.pop();
  return preamble.length ? [...preamble, ''] : [];
}

/** [policy] 的参数：组上没有测速 URL（全局用 [general].server_check_url），icon 改名 img-url */
function policyParams(group: ExpandedGroup): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(group.params)) {
    if (key === 'url') continue;
    parts.push(`${key === 'interval' ? 'check-interval' : key}=${String(value)}`);
  }
  if (group.icon) parts.push(`img-url=${group.icon}`);
  return parts.length ? `, ${parts.join(', ')}` : '';
}

export interface QuantumultXOutput {
  text: string;
  report: RenderReport;
}

/** 渲染 QX 整份配置：base 各段原样保留，D3 拥有的四段由组装器生成 */
export function renderQuantumultX(options: RenderOptions): QuantumultXOutput {
  const { nodes, meta, profile, rulesBaseUrl, token } = options;
  const report: RenderReport = { problems: [], warnings: [], groupCounts: {} };
  const sections = parseSections(profile.base);

  for (const name of sections.order) {
    if (OWNED_SECTIONS.includes(name.toLowerCase())) {
      report.problems.push(`base 不得定义组装器拥有的段落: [${name.toLowerCase()}]`);
    }
  }
  if (findSection(sections, 'server_remote')) {
    report.warnings.push('base 的 [server_remote] 不会被输出：节点内嵌在 [server_local]');
  }

  // 1. 先发节点：组引用需要知道哪些节点真正进了 QX
  const nodeExtra = configNodeExtra(profile, 'qx');
  const serverLines: string[] = [];
  const emitted = new Set<string>();
  const nodeNames = new Set(nodes.map((n) => String(n.name ?? '')));
  for (const node of nodes) {
    const name = String(node.name ?? '');
    if (chainFront(node)) {
      report.warnings.push(`节点 ${name} 的前置代理在 QuantumultX 无对应参数，已忽略`);
    }
    try {
      const result = emitQxProxy(node, nodeExtra);
      serverLines.push(result.line);
      if (result.emitted) emitted.add(name);
      else report.warnings.push(`节点 ${name}（${String(node.type)}）在 QuantumultX 不受支持，已作为注释行原样保留`);
    } catch (error) {
      report.problems.push(error instanceof Error ? error.message : String(error));
    }
  }

  // 2. 再发组：成员必须按「已发射的节点 ∪ 组名 ∪ 内置策略」过滤
  const allRulesets = meta.rulesets;
  const metaForRules = { ...meta, rulesets: allRulesets };
  const deps = collectRuleDependencies(profile, metaForRules, 'qx');
  const localGroups = profile.localGroups ?? [];
  const allGroups = [...meta.groups, ...localGroups];
  const selectedMap = new Map<string, SelectedGroup>();
  for (const group of deps.groups) selectedMap.set(group, { group });
  for (const item of profile.groups) selectedMap.set(item.group, item);
  for (const local of localGroups) selectedMap.set(local.name, { group: local.name });
  const groups = expandGroups(nodes, allGroups, [...selectedMap.values()], 'qx', report);

  const policyLines: string[] = [];
  let needsServerCheckUrl = false;
  for (const group of groups) {
    const mappedType = GROUP_TYPES[group.type];
    if (!mappedType) {
      report.problems.push(`策略组 ${group.name} 的类型 ${group.type} 不被 QuantumultX 支持`);
      continue;
    }
    if (!group.name || group.name.includes(',') || /[\r\n]/.test(group.name)) {
      report.problems.push(`策略组名不能为空或含逗号/换行: ${group.name}`);
      continue;
    }
    const members: string[] = [];
    for (const member of group.members) {
      // QX 不支持的节点只留注释行；引用它的组必须剔除，否则 QX 解析整行失败
      if (nodeNames.has(member) && !emitted.has(member)) {
        report.warnings.push(`组 ${group.name} 的成员 ${member} 在 QuantumultX 不受支持，已剔除`);
        continue;
      }
      members.push(member);
    }
    if (!members.length) {
      report.problems.push(`组 ${group.name} 剔除 QuantumultX 不支持的成员后为空`);
      continue;
    }
    if (mappedType === 'url-latency-benchmark') needsServerCheckUrl = true;
    policyLines.push(`${mappedType}=${group.name}, ${members.join(', ')}${policyParams(group)}`);
  }
  if (needsServerCheckUrl) {
    const general = sectionBody(sections, 'general').join('\n');
    if (!/^\s*server_check_url\s*=/m.test(general)) {
      report.warnings.push('base 的 [general] 未设置 server_check_url：QuantumultX 的 url-latency-benchmark 组会退回默认测速地址');
    }
  }

  // 3. 发规则：规则集进 [filter_remote]，单条规则与 final 进 [filter_local]
  const filterRemote: string[] = [];
  const filterLocal: string[] = [];
  let sawRemote = false;
  let warnedInterleave = false;
  for (const entry of profile.rules) {
    // only 是「只对哪些端生效」：被排除的规则不能静默消失，否则用户会以为规则没生效
    if (entry.only && !entry.only.includes('qx')) {
      report.warnings.push(`第 ${profile.rules.indexOf(entry) + 1} 条规则只对 ${entry.only.join('、')} 生效，QuantumultX 已跳过`);
      continue;
    }
    const resolved = resolveRule(entry, metaForRules, 'qx', (slug, options) => ruleUrl(rulesBaseUrl, slug, 'qx', token, options));
    if (resolved.problem) report.problems.push(resolved.problem);
    if (resolved.remote) {
      filterRemote.push(resolved.remote);
      sawRemote = true;
    }
    if (resolved.line) {
      // QX 强制本地规则优先于远程规则集，交错书写会被客户端静默重排
      if (sawRemote && !resolved.line.startsWith('final,') && !warnedInterleave) {
        report.warnings.push('本地规则排在规则集引用之后：QuantumultX 的本地规则始终优先于远程规则集，实际匹配顺序会被重排');
        warnedInterleave = true;
      }
      filterLocal.push(resolved.line);
    }
  }
  if (!filterLocal.some((line) => line.startsWith('final,'))) {
    report.problems.push('缺少 final 兜底规则（固定末尾，不可拖动）');
  }

  // 4. 按固定段序拼装
  const generated = new Map<string, string[]>([
    ['policy', policyLines],
    ['server_remote', ['; 节点内嵌在 [server_local]，本段有意留空']],
    ['filter_remote', [...new Set(filterRemote)]],
    ['server_local', serverLines],
    ['filter_local', filterLocal],
  ]);
  // QX 规范段名全小写：base 里写成 [General] 也要按规范输出
  const lines: string[] = [...preambleLines(sections)];
  for (const name of SECTION_ORDER) {
    const body = generated.get(name) ?? sectionBody(sections, name);
    const baseKey = findSection(sections, name);
    if (!generated.has(name) && !baseKey) continue;
    lines.push(`[${(baseKey ?? name).toLowerCase()}]`, ...body, '');
  }
  // base 里的未知段原样追加在固定顺序之后，保持 base 内相对顺序
  for (const name of sections.order) {
    if (SECTION_ORDER.includes(name.toLowerCase())) continue;
    lines.push(`[${name.toLowerCase()}]`, ...(sections.body.get(name) ?? []), '');
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', report };
}

/** 不依赖 QX 客户端的结构校验：段名大小写、组/节点/规则引用、final 与远程规则参数 */
export function validateQuantumultXConfig(text: string): string[] {
  const errors: string[] = [];
  const sections = parseSections(text);
  for (const name of sections.order) {
    if (name !== name.toLowerCase()) errors.push(`段名必须全小写: [${name}]`);
  }
  const content = (section: string): string[] =>
    sectionBody(sections, section)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith(';') && !line.startsWith('//'));

  const tags = new Set<string>();
  for (const line of content('server_local')) {
    const key = line.slice(0, line.indexOf('=')).trim();
    if (!QX_SERVER_KEYS.has(key)) {
      errors.push(`[server_local] 协议不受支持: ${line.slice(0, 40)}`);
      continue;
    }
    const tag = /(?:^|,)\s*tag=([^,]*)/.exec(line)?.[1]?.trim() ?? '';
    if (!tag) errors.push(`[server_local] 缺少 tag: ${line.slice(0, 40)}`);
    else if (tag.includes(',')) errors.push(`[server_local] tag 不能含逗号: ${tag}`);
    else if (tags.has(tag)) errors.push(`[server_local] tag 重复: ${tag}`);
    else tags.add(tag);
  }

  const policyLines = content('policy');
  const groupNames = new Set<string>();
  for (const line of policyLines) {
    const eq = line.indexOf('=');
    const name = eq < 0 ? '' : line.slice(eq + 1).split(',')[0]?.trim() ?? '';
    if (eq < 0) { errors.push(`[policy] 行格式非法: ${line.slice(0, 40)}`); continue; }
    const type = line.slice(0, eq).trim();
    if (!QX_POLICY_TYPES.has(type)) { errors.push(`[policy] 类型非法: ${type}`); continue; }
    if (!name) { errors.push(`[policy] 组名为空: ${line.slice(0, 40)}`); continue; }
    if (groupNames.has(name)) errors.push(`[policy] 组名重复: ${name}`);
    groupNames.add(name);
  }
  for (const line of policyLines) {
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    for (const member of line.slice(eq + 1).split(',').slice(1).map((p) => p.trim())) {
      // 参数从第一个 k=v 起，之后都是参数
      if (member.includes('=')) break;
      if (!member) continue;
      if (!tags.has(member) && !groupNames.has(member) && !QX_BUILTIN_POLICIES.has(member)) {
        errors.push(`[policy] 策略组引用了不存在的成员: ${member}`);
      }
    }
  }

  const filterLines = content('filter_local');
  /** 策略名可解析：节点 tag / 组名 / QX 内置策略三者之一 */
  const policyResolvable = (policy: string): boolean =>
    tags.has(policy) || groupNames.has(policy) || QX_BUILTIN_POLICIES.has(policy);
  const finals = filterLines.filter((line) => line.toLowerCase().startsWith('final,'));
  if (finals.length !== 1) errors.push(`final 兜底规则必须恰好一条，实际 ${finals.length}`);
  else if (filterLines[filterLines.length - 1] !== finals[0]) errors.push('final 必须位于 [filter_local] 末尾');
  for (const line of filterLines) {
    const parts = line.split(',').map((p) => p.trim());
    const type = parts[0] ?? '';
    if (!QX_FILTER_TYPES.has(type)) errors.push(`[filter_local] 规则类型非法或未全小写: ${line.slice(0, 40)}`);
    // final 只有两个字段：final, <policy>
    const policy = (type === 'final' ? parts[1] : parts[2]) ?? '';
    if (!policy) errors.push(`[filter_local] 缺少策略: ${line.slice(0, 40)}`);
    else if (!policyResolvable(policy)) errors.push(`[filter_local] 策略无法解析: ${policy}`);
  }

  for (const line of content('filter_remote')) {
    const head = line.split(',')[0]?.trim() ?? '';
    if (!/^https?:\/\//.test(head) && head !== 'FILTER_LAN' && head !== 'FILTER_REGION') {
      errors.push(`[filter_remote] 必须是 URL 或 FILTER_LAN / FILTER_REGION: ${line.slice(0, 40)}`);
    }
    if (!/(^|,)\s*tag=/.test(line)) errors.push(`[filter_remote] 缺少 tag: ${line.slice(0, 40)}`);
    const forcePolicy = /(?:^|,)\s*force-policy=([^,]*)/.exec(line)?.[1]?.trim() ?? '';
    if (!forcePolicy) errors.push(`[filter_remote] 缺少 force-policy: ${line.slice(0, 40)}`);
    else if (!policyResolvable(forcePolicy)) errors.push(`[filter_remote] force-policy 无法解析: ${forcePolicy}`);
    if (!/(^|,)\s*enabled=true/.test(line)) errors.push(`[filter_remote] 缺少 enabled=true: ${line.slice(0, 40)}`);
    // inserted-resource 等可选参数原样放行，不在这里拦截
  }
  return errors;
}
