<script setup lang="ts">
import { nextTick, ref } from 'vue';

interface ListBadge {
  text: string;
  className?: string;
  title?: string;
}

interface ListItem {
  key: string;
  title: string;
  summary?: string;
  /** 独立一行的补充信息（如取源记录），与 summary 分开显示 */
  note?: string;
  /** note 的严重级别样式：prov-ok / prov-stale / prov-error */
  noteClass?: string;
  /** 测速结果：文字 + 颜色级别（lat-fast/lat-mid/lat-slow/lat-fail/lat-na） */
  latency?: { text: string; className: string };
  badges?: Array<string | ListBadge>;
}

function badgeText(badge: string | ListBadge): string {
  return typeof badge === 'string' ? badge : badge.text;
}
function badgeClass(badge: string | ListBadge): string {
  return typeof badge === 'string' ? 'badge' : `badge ${badge.className ?? ''}`;
}
function badgeTitle(badge: string | ListBadge): string | undefined {
  return typeof badge === 'string' ? undefined : badge.title;
}

defineProps<{
  title: string;
  items: ListItem[];
  /** 抽屉正在编辑的行 */
  selected?: string | null;
  /** 列表当前选中的行（与抽屉生命周期解耦：关掉抽屉仍然高亮） */
  activeKey?: string | null;
  createLabel?: string;
  emptyText?: string;
}>();

const emit = defineEmits<{
  (e: 'select', key: string): void;
  (e: 'create'): void;
}>();

const root = ref<HTMLElement | null>(null);

/**
 * 把指定行滚到视野内（移动排序后保持视角跟随）
 * 不用 scrollIntoView：吸顶的 appbar + page-header 会盖住行，这里自己算可见区间
 */
async function scrollToKey(key: string): Promise<void> {
  await nextTick();
  const row = root.value?.querySelector<HTMLElement>(`.entity-row[data-key="${CSS.escape(key)}"]`);
  if (!row) return;
  const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 58;
  const bottomGap = window.matchMedia('(max-width: 899px)').matches ? 104 : 24;
  const top = headerH + 56;
  const bottom = window.innerHeight - bottomGap;
  const rect = row.getBoundingClientRect();
  const delta = rect.top < top ? rect.top - top : rect.bottom > bottom ? rect.bottom - bottom : 0;
  if (delta) window.scrollBy({ top: delta, behavior: 'smooth' });
}

defineExpose({ scrollToKey });
</script>

<template>
  <section ref="root" :aria-label="title">
    <header v-if="$slots['header-extra'] || createLabel" class="page-header">
      <div class="page-actions">
        <slot name="header-extra" />
        <button class="primary" @click="emit('create')">＋ {{ createLabel ?? '新增' }}</button>
      </div>
    </header>
    <div class="entity-list">
      <div
        v-for="item in items"
        :key="item.key"
        class="entity-row"
        :class="{ selected: item.key === selected, active: item.key === activeKey }"
        :data-key="item.key"
        role="button"
        tabindex="0"
        @click="emit('select', item.key)"
        @keydown.enter="emit('select', item.key)"
      >
        <span class="body">
          <span class="title">{{ item.title }}</span>
          <span v-if="item.summary" class="summary">{{ item.summary }}</span>
          <span v-if="item.note" class="note" :class="item.noteClass">{{ item.note }}</span>
          <span v-if="item.latency" class="lat" :class="item.latency.className">{{ item.latency.text }}</span>
          <span v-if="item.badges?.length" class="badges">
            <span v-for="(badge, bi) in item.badges" :key="bi" :class="badgeClass(badge)" :title="badgeTitle(badge)">{{ badgeText(badge) }}</span>
          </span>
        </span>
        <span class="row-actions"><slot name="row-extra" :entry="item" /></span>
        <span class="arrow">›</span>
      </div>
      <p v-if="!items.length" class="empty">{{ emptyText ?? '暂无条目，点击右上角新增。' }}</p>
    </div>
  </section>
</template>
