<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import NodeEditor from './NodeEditor.vue';
import SearchInput from './SearchInput.vue';
import { matchesQuery, parseQuery } from '../search';
import { nodeSearchFields } from '../search-fields';
import TrashIcon from './TrashIcon.vue';
import CopyIcon from './CopyIcon.vue';
import LoadingBlock from './LoadingBlock.vue';
import BoltIcon from './BoltIcon.vue';
import { useSwipe } from '../swipe';
import SourceEditor from './SourceEditor.vue';
import { api, del, post, put } from '../api';
import { askConfirm, toast } from '../notify';
import { formatTime } from '../time';

interface StoredNode {
  id: number;
  sourceTag: string;
  data: Record<string, any>;
  enabled: boolean;
  lastTest: { ms: number | null; at: string | null; ok: boolean } | null;
}
interface SourceMeta { tag: string; url: string; enabled: boolean; prefix?: string; [key: string]: any }

const nodes = ref<StoredNode[]>([]);
const sources = ref<SourceMeta[]>([]);
const syncStatus = ref<Record<string, any>>({});
const loading = ref(false);
/** 同一条错误只提示一次，避免 focus 刷新时反复弹 */
const lastError = ref('');
const syncing = ref(false);
/** 本次会话内测速结果，优先于库里的 lastTest */
const session = ref<Record<number, { text: string; className: string }>>({});
const testingIds = ref<Record<number, boolean>>({});
const { openKey: swipeOpen, onTouchStart, onTouchMove, onTouchEnd } = useSwipe();
/** 组/全局测速时只让对应按钮转圈，行内按钮只在测到该行时转 */
const groupTesting = ref<Record<string, boolean>>({});

const nodeOpen = ref(false);
const editingNode = ref<StoredNode | null>(null);
const sourceOpen = ref(false);
const editingSource = ref<SourceMeta | null>(null);

async function load(sync = false): Promise<void> {
  loading.value = true;
  try {
    if (sync) {
      syncing.value = true;
      const res = await api<any>('/nodes/sync', { method: 'POST' });
      const failed = (res.results ?? []).filter((r: any) => !r.ok);
      const okCount = (res.results ?? []).length - failed.length;
      if (failed.length) toast.warn(`同步完成：${okCount} 个成功，${failed.length} 个失败`);
      else if (okCount) toast.info(`同步完成：${okCount} 个节点源`);
      syncing.value = false;
    }
    const res = await api<any>('/nodes');
    nodes.value = res.nodes ?? [];
    sources.value = res.sources ?? [];
    syncStatus.value = res.syncStatus ?? {};
    lastError.value = '';
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message !== lastError.value) {
      lastError.value = message;
      toast.error(`读取节点失败：${message}`);
    }
  } finally {
    loading.value = false;
    syncing.value = false;
  }
}

onMounted(() => load(false));
/** 回到页面时刷新一次，不做轮询 */
function onFocus(): void { if (!document.hidden && !loading.value) void load(false); }
onMounted(() => window.addEventListener('focus', onFocus));
onUnmounted(() => window.removeEventListener('focus', onFocus));

function isUdpType(type: unknown): boolean {
  const value = String(type).toLowerCase();
  return value === 'hysteria2' || value === 'hy2';
}
function latencyClass(ms: number): string {
  if (ms < 200) return 'lat-fast';
  if (ms < 500) return 'lat-mid';
  if (ms < 1000) return 'lat-slow';
  return 'lat-fail';
}

/** 行上展示的测速结果：本次会话结果优先，其次库里的最后一次 */
function latencyOf(node: StoredNode): { text: string; className: string } | null {
  const live = session.value[node.id];
  if (live) return live;
  if (!node.lastTest) return null;
  if (isUdpType(node.data.type)) return { text: '-', className: 'lat-na' };
  if (!node.lastTest.ok || node.lastTest.ms === null) return { text: '不通', className: 'lat-fail' };
  return { text: `${node.lastTest.ms} ms`, className: latencyClass(node.lastTest.ms) };
}

function summaryOf(node: StoredNode): string {
  const base = `${String(node.data.type ?? '').toUpperCase()} · ${node.data.server ?? ''}:${node.data.port ?? ''}`;
  const front = String(node.data['dialer-proxy'] ?? '').trim();
  return front ? `${base} · 前置 ${front}` : base;
}

