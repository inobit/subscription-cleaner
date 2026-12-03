<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import EntityList from './EntityList.vue';
import MoveToolbar from './MoveToolbar.vue';
import { RULE_TYPES, ruleTypeLabel, ruleTypeName } from '../rule-types';
import { policyOptions } from '../policies';
import { withStaleOption } from '../reference-options';
import { askConfirm, toast } from '../notify';
import { hasIssue, statusOf, type ImpactMap } from '../impact';
import { targetBadges } from '../badges';
import { moveInArray } from '../list-order';
import { policyTargets, rulesetTargetList, standardRuleTargets, typeTargets } from '../targets';

const props = defineProps<{
  meta: any;
  save: (meta: any, options?: { silent?: boolean }) => Promise<void>;
  impact?: ImpactMap;
}>();

const blank = () => ({ slug: '', name: '', type: 'domain-suffix', value: '', defaultPolicy: '', noResolve: false });
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const editing = ref<string | null>(null);
const open = ref(false);
const listRef = ref<InstanceType<typeof EntityList> | null>(null);
/** 列表选中行：独立于抽屉（关掉抽屉仍保留选中与排序按钮） */
const activeKey = ref<string | null>(null);
const moving = ref(false);

const items = computed(() => (props.meta.rules ?? []).map((r: any) => {
  const state = statusOf(props.impact, 'rule', r.slug);
  return {
    key: String(r.slug),
    title: r.name || r.slug,
    summary: `${ruleTypeLabel(r.type)} · ${r.value}${r.defaultPolicy ? ` · 默认策略 ${r.defaultPolicy}` : ''}${r.noResolve ? ' · no-resolve' : ''}`,
    badges: [
      ruleTypeName(r.type),
      ...targetBadges(standardRuleTargets(r, props.meta)),
      ...(state && !state.ok ? [{ text: '待校验', className: 'impact', title: state.reasons.join('；') }] : []),
    ],
  };
}));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);

const ruleKeys = computed<string[]>(() => (props.meta.rules ?? []).map((r: any) => String(r.slug)));
const activeIndex = computed(() => (activeKey.value === null ? -1 : ruleKeys.value.indexOf(activeKey.value)));
const canUp = computed(() => activeIndex.value > 0);
const canDown = computed(() => activeIndex.value >= 0 && activeIndex.value < ruleKeys.value.length - 1);
const activeLabel = computed(() => {
  const rule = (props.meta.rules ?? []).find((r: any) => String(r.slug) === activeKey.value);
  return rule ? String(rule.name || rule.slug) : '';
});

/** 浮动工具条的纵向位置：跟着选中行走，滚动 / 窗口尺寸变化时重算 */
const toolbarTop = ref<number | null>(null);
/** 工具条水平位置：贴住内容列的右边缘（宽屏下右侧还有记录栏） */
const toolbarRight = ref<number | null>(null);
function syncToolbarTop(): void {
  if (!activeKey.value) { toolbarTop.value = null; toolbarRight.value = null; return; }
  const row = document.querySelector<HTMLElement>(`.entity-list .entity-row[data-key="${CSS.escape(activeKey.value)}"]`);
  if (!row) return;
  const rect = row.getBoundingClientRect();
  const center = rect.top + rect.height / 2;
  const min = 200;
  const max = window.innerHeight - 120;
  toolbarTop.value = Math.round(Math.min(Math.max(center, min), Math.max(min, max)));
  toolbarRight.value = Math.max(12, Math.round(window.innerWidth - rect.right));
}

watch(activeKey, async () => { await nextTick(); syncToolbarTop(); });
onMounted(() => {
  window.addEventListener('scroll', syncToolbarTop, { passive: true });
  window.addEventListener('resize', syncToolbarTop);
});
onUnmounted(() => {
  window.removeEventListener('scroll', syncToolbarTop);
  window.removeEventListener('resize', syncToolbarTop);
});

/** 级联：类型决定候选 target，规则集与策略只能从交集里选 */
const typeScope = computed(() => typeTargets(form.type));
const rulesetScope = computed(() => {
  if (form.type !== 'ruleset') return typeScope.value;
  const rs = (props.meta.rulesets ?? []).find((r: any) => r.slug === form.value);
  if (!rs) return [];
  return typeScope.value.filter((t) => rulesetTargetList(rs.sources).includes(t));
});
const policyScope = computed(() => {
  if (!form.defaultPolicy) return rulesetScope.value;
  const allowed = policyTargets(form.defaultPolicy, props.meta.groups ?? []);
  return rulesetScope.value.filter((t) => allowed.includes(t));
});
/** type=ruleset 时内容改为选择规则集（含已失效旧值） */
const rulesetOptions = computed(() => {
  const usable = (props.meta.rulesets ?? []).filter((r: any) =>
    rulesetTargetList(r.sources).some((t) => typeScope.value.includes(t)));
  return withStaleOption(
    usable.map((r: any) => ({ value: r.slug, label: r.slug })),
    form.value,
  );
});
const isRulesetType = computed(() => form.type === 'ruleset');
/** 只有这些类型的目标需要解析域名，才提供 no-resolve */
const NO_RESOLVE_TYPES = new Set(['ip-cidr', 'ip-cidr6', 'ip-suffix', 'ip-asn', 'geoip', 'ruleset']);
const supportsNoResolve = computed(() => NO_RESOLVE_TYPES.has(form.type));

