/**
 * 代理节点基础类型
 * 支持多种代理协议的通用字段
 */
export interface ProxyNode {
  /** 节点名称 */
  name: string;
  /** 协议类型: vmess, ss, trojan, http, socks5 等 */
  type: string;
  /** 服务器地址 */
  server: string;
  /** 服务器端口 */
  port: number;
  /** 其他协议特定字段 */
  [key: string]: unknown;
}

/**
 * Clash 配置格式
 */
export interface ClashConfig {
  /** 代理节点列表 */
  proxies: ProxyNode[];
  /** 其他配置项 */
  [key: string]: unknown;
}

/**
 * 订阅源配置
 */
export interface SubscriptionSource {
  /** 订阅标签 */
  tag: string;
  /** 订阅URL */
  url: string;
  /** 协议类型: clash, trojan, ss, vless, hysteria2（hy2 为别名） */
  protocol: 'clash' | 'trojan' | 'ss' | 'vless' | 'hysteria2' | 'hy2';
  /** 是否启用 */
  enabled: boolean;
  /** 节点名称前缀（优先级高于tag） */
  prefix?: string;
  /** 是否启用缓存 */
  cacheEnabled?: boolean;
  /** 缓存时间（天），默认30天 */
  cacheTtlDays?: number;
}

/**
 * 解析结果
 */
export interface ParseResult {
  /** 解析成功标志 */
  success: boolean;
  /** 解析出的节点列表 */
  nodes: ProxyNode[];
  /** 错误信息（失败时） */
  error?: string;
}

/** 订阅内容自动识别后的结果 */
export interface ParsedSubscription extends ParseResult {
  /** 识别到的内容形态：clash-yaml / uri-list / base64-uri-list / unknown / empty */
  detected: string;
}

/**
 * 手动代理条目
 * 可以是现成的节点对象，也可以是分享链接字符串（如 vless://...），聚合时统一解析为节点对象
 */
export type ManualProxyEntry = ProxyNode | string;

/**
 * 清洗配置
 */
export interface CleanConfig {
  /** 是否去重 */
  removeDuplicate: boolean;
  /** 重命名模板 */
  nameTemplate?: string;
}
