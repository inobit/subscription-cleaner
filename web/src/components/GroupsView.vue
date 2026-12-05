<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import SheetDialog from './SheetDialog.vue';
import EntityList from './EntityList.vue';
import SearchInput from './SearchInput.vue';
import { matchesQuery, parseQuery } from '../search';
import { groupSearchFields } from '../search-fields';
import TrashIcon from './TrashIcon.vue';
import DuplicateIcon from './DuplicateIcon.vue';
import SearchIcon from './SearchIcon.vue';
import TargetExtraEditor from './TargetExtraEditor.vue';
import { post } from '../api';
import { builtinOptions } from '../policies';
import { withStaleOption, type SelectOption } from '../reference-options';
import { askConfirm, toast } from '../notify';
import { hasIssue, statusOf, type ImpactMap } from '../impact';
import { targetBadges } from '../badges';
import { groupTargets } from '../targets';
import { useSwipe } from '../swipe';

const props = defineProps<{
  meta: any;
  save: (meta: any) => Promise<void>;
  impact?: ImpactMap;
}>();

const blank = () => ({ name: '', type: 'select', icon: '', testUrl: '', interval: undefined as number | undefined, tolerance: undefined as number | undefined, members: [] as any[], extra: {} as Record<string, Record<string, any>> });
const builtins = builtinOptions();
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const editing = ref<string | null>(null);
const open = ref(false);
interface FilterPreview { total: number; matched: number; names: string[] }
const previewOpen = ref(false);
const previewLoading = ref(false);
const previewData = ref<FilterPreview>({ total: 0, matched: 0, names: [] });
const previewKey = ref(0);
const dragIndex = ref<number | null>(null);

const refCount = (name: string): number =>
  (props.meta.groups ?? []).filter((g: any) => g.members?.some((m: any) => m.group === name)).length +
  (props.meta.profiles ?? []).filter((p: any) => p.groups?.some((g: any) => g.group === name)).length;

const memberLabel = (m: any): string =>
  'node' in m ? `节点 ${m.node}` : 'group' in m ? `子组 ${m.group}` : 'builtin' in m ? `内置 ${m.builtin}` : `filter ${m.filter?.include ?? ''}`;

function badMember(m: any, index: number): boolean {
  return hasIssue(props.impact, 'group', editing.value ?? form.name, 'members[].group', index)
    || ('group' in m && Boolean(m.group) && !(props.meta.groups ?? []).some((g: any) => g.name === m.group));
}

/** 该组是否（直接或间接）引用了当前编辑的组：引用它会形成环 */
function referencesGroup(name: string, target: string, seen = new Set<string>()): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  const group = (props.meta.groups ?? []).find((g: any) => g.name === name);
  for (const member of group?.members ?? []) {
    const child = 'group' in member ? String(member.group ?? '') : '';
    if (!child) continue;
    if (child === target) return true;
    if (referencesGroup(child, target, seen)) return true;
  }
  return false;
}

/** 子组候选：排除自己与所有间接引用自己的组，避免成环 */
const { openKey: swipeOpen, onTouchStart, onTouchMove, onTouchEnd } = useSwipe();

const groupChoices = computed<SelectOption[]>(() => (props.meta.groups ?? [])
  .map((g: any) => String(g.name ?? ''))
  .filter((name: string) => name && name !== editing.value && !referencesGroup(name, String(editing.value ?? '')))
  .map((name: string) => ({ value: name, label: name })));

const query = ref('');
const tokens = computed(() => parseQuery(query.value));
const allGroups = computed<any[]>(() => props.meta.groups ?? []);
const matchedGroups = computed(() => allGroups.value.filter((g) => matchesQuery(tokens.value, groupSearchFields(g))));
const items = computed(() => matchedGroups.value.map((g: any) => {
  const state = statusOf(props.impact, 'group', g.name);
  return {
    key: String(g.name),
    title: g.name,
    summary: `${g.type} · ${g.members?.length ?? 0} 个成员 · 被引用 ${refCount(g.name)} 次`,
    badges: [
      ...targetBadges(groupTargets(g)),
      ...(state && !state.ok ? [{ text: '待校验', className: 'impact', title: state.reasons.join('；') }] : []),
    ],
  };
}));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

function fill(group: any): void {
  Object.assign(form, blank(), JSON.parse(JSON.stringify(group)));
  snapshot.value = JSON.stringify(form);
  previewOpen.value = false;
}
function create(): void { editing.value = null; fill(blank()); open.value = true; }
function select(key: string): void {
  const group = (props.meta.groups ?? []).find((g: any) => g.name === key);
  if (!group) return;
  editing.value = key; fill(group); open.value = true;
}
function close(): void { open.value = false; editing.value = null; }