/** 分组：手动节点 + 每个节点源（源没有节点也显示分组头，便于配置） */
const query = ref('');
const tokens = computed(() => parseQuery(query.value));
/** 命中搜索的节点（空关键词时即全部） */
const matchedNodes = computed(() => nodes.value.filter((node) => matchesQuery(tokens.value, nodeSearchFields(node.data, node.sourceTag))));
const groups = computed(() => {
  const manual = matchedNodes.value.filter((n) => !n.sourceTag);
  const result = [{
    tag: '',
    label: '手动节点',
    nodes: manual,
    enabled: true,
    sync: null as any,
  }];
  for (const source of sources.value) {
    result.push({
      tag: source.tag,
      label: source.tag,
      nodes: matchedNodes.value.filter((n) => n.sourceTag === source.tag),
      enabled: source.enabled !== false,
      sync: syncStatus.value[source.tag] ?? null,
    } as any);
  }
  // 搜索时把没有命中项的分组一起收起来，避免列表里全是空标题
  return tokens.value.length ? result.filter((group) => group.nodes.length > 0) : result;
});

async function testNode(node: StoredNode): Promise<void> {
  testingIds.value[node.id] = true;
  try {
    let result: { ok: boolean; ms?: number } = { ok: false };
    if (isUdpType(node.data.type)) {
      session.value[node.id] = { text: '-', className: 'lat-na' };
    } else {
      result = await post<any>('/latency', { server: node.data.server, port: Number(node.data.port) });
      session.value[node.id] = result.ok
        ? { text: `${result.ms} ms`, className: latencyClass(Number(result.ms)) }
        : { text: '不通', className: 'lat-fail' };
    }
    await put(`/nodes/${node.id}/test`, {
      ms: result.ok && result.ms !== undefined ? Number(result.ms) : null,
      ok: Boolean(result.ok),
    });
    node.lastTest = {
      ms: result.ok && result.ms !== undefined ? Number(result.ms) : null,
      at: new Date().toISOString(),
      ok: Boolean(result.ok),
    };
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    testingIds.value[node.id] = false;
  }
}

async function testGroup(list: StoredNode[], key = ''): Promise<void> {
  if (groupTesting.value[key] || !list.length) return;
  groupTesting.value[key] = true;
  try {
    let cursor = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const node = list[cursor++];
        if (!node) return;
        await testNode(node);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
    toast.info(`测速完成：${list.length} 个节点`);
  } finally {
    groupTesting.value[key] = false;
  }
}

async function testAll(): Promise<void> {
  await testGroup(nodes.value.filter((n) => n.enabled), '__all__');
}

function openNode(node: StoredNode | null): void {
  editingNode.value = node;
  nodeOpen.value = true;
}
/** 关掉编辑抽屉同时清掉选中态，和标准规则列表的行为一致 */
function closeNode(): void {
  nodeOpen.value = false;
  editingNode.value = null;
}

function openSource(tag: string): void {
  editingSource.value = sources.value.find((s) => s.tag === tag) ?? null;
  sourceOpen.value = true;
}

function createSource(): void {
  editingSource.value = null;
  sourceOpen.value = true;
}

async function copyNodeName(name: string): Promise<void> {
  if (!name) return;
  try {
    await navigator.clipboard.writeText(name);
  } catch { /* 回退到 execCommand，兼容非安全上下文 / 无剪贴板权限 */ }
  try {
    const input = document.createElement('textarea');
    input.value = name;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
  } catch { /* 无剪贴板权限时仍保留选中文本供手动复制 */ }
  toast.info('已复制节点名称');
}

