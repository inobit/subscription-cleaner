<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import TrashIcon from './TrashIcon.vue';
import SearchIcon from './SearchIcon.vue';
import CopyButton from './CopyButton.vue';
import LinkTokenInput from './LinkTokenInput.vue';
import { currentLinkToken, linkToken } from '../token-store';
import TargetExtraEditor from './TargetExtraEditor.vue';
import { ApiError, api, post } from '../api';
import { inlineToRule, ruleTypeLabel, ruleTypeName, ruleTypesForTarget } from '../rule-types';
import { builtinOptions, policyOptions, withCurrent } from '../policies';
import { withStaleOption, type SelectOption } from '../reference-options';
import { builtinTargets, groupTargets, isBuiltin, standardRuleTargets } from '../targets';
import { rulesetFeasible, type RuleTarget } from '../rule-sources';
import { askConfirm, toast } from '../notify';
import { hasIssue, statusOf, uniqueReasons, type ImpactMap } from '../impact';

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
  (e: 'preview', payload: { text: string; title: string; filename: string }): void;
}>();

const currentTarget = computed<RuleTarget>(() => form.value.target as RuleTarget);
const typeOptions = computed(() => ruleTypesForTarget(currentTarget.value));
const builtinChoices = computed(() => builtinOptions(currentTarget.value));

const LOON_DEFAULT_EXTRA = {
  udp: true, 'block-quic': true, 'fast-open': false, 'skip-cert-verify': 'default',
} as Record<string, string | number | boolean>;
const blank = () => ({
  name: '', target: 'mihomo' as RuleTarget, base: '',
  localGroups: [] as any[], localRulesets: [] as any[], rules: [] as any[], extraRulesets: [] as string[],
  extra: {} as Record<string, Record<string, string | number | boolean>>,
});
const form = ref(blank());
const snapshot = ref(JSON.stringify(blank()));
const dragIndex = ref<number | null>(null);
const memberDragIndex = ref<number | null>(null);
const nodeNames = ref<string[]>([]);
const saveIssues = ref<Array<{ fieldPath: string; rowIndex?: number; reason: string }>>([]);

