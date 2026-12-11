<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import TrashIcon from './TrashIcon.vue';
import SearchIcon from './SearchIcon.vue';
import MoveToolbar from './MoveToolbar.vue';
import SearchInput from './SearchInput.vue';
import { matchesQuery, parseQuery } from '../search';
import { profileRuleSearchFields } from '../search-fields';
import CopyButton from './CopyButton.vue';
import LinkTokenInput from './LinkTokenInput.vue';
import { currentLinkToken, linkToken } from '../token-store';
import TargetExtraEditor from './TargetExtraEditor.vue';
import { ApiError, api, post } from '../api';
import { inlineToRule, ruleTypeLabel, ruleTypeName, ruleTypesForTarget } from '../rule-types';
import { builtinOptions, policyOptions, withCurrent } from '../policies';
import { useSwipe } from '../swipe';
import { withStaleOption, type SelectOption } from '../reference-options';
import { builtinTargets, finalRuleName, groupTargets, isBuiltin, standardRuleTargets } from '../targets';
import { rulesetFeasible, type RuleTarget } from '../rule-sources';
import { askConfirm, toast } from '../notify';
import { profileNameProblem } from '../slug';
import { hasIssue, statusOf, uniqueReasons, type ImpactMap } from '../impact';
import { moveInArray } from '../list-order';

const props = defineProps<{
  meta: any;
  profile: any | null;
  save: (meta: any) => Promise<void>;
  impactMap?: ImpactMap;
  impactKey?: string;
  token?: string;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
  (e: 'preview', payload: { text: string; title: string; filename: string; problems?: string[]; warnings?: string[] }): void;
}>();

const currentTarget = computed<RuleTarget>(() => form.value.target as RuleTarget);
const typeOptions = computed(() => ruleTypesForTarget(currentTarget.value));
const builtinChoices = computed(() => builtinOptions(currentTarget.value));

const LOON_DEFAULT_EXTRA = {
  udp: true, 'block-quic': true, 'fast-open': false, 'skip-cert-verify': 'default',
} as Record<string, string | number | boolean>;
const blank = () => ({
  name: '', target: 'mihomo' as RuleTarget, base: '',
  localGroups: [] as any[], rules: [] as any[],
  extra: {} as Record<string, Record<string, string | number | boolean>>,
});
const form = ref(blank());
const snapshot = ref(JSON.stringify(blank()));
const dragIndex = ref<number | null>(null);
const memberDragIndex = ref<number | null>(null);
const nodeNames = ref<string[]>([]);
const saveIssues = ref<Array<{ fieldPath: string; rowIndex?: number; reason: string }>>([]);
const { openKey: swipeOpen, onTouchStart, onTouchMove, onTouchEnd } = useSwipe();

/** 规则列表当前选中的行（form.rules 下标）：选中才显示上下移动按钮 */
const activeRule = ref<number | null>(null);
const toolbarPos = ref<{ top: number; right: number } | null>(null);

function normalize(r: any): any {
  if ('final' in r || r.type === 'final') return { kind: 'final', final: r.final ?? r.value };
  if ('rule' in r) return { kind: 'standard', rule: r.rule, policy: r.policy ?? '', noResolve: Boolean(r.noResolve) };
  if ('ruleset' in r) return { kind: 'ruleset', ruleset: r.ruleset, policy: r.policy ?? '', noResolve: Boolean(r.noResolve), name: r.name ?? '' };
  if ('type' in r) return { kind: 'direct', type: r.type, value: r.value, policy: r.policy ?? '', noResolve: Boolean(r.noResolve), name: r.name ?? '' };
  const direct = inlineToRule(r.inline ?? '');
  return { kind: 'direct', ...direct };
}

/** no-resolve 只对 IP 类目标与规则集有意义，其它类型不显示开关 */
const NO_RESOLVE_TYPES = new Set(['ip-cidr', 'ip-cidr6', 'ip-suffix', 'ip-asn', 'geoip', 'ruleset']);
function supportsNoResolve(r: any): boolean {
  if (r.kind === 'ruleset') return true;
  if (r.kind === 'direct') return NO_RESOLVE_TYPES.has(r.type);
  if (r.kind === 'standard') {
    const rule = (props.meta.rules ?? []).find((x: any) => x.slug === r.rule);
    return Boolean(rule && NO_RESOLVE_TYPES.has(rule.type));
  }
  return false;
}