async function removeNode(node: StoredNode): Promise<void> {
  const hint = node.sourceTag
    ? `该节点来自「${node.sourceTag}」，删除后下次同步会重新出现；要长期移除请修改节点源。仍要删除？`
    : `删除节点「${node.data.name ?? node.id}」？`;
  if (!await askConfirm(hint)) return;
  try {
    await del(`/nodes/${node.id}`);
    toast.info('节点已删除');
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function toggleEnabled(node: StoredNode): Promise<void> {
  const next = !node.enabled;
  try {
    await put(`/nodes/${node.id}`, { enabled: next });
    node.enabled = next;
    toast.info(next ? '已启用' : '已停用');
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function syncGroup(tag: string): Promise<void> {
  if (syncing.value) return;
  syncing.value = true;
  try {
    const res = await api<any>(`/nodes/sync?tag=${encodeURIComponent(tag)}`, { method: 'POST' });
    const r = res.results?.[0];
    if (r?.ok) toast.info(`同步完成：新增 ${r.added}，更新 ${r.updated}，删除 ${r.removed}`);
    else toast.error(`同步失败：${r?.error ?? '未知原因'}`);
    await load(false);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    syncing.value = false;
  }
}

const total = computed(() => nodes.value.length);
const enabledCount = computed(() => nodes.value.filter((n) => n.enabled).length);
</script>

<template>
  <section>
    <header class="page-header page-header-split">
      <div class="header-left">
        <SearchInput v-model="query" placeholder="搜索节点" :matched="matchedNodes.length" :total="nodes.length" />
      </div>
      <div class="page-actions">
        <button class="with-icon" :disabled="groupTesting['__all__'] || !total" title="测试所有启用节点" @click="testAll">
          <span v-if="groupTesting['__all__']" class="spinner" aria-hidden="true" />测速
        </button>
        <button title="新增节点源" @click="createSource">＋ 新增节点源</button>
        <button class="primary" title="新增手动节点" @click="openNode(null)">＋ 新增节点</button>
      </div>
    </header>

    <LoadingBlock v-if="loading && !nodes.length" fill label="正在加载节点…" />

    <p class="list-summary">{{ tokens.length ? `匹配 ${matchedNodes.length} / ${total} 个节点` : `${total} 个节点` }} · 启用 {{ enabledCount }}</p>
    <p v-if="!loading && tokens.length && !matchedNodes.length" class="empty">没有匹配的节点，换个关键词试试。</p>
    <div v-else class="node-groups">
      <div v-for="group in groups" :key="group.tag || 'manual'" class="node-group">
        <div class="group-head">
          <div class="group-title">
            <strong>{{ group.label }}</strong>
            <span class="badge">{{ group.nodes.length }}</span>
            <span v-if="group.sync" class="note mono">同步于 {{ formatTime(group.sync.at) }}</span>
            <span v-if="group.tag && !group.enabled" class="badge">已停用</span>
          </div>
          <div class="group-actions">
            <template v-if="group.tag">
              <button class="with-icon" :disabled="syncing" title="同步该节点源" @click="syncGroup(group.tag)">
                <span v-if="syncing" class="spinner" aria-hidden="true" />同步
              </button>
            </template>
            <button class="with-icon" :disabled="groupTesting[group.tag] || !group.nodes.length" title="测试该组节点" @click="testGroup(group.nodes, group.tag)">
              <span v-if="groupTesting[group.tag]" class="spinner" aria-hidden="true" />测速
            </button>
            <button v-if="group.tag" title="节点源设置" @click="openSource(group.tag)">源设置</button>
          </div>
        </div>

        <div class="node-rows">
          <div
            v-for="node in group.nodes" :key="node.id"
            class="node-row swipe-row"
            :class="{
              disabled: !node.enabled, open: swipeOpen === `node-${node.id}`,
              selected: editingNode?.id === node.id,
            }"
            role="button" tabindex="0"
            @click="openNode(node)" @keydown.enter="openNode(node)"
            @touchstart="onTouchStart(`node-${node.id}`, $event)"
            @touchmove="onTouchMove($event, $event.currentTarget as HTMLElement)"
            @touchend="onTouchEnd(`node-${node.id}`, $event, $event.currentTarget as HTMLElement)"
          >
            <div class="node-body swipe-target">
            <span class="node-main">
              <span class="node-name-wrap">
                <span class="node-name">{{ node.data.name || `#${node.id}` }}</span>
                <button
                  v-if="node.data.name" class="copy-name-btn" :title="`复制节点名称 ${node.data.name}`" aria-label="复制节点名称"
                  @click.stop="copyNodeName(node.data.name)" @keydown.enter.stop
                ><CopyIcon /></button>
              </span>
              <span class="node-sub mono">{{ summaryOf(node) }}</span>
            </span>
            <span v-if="latencyOf(node)" class="lat" :class="latencyOf(node)!.className">{{ latencyOf(node)!.text }}</span>
            <span v-else class="lat lat-na">未测</span>
            <button
              class="switch" :class="{ on: node.enabled }" role="switch"
              :aria-checked="node.enabled" :title="node.enabled ? '已进入配置，点击停用' : '未进入配置，点击启用'"
              @click.stop="toggleEnabled(node)"
            ></button>
            <button
              class="icon" :class="{ spinning: testingIds[node.id] }" :disabled="testingIds[node.id]"
              title="测试该节点连通性" @click.stop="testNode(node)"
            ><BoltIcon /></button>
            <button class="mini-btn danger only-desktop" title="删除节点" @click.stop="removeNode(node)"><TrashIcon /></button>
            </div>
            <button class="swipe-delete only-mobile" title="删除节点" @click.stop="removeNode(node)"><TrashIcon /></button>
          </div>
          <p v-if="!group.nodes.length" class="empty">
            {{ group.tag ? '该节点源暂无节点，点「同步」拉取。' : '还没有手动节点。' }}
          </p>
        </div>
      </div>
    </div>
  </section>

  <NodeEditor
    :open="nodeOpen" :node-id="editingNode?.id ?? null" :node="editingNode?.data ?? null"
    :source-label="editingNode?.sourceTag ? `来自 ${editingNode.sourceTag}` : ''"
    @close="closeNode" @saved="load(false)" @deleted="removeNode(editingNode!)"
  />

  <SourceEditor
    :open="sourceOpen" :source="editingSource"
    @close="sourceOpen = false" @saved="load(false)" @deleted="load(false)" @synced="load(false)"
  />
</template>
