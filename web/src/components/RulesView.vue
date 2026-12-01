<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import EntityList from './EntityList.vue';
import { RULE_TYPES, ruleTypeLabel, ruleTypeName } from '../rule-types';
import { policyOptions } from '../policies';
import { withStaleOption } from '../reference-options';
import { askConfirm, toast } from '../notify';
import { hasIssue, statusOf, type ImpactMap } from '../impact';
import { targetBadges } from '../badges';
import { standardRuleTargets } from '../targets';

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

const items = computed(() => (props.meta.rules ?? []).map((r: any) => {
  const state = statusOf(props.impact, 'rule', r.slug);
  return {
    key: String(r.slug),
    title: r.name || r.slug,
    summary: `${ruleTypeLabel(r.type)} · ${r.value}${r.defaultPolicy ? ` · 默认策略 ${r.defaultPolicy}` : ''}${r.noResolve ? ' · no-resolve' : ''}`,
    badges: [
      ruleTypeName(r.type),
      ...(state && !state.ok ? [{ text: '待校验', className: 'impact', title: state.reasons.join('；') }] : []),
    ],
  };
}));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value);
/** type=ruleset 时内容改为选择规则集（含已失效旧值） */
const rulesetOptions = computed(() => {
  const slugs = [
    ...(props.meta.rulesets ?? []).map((r: any) => r.slug),
    ...(props.meta.profiles ?? []).flatMap((p: any) => (p.localRulesets ?? []).map((r: any) => r.slug)),
  ];
  const unique = [...new Set(slugs)] as string[];
  return withStaleOption(
    unique.map((slug) => ({ value: slug, label: slug })),
    form.value,
  );
});
const isRulesetType = computed(() => form.type === 'ruleset');

const defaultPolicyOptions = computed(() => withStaleOption(policyOptions((props.meta.groups ?? []).map((g: any) => g.name), [], false), form.defaultPolicy));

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

async function save(): Promise<void> {
  if (!form.slug || !form.value) { toast.error('slug 和值必填'); return; }
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.rules = next.rules ?? [];
    const item = { ...form, ...(form.noResolve ? {} : { noResolve: false }) };
    const i = next.rules.findIndex((r: any) => r.slug === editing.value);
    if (i >= 0) next.rules[i] = item; else next.rules.push(item);
    // 标准规则的 no-resolve 与配置里引用它的规则行保持一致
    for (const profile of next.profiles ?? []) {
      for (const row of profile.rules ?? []) {
        if ('rule' in row && row.rule === item.slug) {
          if (item.noResolve) row.noResolve = true;
          else delete row.noResolve;
        }
      }
    }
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
  <EntityList title="标准规则库" :items="items" :selected="editing" create-label="新增标准规则" @select="select" @create="create" />
  <EntityDrawer
    :open="open" :title="editing ? `编辑 ${editing}` : '新增标准规则'"
    :dirty="dirty" :delete-label="editing ? '标准规则' : ''"
    :impact="statusOf(impact, 'rule', editing)" :impact-key="`rule:${editing ?? ''}`"
    @close="close" @delete="remove" @save="save"
  >
    <label>slug<input v-model="form.slug" class="mono" /></label>
    <label>名称<input v-model="form.name" /></label>
    <label>类型<select v-model="form.type" @change="form.value = ''"><option v-for="t in RULE_TYPES" :key="t.value" :value="t.value">{{ t.value === 'final' ? 'MATCH / FINAL' : ruleTypeLabel(t.value) }}</option></select></label>
    <label v-if="isRulesetType">规则集<select v-model="form.value" class="mono"><option value=""></option><option v-for="o in rulesetOptions" :key="o.value" :value="o.value">{{ o.label }}</option></select></label>
    <label v-else>内容（域名 / CIDR）<input v-model="form.value" class="mono" /></label>
    <label>默认策略（组 / 内置策略，可留空表示无默认策略）<select v-model="form.defaultPolicy" :class="{ 'bad-field': hasIssue(impact, 'rule', editing, 'defaultPolicy') || (!!form.defaultPolicy && !defaultPolicyOptions.some((p) => p.value === form.defaultPolicy)) }"><option value=""></option><option v-for="p in defaultPolicyOptions" :key="p.value" :value="p.value">{{ p.label }}</option></select></label>
    <label class="check">
      <input type="checkbox" v-model="form.noResolve" /> 默认启用 no-resolve（IP 类目标不解析域名）
    </label>
    <p class="note">标准规则在配置中只被引用；引用后其依赖的组与规则集会自动进入配置。</p>
    <p class="note">no-resolve 会写入所有引用该标准规则的配置规则行；配置里仍可单独关闭或打开。</p>
  </EntityDrawer>
</template>
