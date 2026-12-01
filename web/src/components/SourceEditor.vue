<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import SheetDialog from './SheetDialog.vue';
import CopyButton from './CopyButton.vue';
import { api, del, post, put } from '../api';
import { askConfirm, toast } from '../notify';

const props = defineProps<{ open: boolean; source: Record<string, any> | null }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
  (e: 'deleted'): void;
  (e: 'synced'): void;
}>();

const blank = () => ({ tag: '', url: '', enabled: true, prefix: '', cacheEnabled: false, cacheTtlDays: 30 });

const form = ref(blank());
const snapshot = ref(JSON.stringify(blank()));
const isNew = ref(true);
const busy = ref(false);

/** YAML 预览 */
const previewOpen = ref(false);
const previewLoading = ref(false);
const previewYaml = ref('');
const previewMeta = ref('');

/** 逐个测速 */
const targets = ref<Array<{ index: number; name: string; type: string; server: string; port: number }>>([]);
const speeds = ref<string[]>([]);
const log = ref<string[]>([]);
const progress = ref({ done: 0, total: 0, current: '' });
const testing = ref(false);

watch(() => props.open, (open) => {
  if (!open) return;
  isNew.value = !props.source;
  form.value = props.source ? { ...blank(), ...props.source } : blank();
  snapshot.value = JSON.stringify(form.value);
  previewYaml.value = '';
  previewMeta.value = '';
  log.value = [];
  speeds.value = [];
  progress.value = { done: 0, total: 0, current: '' };
  targets.value = [];
}, { immediate: true });

const dirty = computed(() => JSON.stringify(form.value) !== snapshot.value);

function isUdpType(type: unknown): boolean {
  const value = String(type).toLowerCase();
  return value === 'hysteria2' || value === 'hy2';
}

async function save(): Promise<void> {
  const body = {
    tag: form.value.tag.trim(),
    url: form.value.url.trim(),
    protocol: 'auto',
    enabled: Boolean(form.value.enabled),
    prefix: form.value.prefix,
    cacheEnabled: Boolean(form.value.cacheEnabled),
    cacheTtlDays: Number(form.value.cacheTtlDays),
  };
  if (!body.tag || !body.url) { toast.error('tag 和 url 必填'); return; }
  busy.value = true;
  try {
    if (isNew.value) await post('/sources', body);
    else await put(`/sources/${encodeURIComponent(body.tag)}`, body);
    toast.info(isNew.value ? '节点源已新增' : '节点源已更新');
    emit('saved');
    emit('close');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    busy.value = false;
  }
}

