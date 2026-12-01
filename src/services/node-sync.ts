import type { ProxyNode } from '../core/types.ts';
import { parseSubscriptionContent } from '../core/parser/auto.ts';
import type { D1ConfigStore } from '../storage/d1-config.ts';
import { getParser } from './shared.ts';

/**
 * 节点指纹：跨源去重与同步对账的身份
 * 取协议 + 地址 + 凭据 + 传输特征；不含名称（名称会被上游改动）
 */
export async function nodeFingerprint(node: Record<string, unknown>): Promise<string> {
  const ws = (node['ws-opts'] ?? {}) as Record<string, unknown>;
  const parts = [
    String(node.type ?? ''),
    String(node.server ?? ''),
    String(node.port ?? ''),
    String(node.uuid ?? node.password ?? ''),
    String(node.cipher ?? ''),
    String(node.network ?? ''),
    String(ws.path ?? ''),
  ];
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/**
 * 渲染用节点：读 nodes 快照（手动 + 各节点源），并对手动没跑过同步的源做一次惰性同步
 * 顺序稳定、按 fingerprint 去重；下游渲染器只关心 enabled 的节点
 */
export async function loadRenderNodes(store: D1ConfigStore): Promise<ProxyNode[]> {
  const sources = await store.getSources();
  const enabledSources = sources.filter((s) => s.enabled !== false);
  let nodes = await store.listNodes();
  const tagsWithNodes = new Set(nodes.filter((n) => n.sourceTag).map((n) => n.sourceTag));

  const pending = enabledSources.filter((s) => !tagsWithNodes.has(s.tag));
  if (pending.length) {
    for (const source of pending) await syncSource(store, source);
    nodes = await store.listNodes();
  }

  const seen = new Set<string>();
  const result: ProxyNode[] = [];
  for (const node of nodes) {
    if (!node.enabled) continue;
    const key = node.fingerprint ?? `manual:${node.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(node.data as ProxyNode);
  }
  return result;
}

export interface SyncResult {
  tag: string;
  ok: boolean;
  added: number;
  updated: number;
  removed: number;
  error?: string;
  at: string;
}

/** 拉取并解析一个节点源，写入 nodes 表；源里消失的节点自动删除 */
export async function syncSource(
  store: D1ConfigStore,
  source: { tag: string; url: string; protocol: string; prefix?: string; enabled?: boolean }
): Promise<SyncResult> {
  const at = new Date().toISOString();
  const base = { tag: source.tag, ok: false, added: 0, updated: 0, removed: 0, at };
  if (source.enabled === false) return { ...base, error: '节点源已停用' };

  try {
    const res = await fetch(source.url, {
      headers: { 'User-Agent': 'clash-verge/1.0', Accept: '*/*' },
      redirect: 'follow',
    });
    if (!res.ok) return { ...base, error: `上游返回 ${res.status}` };
    const text = await res.text();
    // 内容自动识别（Clash YAML / 分享链接 / base64），不再要求指定协议
    let parsed = parseSubscriptionContent(text);
    if (!parsed.success) {
      const fallback = getParser(source.protocol);
      if (fallback) parsed = { ...fallback(text), success: fallback(text).success, detected: 'protocol' } as typeof parsed;
    }
    if (!parsed.success) return { ...base, error: parsed.error ?? '解析失败' };

    const prefix = source.prefix?.trim();
    const incoming = await Promise.all(parsed.nodes.map(async (node: ProxyNode) => {
      const data = { ...node } as Record<string, unknown>;
      if (prefix) data.name = `${prefix} ${String(node.name ?? '')}`.trim();
      return { fingerprint: await nodeFingerprint(data), data };
    }));

    const counts = await store.syncSourceNodes(source.tag, incoming);
    await store.setSetting(`sync:${source.tag}`, JSON.stringify({ at, ...counts }));
    return { ...base, ok: true, ...counts };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 同步全部启用的节点源 */
export async function syncAllSources(store: D1ConfigStore): Promise<SyncResult[]> {
  const sources = await store.getSources();
  const results: SyncResult[] = [];
  for (const source of sources) results.push(await syncSource(store, source));
  return results;
}

/** 读回上次同步时间等状态，供列表展示 */
export async function sourceSyncStatus(store: D1ConfigStore, tag: string): Promise<{ at: string; added: number; updated: number; removed: number } | null> {
  const raw = await store.getSetting(`sync:${tag}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
