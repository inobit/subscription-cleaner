import type { ProxyNode } from '../types.ts';
import type { ExtraValue, RenderOptions, RenderReport } from '../meta/types.ts';
import { expandGroups } from './groups.ts';
import { ruleUrl } from './mihomo.ts';
import { collectRuleDependencies, resolveRule } from './rules.ts';
import { rankedSources, targetFeasible } from '../meta/rule-sources.ts';
import { appendNodeExtra, configNodeExtra } from './extra.ts';
import { chainFront, loonChainName, resolveChainIn } from './chain.ts';
import { parseSections } from './sections.ts';

const OWNED_SECTIONS = ['Proxy', 'Remote Proxy', 'Proxy Chain', 'Proxy Group', 'Rule', 'Remote Rule'];

function quote(value: string): string {
  if (value.includes('"')) throw new Error(`值不能包含引号: ${value}`);
  return `"${value}"`;
}

/** 只支持文档 §4 列出的三种形态；命中不了就报错，绝不静默丢节点 */
export function emitLoonProxy(node: ProxyNode, extra: Record<string, ExtraValue> = {}): string {
  const name = String(node.name ?? '');
  if (!name || name.includes(',')) throw new Error(`节点名不能为空或含逗号: ${name}`);
  const server = String(node.server ?? '');
  const port = Number(node.port);
  if (!server || !Number.isInteger(port)) throw new Error(`节点 ${name} 缺少 server/port`);
  const finish = (parts: string[]): string => {
    appendNodeExtra(parts, extra);
    return `${name} = ${parts.join(',')}`;
  };

  if (node.type === 'vless') {
    const uuid = String(node.uuid ?? '');
    if (!uuid) throw new Error(`VLESS 节点 ${name} 缺少 uuid`);
    const network = String(node.network ?? 'tcp');
    const reality = node['reality-opts'] as { 'public-key'?: string; 'short-id'?: string } | undefined;
    const parts: string[] = ['VLESS', server, String(port), quote(uuid)];
    if (reality) {
      if (!reality['public-key']) throw new Error(`Reality 节点 ${name} 缺少 public-key`);
      parts.push('transport=tcp');
      if (node.flow) parts.push(`flow=${node.flow}`);
      parts.push(`public-key=${quote(reality['public-key'])}`);
      if (reality['short-id']) parts.push(`short-id=${reality['short-id']}`);
      const sni = String(node.servername ?? '');
      if (!sni) throw new Error(`Reality 节点 ${name} 缺少 sni（Loon 要求指定 server name）`);
      parts.push('over-tls=true');
      parts.push(`sni=${sni}`);
      if (node['client-fingerprint']) parts.push(`tls-profile=${node['client-fingerprint']}`);
    } else if (network === 'ws') {
      const ws = node['ws-opts'] as { path?: string; headers?: { Host?: string } } | undefined;
      parts.push('transport=ws');
      if (ws?.path) parts.push(`path=${ws.path}`);
      // 官方文档中 host 控制 WS 的 HTTP 路由；缺失时用 server 兜底，保证生成行可用
      const host = String(ws?.headers?.Host ?? node.servername ?? server);
      parts.push(`host=${host}`);
      if (node.tls) parts.push('over-tls=true');
      parts.push(`sni=${String(node.servername ?? host)}`);
      if (node['client-fingerprint']) parts.push(`tls-profile=${node['client-fingerprint']}`);
    } else {
      throw new Error(`Loon 发射器不支持 VLESS 组合: ${name} (network=${network})`);
    }
    if (node['skip-cert-verify']) parts.push('skip-cert-verify=true');
    if (node.udp) parts.push('udp=true');
    return finish(parts);
  }

  if (node.type === 'hysteria2') {
    const password = String(node.password ?? '');
    if (!password) throw new Error(`Hysteria2 节点 ${name} 缺少 password`);
    const parts: string[] = ['Hysteria2', server, String(port), quote(password)];
    // hysteria2 parser 把链接里的 sni 存成 sni 字段，其它协议用 servername，这里两者都认
    const hy2Sni = String(node.servername ?? node.sni ?? '');
    if (hy2Sni) parts.push(`sni=${hy2Sni}`);
    if (node['skip-cert-verify']) parts.push('skip-cert-verify=true');
    if (node.down !== undefined) parts.push(`download-bandwidth=${Number(node.down)}`);
    // up 在 Loon Hysteria2 中没有对应参数，直接丢弃
    if (node.ports) parts.push(`server-ports=${quote(String(node.ports))}`);
    if (node.udp) parts.push('udp=true');
    return finish(parts);
  }

  throw new Error(`Loon 发射器不支持协议: ${name} (${String(node.type)})`);
}

export interface LoonOutput {
  text: string;
  report: RenderReport;
}

