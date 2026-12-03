<script setup lang="ts">
import ChevronUpIcon from './ChevronUpIcon.vue';

defineProps<{
  canUp?: boolean;
  canDown?: boolean;
  busy?: boolean;
  /** 桌面端纵向位置（视口像素）；不传则垂直居中 */
  top?: number | null;
  /** 桌面端距离视口右侧的距离（视口像素）；不传则贴右边缘 */
  right?: number | null;
}>();

const emit = defineEmits<{
  (e: 'up'): void;
  (e: 'down'): void;
}>();
</script>

<template>
  <div
    class="move-toolbar" role="toolbar" aria-label="调整顺序" :aria-busy="busy"
    :style="{
      '--toolbar-top': top == null ? undefined : `${top}px`,
      '--toolbar-right': right == null ? undefined : `${right}px`,
    }"
  >
    <button class="move-btn" :disabled="!canUp || busy" title="上移一位" aria-label="上移一位" @click.stop="emit('up')">
      <ChevronUpIcon />
    </button>
    <button class="move-btn down" :disabled="!canDown || busy" title="下移一位" aria-label="下移一位" @click.stop="emit('down')">
      <ChevronUpIcon />
    </button>
  </div>
</template>
