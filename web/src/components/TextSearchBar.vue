<script setup lang="ts">
import SearchIcon from './SearchIcon.vue';
import ChevronUpIcon from './ChevronUpIcon.vue';

/** 预览 / base 编辑区共用搜索框：输入跳第一处，Enter / Shift+Enter 与上下箭头导航绕回，Esc / × 清除 */
const props = withDefaults(defineProps<{
  modelValue: string;
  /** 当前命中显示值（无匹配为 0） */
  current: number;
  total: number;
  lineCount: number;
}>(), {});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'next'): void;
  (e: 'prev'): void;
}>();

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}

/** Esc 只清搜索：query 为空时不拦截，让外层（关弹窗 / 收起展开）继续处理 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.shiftKey) emit('prev');
    else emit('next');
  } else if (event.key === 'Escape' && props.modelValue) {
    event.stopPropagation();
    emit('update:modelValue', '');
  }
}
</script>

<template>
  <div class="text-search-wrap">
    <div class="text-search" :class="{ active: Boolean(modelValue) }">
      <SearchIcon />
      <input
        :value="modelValue" type="text" placeholder="搜索" aria-label="搜索文本"
        autocomplete="off" spellcheck="false" @input="onInput" @keydown="onKeydown"
      />
      <template v-if="modelValue">
        <button
          class="text-search-btn text-search-clear" type="button"
          title="清除搜索" aria-label="清除搜索" @click="emit('update:modelValue', '')"
        >✕</button>
        <span class="text-search-sep" aria-hidden="true" />
        <span class="text-search-count" :class="{ empty: !total }">{{ current }} / {{ total }}</span>
        <button
          class="text-search-btn" type="button" :disabled="!total"
          title="上一个匹配" aria-label="上一个匹配" @click="emit('prev')"
        ><ChevronUpIcon /></button>
        <button
          class="text-search-btn" type="button" :disabled="!total"
          title="下一个匹配" aria-label="下一个匹配" @click="emit('next')"
        ><ChevronUpIcon class="chevron-down" /></button>
      </template>
    </div>
    <p class="text-search-lines">共 {{ lineCount.toLocaleString('en-US') }} 行</p>
  </div>
</template>
