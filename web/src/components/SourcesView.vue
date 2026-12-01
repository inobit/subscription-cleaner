<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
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

async function load(): Promise<void> {
  sources.value = (await api<any>('/sources')).sources ?? [];
}
onMounted(load);

const items = computed(() => sources.value.map((s) => ({
  key: String(s.tag),
  title: s.tag,
  summary: `${s.protocol} · ${s.enabled ? '启用' : '停用'} · ${s.prefix || '无前缀'} · ${s.url}`,
})));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

function fill(source: any): void {
  Object.assign(form, blank(), source);
  snapshot.value = JSON.stringify(form);
}
function create(): void { editing.value = null; fill(blank()); open.value = true; }
function select(key: string): void {
  const s = sources.value.find((x) => x.tag === key);
  if (!s) return;
  editing.value = key; fill(s); open.value = true;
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

async function removeTag(tag: string): Promise<void> {
  editing.value = tag;
  await remove();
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
        </div>
        <div class="source-protocol">{{ s.protocol }}</div>
        <div class="source-status" :class="s.enabled ? 'on' : 'off'">{{ s.enabled ? '启用' : '停用' }}</div>
        <div class="source-actions">
          <button title="编辑订阅源" @click.stop="select(s.tag)">编辑</button>
          <button class="danger" title="删除订阅源" @click.stop="removeTag(s.tag)">删除</button>
          <span class="arrow" title="打开详情">›</span>
        </div>
      </div>
      <p v-if="!sources.length" class="empty">暂无订阅源，点击右上角新增。</p>
    </div>
  </section>

  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增订阅源'"
    :dirty="dirty" :delete-label="editing ? '订阅源' : ''" @close="close" @delete="remove" @save="save"
  >
    <label>tag<input v-model="form.tag" /></label>
    <label>订阅 URL<input v-model="form.url" class="mono" placeholder="https://…" /></label>
    <div class="two">
      <label>protocol<select v-model="form.protocol"><option v-for="p in ['clash', 'trojan', 'ss', 'vless', 'hysteria2', 'hy2']" :key="p">{{ p }}</option></select></label>
      <label>节点名 prefix<input v-model="form.prefix" class="mono" placeholder="例如 master" /></label>
    </div>
    <label class="check"><input type="checkbox" v-model="form.enabled" /> 启用该订阅源</label>
    <label class="check"><input type="checkbox" v-model="form.cacheEnabled" /> 启用节点缓存</label>
    <label>缓存天数<input v-model.number="form.cacheTtlDays" type="number" min="1" /></label>
  </EntityDrawer>
</template>
