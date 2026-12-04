<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import SheetDialog from './SheetDialog.vue';
import EyeIcon from './EyeIcon.vue';
import EntityList from './EntityList.vue';
import SearchInput from './SearchInput.vue';
import { matchesQuery, parseQuery } from '../search';
import { rulesetSearchFields } from '../search-fields';
import TrashIcon from './TrashIcon.vue';
import { askConfirm, toast } from '../notify';
import { formatTime } from '../time';
import { api, post } from '../api';
import { useSwipe } from '../swipe';
import { hasIssue, statusOf, type ImpactMap } from '../impact';
import { targetBadges } from '../badges';
import { TARGETS, rulesetTargetList, type Target } from '../targets';

interface SourceRow { url: string; target: Target }

const props = defineProps<{
  meta: any;
  save: (meta: any) => Promise<void>;
  impact?: ImpactMap;
}>();

const TTL_OPTIONS = [
  { value: 1, label: '1 小时' },
  { value: 6, label: '6 小时' },
  { value: 24, label: '24 小时' },
];
const blank = () => ({
  slug: '', name: '', behavior: 'classical', sources: [] as SourceRow[],
  cacheTtlHours: 24,
});
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const editing = ref<string | null>(null);
const open = ref(false);
const badges = reactive<Record<string, Record<Target, boolean>>>({});
const provenance = ref<Record<string, any>>({});
/** 各规则集当前实际已缓存的格式（当前指纹下） */
const cacheMap = ref<Record<string, string[]>>({});
const sourceDragIndex = ref<number | null>(null);
const { openKey: swipeOpen, onTouchStart, onTouchMove, onTouchEnd } = useSwipe();

async function refreshProvenance(): Promise<void> {
  try {
    const res = await api<any>('/rulesets/provenance');
    provenance.value = res.provenance ?? {};
    cacheMap.value = res.cache ?? {};
  } catch {
    provenance.value = {};
    cacheMap.value = {};
  }
}

async function refreshBadges(): Promise<void> {
  try {
    const res = await post<any>('/preview', { scope: 'rulesets' });
    for (const rs of props.meta.rulesets ?? []) {
      badges[rs.slug] = res.feasibility?.[rs.slug] ?? emptyFeasibility();
    }
  } catch {
    for (const rs of props.meta.rulesets ?? []) badges[rs.slug] = emptyFeasibility();
  }
}
onMounted(() => {
  void refreshBadges();
  void refreshProvenance();
  // 离开页面再回来时重新拉一次，简单够用
  window.addEventListener('focus', refreshProvenance);
});
onBeforeUnmount(() => {
  window.removeEventListener('focus', refreshProvenance);
});
watch(() => props.meta, () => { void refreshBadges(); void refreshProvenance(); });


const query = ref('');
const tokens = computed(() => parseQuery(query.value));
const allRulesets = computed<any[]>(() => props.meta.rulesets ?? []);
const matchedRulesets = computed(() => allRulesets.value.filter((rs) => matchesQuery(tokens.value, rulesetSearchFields(rs))));
const items = computed(() => matchedRulesets.value.map((rs: any) => {
  const state = statusOf(props.impact, 'ruleset', rs.slug);
  return {
    key: String(rs.slug),
    title: rs.name || rs.slug,
    summary: `${rs.slug} · ${rs.behavior} · ${(rs.sources ?? []).length} 个源`,
    note: provenanceText(rs.slug),
    noteClass: provenanceClass(rs.slug),
    badges: [
      ...targetBadges(rulesetTargetList(rs.sources)),
      cacheBadge(rs.slug),
      ...(state && !state.ok ? [{ text: '待校验', className: 'impact', title: state.reasons.join('；') }] : []),
    ],
  };
}));
/** 缓存徽章：只显示实际已缓存了什么，无预估、无 hover 说明 */
function cacheBadge(slug: string): { text: string; className: string; title?: string } {
  const cached = cacheMap.value[slug] ?? [];
  if (!cached.length) return { text: '未缓存', className: 'cache' };
  return { text: `缓存 ${cached.join(', ')}`, className: 'cache on' };
}

const MODE_LABEL: Record<string, string> = { passthrough: '原格式', convert: '转换', extract: '抽取' };

/** 取源记录时间，统一 yyyy/mm/dd hh:MM:ss */
function stamp(ms?: number): string {
  return formatTime(ms);
}

