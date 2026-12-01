import * as yaml from 'js-yaml';
import type { ProxyNode } from '../types.ts';

/**
 * 节点数组 → Clash 风格 YAML 片段（只有 proxies，不含策略组/规则）
 * 用于订阅源预览：把上游的 base64/分享链接列表显示成标准节点定义。
 * @param nodes 已解析的节点列表
 * @returns YAML 文本
 */
export function nodesToYaml(nodes: ProxyNode[]): string {
  return yaml.dump({ proxies: nodes }, { noRefs: true, lineWidth: -1, sortKeys: false });
}