function normalize(r: any): any {
  if ('final' in r || r.type === 'final') return { kind: 'final', final: r.final ?? r.value };
  if ('rule' in r) return { kind: 'standard', rule: r.rule, policy: r.policy ?? '', noResolve: Boolean(r.noResolve) };
  if ('ruleset' in r) return { kind: 'ruleset', ruleset: r.ruleset, policy: r.policy ?? '', noResolve: Boolean(r.noResolve) };
  if ('type' in r) return { kind: 'direct', type: r.type, value: r.value, policy: r.policy ?? '', noResolve: Boolean(r.noResolve) };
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
const finalName = computed(() => (form.value.target === 'mihomo' ? 'MATCH' : 'FINAL'));
const TOKEN_PLACEHOLDER = '<your api token>';
/** 链接前缀固定（不可编辑），只有 token 部分允许用户改 */
const linkPrefix = computed(() => `${location.origin}/${form.value.target}?token=`);
const downloadUrl = computed(() => `${linkPrefix.value}${currentLinkToken()}`);
const normalRows = computed(() => form.value.rules.map((r, i) => ({ r, i })).filter(({ r }) => r.kind !== 'final'));
const finalRow = computed(() => form.value.rules.find((r: any) => r.kind === 'final'));
const impactStatus = computed(() => statusOf(props.impactMap, 'profile', props.profile?.name));
const finalIndex = computed(() => form.value.rules.findIndex((r: any) => r.kind === 'final'));
watch(() => form.value.target, () => { void loadNodes(); });
const availableStandardRules = computed(() => (props.meta.rules ?? []).filter((r: any) =>
  standardRuleTargets(r, props.meta).includes(currentTarget.value)));
const rulesetOptions = computed<SelectOption[]>(() => [
  ...(props.meta.rulesets ?? []), ...form.value.localRulesets,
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
  const next = blank();
  if (profile) Object.assign(next, JSON.parse(JSON.stringify(profile)));
  next.localGroups = (profile?.localGroups ?? []).map((g: any) => ({ ...g, members: g.members ?? [], extra: g.extra ?? {} }));
  next.localRulesets = JSON.parse(JSON.stringify(profile?.localRulesets ?? []));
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
  const found = [...(props.meta.rulesets ?? []), ...form.value.localRulesets].find((r: any) => r.slug === slug);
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
function standardName(slug: string): string {
  const found = (props.meta.rules ?? []).find((r: any) => r.slug === slug);
  return found ? String(found.name || slug) : `旧值：${slug}（已失效）`;
}

function addLocalGroup(): void { form.value.localGroups.push({ name: '', type: 'select', members: [], extra: {} }); }
function addLocalRuleset(): void { form.value.localRulesets.push({ slug: '', name: '', behavior: 'classical', sources: [] }); }
function dropLocalRuleset(index: number): void { form.value.localRulesets.splice(index, 1); }
function addExtraRuleset(): void { form.value.extraRulesets.push(''); }
function dropExtraRuleset(index: number): void { form.value.extraRulesets.splice(index, 1); }
function addLocalSource(rs: any): void { rs.sources.push({ url: '', target: 'mihomo' }); }
function dropLocalSource(rs: any, index: number | string): void { rs.sources.splice(Number(index), 1); }
function addMember(group: any, kind: string): void {
  const m: any = kind === 'node' ? { node: '' }
    : kind === 'group' ? { group: '' }
      : kind === 'builtin' ? { builtin: 'DIRECT' }
        : { filter: { include: '', exclude: '' } };
  group.members.push(m);
}
function dropLocalMember(group: any, index: number | string): void { group.members.splice(Number(index), 1); }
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

function addRule(): void { form.value.rules.unshift({ kind: 'direct', type: 'domain-suffix', value: '', policy: 'DIRECT' }); }
function changeType(row: any, type: string): void {
  if (type === 'ruleset') {
    Object.assign(row, { kind: 'ruleset', ruleset: row.value ?? row.ruleset ?? '', policy: row.policy ?? '' });
  } else {
    Object.assign(row, { kind: 'direct', type, value: row.value ?? '', policy: row.policy ?? '' });
    if (!NO_RESOLVE_TYPES.has(type)) row.noResolve = false;
  }
}
function changeRuleset(row: any, slug: string): void { row.ruleset = slug; row.value = slug; }
function dropRule(index: number): void {
  if (dragIndex.value === null) return;
  const rows = form.value.rules.filter((r: any) => r.kind !== 'final');
  if (dragIndex.value === index || dragIndex.value >= rows.length || index >= rows.length) return;
  const [moved] = rows.splice(dragIndex.value, 1);
  rows.splice(index, 0, moved);
  const finals = form.value.rules.filter((r: any) => r.kind === 'final');
  form.value.rules.splice(0, form.value.rules.length, ...rows, ...finals);
  dragIndex.value = null;
}

function standardEnabled(slug: string): boolean {
  return form.value.rules.some((r: any) => r.kind === 'standard' && r.rule === slug);
}
function toggleStandard(rule: any): void {
  if (standardEnabled(rule.slug)) form.value.rules = form.value.rules.filter((r: any) => !(r.kind === 'standard' && r.rule === rule.slug));
  else form.value.rules.unshift({
    kind: 'standard',
    rule: rule.slug,
    policy: rule.defaultPolicy ?? '',
    noResolve: Boolean(rule.noResolve),
  });
}
function typeOf(row: any): string {
  if (row.kind === 'final') return finalName.value;
  if (row.kind === 'ruleset') return 'RULE-SET';
  if (row.kind === 'standard') return ruleTypeLabel((props.meta.rules ?? []).find((r: any) => r.slug === row.rule)?.type ?? '');
  return ruleTypeLabel(row.type);
}

function build(): any {

  const rows = form.value.rules.filter((r: any) => r.kind !== 'final');
  const finals = form.value.rules.filter((r: any) => r.kind === 'final');
  const rules = [...rows, ...finals].map((r: any) => {
    const nr = r.noResolve ? { noResolve: true } : {};
    if (r.kind === 'ruleset') return { ruleset: r.ruleset, policy: r.policy, ...nr };
    if (r.kind === 'standard') return { rule: r.rule, ...(r.policy ? { policy: r.policy } : {}), ...nr };
    if (r.kind === 'direct') return { type: r.type, value: r.value, ...(r.policy ? { policy: r.policy } : {}), ...nr };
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
    groups: [], localGroups, localRulesets: form.value.localRulesets.filter((r: any) => Boolean(r.slug)), rules, extraRulesets: form.value.extraRulesets,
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
      title: `${form.value.name || '配置'} · ${form.value.target === 'mihomo' ? 'mihomo YAML' : 'Loon conf'}`,
      filename: form.value.target === 'mihomo' ? 'config.yaml' : 'config.lcf',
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
          <label>配置名称<input v-model="form.name" /></label>
          <label>目标<select v-model="form.target"><option>mihomo</option><option>loon</option></select></label>
        </div>
        <div class="link-row">
          <LinkTokenInput :prefix="linkPrefix" :model-value="linkToken" aria-label="API token" @update:model-value="(v: string) => (linkToken = v)" />
          <CopyButton :text="downloadUrl" title="复制配置下载链接" />
        </div>
        <details class="extra-block">
          <summary>节点默认参数（extra，按 target）</summary>
          <p class="note">节点自身解析出的字段优先；Loon 默认 udp / block-quic / fast-open / skip-cert-verify=default。</p>
          <TargetExtraEditor v-model="form.extra" />
        </details>
      </section>

      <div class="divider" />

      <!-- 第二部分：base 原文 -->
      <section>
        <div class="section-head">
          <h3>base 原文</h3>
          <CopyButton :text="form.base" title="复制 base 原文" />
        </div>
        <textarea v-model="form.base" class="mono" rows="8" spellcheck="false" placeholder="mihomo YAML 或 Loon conf 原文"></textarea>
      </section>

      <div class="divider" />

      <!-- 第三部分：本配置专用策略组 -->
      <section>
        <h3>本配置专用策略组</h3>
        <div v-for="(g, gi) in form.localGroups" :key="gi" class="local-group">
          <div class="row">
            <strong>组 {{ gi + 1 }}</strong>
            <button class="danger" title="删除该本配置策略组" @click="form.localGroups.splice(gi, 1)">删除</button>
          </div>
          <div class="two">
            <label>名称<input v-model="g.name" placeholder="例如 PROXY" /></label>
            <label>类型<select v-model="g.type"><option>select</option><option>url-test</option><option>fallback</option></select></label>
            <label>testUrl<input v-model="g.testUrl" /></label>
            <label>图标 URL<input v-model="g.icon" class="mono" placeholder="https://…/icon.png" /></label>
            <label>interval<input v-model.number="g.interval" type="number" /></label>
            <label>tolerance<input v-model.number="g.tolerance" type="number" /></label>
          </div>
          <TargetExtraEditor v-model="g.extra" />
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

      <!-- 本配置专用规则集 -->
      <section>
        <details class="extra-block">
          <summary>本配置专用规则集</summary>
          <div v-for="(rs, ri) in form.localRulesets" :key="ri" class="local-group">
            <div class="row">
              <strong>规则集 {{ ri + 1 }}</strong>
              <button class="danger" title="删除该本配置规则集" @click="dropLocalRuleset(ri)">删除</button>
            </div>
            <div class="two">
              <label>slug<input v-model="rs.slug" class="mono" placeholder="例如 private" /></label>
              <label>名称<input v-model="rs.name" /></label>
            </div>
            <div v-for="(source, si) in rs.sources" :key="si" class="target-extra-row">
              <label>地址<input v-model="source.url" class="mono" placeholder="https://…" /></label>
              <label>目标<select v-model="source.target"><option>mihomo</option><option>loon</option></select></label>
              <button class="mini-btn danger" title="删除该来源" @click="dropLocalSource(rs, si)"><TrashIcon /></button>
            </div>
            <div class="actions"><button title="新增来源" @click="addLocalSource(rs)">＋ 来源</button></div>
          </div>
          <div class="actions"><button title="新增本配置规则集" @click="addLocalRuleset">＋ 本配置规则集</button></div>
        </details>
      </section>

      <div class="divider" />

      <!-- 额外规则集：只生成 provider 声明，不绑规则 -->
      <section>
        <details class="extra-block">
          <summary>额外规则集（只声明，不绑定规则）</summary>
          <p class="note">用于 base 中 DNS fake-ip-filter 等直接引用的 rule-set；只在输出中生成 provider 声明。</p>
          <div v-for="(slug, ei) in form.extraRulesets" :key="ei" class="source-row">
            <select v-model="form.extraRulesets[ei]" title="选择额外规则集">
              <option value="">选择规则集</option>
              <option v-for="option in rulesetOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <button class="mini-btn danger" title="删除该额外规则集" @click="dropExtraRuleset(ei)"><TrashIcon /></button>
          </div>
          <div class="actions"><button title="新增额外规则集" @click="addExtraRuleset">＋ 额外规则集</button></div>
        </details>
      </section>

      <div class="divider" />

      <!-- 第四部分：标准规则库 -->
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
        <div class="actions"><button class="primary" title="新增规则" @click="addRule">＋ 新增规则</button></div>
        <div v-for="({ r, i }) in normalRows" :key="i" class="drag-item">
          <div class="edit-row" :class="{ dragging: dragIndex === i, 'has-nr': supportsNoResolve(r) }" :style="{ '--cols': supportsNoResolve(r) ? 4 : 3 }" @dragover.prevent @drop="dropRule(i)">
            <div class="row-head">
              <span class="head-handle" />
              <span>类型</span>
              <span>{{ r.kind === 'standard' ? '名称' : '内容' }}</span>
              <span>策略</span>
              <span v-if="supportsNoResolve(r)">no-resolve</span>
              <span class="head-action" />
            </div>
            <div class="row-controls">
              <span class="handle" title="拖动排序" draggable="true" @dragstart="dragIndex = Number(i)" @dragend="dragIndex = null">⠿</span>
              <div class="fields">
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
                <input v-else-if="r.kind === 'standard'" :value="standardName(r.rule)" disabled aria-label="内容" title="来自标准规则库" :class="{ 'bad-field': badRuleField('rule', i) || badStandard(r.rule) }" />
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
              <button class="mini-btn danger" title="删除规则" @click="form.rules.splice(i, 1)"><TrashIcon /></button>
            </div>
          </div>
        </div>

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

    <div class="editor-foot">
      <button title="放弃未保存的修改" @click="cancel">取消</button>
      <button class="primary" title="只保存，不收起编辑区" @click="save">保存</button>
      <button title="收起编辑区" @click="requestClose">收起</button>
    </div>
  </div>
</template>
