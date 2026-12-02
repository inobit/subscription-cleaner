<script setup lang="ts">
import { computed } from 'vue';

/**
 * 加载态：logo + 旋转圆环
 * center=true 时在父容器内居中（父容器需要有高度），用于内容区加载
 * full=true 时撑满视口，用于首屏启动
 */
const props = withDefaults(defineProps<{
  label?: string;
  /** 撑满视口（首屏启动用） */
  full?: boolean;
  /** 撑满所在内容区（列表加载用） */
  fill?: boolean;
  size?: number;
}>(), { label: '', full: false, fill: false, size: 44 });

const theme = computed(() => {
  const value = typeof document === 'undefined' ? 'light' : document.documentElement.dataset.theme;
  return value === 'dark' ? 'dark' : 'light';
});
</script>

<template>
  <div class="loading-block" :class="{ full, fill }" role="status" :aria-label="label || '加载中'">
    <div class="loading-logo" :style="{ width: `${props.size + 16}px`, height: `${props.size + 16}px` }">
      <svg class="loading-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="44" />
      </svg>
      <img
        class="loading-mark" :src="theme === 'dark' ? '/logo-dark.png' : '/logo-light.png'"
        :style="{ width: `${props.size}px`, height: `${props.size}px` }" alt=""
      />
    </div>
    <p v-if="label" class="loading-label">{{ label }}</p>
  </div>
</template>