const dirty = computed(() => JSON.stringify(form.value) !== snapshot.value);
const policyOpts = computed(() => {
  const groups = [...(props.meta.groups ?? []), ...form.value.localGroups]
    .filter((g: any) => groupTargets(g).includes(currentTarget.value))
    .map((g: any) => String(g.name));
  return policyOptions(groups, nodeNames.value, true, currentTarget.value);
});
const finalName = computed(() => finalRuleName(form.value.target));
/** 预览用的标题与文件名；QX 习惯以 .conf 后缀整份导入 */
const PREVIEW_TITLE: Record<RuleTarget, string> = {
  mihomo: 'mihomo YAML',
  loon: 'Loon conf',
  qx: 'Quantumult X conf',
};
const PREVIEW_FILENAME: Record<RuleTarget, string> = {
  mihomo: 'config.yaml',
  loon: 'config.lcf',
  qx: 'config.conf',
};
const TOKEN_PLACEHOLDER = '<your api token>';
/** 链接前缀固定（不可编辑），只有 token 部分允许用户改 */
/** 名称即下载链接路径段：slug 规范 + 保留字 + 全局唯一（唯一性由保存接口校验） */
const nameProblem = computed(() => profileNameProblem(form.value.name));
/** 链接按配置名寻址；名称为空时给个占位，避免拼出 /undefined */
const linkPrefix = computed(() => `${location.origin}/${form.value.name || '<配置名>'}?token=`);
const downloadUrl = computed(() => `${linkPrefix.value}${currentLinkToken()}`);
const normalRows = computed(() => form.value.rules.map((r, i) => ({ r, i })).filter(({ r }) => r.kind !== 'final'));
/** 规则列表搜索：只裁剪展示，保存/移动仍按 form.rules 的真实下标 */
const ruleQuery = ref('');
const ruleTokens = computed(() => parseQuery(ruleQuery.value));
const filteringRules = computed(() => ruleTokens.value.length > 0);
const visibleRows = computed(() => (filteringRules.value
  ? normalRows.value.filter(({ r }) => matchesQuery(ruleTokens.value, profileRuleSearchFields(r, props.meta)))
  : normalRows.value));
const finalRow = computed(() => form.value.rules.find((r: any) => r.kind === 'final'));
/** 选中行在非 final 规则里的序号，用来判断能否上移 / 下移 */
const activePos = computed(() => normalRows.value.findIndex(({ i }) => i === activeRule.value));
const canMoveUp = computed(() => activePos.value > 0);
const canMoveDown = computed(() => activePos.value >= 0 && activePos.value < normalRows.value.length - 1);
const impactStatus = computed(() => statusOf(props.impactMap, 'profile', props.profile?.name));
const finalIndex = computed(() => form.value.rules.findIndex((r: any) => r.kind === 'final'));
watch(() => form.value.target, () => { void loadNodes(); });
const availableStandardRules = computed(() => (props.meta.rules ?? []).filter((r: any) =>
  standardRuleTargets(r, props.meta).includes(currentTarget.value)));
const rulesetOptions = computed<SelectOption[]>(() => [
  ...(props.meta.rulesets ?? []),
].filter((r: any) => rulesetFeasible(r, currentTarget.value)).map((r: any) => ({
  value: String(r.slug), label: String(r.name || r.slug),
})));
function rulesetChoices(current?: string): SelectOption[] {
  return withStaleOption(rulesetOptions.value, current ?? '');
}
function typeChoices(row: any): SelectOption[] {
  const current = row.kind === 'ruleset' ? 'ruleset' : row.type;
  return withStaleOption(typeOptions.value, current ?? '', (value) => `旧值：${value}（当前 target 不支持）`);
}
function policyChoices(current?: string): SelectOption[] {
  return withStaleOption(policyOpts.value, current ?? '');
}
function groupChoices(current: any): SelectOption[] {
  const options: SelectOption[] = [...new Set([
    ...(props.meta.groups ?? []).map((g: any) => String(g.name)),
    ...form.value.localGroups.filter((g) => g !== current).map((g) => String(g.name || '')),
  ].filter(Boolean))].map((value) => ({ value, label: value }));
  return withStaleOption(options, current?.group ?? '');
}

function initialize(profile: any | null): void {
  ruleQuery.value = '';
  const next = blank();
  if (profile) Object.assign(next, JSON.parse(JSON.stringify(profile)));
  next.localGroups = (profile?.localGroups ?? []).map((g: any) => ({ ...g, members: g.members ?? [], extra: g.extra ?? {} }));
  next.extra = JSON.parse(JSON.stringify(profile?.extra ?? {}));
  if (next.target === 'loon' && !next.extra.loon) next.extra.loon = { ...LOON_DEFAULT_EXTRA };
  const normalized = (profile?.rules ?? []).map(normalize);
  next.rules = [...normalized.filter((r: any) => r.kind !== 'final'), ...normalized.filter((r: any) => r.kind === 'final')];
  if (!next.rules.some((r: any) => r.kind === 'final')) next.rules.push({ kind: 'final', final: 'DIRECT' });
  form.value = next;
  snapshot.value = JSON.stringify(next);
  saveIssues.value = [];
  dragIndex.value = null;
  memberDragIndex.value = null;
  activeRule.value = null;
  toolbarPos.value = null;
}

