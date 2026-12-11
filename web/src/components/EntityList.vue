<script setup lang="ts">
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
  selected?: string | null;
  createLabel?: string;
  emptyText?: string;
}>();

const emit = defineEmits<{
  (e: 'select', key: string): void;
  (e: 'create'): void;
}>();
</script>

<template>
  <section :aria-label="title">
    <header v-if="$slots['header-extra'] || createLabel" class="page-header page-header-split">
      <div class="header-left"><slot name="header-extra" /></div>
      <div class="page-actions">
        <button class="primary" @click="emit('create')">＋ {{ createLabel ?? '新增' }}</button>
      </div>
    </header>
    <div class="entity-list">
      <div
        v-for="item in items"
        :key="item.key"
        class="entity-row"
        :class="{ selected: item.key === selected }"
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
        <span class="arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </span>
      </div>
      <p v-if="!items.length" class="empty">{{ emptyText ?? '暂无条目，点击右上角新增。' }}</p>
    </div>
  </section>
</template>