/** 该集最近的一条记录（多个目标格式取最新） */
function latestOf(slug: string): any {
  const byExt = provenance.value[slug];
  if (!byExt) return null;
  const entries = Object.values(byExt) as any[];
  return entries.sort((a, b) => (b?.last?.at ?? 0) - (a?.last?.at ?? 0))[0] ?? null;
}

/** 卡片上的一行溯源：时间 · 源格式 · 方式 · 保留/丢弃 */
function provenanceText(slug: string): string {
  const entry = latestOf(slug);
  const last = entry?.last;
  if (!last) return '';
  const src = last.sourceUrl ? shortSource(last.sourceUrl) : '未知源';
  const head = `${stamp(last.at)} · ${src} · ${last.sourceFormat ?? '未知格式'} · ${MODE_LABEL[last.mode] ?? last.mode}`;
  if (last.outcome === 'ok') {
    return `${head} · 保留 ${last.kept} / 丢弃 ${last.dropped}`;
  }
  if (last.outcome === 'stale') return `${head} · 回源失败，发旧缓存：${last.error ?? ''}`;
  return `${head} · 失败：${last.error ?? ''}（保留 ${last.kept} / 丢弃 ${last.dropped}）`;
}

/** 卡片显示实际用源：去掉协议前缀的完整 URL */
function shortSource(url: string): string {
  return url.replace(/^https?:\/\//i, '');
}

/** 卡片溯源行的严重级别，用于着色 */
function provenanceClass(slug: string): string {
  const last = latestOf(slug)?.last;
  if (!last) return '';
  return last.outcome === 'ok' ? 'prov-ok' : last.outcome === 'stale' ? 'prov-stale' : 'prov-error';
}

const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

/** 可行性未知时的默认徽章：三端都按不可用显示 */
function emptyFeasibility(): Record<Target, boolean> {
  return { mihomo: false, loon: false, qx: false };
}

/** 旧数据没有 target：mrs 只归 mihomo，文本源补成三端各一条，避免编辑后丢失可用性 */
function expandLegacySources(sources: any[]): SourceRow[] {
  return sources.flatMap((s) => {
    // 白名单必须覆盖所有 target，否则已知 target 的源会被当成旧数据展开
    if (TARGETS.includes(s.target)) return [{ url: s.url, target: s.target as Target }];
    const isMrs = /\.mrs(?:$|[?#])/i.test(s.url ?? '');
    return isMrs
      ? [{ url: s.url, target: 'mihomo' as Target }]
      : TARGETS.map((target) => ({ url: s.url, target }));
  });
}

function fill(rs: any): void {
  Object.assign(form, blank());
  form.slug = rs.slug;
  form.name = rs.name;
  form.behavior = rs.behavior ?? 'classical';
  form.sources = expandLegacySources(rs.sources ?? []);
  form.cacheTtlHours = Number(rs.cacheTtlHours ?? 24);
  snapshot.value = JSON.stringify(form);
}
function create(): void { editing.value = null; fill(blank()); open.value = true; }
function select(key: string): void {
  void refreshProvenance();
  const rs = (props.meta.rulesets ?? []).find((r: any) => r.slug === key);
  if (!rs) return;
  editing.value = key; fill(rs); open.value = true;
}
function close(): void { open.value = false; editing.value = null; }
const previewOpen = ref(false);
const previewLoading = ref(false);
const previewTitle = ref('');
const previewBody = ref('');
const previewMeta = ref('');

/** 预览单个来源：只读抓一次 URL，原样展示内容 */
async function previewSource(source: { url: string }): Promise<void> {
  const url = source.url.trim();
  if (!/^https?:\/\//i.test(url)) { toast.warn('先填写合法的 URL'); return; }
  previewOpen.value = true;
  previewLoading.value = true;
  previewTitle.value = url;
  previewBody.value = '';
  previewMeta.value = '';
  try {
    const res = await post<any>('/rulesets/source-preview', { url });
    previewBody.value = res.body ?? '';
    previewMeta.value = res.ok === false
      ? `拉取失败：${res.error ?? res.status}`
      : `${res.status} · ${res.ms} ms · ${res.bytes} 字节 · ${res.format}`;
  } catch (e) {
    previewMeta.value = `拉取失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    previewLoading.value = false;
  }
}

const cacheBusy = ref(false);
/** 清除该规则集的转换缓存（last-good 兜底保留） */
async function purgeCache(): Promise<void> {
  if (!editing.value || cacheBusy.value) return;
  cacheBusy.value = true;
  try {
    await post<any>(`/rulesets/${encodeURIComponent(editing.value)}/cache/purge`, {});
    toast.info('清除成功');
    await refreshProvenance();
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    cacheBusy.value = false;
  }
}

function addSource(): void { form.sources.push({ url: '', target: 'mihomo' }); }
async function dropSource(index: number): Promise<void> {
  if (!await askConfirm(`删除第 ${index + 1} 个来源？`)) return;
  form.sources.splice(index, 1);
}
function dropSourceAt(index: number): void {
  if (sourceDragIndex.value === null || sourceDragIndex.value === index) return;
  const [moved] = form.sources.splice(sourceDragIndex.value, 1);
  form.sources.splice(index, 0, moved);
  sourceDragIndex.value = null;
}

async function save(): Promise<void> {
  if (!form.slug || !form.sources.length) { toast.error('slug 与至少一个源必填'); return; }
  if (form.sources.some((s) => !s.url.trim())) { toast.error('每个源都要填写 url'); return; }
  try {
    const proposed = {
      slug: form.slug, name: form.name || form.slug, behavior: form.behavior,
      sources: form.sources.map((s) => ({ url: s.url.trim(), target: s.target })),
      cacheTtlHours: Number(form.cacheTtlHours ?? 24),
    };
    const checks = await Promise.all(TARGETS.map(async (target) => ({
      target,
      result: await post<any>('/preview', { scope: 'ruleset', slug: proposed.slug, target, ruleset: proposed }),
    })));
    if (checks.every((c) => !c.result.feasible)) { toast.error('该规则集在 mihomo / Loon / Quantumult X 均不可用，请检查 URL 与 target'); return; }
    const next = JSON.parse(JSON.stringify(props.meta));
    const i = next.rulesets.findIndex((r: any) => r.slug === editing.value);
    if (i >= 0) next.rulesets[i] = proposed; else next.rulesets.push(proposed);
    await props.save(next);
    await refreshProvenance();
    toast.info('规则集已保存');
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}

async function remove(): Promise<void> {
  if (!editing.value || !await askConfirm(`删除规则集 ${editing.value}？引用它的配置会失去该规则。`)) return;
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.rulesets = next.rulesets.filter((r: any) => r.slug !== editing.value);
    await props.save(next);
    toast.info('规则集已删除');
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}
</script>

<template>
  <EntityList
    title="规则集" :items="items" :selected="editing" create-label="新增规则集"
    :empty-text="tokens.length ? '没有匹配的规则集，换个关键词试试。' : undefined"
    @select="select" @create="create"
  >
    <template #header-extra>
      <SearchInput v-model="query" placeholder="搜索规则集" :matched="matchedRulesets.length" :total="allRulesets.length" />
    </template>
  </EntityList>
  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增规则集'"
    :dirty="dirty" :delete-label="editing ? '规则集' : ''"
    :impact="statusOf(impact, 'ruleset', editing)" :impact-key="`ruleset:${editing ?? ''}`"
    @close="close" @delete="remove" @save="save"
  >
    <template #header-actions>
      <button v-if="editing" class="with-icon" :disabled="cacheBusy" title="清除该规则集的转换缓存" @click="purgeCache">
        <span v-if="cacheBusy" class="spinner" aria-hidden="true" />清除缓存
      </button>
    </template>
    <div class="two">
      <label>slug<input v-model="form.slug" class="mono" placeholder="小写字母、数字、- _ .，如 ads-list" :class="{ 'bad-field': hasIssue(impact, 'ruleset', editing, 'slug') }" /></label>
      <label>名称<input v-model="form.name" /></label>
    </div>
    <label>behavior<select v-model="form.behavior"><option>classical</option><option>domain</option><option>ipcidr</option></select></label>

    <div v-if="editing" class="prov-block">
      <h3>取源记录（最近 10 次）</h3>
      <p v-if="!latestOf(editing)" class="note">尚无取源记录：客户端拉取一次该规则集后即可看到。</p>
      <template v-else>
        <dl>
          <dt>拉取时间</dt><dd>{{ stamp(latestOf(editing).last.at) }}</dd>
          <dt>实际用源</dt><dd class="mono">{{ latestOf(editing).last.sourceUrl ?? '—' }}</dd>
          <dt>源格式</dt><dd>{{ latestOf(editing).last.sourceFormat ?? '—' }}</dd>
          <dt>方式</dt><dd>{{ MODE_LABEL[latestOf(editing).last.mode] ?? latestOf(editing).last.mode }}</dd>
          <dt>保留 / 丢弃</dt><dd>{{ latestOf(editing).last.kept }} / {{ latestOf(editing).last.dropped }}</dd>
          <dt>结果</dt><dd :class="provenanceClass(editing)">{{ latestOf(editing).last.outcome === 'ok' ? '成功' : latestOf(editing).last.outcome === 'stale' ? '回源失败，发旧缓存' : '失败' }}</dd>
          <dt v-if="latestOf(editing).last.error">原因</dt><dd v-if="latestOf(editing).last.error">{{ latestOf(editing).last.error }}</dd>
        </dl>
        <table v-if="latestOf(editing).history?.length" class="prov-history">
          <thead><tr><th>时间</th><th>保留</th><th>丢弃</th><th>结果</th></tr></thead>
          <tbody>
            <tr v-for="(h, hi) in latestOf(editing).history" :key="hi">
              <td>{{ stamp(h.at) }}</td><td>{{ h.kept }}</td><td>{{ h.dropped }}</td>
              <td :class="h.outcome === 'ok' ? 'prov-ok' : h.outcome === 'stale' ? 'prov-stale' : 'prov-error'">{{ h.outcome === 'ok' ? '成功' : h.outcome === 'stale' ? '旧缓存' : '失败' }}</td>
            </tr>
          </tbody>
        </table>
      </template>
    </div>

    <label>缓存时长<select v-model.number="form.cacheTtlHours">
      <option v-for="option in TTL_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select></label>
    <p class="note">转换结果按此时长缓存；上游内容变化不会自动失效，命中不了可用「清除缓存」。</p>

    <h3>来源（可添加多个）</h3>
    <p class="note">每行填 URL 与 target；真实格式从 URL 后缀 / 内容推断，mrs 只供 mihomo、lsr 只供 Loon。</p>
    <div v-for="(source, i) in form.sources" :key="i" class="drag-item">
      <div
        class="edit-row ruleset-source swipe-row" :class="{ open: swipeOpen === `src-${i}` }"
        @dragover.prevent @drop="dropSourceAt(i)"
        @touchstart="onTouchStart(`src-${i}`, $event)"
        @touchmove="onTouchMove($event, $event.currentTarget as HTMLElement)"
        @touchend="onTouchEnd(`src-${i}`, $event, $event.currentTarget as HTMLElement)"
      >
        <div class="row-head">
          <span class="head-handle" />
          <span>地址</span>
          <span>目标</span>
          <span class="head-action" />
          <span class="head-action" />
        </div>
        <div class="row-controls swipe-target">
        <span class="handle" title="拖动排序" draggable="true" @dragstart="sourceDragIndex = i" @dragend="sourceDragIndex = null">⠿</span>
        <div class="fields">
          <input v-model="source.url" class="mono" placeholder="https://…" aria-label="URL" title="来源 URL" />
          <select v-model="source.target" aria-label="target" title="供哪个端使用">
            <option v-for="t in TARGETS" :key="t" :value="t">{{ t }}</option>
          </select>
        </div>
        <button class="mini-btn" :title="`预览第 ${i + 1} 个源的内容`" @click="previewSource(source)"><EyeIcon /></button>
        <button class="mini-btn danger only-desktop" :title="`删除第 ${i + 1} 个源`" @click="dropSource(i)"><TrashIcon /></button>
        </div>
        <button class="swipe-delete only-mobile" :title="`删除第 ${i + 1} 个源`" @click="dropSource(i)"><TrashIcon /></button>
      </div>
    </div>
    <div class="actions"><button title="添加 source" @click="addSource">＋ 添加 source</button></div>
  </EntityDrawer>

  <SheetDialog :open="previewOpen" :title="previewTitle" fill @close="previewOpen = false">
    <p v-if="previewMeta" class="note">{{ previewMeta }}</p>
    <p v-if="previewLoading" class="note">拉取中…</p>
    <pre v-if="previewBody" class="yaml-view mono">{{ previewBody }}</pre>
    <p v-else-if="!previewLoading" class="empty">没有内容。</p>
  </SheetDialog>
</template>
