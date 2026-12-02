<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import ProfileEditor from './ProfileEditor.vue';
import PencilIcon from './PencilIcon.vue';
import ChevronUpIcon from './ChevronUpIcon.vue';
import { api } from '../api';
import { toast } from '../notify';
import { statusOf, type ImpactMap } from '../impact';
import { profileSummary } from '../summary';

const emit = defineEmits<{
  (e: 'preview', payload: { text: string; title: string; filename: string }): void;
}>();

const props = defineProps<{
  meta: any;
  summaries?: Record<string, { rules: number; groups: number; rulesets: number }>;
  save: (meta: any) => Promise<void>;
  impact?: ImpactMap;
  token?: string;
}>();

const expanded = ref<string | null>(null);
const nodeNames = ref<string[]>([]);
const items = computed(() => (props.meta.profiles ?? []).map((p: any) => {
  const state = statusOf(props.impact, 'profile', p.name);
  return {
    key: String(p.name),
    profile: p,
    title: p.name,
    summary: props.summaries?.[p.name]
      ? `${p.target} · ${props.summaries[p.name].rules} 条规则 · ${props.summaries[p.name].groups} 个策略组 · ${props.summaries[p.name].rulesets} 个规则集`
      : profileSummary(p, props.meta),
    badges: [
      p.target === 'mihomo' ? 'MATCH' : 'FINAL',
      ...(state && !state.ok ? [{ text: '待校验', className: 'impact', title: state.reasons.join('；') }] : []),
    ],
  };
}));

/** 供概览页编辑按钮调用：切到配置页后展开对应配置 */
function openProfile(name: string): void {
  if (!(props.meta.profiles ?? []).some((p: any) => p.name === name)) {
    toast.error(`找不到配置 ${name}`);
    return;
  }
  expanded.value = name;
}
defineExpose({ openProfile });

function toggle(name: string): void { expanded.value = expanded.value === name ? null : name; }
function create(): void { expanded.value = '__new__'; }
function close(): void { expanded.value = null; }
function saved(): void { expanded.value = null; }

onMounted(async () => {
  try { nodeNames.value = (await api<any>('/node-names')).names ?? []; } catch { nodeNames.value = []; }
});
</script>

<template>
  <section>
    <header class="page-header">
      <button class="primary" title="新增配置" @click="create">＋ 新增配置</button>
    </header>

    <datalist id="profile-node-options">
      <option v-for="name in nodeNames" :key="name" :value="name" />
    </datalist>

    <div v-if="expanded === '__new__'" class="card config-card">
      <div class="config-summary">
        <strong>新增配置</strong>
        <button class="mini-btn" title="取消新增" aria-label="取消新增" @click="close"><ChevronUpIcon /></button>
      </div>
      <ProfileEditor :meta="meta" :profile="null" :save="save" :impact="null" :token="token" @close="close" @saved="saved" @preview="(p: any) => emit('preview', p)" />
    </div>

    <div v-for="item in items" :key="item.key" class="card config-card">
      <div class="config-summary">
        <div>
          <strong>{{ item.title }}</strong>
          <span class="muted"> · {{ item.summary }}</span>
          <div class="badges"><span v-for="(b, bi) in item.badges" :key="bi" :class="typeof b === 'string' ? 'badge' : `badge ${b.className ?? ''}`" :title="typeof b === 'string' ? undefined : b.title">{{ typeof b === 'string' ? b : b.text }}</span></div>
        </div>
        <div class="inline-actions">
          <button
            class="mini-btn" :title="expanded === item.key ? `收起 ${item.title}` : `编辑配置 ${item.title}`"
            :aria-label="expanded === item.key ? '收起' : '编辑'" @click="toggle(item.key)"
          >
            <ChevronUpIcon v-if="expanded === item.key" />
            <PencilIcon v-else />
          </button>
        </div>
      </div>
      <ProfileEditor
        v-if="expanded === item.key"
        :meta="meta" :profile="item.profile" :save="save"
        :impact-map="impact" :impact-key="`profile:${item.key}`" :token="token"
        @close="close" @saved="saved" @preview="(p: any) => emit('preview', p)"
      />
    </div>
    <p v-if="!items.length" class="empty">暂无配置，点击右上角新增。</p>
  </section>
</template>