/** 不依赖 Loon 客户端的结构校验：段落、节点名引用、策略类型、FINAL 与远程规则字段 */
export function validateLoonConfig(text: string): string[] {
  const errors: string[] = [];
  const { body } = parseSections(text);
  const content = (section: string): string[] =>
    (body.get(section) ?? []).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith(';'));

  const proxyLines = content('Proxy');
  const groupLines = content('Proxy Group');
  const proxyNames = new Set(proxyLines.map((l) => l.split('=')[0].trim()));
  const groupNames = new Set(groupLines.map((l) => l.split('=')[0].trim()));
  if (proxyNames.size !== proxyLines.length) errors.push('[Proxy] 存在重复节点名');
  if (groupNames.size !== groupLines.length) errors.push('[Proxy Group] 存在重复组名');
  // 代理链是独立策略，可被组/规则引用，校验成员时必须把它算作已定义
  const chainLines = content('Proxy Chain');
  const chainNames = new Set(chainLines.map((l) => l.split('=')[0].trim()));
  if (chainNames.size !== chainLines.length) errors.push('[Proxy Chain] 存在重复链名');
  for (const line of chainLines) {
    const [head, ...rest] = line.split('=');
    if (!head?.trim() || !rest.length) { errors.push(`[Proxy Chain] 行格式非法: ${line.slice(0, 40)}`); continue; }
    const members = rest.join('=').split(',').map((p) => p.trim()).filter(Boolean);
    for (const member of members) {
      if (/^udp\s*=/.test(member)) continue;
      if (!proxyNames.has(member) && !groupNames.has(member) && !chainNames.has(member)) {
        errors.push(`代理链 ${head.trim()} 引用了不存在的成员: ${member}`);
      }
    }
  }

  for (const line of proxyLines) {
    if (!/=\s*(VLESS|Hysteria2),/.test(line)) errors.push(`[Proxy] 行格式非法: ${line.slice(0, 40)}`);
  }

  const builtins = new Set(['DIRECT', 'REJECT-IMG', 'REJECT-DICT', 'REJECT-DROP', 'REJECT-ARRAY', 'REJECT']);
  for (const line of groupLines) {
    const parts = line.split(',').map((p) => p.trim());
    const type = parts[0].split('=')[1]?.trim() ?? '';
    if (!['select', 'url-test', 'fallback'].includes(type)) {
      errors.push(`策略组类型非法: ${line.slice(0, 40)}`);
      continue;
    }
    for (const part of parts.slice(1)) {
      if (part.includes('=')) break;
      if (!proxyNames.has(part) && !groupNames.has(part) && !chainNames.has(part) && !builtins.has(part)) {
        errors.push(`策略组引用了不存在的成员: ${part}`);
      }
    }
  }

  const rules = content('Rule');
  const finals = rules.filter((r) => r.toUpperCase().startsWith('FINAL,'));
  if (finals.length !== 1) errors.push(`FINAL 兜底规则必须恰好一条，实际 ${finals.length}`);
  else if (rules[rules.length - 1] !== finals[0]) errors.push('FINAL 必须位于 [Rule] 末尾');
  for (const line of content('Remote Rule')) {
    if (!line.startsWith('http')) errors.push(`[Remote Rule] 必须是 URL 开头: ${line.slice(0, 40)}`);
    if (!/policy\s*=/.test(line) || !/enabled\s*=\s*true/.test(line)) {
      errors.push(`[Remote Rule] 缺少 policy/enabled: ${line.slice(0, 40)}`);
    }
  }
  return errors;
}

