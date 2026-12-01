<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import SheetDialog from './SheetDialog.vue';
import CopyButton from './CopyButton.vue';
import { api, del, post, put } from '../api';
import { askConfirm, toast } from '../notify';

const blank = () => ({
  tag: '', url: '', protocol: 'clash', enabled: true,
  prefix: '', cacheEnabled: false, cacheTtlDays: 30,
});
const sources = ref<any[]>([]);
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const editing = ref<string | null>(null);
const open = ref(false);

/** 预览：YAML 弹层 */
const previewOpen = ref(false);
const previewLoading = ref(false);
const previewTitle = ref('');
const previewYaml = ref('');
const previewMeta = ref('');

/** 测速状态：按 tag 记录最后一次结果，行上展示 */
interface SpeedResult { text: string; className: string }
const speedResults = reactive<Record<string, SpeedResult>>({});
const speedTesting = reactive<Record<string, boolean>>({});
const progress = reactive<Record<string, { done: number; total: number; current: string }>>({});
const testLog = ref<string[]>([]);
const testing = ref(false);

async function load(): Promise<void> {
  sources.value = (await api<any>('/sources')).sources ?? [];
}
onMounted(load);

const items = computed(() => sources.value.map((s) => ({
  key: String(s.tag),
  title: s.tag,
  summary: `${s.protocol} · ${s.enabled ? '启用' : '停用'} · ${s.prefix || '无前缀'} · ${s.url}`,
  latency: speedTesting[s.tag]
    ? { text: `测速 ${progress[s.tag]?.done ?? 0}/${progress[s.tag]?.total ?? 0} · ${progress[s.tag]?.current ?? ''}`, className: 'lat-running' }
    : speedResults[s.tag],
})));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

function fill(source: any): void {
  Object.assign(form, blank(), source);
  snapshot.value = JSON.stringify(form);
}
function create(): void { editing.value = null; fill(blank()); open.value = true; }
function select(entryKey: string): void {
  const s = sources.value.find((x) => x.tag === entryKey);
  if (!s) return;
  editing.value = entryKey; fill(s); open.value = true;
}
function close(): void { open.value = false; editing.value = null; }

