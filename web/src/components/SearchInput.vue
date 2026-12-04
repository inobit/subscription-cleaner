<script setup lang="ts">
import SearchIcon from './SearchIcon.vue';

/** 列表页统一搜索框：Esc / ✕ 清空，右侧显示「命中数/总数」 */
const props = withDefaults(defineProps<{
  modelValue: string;
  matched?: number;
  total?: number;
  placeholder?: string;
}>(), { placeholder: '搜索', matched: undefined, total: undefined });

const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

function clear(): void {
  emit('update:modelValue', '');
}

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}

/** Esc 只清搜索，不触发外层的「取消选中/关闭抽屉」 */
function onKeydown(event: KeyboardEvent): void {
  if (event.code !== 'Escape' || !props.modelValue) return;
  event.stopPropagation();
  clear();
}
</script>

<template>
  <div class="search-input" :class="{ active: Boolean(modelValue) }">
    <SearchIcon />
    <input
      :value="modelValue" type="search" :placeholder="placeholder" :aria-label="placeholder"
      autocomplete="off" spellcheck="false" @input="onInput" @keydown="onKeydown"
    />
    <span v-if="modelValue && total !== undefined" class="search-count">{{ matched ?? 0 }}/{{ total }}</span>
    <button v-if="modelValue" class="search-clear" type="button" title="清除搜索" aria-label="清除搜索" @click="clear">✕</button>
  </div>
</template>