const defaultPolicyOptions = computed(() => {
  const all = policyOptions((props.meta.groups ?? []).map((g: any) => g.name), [], false);
  const usable = all.filter((p: any) =>
    p.value === '' || policyTargets(p.value, props.meta.groups ?? []).some((t) => rulesetScope.value.includes(t)));
  return withStaleOption(usable, form.defaultPolicy);
});

function fill(rule: any): void {
  Object.assign(form, blank(), rule);
  snapshot.value = JSON.stringify(form);
}
function create(): void {
  editing.value = null;
  fill(blank());
  open.value = true;
}
function select(key: string): void {
  const rule = (props.meta.rules ?? []).find((r: any) => r.slug === key);
  if (!rule) return;
  activeKey.value = key;
  editing.value = key;
  fill(rule);
  open.value = true;
}
function close(): void {
  open.value = false;
  editing.value = null;
}
function deselect(): void { activeKey.value = null; }

/**
 * 上下移动选中的规则：整份 meta 重存（rules 落库顺序即数组顺序），保存后滚回选中行
 * 重排不改任何实体内容，因此静默保存，不弹「已保存 / 没有待校验」的提示
 */
async function move(delta: -1 | 1): Promise<void> {
  const index = activeIndex.value;
  const target = index + delta;
  const key = activeKey.value;
  if (!key || index < 0 || target < 0 || target >= ruleKeys.value.length || moving.value) return;
  moving.value = true;
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    const rules = moveInArray(next.rules as any[], index, delta);
    if (!rules) return;
    next.rules = rules;
    await props.save(next, { silent: true });
    await listRef.value?.scrollToKey(key);
  } catch { /* 错误已由父级 toast 提示 */ } finally {
    moving.value = false;
  }
}

async function save(): Promise<void> {
  if (!form.slug || !form.value) { toast.error('slug 和值必填'); return; }
  if (!typeScope.value.length) { toast.error('该类型没有任何 target 支持'); return; }
  if (!rulesetScope.value.length) { toast.error('所选规则集与类型没有共同 target'); return; }
  if (!policyScope.value.length) { toast.error('所选策略与类型/规则集没有共同 target'); return; }
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.rules = next.rules ?? [];
    const item = { ...form, noResolve: supportsNoResolve.value ? Boolean(form.noResolve) : false };
    const i = next.rules.findIndex((r: any) => r.slug === editing.value);
    if (i >= 0) next.rules[i] = item; else next.rules.push(item);
    await props.save(next);
    toast.info('标准规则已保存');
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}

async function remove(): Promise<void> {
  if (!editing.value || !await askConfirm(`删除标准规则 ${editing.value}？`)) return;
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.rules = (next.rules ?? []).filter((r: any) => r.slug !== editing.value);
    await props.save(next);
    toast.info('标准规则已删除');
    if (activeKey.value === editing.value) activeKey.value = null;
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}
</script>

<template>
  <EntityList
    ref="listRef" title="标准规则库" :items="items"
    :selected="editing" :active-key="activeKey"
    create-label="新增标准规则" @select="select" @create="create"
  />
  <MoveToolbar
    v-if="activeKey" :label="activeLabel" :busy="moving" :top="toolbarTop" :right="toolbarRight"
    :can-up="canUp" :can-down="canDown"
    @up="move(-1)" @down="move(1)" @close="deselect"
  />
  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增标准规则'"
    :dirty="dirty" :delete-label="editing ? '标准规则' : ''"
    :impact="statusOf(impact, 'rule', editing)" :impact-key="`rule:${editing ?? ''}`"
    @close="close" @delete="remove" @save="save"
  >
    <label>slug<input v-model="form.slug" class="mono" placeholder="小写字母、数字、- _ .，如 corp-domain" :class="{ 'bad-field': hasIssue(impact, 'rule', editing, 'slug') }" /></label>
    <label>名称<input v-model="form.name" /></label>
    <label>类型<select v-model="form.type" @change="form.value = ''"><option v-for="t in RULE_TYPES" :key="t.value" :value="t.value">{{ t.value === 'final' ? 'MATCH / FINAL' : ruleTypeLabel(t.value) }}</option></select></label>
    <label v-if="isRulesetType">规则集<select v-model="form.value" class="mono"><option value=""></option><option v-for="o in rulesetOptions" :key="o.value" :value="o.value">{{ o.label }}</option></select></label>
    <label v-else>内容（域名 / CIDR）<input v-model="form.value" class="mono" /></label>
    <label>默认策略（组 / 内置策略，可留空表示无默认策略）<select v-model="form.defaultPolicy" :class="{ 'bad-field': hasIssue(impact, 'rule', editing, 'defaultPolicy') || (!!form.defaultPolicy && !defaultPolicyOptions.some((p) => p.value === form.defaultPolicy)) }"><option value=""></option><option v-for="p in defaultPolicyOptions" :key="p.value" :value="p.value">{{ p.label }}</option></select></label>
    <label v-if="supportsNoResolve" class="check"><input type="checkbox" v-model="form.noResolve" /> no-resolve</label>
    <div class="target-scope">
      <span class="muted">适用 target</span>
      <span v-for="badge in targetBadges(policyScope)" :key="badge.text" :class="badge.className" :title="badge.title">{{ badge.text }}</span>
    </div>
  </EntityDrawer>
</template>