async function save(): Promise<void> {
  const body = {
    tag: form.tag.trim(), url: form.url.trim(), protocol: form.protocol,
    enabled: Boolean(form.enabled), prefix: form.prefix,
    cacheEnabled: Boolean(form.cacheEnabled), cacheTtlDays: Number(form.cacheTtlDays),
  };
  if (!body.tag || !body.url) { toast.error('tag 和 url 必填'); return; }
  try {
    if (editing.value) await put(`/sources/${encodeURIComponent(editing.value)}`, body);
    else await post('/sources', body);
    toast.info(editing.value ? '订阅源已更新' : '订阅源已新增');
    close();
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function remove(): Promise<void> {
  if (!editing.value || !await askConfirm(`删除订阅源 ${editing.value}？`)) return;
  try {
    await del(`/sources/${encodeURIComponent(editing.value)}`);
    toast.info('订阅源已删除');
    close();
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

/** UDP 协议不监听 TCP，探测无意义 */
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

interface Target { index: number; name: string; type: string; server: string; port: number }

/** 拉一次上游并把内容转成 YAML 节点（预览 + 测速共用） */
async function fetchPreview(tag: string): Promise<{ yaml: string; targets: Target[]; meta: any }> {
  const res = await api<any>(`/sources/${encodeURIComponent(tag)}/preview`);
  return {
    yaml: res.yaml ?? '',
    targets: res.targets ?? [],
    meta: res,
  };
}

async function openPreview(): Promise<void> {
  if (!editing.value) return;
  previewOpen.value = true;
  previewLoading.value = true;
  previewTitle.value = `${editing.value} 的节点`;
  previewYaml.value = '';
  previewMeta.value = '';
  try {
    const { yaml, meta } = await fetchPreview(editing.value);
    previewYaml.value = yaml;
    previewMeta.value = meta.ok === false
      ? `拉取失败：${meta.error ?? meta.status}`
      : `${meta.status} · ${meta.ms} ms · ${meta.bytes} 字节 · ${meta.detected} · ${meta.nodeCount} 个节点`;
  } catch (e) {
    previewMeta.value = `拉取失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    previewLoading.value = false;
  }
}

/**
 * 逐个测连通性：并发 4，每测完一个节点把「名称 + 速度」追加到提示里
 * 行上最后展示所有节点的速度（不含名称），UDP 节点显示 「-」
 */
async function runSpeedTest(tag: string): Promise<void> {
  if (speedTesting[tag]) return;
  speedTesting[tag] = true;
  testing.value = true;
  testLog.value = [];
  progress[tag] = { done: 0, total: 0, current: '' };
  try {
    const { targets } = await fetchPreview(tag);
    if (!targets.length) {
      toast.warn('该订阅源没有解析出节点');
      delete speedResults[tag];
      return;
    }
    progress[tag] = { done: 0, total: targets.length, current: targets[0].name };
    const speeds = new Array<string>(targets.length).fill('-');
    let cursor = 0;
    let done = 0;

    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor++;
        const target = targets[index];
        if (!target) return;
        progress[tag] = { done, total: targets.length, current: target.name };
        if (isUdpType(target.type)) {
          speeds[index] = '-';
          testLog.value.push(`${target.name}：-`);
        } else {
          try {
            const res = await post<any>('/latency', { server: target.server, port: target.port });
            speeds[index] = res.ok ? `${res.ms}ms` : '不通';
            testLog.value.push(`${target.name}：${speeds[index]}`);
          } catch {
            speeds[index] = '不通';
            testLog.value.push(`${target.name}：不通`);
          }
        }
        done += 1;
        progress[tag] = { done, total: targets.length, current: target.name };
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));

    const reachable = speeds.filter((x) => x !== '不通' && x !== '-').length;
    speedResults[tag] = {
      text: `测速 ${speeds.join(' ')}（通 ${reachable}/${targets.length}）`,
      className: reachable === 0 ? 'lat-fail' : 'lat-ok',
    };
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
    delete speedResults[tag];
  } finally {
    speedTesting[tag] = false;
    testing.value = false;
  }
}
</script>

<template>
  <section>
    <header class="page-header">
      <h2>订阅源</h2>
      <button class="primary" title="新增订阅源" @click="create">＋ 新增订阅源</button>
    </header>
    <div class="source-list">
      <div
        v-for="s in sources" :key="s.tag" class="source-card" :class="{ selected: editing === s.tag }"
        role="button" tabindex="0" @click="select(s.tag)" @keydown.enter="select(s.tag)"
      >
        <div class="source-body">
          <div class="source-tag">{{ s.tag }}</div>
          <div class="source-url mono">{{ s.url }}</div>
          <div v-if="items.find((x) => x.key === s.tag)?.latency" class="lat" :class="items.find((x) => x.key === s.tag)?.latency?.className">
            {{ items.find((x) => x.key === s.tag)?.latency?.text }}
          </div>
        </div>
        <div class="source-protocol">{{ s.protocol }}</div>
        <div class="source-status" :class="s.enabled ? 'on' : 'off'">{{ s.enabled ? '启用' : '停用' }}</div>
        <span class="arrow" title="打开详情">›</span>
      </div>
      <p v-if="!sources.length" class="empty">暂无订阅源，点击右上角新增。</p>
    </div>
  </section>

  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增订阅源'"
    :dirty="dirty" :delete-label="editing ? '订阅源' : ''" @close="close" @delete="remove" @save="save"
  >
    <template #header-actions>
      <button
        v-if="editing" class="with-icon" :disabled="testing"
        title="逐个测试该订阅源里的节点（Worker 直连 server:port）"
        @click="runSpeedTest(editing!)"
      >
        <span v-if="testing" class="spinner" aria-hidden="true" />{{ testing ? '测速中…' : '测速' }}
      </button>
    </template>

    <label>tag<input v-model="form.tag" /></label>
    <label>订阅 URL</label>
    <div class="input-with-icon">
      <input v-model="form.url" class="mono" placeholder="https://…" />
      <button
        class="icon" :disabled="!editing || previewLoading"
        title="预览：把上游内容转成 YAML 节点"
        @click="openPreview"
      >👁</button>
    </div>
    <div class="two">
      <label>protocol<select v-model="form.protocol"><option v-for="p in ['clash', 'trojan', 'ss', 'vless', 'hysteria2', 'hy2']" :key="p">{{ p }}</option></select></label>
      <label>节点名 prefix<input v-model="form.prefix" class="mono" placeholder="例如 master" /></label>
    </div>
    <label class="check"><input type="checkbox" v-model="form.enabled" /> 启用该订阅源</label>
    <label class="check"><input type="checkbox" v-model="form.cacheEnabled" /> 启用节点缓存</label>
    <label>缓存天数<input v-model.number="form.cacheTtlDays" type="number" min="1" /></label>

    <div v-if="editing && (progress[editing] || testLog.length)" class="preview-block">
      <div class="inline-actions">
        <span v-if="progress[editing]" class="note mono">
          进度 {{ progress[editing]?.done ?? 0 }}/{{ progress[editing]?.total ?? 0 }}
          <template v-if="speedTesting[editing]"> · 正在测 {{ progress[editing]?.current }}</template>
        </span>
      </div>
      <ul class="speed-log">
        <li v-for="(line, i) in testLog" :key="i" class="note mono">{{ line }}</li>
      </ul>
    </div>
  </EntityDrawer>

  <SheetDialog :open="previewOpen" :title="previewTitle" @close="previewOpen = false">
    <template #head>
      <CopyButton :text="previewYaml" title="复制 YAML" />
    </template>
    <p v-if="previewMeta" class="note">{{ previewMeta }}</p>
    <p v-if="previewLoading" class="note">拉取中…</p>
    <pre v-if="previewYaml" class="yaml-view mono">{{ previewYaml }}</pre>
    <p v-else-if="!previewLoading" class="empty">没有解析出节点。</p>
  </SheetDialog>
</template>
