import * as yaml from 'js-yaml';
import type { ProfileMeta, RenderOptions, RenderReport, RuleSetMeta } from '../meta/types.ts';
import { expandGroups } from './groups.ts';
import { collectRuleDependencies, resolveRule } from './rules.ts';
import { rankedSources } from '../meta/rule-sources.ts';
import { configNodeExtra, mergeMihomoNode } from './extra.ts';
import { baseRuleSetRefs } from '../meta/base-refs.ts';
import { chainFront, resolveChainIn } from './chain.ts';

const OWNED_KEYS = ['proxies', 'proxy-groups', 'rule-providers', 'rules'];

export function ruleUrl(
  rulesBaseUrl: string,
  slug: string,
  ext: 'yaml' | 'list' | 'qx' | 'lsr' | 'mrs',
  token?: string,
  options?: { noResolve?: boolean }
): string {
  const base = rulesBaseUrl.replace(/\/$/, '');
  // 占位符保持原样（便于用户看到并替换），真实 token 才编码
  const value = token === '<your api token>' ? token : encodeURIComponent(token ?? '');
  const params: string[] = [];
  if (token) params.push(`token=${value}`);
  // Loon / QX 的远程绑定行不能带 no-resolve，只能让下发内容变成 no-resolve 变体
  if (options?.noResolve && (ext === 'list' || ext === 'qx')) params.push('nr=1');
  const query = params.length ? `?${params.join('&')}` : '';
  return `${base}/rules/${encodeURIComponent(slug)}.${ext}${query}`;
}

function pickSource(ruleset: RuleSetMeta): { ext: 'yaml' | 'list' | 'mrs'; format: string } | null {
  if (rankedSources(ruleset.sources, 'yaml').length) return { ext: 'yaml', format: 'yaml' };
  if (rankedSources(ruleset.sources, 'list').length) return { ext: 'list', format: 'text' };
  if (rankedSources(ruleset.sources, 'mrs').length) return { ext: 'mrs', format: 'mrs' };
  return null;
}

export interface MihomoOutput {
  text: string;
  report: RenderReport;
}

/** 渲染 mihomo 整份配置：base 原文 + 组装器拥有的四段（D1/D3） */
export function renderMihomo(options: RenderOptions): MihomoOutput {
  const { nodes, meta, profile, rulesBaseUrl, token } = options;
  const report: RenderReport = { problems: [], warnings: [], groupCounts: {} };

  // base 原文透传，不 load/dump 重序列化；只检查组装器拥有的段落
  const baseText = profile.base.trimEnd();
  for (const key of OWNED_KEYS) {
    if (new RegExp(`^\\s*${key}\\s*:`, 'm').test(baseText)) {
      report.problems.push(`base 不得定义组装器拥有的段落: ${key}`);
    }
  }

  const allRulesets = meta.rulesets;
  const metaForRules = { ...meta, rulesets: allRulesets };
  const deps = collectRuleDependencies(profile, metaForRules, 'mihomo');
  const localGroups = profile.localGroups ?? [];
  const allGroups = [...meta.groups, ...localGroups];
  const selectedMap = new Map<string, any>();
  for (const group of deps.groups) selectedMap.set(group, { group });
  for (const item of profile.groups) selectedMap.set(item.group, item);
  for (const local of localGroups) selectedMap.set(local.name, { group: local.name });
  const selected = [...selectedMap.values()];
  const groups = expandGroups(nodes, allGroups, selected, 'mihomo', report);
  const rulesetByName = new Map(allRulesets.map((r) => [r.slug, r]));
  const usedSlugs = new Set<string>(deps.rulesets);
  // base 里用 rule-set:<slug> 引用的规则集（fake-ip-filter / nameserver-policy 等）也要出 provider
  for (const slug of baseRuleSetRefs(profile.base)) usedSlugs.add(slug);

  const rules: string[] = [];
  for (const entry of profile.rules) {
    if (entry.only && !entry.only.includes('mihomo')) {
      report.warnings.push(`第 ${profile.rules.indexOf(entry) + 1} 条规则只对 ${entry.only.join('、')} 生效，mihomo 已跳过`);
      continue;
    }
    const resolved = resolveRule(entry, metaForRules, 'mihomo', (slug) => ruleUrl(rulesBaseUrl, slug, 'yaml', token));
    if (resolved.problem) report.problems.push(resolved.problem);
    if (resolved.line) rules.push(resolved.line);
  }
  if (!rules.some((r) => r.startsWith('MATCH,'))) {
    report.problems.push('缺少 MATCH 兜底规则（final 固定末尾，不可拖动）');
  }

  const providers: Record<string, unknown> = {};
  for (const slug of usedSlugs) {
    const ruleset = rulesetByName.get(slug);
    if (!ruleset) {
      report.problems.push(`规则集不存在: ${slug}`);
      continue;
    }
    const picked = pickSource(ruleset);
    if (!picked) {
      report.problems.push(`规则集 ${slug} 没有可用源`);
      continue;
    }
    if (picked.format === 'mrs' && profile.target === 'loon') {
      report.problems.push(`规则集 ${slug} 仅 mrs，不可用于 Loon`);
      continue;
    }
    providers[slug] = {
      type: 'http',
      url: ruleUrl(rulesBaseUrl, slug, picked.ext, token),
      interval: 86400,
      // 本地缓存路径，与下发扩展名一致
      path: `./rules/${slug}.${picked.ext}`,
      behavior: ruleset.behavior,
      format: picked.format,
    };
  }

  const nodeExtra = configNodeExtra(profile, 'mihomo');
  // 链式节点：dialer-proxy 原样输出，前置只能是另一个节点，且不能成环
  for (const node of nodes) {
    if (!chainFront(node)) continue;
    const resolved = resolveChainIn(node, nodes);
    if (resolved.problem) report.problems.push(resolved.problem);
  }
  const output = {
    proxies: nodes.map((node) => mergeMihomoNode(node, nodeExtra)),
    'proxy-groups': groups.map((g) => ({
      name: g.name,
      type: g.type,
      proxies: g.members,
      ...g.params,
      ...(g.icon ? { icon: g.icon } : {}),
    })),
    'rule-providers': providers,
    rules,
  };
  const generated = yaml.dump(output, { noRefs: true, lineWidth: -1, sortKeys: false });
  return { text: baseText ? `${baseText}\n${generated}` : generated, report };
}

export function isProfileFor(profile: ProfileMeta, target: ProfileMeta['target']): boolean {
  return profile.target === target;
}