async function loadNodes(): Promise<void> {
  try { nodeNames.value = (await api<any>(`/node-names?target=${form.value.target}`)).names ?? []; }
  catch { nodeNames.value = []; }
}
onMounted(() => { initialize(props.profile); void loadNodes(); });

function selectedPolicy(policy: string) { return policyChoices(policy ?? ''); }
function issue(fieldPath: string, rowIndex?: number): boolean {
  return hasIssue(props.impactMap, 'profile', props.profile?.name, fieldPath, rowIndex)
    || saveIssues.value.some((i) => i.fieldPath === fieldPath && (rowIndex === undefined || i.rowIndex === rowIndex));
}
function badRuleField(field: 'ruleset' | 'rule' | 'policy', rowIndex?: number): boolean {
  return issue(`rules[].${field}`, rowIndex);
}
function badLocalGroup(gi: number | string, mi: number | string): boolean {
  gi = Number(gi); mi = Number(mi);
  return issue(`localGroups[${gi}].members[].group`, mi);
}
function badPolicy(policy?: string, rowIndex?: number): boolean {
  return issue('rules[].policy', rowIndex) || (Boolean(policy) && !policyOpts.value.some((o) => o.value === policy));
}
function badRuleset(slug?: string): boolean {
  if (!slug) return false;
  const found = (props.meta.rulesets ?? []).find((r: any) => r.slug === slug);
  return !found || !rulesetFeasible(found, form.value.target as RuleTarget);
}
function badType(row: any): boolean {
  const current = row.kind === 'ruleset' ? 'ruleset' : row.type;
  return Boolean(current) && !typeOptions.value.some((t) => t.value === current);
}
function badStandard(slug?: string): boolean { return Boolean(slug) && !(props.meta.rules ?? []).some((r: any) => r.slug === slug); }
function badGroup(name?: string): boolean {
  return Boolean(name) && ![...(props.meta.groups ?? []).map((g: any) => g.name), ...form.value.localGroups.map((g: any) => g.name)].includes(name);
}
/** 该 target 的远程规则段是否需要名称；Loon 的 [Remote Rule] 与 QX 的 [filter_remote] 都用 tag */
const needsTag = computed(() => currentTarget.value === 'loon' || currentTarget.value === 'qx');

/** 规则行是否落在远程规则段（只有 Loon / QX 有 tag 概念） */
function supportsTag(r: any): boolean {
  if (r.kind === 'ruleset') return true;
  if (r.kind === 'direct') return r.type === 'ruleset';
  if (r.kind === 'standard') {
    const rule = (props.meta.rules ?? []).find((x: any) => x.slug === r.rule);
    return rule?.type === 'ruleset';
  }
  return false;
}

/** 标准规则行在“名称”列展示的值：直接带出标准规则库里的名称 */
function standardTagValue(r: any): string {
  const rule = (props.meta.rules ?? []).find((x: any) => x.slug === r.rule);
  return rule ? String(rule.name || rule.slug) : '';
}

/** 标准规则被删除后，内容列仍保留原来的引用，避免只剩一个空红框 */
function standardContent(r: any): string {
  if (standardMissing(r.rule)) return `旧值：${r.rule}`;
  const rule = (props.meta.rules ?? []).find((x: any) => x.slug === r.rule);
  return String(rule?.value ?? '');
}

function standardName(slug: string): string {
  const found = (props.meta.rules ?? []).find((r: any) => r.slug === slug);
  return found ? String(found.name || slug) : `旧值：${slug}（已失效）`;
}