function addMember(kind: string): void {
  const m: any = kind === 'node' ? { node: '' }
    : kind === 'group' ? { group: '' }
      : kind === 'builtin' ? { builtin: 'DIRECT' }
        : { filter: { include: '', exclude: '' } };
  form.members.push(m); // 四种成员一律插到末尾
}
function dropMember(index: number): void {
  if (dragIndex.value === null || dragIndex.value === index) return;
  const [moved] = form.members.splice(dragIndex.value, 1);
  form.members.splice(index, 0, moved);
  dragIndex.value = null;
}
async function removeMember(index: number): Promise<void> {
  if (!await askConfirm('删除该成员？')) return;
  form.members.splice(index, 1);
}

/** 正则匹配预览：弹层列出全部命中的节点名（节点取自 nodes 表） */
async function preview(index: number): Promise<void> {
  const m = form.members[index];
  if (!m?.filter) return;
  previewKey.value = index;
  previewOpen.value = true;
  previewLoading.value = true;
  previewData.value = { total: 0, matched: 0, names: [] };
  try {
    const res = await post<any>('/preview', { scope: 'filter', include: m.filter.include, exclude: m.filter.exclude });
    previewData.value = { total: Number(res.total ?? 0), matched: Number(res.matched ?? 0), names: res.names ?? [] };
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
    previewOpen.value = false;
  } finally {
    previewLoading.value = false;
  }
}

const previewTitle = computed(() => `正则匹配 · ${previewData.value.matched}/${previewData.value.total} 个节点`);

async function save(): Promise<void> {
  if (!form.name) { toast.error('名称必填'); return; }
  try {
    const clean = JSON.parse(JSON.stringify(form));
    if (!clean.icon) delete clean.icon;
    clean.members = clean.members.filter((m: any) =>
      'node' in m ? Boolean(m.node) : 'group' in m ? Boolean(m.group) : 'builtin' in m ? Boolean(m.builtin) : Boolean(m.filter?.include || m.filter?.exclude));
    const next = JSON.parse(JSON.stringify(props.meta));
    const i = next.groups.findIndex((g: any) => g.name === editing.value);
    if (i >= 0) next.groups[i] = clean; else next.groups.push(clean);
    await props.save(next);
    toast.info('策略组已保存');
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}

/**
 * 快速复制策略组：成员 / 图标 / 测速参数 / extra 原样深拷贝，名称加 -copy 后缀并保证唯一。
 * 副本按「新增」的方式追加到末尾，是独立的一组，不改动任何已有引用
 */
async function duplicate(name: string): Promise<void> {
  const source = (props.meta.groups ?? []).find((g: any) => g.name === name);
  if (!source) { toast.error(`找不到策略组 ${name}`); return; }
  const taken = new Set((props.meta.groups ?? []).map((g: any) => String(g.name)));
  let copyName = `${name}-copy`;
  let seq = 2;
  while (taken.has(copyName)) copyName = `${name}-copy${seq++}`;
  if (!await askConfirm(`复制策略组「${name}」？将新建一组 ${copyName}，成员与参数全部复制。`)) return;
  const copy = { ...JSON.parse(JSON.stringify(source)), name: copyName };
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.groups = [...(next.groups ?? []), copy];
    await props.save(next);
    toast.info(`已复制策略组 ${copyName}`);
  } catch { /* 错误已由父级 toast 提示 */ }
}

async function remove(): Promise<void> {
  if (!editing.value || !await askConfirm(`删除策略组 ${editing.value}？`)) return;
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.groups = next.groups.filter((g: any) => g.name !== editing.value);
    await props.save(next);
    toast.info('策略组已删除');
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}
</script>

