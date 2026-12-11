<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import CopyPlusIcon from './CopyPlusIcon.vue';
import EntityList from './EntityList.vue';
import SearchInput from './SearchInput.vue';
import { matchesQuery, parseQuery } from '../search';
import { standardRuleSearchFields } from '../search-fields';
import { RULE_TYPES, ruleTypeLabel, ruleTypeName } from '../rule-types';
import { policyOptions } from '../policies';
import { withStaleOption } from '../reference-options';
import { askConfirm, toast } from '../notify';
import { hasIssue, statusOf, type ImpactMap } from '../impact';
import { targetBadges } from '../badges';
import { policyTargets, rulesetTargetList, standardRuleTargets, typeTargets } from '../targets';

const props = defineProps<{
  meta: any;
  save: (meta: any) => Promise<void>;
  impact?: ImpactMap;
}>();

const blank = () => ({ slug: '', name: '', type: 'domain-suffix', value: '', defaultPolicy: '', noResolve: false });
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const editing = ref<string | null>(null);
const open = ref(false);

const query = ref('');
const tokens = computed(() => parseQuery(query.value));
const allRules = computed<any[]>(() => props.meta.rules ?? []);
const matchedRules = computed(() => allRules.value.filter((r) => matchesQuery(tokens.value, standardRuleSearchFields(r))));
const items = computed(() => matchedRules.value.map((r: any) => {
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
  editing.value = key;
  fill(rule);
  open.value = true;
}
function close(): void {
  open.value = false;
  editing.value = null;
}

/**
 * 一键复刻标准规则：整条复制，仅 slug 与名称加 -copy 后缀并保证 slug 唯一；
 * 副本追加到末尾并打开编辑，与配置页复刻行为一致
 */
async function duplicate(slug: string): Promise<void> {
  const source = (props.meta.rules ?? []).find((r: any) => r.slug === slug);
  if (!source) { toast.error(`找不到标准规则 ${slug}`); return; }
  const taken = new Set((props.meta.rules ?? []).map((r: any) => String(r.slug)));
  let suffix = '-copy';
  let seq = 2;
  while (taken.has(`${slug}${suffix}`)) suffix = `-copy${seq++}`;
  const copySlug = `${slug}${suffix}`;
  const label = source.name || slug;
  if (!await askConfirm(`复刻标准规则「${label}」？将新建一条 ${copySlug}，其余内容全部复制。`)) return;
  const copy = { ...JSON.parse(JSON.stringify(source)), slug: copySlug, name: source.name ? `${source.name}${suffix}` : source.name };
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.rules = [...(next.rules ?? []), copy];
    await props.save(next);
    toast.info(`已复刻标准规则 ${copySlug}`);
    editing.value = copySlug;
    fill(copy);
    open.value = true;
  } catch { /* 错误已由父级 toast 提示 */ }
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
    close();
  } catch { /* 错误已由父级 toast 提示 */ }
}
</script>

<template>
  <EntityList
    title="标准规则库" :items="items" :selected="editing" create-label="新增标准规则"
    :empty-text="tokens.length ? '没有匹配的标准规则，换个关键词试试。' : undefined"
    @select="select" @create="create"
  >
    <template #header-extra>
      <SearchInput v-model="query" placeholder="搜索标准规则" :matched="matchedRules.length" :total="allRules.length" />
    </template>
    <template #row-extra="{ entry }">
      <button
        class="mini-btn" :title="`复刻标准规则 ${entry.title}`" aria-label="复刻标准规则"
        @click.stop="duplicate(entry.key)"
      >
        <CopyPlusIcon />
      </button>
    </template>
  </EntityList>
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