function addLocalGroup(): void { form.value.localGroups.push({ name: '', type: 'select', members: [], extra: {} }); }
function addMember(group: any, kind: string): void {
  const m: any = kind === 'node' ? { node: '' }
    : kind === 'group' ? { group: '' }
      : kind === 'builtin' ? { builtin: 'DIRECT' }
        : { filter: { include: '', exclude: '' } };
  group.members.push(m);
}
async function dropLocalMember(group: any, index: number | string): Promise<void> {
  if (!await askConfirm('删除该成员？')) return;
  group.members.splice(Number(index), 1);
}
/** 删除整个本配置专用策略组（成员与 extra 会一并消失） */
async function dropLocalGroup(index: number): Promise<void> {
  const name = form.value.localGroups[index]?.name;
  if (!await askConfirm(`删除本配置策略组「${name || index + 1}」？其成员与 extra 会一并移除。`)) return;
  form.value.localGroups.splice(index, 1);
}
async function removeRule(index: number): Promise<void> {
  if (!await askConfirm('删除这条规则？')) return;
  form.value.rules.splice(index, 1);
  activeRule.value = null;
  toolbarPos.value = null;
}
function moveLocalMember(group: any, index: number | string): void {
  index = Number(index);
  if (memberDragIndex.value === null || memberDragIndex.value === index) return;
  const [moved] = group.members.splice(memberDragIndex.value, 1);
  group.members.splice(index, 0, moved);
  memberDragIndex.value = null;
  saveIssues.value = [];
}
async function previewFilter(member: any): Promise<void> {
  try {
    const res = await post<any>('/preview', { scope: 'filter', include: member.filter.include, exclude: member.filter.exclude });
    if (res.matched === 0) toast.warn('没有匹配到任何节点，请检查 include / exclude 正则');
    else toast.info(`命中 ${res.matched}/${res.total}：${(res.names ?? []).slice(0, 5).join(', ')}`);
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

function addRule(): void {
  form.value.rules.unshift({ kind: 'direct', type: 'domain-suffix', value: '', policy: 'DIRECT' });
  activeRule.value = null;
  toolbarPos.value = null;
}
function changeType(row: any, type: string): void {
  if (type === 'ruleset') {
    Object.assign(row, { kind: 'ruleset', ruleset: row.value ?? row.ruleset ?? '', policy: row.policy ?? '' });
    if (needsTag.value && !row.name) row.name = String(row.ruleset ?? '');
  } else {
    Object.assign(row, { kind: 'direct', type, value: row.value ?? '', policy: row.policy ?? '' });
    if (!NO_RESOLVE_TYPES.has(type)) row.noResolve = false;
  }
}
function changeRuleset(row: any, slug: string): void {
  row.ruleset = slug;
  row.value = slug;
  if (needsTag.value && !row.name) row.name = slug;
}
function dropRule(index: number): void {
  if (filteringRules.value) return;
  if (dragIndex.value === null) return;
  const rows = form.value.rules.filter((r: any) => r.kind !== 'final');
  if (dragIndex.value === index || dragIndex.value >= rows.length || index >= rows.length) return;
  const [moved] = rows.splice(dragIndex.value, 1);
  rows.splice(index, 0, moved);
  const finals = form.value.rules.filter((r: any) => r.kind === 'final');
  form.value.rules.splice(0, form.value.rules.length, ...rows, ...finals);
  dragIndex.value = null;
  activeRule.value = null;
  toolbarPos.value = null;
}

/** 选中行对应的 DOM（移动后下标会变，所以每次现查） */
function activeRowEl(): HTMLElement | null {
  if (activeRule.value === null) return null;
  return document.querySelector<HTMLElement>(`.config-editor .edit-row[data-rule-i="${activeRule.value}"]`);
}

/** 工具条贴在选中行右端（上下移动时视角跟随） */
function syncToolbar(): void {
  const row = activeRowEl();
  if (!row) { toolbarPos.value = null; return; }
  const rect = row.getBoundingClientRect();
  const center = rect.top + rect.height / 2;
  const min = 200;
  const max = window.innerHeight - 100;
  toolbarPos.value = {
    top: Math.round(Math.min(Math.max(center, min), Math.max(min, max))),
    right: Math.max(12, Math.round(window.innerWidth - rect.right)),
  };
}

/** 把选中的行滚回视野内（吸顶的 appbar / page-header 与吸底保存栏会遮住行，所以自己算区间） */
function revealActive(): void {
  const row = activeRowEl();
  if (!row) return;
  const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 58;
  const top = headerH + 56;
  const bottom = window.innerHeight - (window.matchMedia('(max-width: 899px)').matches ? 104 : 64);
  const rect = row.getBoundingClientRect();
  const delta = rect.top < top ? rect.top - top : rect.bottom > bottom ? rect.bottom - bottom : 0;
  if (delta) window.scrollBy({ top: delta, behavior: 'smooth' });
}

function selectRule(index: number): void {
  activeRule.value = index;
  void nextTick(syncToolbar);
}

/** 和上下相邻的非 final 规则互换位置；只改本地 form，跟其它字段一起保存 */
function moveRule(delta: -1 | 1): void {
  if (filteringRules.value) return;
  const pos = activePos.value;
  const rows = form.value.rules.filter((r: any) => r.kind !== 'final');
  const next = moveInArray(rows, pos, delta);
  if (!next) return;
  const finals = form.value.rules.filter((r: any) => r.kind === 'final');
  form.value.rules.splice(0, form.value.rules.length, ...next, ...finals);
  activeRule.value = pos + delta;
  void nextTick(() => { syncToolbar(); revealActive(); });
}

/** 点到别处就取消选中，按钮随之消失 */
function onDocPointerDown(event: Event): void {
  if (activeRule.value === null) return;
  const target = event.target as HTMLElement | null;
  if (!target) return;
  if (target.closest('.move-toolbar')) return;
  if (target.closest(`.edit-row[data-rule-i="${activeRule.value}"]`)) return;
  activeRule.value = null;
  toolbarPos.value = null;
}

function onDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && activeRule.value !== null) {
    activeRule.value = null;
    toolbarPos.value = null;
  }
}

