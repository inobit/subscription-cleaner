import { parseClash } from '../core/parser/clash.ts';
import { parseTrojan } from '../core/parser/trojan.ts';
import { parseShadowsocks } from '../core/parser/shadowsocks.ts';
import { parseVless } from '../core/parser/vless.ts';
import { parseHysteria2 } from '../core/parser/hysteria2.ts';
import { aggregateNodes, tagNodes } from '../core/aggregator.ts';
import { cleanNodes } from '../core/cleaner.ts';
import { normalizeManualProxies } from '../core/parser/uri.ts';
import type {
  ManualProxyEntry,
  ProxyNode,
  ParseResult,
  SubscriptionSource,
} from '../core/types.ts';

/**
 * 拉取订阅时的默认请求头
 * Workers 的 fetch 默认只带 host/cf-worker 头，部分订阅服务端会拒绝此类“裸请求”，
 * 因此补上常规浏览器请求头
 */
const DEFAULT_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: '*/*',
};

/**
 * 获取远程订阅内容
 * @param url 订阅URL
 * @returns 原始内容
 */
export async function fetchSubscription(url: string): Promise<string> {
  const response = await fetch(url, { headers: DEFAULT_FETCH_HEADERS });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

/**
 * 根据协议类型选择解析器
 * @param protocol 协议类型
 * @returns 解析函数
 */
export function getParser(protocol: string): ((content: string) => ParseResult) | undefined {
  const parsers: Record<string, (content: string) => ParseResult> = {
    clash: parseClash,
    trojan: parseTrojan,
    ss: parseShadowsocks,
    vless: parseVless,
    hysteria2: parseHysteria2,
    hy2: parseHysteria2,
  };
  return parsers[protocol];
}

/**
 * 缓存接口 - 抽象缓存操作
 */
export interface CacheAdapter {
  get: (key: string, ttlDays?: number) => ProxyNode[] | null | Promise<ProxyNode[] | null>;
  set: (key: string, nodes: ProxyNode[]) => void | Promise<void>;
}

/**
 * 日志接口 - 抽象日志操作
 */
export interface Logger {
  info: (msg: string) => void;
  error: (msg: string) => void;
  debug?: (msg: string) => void;
  warn?: (msg: string) => void;
}

/**
 * 处理单个订阅源
 * @param source 订阅源配置
 * @param cache 缓存适配器
 * @param logger 日志适配器
 * @returns 节点列表
 */
export async function processSource(
  source: SubscriptionSource,
  cache: CacheAdapter,
  logger: Logger
): Promise<ProxyNode[]> {
  logger.info(`处理订阅源: ${source.tag} (${source.protocol})`);

  // 检查缓存
  if (source.cacheEnabled) {
    const cached = await cache.get(source.url, source.cacheTtlDays);
    if (cached) {
      logger.info(`缓存命中: ${source.tag}，使用 ${cached.length} 个缓存节点`);
      const prefix = source.prefix ?? source.tag;
      if (prefix) {
        return tagNodes(cached, prefix);
      }
      return cached;
    }
  }

  try {
    const content = await fetchSubscription(source.url);
    const parser = getParser(source.protocol);

    if (!parser) {
      logger.error(`不支持的协议类型: ${source.protocol}`);
      return [];
    }

    const result = parser(content);

    if (!result.success) {
      logger.error(`解析失败: ${result.error}`);
      return [];
    }

    logger.info(`成功解析 ${result.nodes.length} 个节点`);

    // 存入缓存（原始节点，不带前缀）
    if (source.cacheEnabled) {
      await cache.set(source.url, result.nodes);
      logger.info(`已缓存: ${source.tag}`);
    }

    // 应用前缀
    const prefix = source.prefix ?? source.tag;
    if (prefix) {
      return tagNodes(result.nodes, prefix);
    }
    return result.nodes;
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    logger.error(`获取订阅失败: ${message}`);
    return [];
  }
}

/**
 * 聚合所有订阅源的节点
 * @param sources 订阅源列表
 * @param manualEntries 手动配置的代理条目（节点对象或分享链接，放在结果前面）
 * @param cache 缓存适配器
 * @param logger 日志适配器
 * @returns 聚合并清洗后的节点列表
 */
export async function aggregateSubscriptions(
  sources: SubscriptionSource[],
  manualEntries: ManualProxyEntry[] = [],
  cache: CacheAdapter,
  logger: Logger
): Promise<ProxyNode[]> {
  logger.info(`开始处理 ${sources.length} 个订阅源`);

  // 手动代理允许写分享链接，先统一解析为节点对象
  const manualNodes = normalizeManualProxies(manualEntries, logger);

  const enabledSources = sources.filter((s) => s.enabled);
  const nodeLists = await Promise.all(
    enabledSources.map((source) => processSource(source, cache, logger))
  );

  const aggregated = aggregateNodes(nodeLists);
  const cleaned = cleanNodes(aggregated);

  // 手动代理放在前面
  const result = [...manualNodes, ...cleaned];

  logger.info(
    `处理完成，共 ${result.length} 个节点（手动: ${manualNodes.length}, 清洗后: ${cleaned.length}）`
  );
  return result;
}
