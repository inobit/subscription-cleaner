<script setup lang="ts">
import { toast } from '../notify';

const props = withDefaults(defineProps<{ text: string; title?: string }>(), { title: '复制' });

async function copy(): Promise<void> {
  if (!props.text) { toast.warn('没有可复制的内容'); return; }
  try {
    await navigator.clipboard.writeText(props.text);
  } catch { /* 回退到 execCommand，兼容非安全上下文 / 无剪贴板权限 */ }
  try {
    const input = document.createElement('textarea');
    input.value = props.text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
  } catch { /* 无剪贴板权限时仍保留选中文本供手动复制 */ }
  toast.info('已复制到剪贴板');
}
</script>

<template>
  <button class="mini-btn copy-btn" :title="title" @click="copy">
    <svg class="mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 5H6a2 2 0 0 0-2 2v9" />
    </svg>
  </button>
</template>