onMounted(() => {
  window.addEventListener('scroll', syncToolbar, { passive: true });
  window.addEventListener('resize', syncToolbar);
  window.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('keydown', onDocKeydown);
});
onUnmounted(() => {
  window.removeEventListener('scroll', syncToolbar);
  window.removeEventListener('resize', syncToolbar);
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  window.removeEventListener('keydown', onDocKeydown);
});

function standardEnabled(slug: string): boolean {
  return form.value.rules.some((r: any) => r.kind === 'standard' && r.rule === slug);
}
function toggleStandard(rule: any): void {
  activeRule.value = null;
  toolbarPos.value = null;
  if (standardEnabled(rule.slug)) form.value.rules = form.value.rules.filter((r: any) => !(r.kind === 'standard' && r.rule === rule.slug));
  else form.value.rules.unshift({
    kind: 'standard',
    rule: rule.slug,
    policy: rule.defaultPolicy ?? '',
    noResolve: Boolean(rule.noResolve),
  });
}
function standardMissing(slug: string): boolean {
  return !(props.meta.rules ?? []).some((r: any) => r.slug === slug);
}

function typeOf(row: any): string {
  if (row.kind === 'final') return finalName.value;
  if (row.kind === 'ruleset') return 'RULE-SET';
  if (row.kind === 'standard') {
    const rule = (props.meta.rules ?? []).find((r: any) => r.slug === row.rule);
    return rule ? ruleTypeLabel(rule.type) : '';
  }
  return ruleTypeLabel(row.type);
}

function build(): any {

  const rows = form.value.rules.filter((r: any) => r.kind !== 'final');
  const finals = form.value.rules.filter((r: any) => r.kind === 'final');
  const rules = [...rows, ...finals].map((r: any) => {
    const nr = r.noResolve ? { noResolve: true } : {};
    const tag = r.name?.trim() ? { name: r.name.trim() } : {};
    if (r.kind === 'ruleset') return { ruleset: r.ruleset, policy: r.policy, ...nr, ...tag };
    // 标准规则行只允许改策略与 no-resolve，名称（tag）使用时从标准规则库取
    if (r.kind === 'standard') return { rule: r.rule, ...(r.policy ? { policy: r.policy } : {}), ...nr };
    if (r.kind === 'direct') return { type: r.type, value: r.value, ...(r.policy ? { policy: r.policy } : {}), ...nr, ...tag };
    return { final: r.final };
  });
  const localGroups = form.value.localGroups
    .filter((g: any) => Boolean(g.name))
    .map((g: any) => ({
      ...g,
      members: (g.members ?? []).filter((m: any) =>
        'node' in m ? Boolean(m.node) : 'group' in m ? Boolean(m.group) : 'builtin' in m ? Boolean(m.builtin) : Boolean(m.filter?.include || m.filter?.exclude)),
    }));
  return {
    name: form.value.name, target: form.value.target, base: form.value.base, extra: form.value.extra,
    groups: [], localGroups, rules,
  };
}

async function save(): Promise<void> {
  if (!form.value.name) { toast.error('配置名称必填'); return; }
  try {
    const profile = build();
    const next = JSON.parse(JSON.stringify(props.meta));
    const i = next.profiles.findIndex((p: any) => p.name === props.profile?.name);
    if (i >= 0) next.profiles[i] = profile;
    else {
      const duplicate = next.profiles.findIndex((p: any) => p.name === profile.name);
      if (duplicate >= 0) next.profiles[duplicate] = profile; else next.profiles.push(profile);
    }
    await props.save(next);
    // 只保存，不收起；保存后把当前状态作为新的干净基线
    snapshot.value = JSON.stringify(form.value);
  } catch (e) {
    saveIssues.value = (e as ApiError)?.issues ?? [];
  }
}

/** 取消：放弃未保存的修改，但保持编辑区展开 */
function cancel(): void {
  initialize(props.profile);
  toast.info('已放弃未保存的修改');
}

async function remove(): Promise<void> {
  if (!props.profile || !await askConfirm(`删除配置 ${props.profile.name}？`)) return;
  try {
    const next = JSON.parse(JSON.stringify(props.meta));
    next.profiles = next.profiles.filter((p: any) => p.name !== props.profile.name);
    await props.save(next);
    emit('saved');
  } catch { /* 错误已由父级 toast 提示 */ }
}