<template>
  <EntityList
    title="策略组" :items="items" :selected="editing" create-label="新增策略组"
    :empty-text="tokens.length ? '没有匹配的策略组，换个关键词试试。' : undefined"
    @select="select" @create="create"
  >
    <template #header-extra>
      <SearchInput v-model="query" placeholder="搜索策略组" :matched="matchedGroups.length" :total="allGroups.length" />
    </template>
    <template #row-extra="{ entry }">
      <button
        class="mini-btn" :title="`复制策略组 ${entry.title}`" aria-label="复制策略组"
        @click.stop="duplicate(entry.title)"
      >
        <DuplicateIcon />
      </button>
    </template>
  </EntityList>
  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增策略组'"
    :dirty="dirty" :delete-label="editing ? '策略组' : ''"
    :impact="statusOf(impact, 'group', editing)" :impact-key="`group:${editing ?? ''}`"
    @close="close" @delete="remove" @save="save"
  >
    <label>名称<input v-model="form.name" /></label>
    <div class="two">
      <label>类型<select v-model="form.type"><option>select</option><option>url-test</option><option>fallback</option></select></label>
      <label>testUrl<input v-model="form.testUrl" /></label>
    </div>
    <label>图标 URL（mihomo 输出 icon，Loon 输出 img-url）<input v-model="form.icon" class="mono" placeholder="https://…/icon.png" /></label>
    <div class="two">
      <label>interval<input v-model.number="form.interval" type="number" /></label>
      <label>tolerance<input v-model.number="form.tolerance" type="number" /></label>
    </div>
    <TargetExtraEditor v-model="form.extra" />

    <h3>成员（有序）</h3>
    <p class="note">拖动左侧手柄排序；filter 的实时匹配结果直接显示在该成员行内。</p>
    <div v-for="(m, i) in form.members" :key="i" class="drag-item">
      <div
        class="edit-row member-row swipe-row"
        :class="{ dragging: dragIndex === i, open: swipeOpen === `member-${i}`, 'filter-row': 'filter' in m }"
        :style="{ '--cols': 'filter' in m ? 3 : 1 }" @dragover.prevent @drop="dropMember(i)"
        @touchstart="onTouchStart(`member-${i}`, $event)"
        @touchmove="onTouchMove($event, $event.currentTarget as HTMLElement)"
        @touchend="onTouchEnd(`member-${i}`, $event, $event.currentTarget as HTMLElement)"
      >
        <div class="row-head">
          <span class="head-handle" />
          <span>{{ 'node' in m ? '节点名' : 'group' in m ? '子组' : 'builtin' in m ? '内置策略' : 'include' }}</span>
          <template v-if="'filter' in m"><span>exclude</span><span /></template>
          <span class="head-action" />
        </div>
        <div class="row-controls swipe-target">
        <span class="handle" title="拖动排序" draggable="true" @dragstart="dragIndex = i" @dragend="dragIndex = null">⠿</span>
        <div class="fields">
          <template v-if="'node' in m">
            <input v-model="m.node" class="wide" placeholder="节点全名" aria-label="节点名" title="节点名" />
          </template>
          <template v-else-if="'group' in m">
            <select v-model="m.group" class="wide" aria-label="子组" title="子组" :class="{ 'bad-field': badMember(m, i) }">
              <option value="">选择策略组</option>
              <option v-for="opt in withStaleOption(groupChoices, m.group, (v) => `旧值：${v}（会形成环，请更换）`)" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </template>
          <template v-else-if="'builtin' in m">
            <select v-model="m.builtin" class="wide" aria-label="内置策略" title="内置策略">
              <option v-for="p in withStaleOption(builtins, m.builtin)" :key="p.value" :value="p.value">{{ p.label }}</option>
            </select>
          </template>
          <template v-else>
            <input v-model="m.filter.include" class="mono" placeholder="(?i)^master.*(港|HK)" aria-label="include" title="include 正则" />
            <input v-model="m.filter.exclude" class="mono" placeholder="中转" aria-label="exclude" title="exclude 正则" />
            <button class="mini-btn" title="实时匹配" @click="preview(i)"><SearchIcon /></button>

          </template>
        </div>
        <button class="mini-btn danger only-desktop" title="删除成员" @click="removeMember(i)"><TrashIcon /></button>
        </div>
        <button class="swipe-delete only-mobile" title="删除成员" @click="removeMember(i)"><TrashIcon /></button>
      </div>
    </div>
    <div class="actions">
      <button @click="addMember('node')">＋ 节点</button>
      <button @click="addMember('group')">＋ 子组</button>
      <button @click="addMember('builtin')">＋ 内置</button>
      <button @click="addMember('filter')">＋ filter</button>
    </div>
  </EntityDrawer>

  <SheetDialog :open="previewOpen" :title="previewTitle" fill @close="previewOpen = false">
    <p v-if="previewLoading" class="note">匹配中…</p>
    <template v-else>
      <p v-if="!previewData.matched" class="note">没有匹配到任何节点，请检查 include / exclude 正则。</p>
      <ul v-else class="preview-list mono">
        <li v-for="name in previewData.names" :key="name">{{ name }}</li>
      </ul>
    </template>
  </SheetDialog>
</template>