async function remove(): Promise<void> {
  if (!form.value.tag || !await askConfirm(`删除节点源 ${form.value.tag}？其下节点也会一并消失`)) return;
  try {
    await del(`/sources/${encodeURIComponent(form.value.tag)}`);
    toast.info('节点源已删除');
    emit('deleted');
    emit('close');
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function fetchPreview(tag: string): Promise<void> {
  const res = await api<any>(`/sources/${encodeURIComponent(tag)}/preview`);
  previewYaml.value = res.yaml ?? '';
  previewMeta.value = res.ok === false
    ? `拉取失败：${res.error ?? res.status}`
    : `${res.status} · ${res.ms} ms · ${res.bytes} 字节 · ${res.detected} · ${res.nodeCount} 个节点`;
  targets.value = res.targets ?? [];
}

async function runPreview(): Promise<void> {
  if (isNew.value) { toast.warn('先保存节点源再预览'); return; }
  previewOpen.value = true;
  previewLoading.value = true;
  previewYaml.value = '';
  previewMeta.value = '';
  try {
    await fetchPreview(form.value.tag);
  } catch (e) {
    previewMeta.value = `拉取失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    previewLoading.value = false;
  }
}

async function runTest(): Promise<void> {
  if (isNew.value) { toast.warn('先保存节点源再测速'); return; }
  if (testing.value) return;
  testing.value = true;
  log.value = [];
  speeds.value = [];
  progress.value = { done: 0, total: 0, current: '' };
  try {
    await fetchPreview(form.value.tag);
    if (!targets.value.length) { toast.warn('该节点源没有解析出节点'); return; }
    const list = targets.value;
    speeds.value = new Array(list.length).fill('-');
    progress.value = { done: 0, total: list.length, current: list[0].name };
    let cursor = 0;
    let done = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor++;
        const target = list[index];
        if (!target) return;
        progress.value = { done, total: list.length, current: target.name };
        if (isUdpType(target.type)) {
          speeds.value[index] = '-';
          log.value.push(`${target.name}：-`);
        } else {
          try {
            const res = await post<any>('/latency', { server: target.server, port: target.port });
            speeds.value[index] = res.ok ? `${res.ms}ms` : '不通';
          } catch {
            speeds.value[index] = '不通';
          }
          log.value.push(`${target.name}：${speeds.value[index]}`);
        }
        done += 1;
        progress.value = { done, total: list.length, current: target.name };
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    testing.value = false;
  }
}

async function syncNow(): Promise<void> {
  if (isNew.value) { toast.warn('先保存节点源再同步'); return; }
  busy.value = true;
  try {
    const res = await api<any>(`/nodes/sync?tag=${encodeURIComponent(form.value.tag)}`, { method: 'POST' });
    const r = res.results?.[0];
    if (r?.ok) toast.info(`同步完成：新增 ${r.added}，更新 ${r.updated}，删除 ${r.removed}`);
    else toast.error(`同步失败：${r?.error ?? '未知原因'}`);
    emit('synced');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <EntityDrawer
    :open="open" :title="isNew ? '新增节点源' : `节点源 ${form.tag}`"
    :dirty="dirty" :delete-label="isNew ? '' : '节点源'"
    @close="emit('close')" @delete="remove" @save="save"
  >
    <template #header-actions>
      <button v-if="!isNew" class="with-icon" :disabled="busy" title="立即拉取并解析该节点源" @click="syncNow">
        <span v-if="busy" class="spinner" aria-hidden="true" />同步
      </button>
      <button v-if="!isNew" class="with-icon" :disabled="testing" title="逐个测试该源里的节点连通性" @click="runTest">
        <span v-if="testing" class="spinner" aria-hidden="true" />测速
      </button>
    </template>

    <label>tag<input v-model="form.tag" :disabled="!isNew" placeholder="例如 机场A" /></label>
    <label>订阅 URL</label>
    <div class="input-with-icon">
      <input v-model="form.url" class="mono" placeholder="https://…" />
      <button class="icon" :disabled="isNew || previewLoading" title="预览：内容自动识别后转成 YAML 节点" @click="runPreview">👁</button>
    </div>
    <label>节点名 prefix<input v-model="form.prefix" class="mono" placeholder="可选，例如 机场A" /></label>
    <label class="check"><input type="checkbox" v-model="form.enabled" /> 启用该节点源</label>
    <label class="check"><input type="checkbox" v-model="form.cacheEnabled" /> 启用节点缓存</label>
    <label>缓存天数<input v-model.number="form.cacheTtlDays" type="number" min="1" /></label>

    <p class="note">内容自动识别：Clash YAML / 逐行分享链接 / base64(分享链接)，无需指定协议。</p>

    <div v-if="progress.total" class="preview-block">
      <div class="inline-actions">
        <span class="note mono">
          进度 {{ progress.done }}/{{ progress.total }}
          <template v-if="testing"> · 正在测 {{ progress.current }}</template>
        </span>
        <span v-if="!testing && speeds.length" class="lat lat-ok mono">通 {{ speeds.filter((s) => s !== '不通' && s !== '-').length }}/{{ speeds.length }}</span>
      </div>
      <ul class="speed-log">
        <li v-for="(line, i) in log" :key="i" class="note mono">{{ line }}</li>
      </ul>
    </div>
  </EntityDrawer>

  <SheetDialog :open="previewOpen" :title="`${form.tag} 的节点`" @close="previewOpen = false">
    <template #head>
      <CopyButton :text="previewYaml" title="复制 YAML" />
    </template>
    <p v-if="previewMeta" class="note">{{ previewMeta }}</p>
    <p v-if="previewLoading" class="note">拉取中…</p>
    <pre v-if="previewYaml" class="yaml-view mono">{{ previewYaml }}</pre>
    <p v-else-if="!previewLoading" class="empty">没有解析出节点。</p>
  </SheetDialog>
</template>