async function togglePreview(): Promise<void> {
  try {
    const res = await post<any>('/preview', { scope: 'config', target: form.value.target, profile: build(), token: currentLinkToken() });
    const text = res.rendered ?? JSON.stringify(res, null, 2);
    emit('preview', {
      text,
      title: `${form.value.name || '配置'} · ${PREVIEW_TITLE[form.value.target as RuleTarget]}`,
      filename: PREVIEW_FILENAME[form.value.target as RuleTarget],
      problems: res.report?.problems ?? [],
      warnings: res.report?.warnings ?? [],
    });
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function requestClose(): Promise<void> {
  if (dirty.value && !await askConfirm('有未保存的修改，确定收起吗？')) return;
  emit('close');
}
</script>

<template>
  <div class="config-editor">
    <div v-if="impactStatus && !impactStatus.ok" class="impact-bar" :data-impact-key="impactKey" role="alert">
      <strong>该配置待校验，当前导出不可发布</strong>
      <ul><li v-for="reason in uniqueReasons(impactStatus.reasons)" :key="reason">{{ reason }}</li></ul>
    </div>
    <div class="editor-toolbar">
      <span class="spacer" />
      <button title="预览该配置的完整导出" @click="togglePreview">预览导出</button>
      <button class="danger" title="删除该配置" :disabled="!profile" @click="remove">删除</button>
    </div>

    <div class="editor-body">
      <!-- 第一部分：配置名称 + 目标 -->
      <section>
        <div class="two">
          <label>
            配置名称
            <input v-model="form.name" class="mono" :class="{ 'bad-field': !!nameProblem }" placeholder="qx-home" />
          </label>
          <label>目标<select v-model="form.target"><option>mihomo</option><option>loon</option><option>qx</option></select></label>
        </div>
        <p v-if="nameProblem" class="note bad-field-text">{{ nameProblem }}</p>
        <p v-else class="note">名称即下载链接路径（<code>/{{ form.name }}</code>），只能用小写字母、数字、-、_、.，且全局唯一。</p>
        <div class="link-row">
          <LinkTokenInput :prefix="linkPrefix" :model-value="linkToken" aria-label="API token" @update:model-value="(v: string) => (linkToken = v)" />
          <CopyButton :text="downloadUrl" title="复制配置下载链接" />
        </div>
        <details class="extra-block">
          <summary>节点默认参数</summary>
          <p class="note">节点自身解析出的字段优先；Loon 默认 udp / block-quic / fast-open / skip-cert-verify=default，Quantumult X 无默认值。</p>
          <TargetExtraEditor v-model="form.extra" :target="currentTarget" />
        </details>
      </section>

      <div class="divider" />

      <!-- 第二部分：base 原文 -->
      <section>
        <div class="section-head">
          <h3>base 原文</h3>
          <CopyButton :text="form.base" title="复制 base 原文" />
        </div>
        <textarea v-model="form.base" class="mono" rows="8" spellcheck="false" placeholder="mihomo YAML / Loon conf / Quantumult X conf 原文"></textarea>
      </section>

      <div class="divider" />

      <!-- 第三部分：本配置专用策略组 -->
      <section>
        <h3>本配置专用策略组</h3>
        <div v-for="(g, gi) in form.localGroups" :key="gi" class="local-group">
          <div class="row">
            <strong>组 {{ gi + 1 }}</strong>
            <button class="danger" title="删除该本配置策略组" @click="dropLocalGroup(gi)">删除</button>
          </div>
          <div class="two">
            <label>名称<input v-model="g.name" placeholder="例如 PROXY" /></label>
            <label>类型<select v-model="g.type"><option>select</option><option>url-test</option><option>fallback</option></select></label>
            <label>testUrl<input v-model="g.testUrl" /></label>
            <label>图标 URL<input v-model="g.icon" class="mono" placeholder="https://…/icon.png" /></label>
            <label>interval<input v-model.number="g.interval" type="number" /></label>
            <label>tolerance<input v-model.number="g.tolerance" type="number" /></label>
          </div>
          <TargetExtraEditor v-model="g.extra" :target="currentTarget" />
          <h4>成员（有序）</h4>
          <div v-for="(m, mi) in g.members" :key="mi" class="drag-item">
            <div class="edit-row" :class="{ dragging: memberDragIndex === mi }"
                 :style="{ '--cols': 'filter' in m ? 3 : 1 }" @dragover.prevent @drop="moveLocalMember(g, mi)">
              <div class="row-head">
                <span class="head-handle" />
                <span>{{ 'node' in m ? '节点名' : 'group' in m ? '子组' : 'builtin' in m ? '内置策略' : 'include' }}</span>
                <template v-if="'filter' in m"><span>exclude</span><span /></template>
                <span class="head-action" />
              </div>
              <div class="row-controls">
                <span class="handle" title="拖动排序" draggable="true" @dragstart="memberDragIndex = Number(mi)" @dragend="memberDragIndex = null">⠿</span>
                <div class="fields">
                  <template v-if="'node' in m">
                    <input v-model="m.node" class="wide" list="profile-node-options" placeholder="节点名" aria-label="节点名" title="节点名" />
                  </template>
                  <template v-else-if="'group' in m">
                    <select v-model="m.group" class="wide" aria-label="子组" title="子组" :class="{ 'bad-field': badLocalGroup(gi, mi) || badGroup(m.group) }">
                      <option value="">选择组</option>
                      <option v-for="option in groupChoices(g)" :key="option.value" :value="option.value">{{ option.label }}</option>
                    </select>
                  </template>
                  <template v-else-if="'builtin' in m">
                    <select v-model="m.builtin" class="wide" aria-label="内置策略" title="内置策略">
                      <option v-for="opt in withStaleOption(builtinChoices, m.builtin)" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                    </select>
                  </template>
                  <template v-else>
                    <input v-model="m.filter.include" class="mono" placeholder="正则" aria-label="include" title="include 正则" />
                    <input v-model="m.filter.exclude" class="mono" placeholder="排除正则" aria-label="exclude" title="exclude 正则" />
                    <button class="mini-btn" title="实时匹配" @click="previewFilter(m)"><SearchIcon /></button>
                  </template>
                </div>
                <button class="mini-btn danger" title="删除成员" @click="dropLocalMember(g, mi)"><TrashIcon /></button>
              </div>
            </div>
          </div>
          <div class="actions">
            <button title="新增节点成员" @click="addMember(g, 'node')">＋ 节点</button>
            <button title="新增子组成员" @click="addMember(g, 'group')">＋ 子组</button>
            <button title="新增内置策略成员" @click="addMember(g, 'builtin')">＋ 内置</button>
            <button title="新增 filter 成员" @click="addMember(g, 'filter')">＋ filter</button>
          </div>
        </div>
        <div class="actions"><button title="新增本配置专用策略组" @click="addLocalGroup">＋ 本配置策略组</button></div>
      </section>

      <div class="divider" />

      <!-- 标准规则库 -->
      <section>
        <h3>标准规则库</h3>
        <div class="rule-cards">
          <div v-for="rule in availableStandardRules" :key="rule.slug" class="rule-card">
            <div class="title">{{ rule.name }}</div>
            <div class="meta mono">{{ ruleTypeName(rule.type) }} · {{ rule.value }}</div>
            <div class="toggle-line">
              <button class="switch" :class="{ on: standardEnabled(rule.slug) }" role="switch" :aria-checked="standardEnabled(rule.slug)" :title="`引用 ${rule.name}`" @click="toggleStandard(rule)"></button>
            </div>
          </div>
        </div>
      </section>

      <div class="divider" />

      <!-- 第五部分：规则列表 -->
      <section>
        <h3>规则列表</h3>
        <div class="actions actions-split">
          <SearchInput v-model="ruleQuery" placeholder="搜索规则（名称 / 类型 / 内容 / 策略）" :matched="visibleRows.length" :total="normalRows.length" />
          <button class="primary" title="新增规则" @click="addRule">＋ 新增规则</button>
        </div>
        <p v-if="filteringRules" class="field-note">筛选中：顺序调整已禁用（拖拽与上下移动需先清空搜索）。</p>
        <div v-for="({ r, i }) in visibleRows" :key="i" class="drag-item">
          <div
            class="edit-row rule-row swipe-row"
            :class="{
              dragging: dragIndex === i, 'has-nr': supportsNoResolve(r),
              open: swipeOpen === `rule-${i}`, active: activeRule === i,
            }"
            :data-rule-i="i"
            :style="{ '--cols': supportsNoResolve(r) ? 5 : 4 }" @dragover.prevent @drop="dropRule(i)"
            @click="selectRule(i)"
            @touchstart="onTouchStart(`rule-${i}`, $event)"
            @touchmove="onTouchMove($event, $event.currentTarget as HTMLElement)"
            @touchend="onTouchEnd(`rule-${i}`, $event, $event.currentTarget as HTMLElement)"
          >
            <div class="row-head">
              <span class="head-handle" />
              <span>名称</span>
              <span>类型</span>
              <span>内容</span>
              <span>策略</span>
              <span v-if="supportsNoResolve(r)">no-resolve</span>
              <span class="head-action" />
            </div>
            <div class="row-controls swipe-target">
              <span
                class="handle" :class="{ disabled: filteringRules }" :draggable="!filteringRules"
                :title="filteringRules ? '筛选状态下不可调整顺序' : '拖动排序'"
                @dragstart="dragIndex = Number(i)" @dragend="dragIndex = null"
              >⠿</span>
              <div class="fields">
                <input
                  v-if="r.kind === 'standard'" :value="standardTagValue(r)" disabled aria-label="名称" class="mono" placeholder="名称"
                />
                <input
                  v-else v-model="r.name" aria-label="名称" class="mono" placeholder="名称"
                  :class="{ 'bad-field': needsTag && supportsTag(r) && !String(r.name ?? '').trim() }"
                />
                <select v-if="r.kind !== 'standard'" :value="r.kind === 'ruleset' ? 'ruleset' : r.type"
                        aria-label="类型" title="规则类型" :class="{ 'bad-field': badType(r) }"
                        @change="changeType(r, ($event.target as HTMLSelectElement).value)">
                  <option v-for="t in typeChoices(r)" :key="t.value" :value="t.value">{{ t.label }}</option>
                </select>
                <input v-else :value="typeOf(r)" disabled aria-label="类型" title="规则类型" />
                <input v-if="r.kind === 'direct'" v-model="r.value" class="mono" placeholder="域名 / CIDR / 值" aria-label="内容" title="规则内容" />
                <select v-else-if="r.kind === 'ruleset'" :value="r.ruleset" aria-label="内容" title="规则集" :class="{ 'bad-field': badRuleField('ruleset', i) || badRuleset(r.ruleset) }"
                        @change="changeRuleset(r, ($event.target as HTMLSelectElement).value)">
                  <option value="">选择规则集</option>
                  <option v-for="option in rulesetChoices(r.ruleset)" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
                <input
                  v-else-if="r.kind === 'standard'" :value="standardContent(r)" disabled aria-label="内容"
                  :title="standardMissing(r.rule) ? `标准规则 ${r.rule} 不存在，请删掉该行或恢复规则` : `来自标准规则库：${standardName(r.rule)}`"
                  :class="{ 'bad-field': badRuleField('rule', i) || badStandard(r.rule) }"
                />
                <select v-model="r.policy" aria-label="策略" title="策略组 / 节点 / 内置策略" :class="{ 'bad-field': badPolicy(r.policy, i) }">
                  <option v-for="opt in selectedPolicy(r.policy ?? '')" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <div v-if="supportsNoResolve(r)" class="nr-toggle">
                  <button
                    class="switch" :class="{ on: r.noResolve }" role="switch"
                    :aria-checked="Boolean(r.noResolve)" aria-label="no-resolve"
                    title="no-resolve：IP 类目标不做 DNS 解析，开启后不主动解析域名"
                    @click="r.noResolve = !r.noResolve"
                  ></button>
                </div>
              </div>
              <button class="mini-btn danger only-desktop" title="删除规则" @click="removeRule(i)"><TrashIcon /></button>
            </div>
            <button class="swipe-delete only-mobile" title="删除规则" @click="removeRule(i)"><TrashIcon /></button>
          </div>
        </div>

        <p v-if="filteringRules && !visibleRows.length" class="empty">没有匹配的规则，换个关键词试试。</p>

        <div v-if="finalRow" class="edit-row final-row" :style="{ '--cols': 3 }">
          <div class="row-head">
            <span class="head-handle" />
            <span>类型</span>
            <span aria-hidden="true" />
            <span>策略</span>
            <span class="head-action" />
          </div>
          <div class="row-controls">
            <span class="handle fixed" title="兜底规则固定在末尾">⌁</span>
            <div class="fields">
              <input :value="finalName" disabled aria-label="类型" title="规则类型" />
              <span aria-hidden="true" />
              <select v-model="finalRow.final" aria-label="策略" title="策略组 / 节点 / 内置策略" :class="{ 'bad-field': badPolicy(finalRow.final, finalIndex) || issue('rules[].final', finalIndex) }">
                <option v-for="opt in selectedPolicy(finalRow.final)" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </div>
            <span class="head-action" />
          </div>
        </div>
      </section>
    </div>

    <MoveToolbar
      v-if="activeRule !== null && toolbarPos && !filteringRules"
      :can-up="canMoveUp" :can-down="canMoveDown"
      :top="toolbarPos.top" :right="toolbarPos.right"
      @up="moveRule(-1)" @down="moveRule(1)"
    />

    <div class="editor-foot">
      <button title="放弃未保存的修改" @click="cancel">取消</button>
      <button class="primary" title="只保存，不收起编辑区" @click="save">保存</button>
      <button title="收起编辑区" @click="requestClose">收起</button>
    </div>
  </div>
</template>
