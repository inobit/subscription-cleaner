import type { ProxyNode } from '../types.ts';

/** 节点上的「前置代理」字段：mihomo 原生 dialer-proxy，值可以是节点名或策略组名 */
export const CHAIN_FIELD = 'dialer-proxy';

export interface ChainOptions {
  /** 允许前置是策略组名（mihomo 支持；Loon 的代理链只能串联节点） */
  allowGroupFronts?: boolean;
  groupNames?: Set<string>;
}

/**
 * 取节点的前置代理名
 * @param node 节点对象
 * @returns 前置代理名；没配置返回空字符串
 */
export function chainFront(node: ProxyNode | Record<string, unknown>): string {
  const value = (node as Record<string, unknown>)[CHAIN_FIELD];
  return typeof value === 'string' ? value.trim() : '';
}

export interface ChainResolution {
  /** 从第一跳到最后一个节点名的完整链路；无前置时为空数组 */
  hops: string[];
  problem?: string;
}

/**
 * 解析一个节点的链式路径：client → hop[0] → … → node → 目标
 * 沿 dialer-proxy 逐跳向上追溯，检测环、缺失与深度上限
 * @param node 目标节点
 * @param byName 所有节点（按名称索引）
 * @param opts 校验选项
 */
export function resolveChain(
  node: ProxyNode,
  byName: Map<string, ProxyNode>,
  opts: ChainOptions = {}
): ChainResolution {
  const name = String(node.name ?? '');
  const front = chainFront(node);
  if (!front) return { hops: [] };
  if (front === name) return { hops: [], problem: `节点「${name}」的前置代理不能是自己` };

  const path: string[] = [];
  const seen = new Set<string>([name]);
  let cursor = front;

  for (let depth = 0; depth < 8; depth += 1) {
    if (seen.has(cursor)) {
      return { hops: [], problem: `节点「${name}」的链式代理出现环：${[...seen, cursor].join(' → ')}` };
    }
    seen.add(cursor);

    const parent = byName.get(cursor);
    const isGroup = Boolean(opts.groupNames?.has(cursor));
    if (!parent && !(opts.allowGroupFronts && isGroup)) {
      const hint = isGroup ? '（Loon 的代理链只能串联节点，不能使用策略组）' : '';
      return { hops: [], problem: `节点「${name}」的前置代理「${cursor}」不存在${hint}` };
    }

    path.push(cursor);
    // 策略组只能作为第一跳
    if (!parent) break;
    const next = chainFront(parent);
    if (!next) break;
    cursor = next;
  }

  return { hops: [...path.reverse(), name] };
}

/**
 * 带节点表版本的链式解析
 * @param node 目标节点
 * @param nodes 所有节点
 * @param opts 校验选项
 */
export function resolveChainIn(node: ProxyNode, nodes: ProxyNode[], opts: ChainOptions = {}): ChainResolution {
  return resolveChain(node, new Map(nodes.map((n) => [String(n.name ?? ''), n])), opts);
}

/** Loon 代理链的名称：节点名 + -chain，避免与节点本身重名 */
export function loonChainName(nodeName: string): string {
  return `${nodeName}-chain`;
}