/** 渲染 Loon 整份配置：base 段落原样保留，D3 拥有的四段由组装器生成 */
export function renderLoon(options: RenderOptions): LoonOutput {
  const { nodes, meta, profile, rulesBaseUrl, token } = options;
  const report: RenderReport = { problems: [], warnings: [], groupCounts: {} };
  const sections = parseSections(profile.base);

  const generated = new Map<string, string[]>();
  const nodeExtra = configNodeExtra(profile, 'loon');
  generated.set('Proxy', nodes.map((n) => {
    try {
      return emitLoonProxy(n, nodeExtra);
    } catch (error) {
      report.problems.push(error instanceof Error ? error.message : String(error));
      return '';
    }
  }).filter(Boolean));

  // 链式代理：节点上的 dialer-proxy 串成 Loon 的 [Proxy Chain]，引用处替换成链名
  const chainNameOf = new Map<string, string>();
  const chainLines: string[] = [];
  const groupNamesForChain = new Set([
    ...meta.groups.map((g) => String(g.name)),
    ...(profile.localGroups ?? []).map((g) => String(g.name)),
  ]);
  for (const node of nodes) {
    if (!chainFront(node)) continue;
    const name = String(node.name ?? '');
    const resolved = resolveChainIn(node, nodes, { groupNames: groupNamesForChain });
    if (resolved.problem) {
      report.problems.push(resolved.problem);
      continue;
    }
    if (resolved.hops.length < 2) continue;
    const chainName = loonChainName(name);
    chainNameOf.set(name, chainName);
    chainLines.push(`${chainName} = ${resolved.hops.join(',')}, udp=true`);
  }
  generated.set('Proxy Chain', chainLines);

  /** 组与规则里的成员/策略名，若该节点有链式则换成链名 */
  const policyName = (name: string): string => chainNameOf.get(name) ?? name;
  // 保留原有分隔与空格（Loon 的 FINAL 行写成 `FINAL, PROXY`）
  const mapPolicies = (line: string): string =>
    line.split(',').map((token) => {
      const match = /^(\s*)(.*?)(\s*)$/.exec(token);
      return match ? `${match[1]}${policyName(match[2])}${match[3]}` : token;
    }).join(',');

  const allRulesets = meta.rulesets;
  const metaForRules = { ...meta, rulesets: allRulesets };
  const deps = collectRuleDependencies(profile, metaForRules, 'loon');
  const localGroups = profile.localGroups ?? [];
  const allGroups = [...meta.groups, ...localGroups];
  const selectedMap = new Map<string, any>();
  for (const group of deps.groups) selectedMap.set(group, { group });
  for (const item of profile.groups) selectedMap.set(item.group, item);
  for (const local of localGroups) selectedMap.set(local.name, { group: local.name });
  const selected = [...selectedMap.values()];
  const groups = expandGroups(nodes, allGroups, selected, 'loon', report);
  generated.set(
    'Proxy Group',
    groups.map((g) => {
      const members = g.members.map((m) => policyName(m));
      const head = members.length ? `${g.name} = ${g.type}, ${members.join(', ')}` : `${g.name} = ${g.type}`;
      const params = Object.entries(g.params).map(([k, v]) => ` ${k} = ${v}`);
      if (g.icon) params.push(` img-url = ${g.icon}`);
      return params.length ? `${head},${params.join(',')}` : head;
    })
  );

  const rules: string[] = [];
  const remoteRules: string[] = [];
  const rulesetByName = new Map(allRulesets.map((r) => [r.slug, r]));
  /**
   * 远程规则的下发扩展名：.lsr 是 Loon 原生格式，登记了就直接下发，不必转成 .list；
   * 有可转的文本源时仍用 .list（保留 no-resolve 变体、与既有输出一致）。
   */
  const remoteExt = (slug: string): 'list' | 'lsr' => {
    const rs = rulesetByName.get(slug);
    if (!rs) return 'list';
    if (rankedSources(rs.sources, 'list').length) return 'list';
    return rankedSources(rs.sources, 'lsr').length ? 'lsr' : 'list';
  };
  for (const slug of deps.rulesets) {
    const rs = rulesetByName.get(slug);
    if (!rs) {
      report.problems.push(`规则集不存在: ${slug}`);
      continue;
    }
    if (!targetFeasible(rs.sources, 'loon')) {
      report.problems.push(`规则集 ${slug} 没有 Loon 可用源（需要可转的文本源或 .lsr 直供源）`);
    }
  }
  for (const entry of profile.rules) {
    if (entry.only && !entry.only.includes('loon')) {
      report.warnings.push(`第 ${profile.rules.indexOf(entry) + 1} 条规则只对 ${entry.only.join('、')} 生效，Loon 已跳过`);
      continue;
    }
    const resolved = resolveRule(entry, metaForRules, 'loon', (slug, options) => ruleUrl(rulesBaseUrl, slug, remoteExt(slug), token, options));
    if (resolved.problem) report.problems.push(resolved.problem);
    if (resolved.line) rules.push(mapPolicies(resolved.line));
    if (resolved.remote) remoteRules.push(resolved.remote.replace(/policy = ([^,]+)/, (_, p: string) => `policy = ${policyName(p.trim())}`));
  }
  if (!rules.some((r) => r.toUpperCase().startsWith('FINAL,'))) {
    report.problems.push('缺少 FINAL 兜底规则（固定末尾，不可拖动）');
  }
  generated.set('Rule', rules);
  // 同一规则集变体 + 同一策略只保留一条，避免重复下载相同内容
  generated.set('Remote Rule', [...new Set(remoteRules)]);

  const lines: string[] = [];
  const emitted = new Set<string>();
  const pushOwned = (name: string): void => {
    if (emitted.has(name)) return;
    const body = generated.get(name) ?? [];
    emitted.add(name);
    // 组装器拥有的段只在有内容时输出，避免出现空段
    if (!body.some((line) => line.trim())) return;
    lines.push(`[${name}]`, ...body, '');
  };
  for (const name of sections.order) {
    if (OWNED_SECTIONS.includes(name)) {
      pushOwned(name);
    } else {
      lines.push(`[${name}]`, ...(sections.body.get(name) ?? []), '');
    }
  }
  for (const name of OWNED_SECTIONS) pushOwned(name);
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', report };
}
