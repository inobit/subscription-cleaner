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
  <section>
    <header class="page-header">
      <h2>{{ title }}</h2>
      <button class="primary" @click="emit('create')">＋ {{ createLabel ?? '新增' }}</button>
    </header>
    <div class="entity-list">
      <button
        v-for="item in items"
        :key="item.key"
        class="entity-row"
        :class="{ selected: item.key === selected }"
        @click="emit('select', item.key)"
      >
        <span class="body">
          <span class="title">{{ item.title }}</span>
          <span v-if="item.summary" class="summary">{{ item.summary }}</span>
          <span v-if="item.note" class="note" :class="item.noteClass">{{ item.note }}</span>
          <span v-if="item.badges?.length" class="badges">
            <span v-for="(badge, bi) in item.badges" :key="bi" :class="badgeClass(badge)" :title="badgeTitle(badge)">{{ badgeText(badge) }}</span>
          </span>
        </span>
        <span class="arrow">›</span>
      </button>
      <p v-if="!items.length" class="empty">{{ emptyText ?? '暂无条目，点击右上角新增。' }}</p>
    </div>
  </section>
</template>
