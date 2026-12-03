<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { toast } from '../notify';

const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  text: string;
  filename?: string;
  problems?: string[];
  warnings?: string[];
}>(), { filename: 'config.yaml', problems: () => [], warnings: () => [] });

const emit = defineEmits<{ (e: 'close'): void }>();

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));

async function copy(): Promise<void> {
  if (!props.text) { toast.warn('没有可复制的内容'); return; }
  try {
    await navigator.clipboard.writeText(props.text);
  } catch { /* 回退到 execCommand */ }
  try {
    const input = document.createElement('textarea');
    input.value = props.text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
  } catch { /* 无剪贴板权限时保留选中文本 */ }
  toast.info('已复制到剪贴板');
}

function download(): void {
  const blob = new Blob([props.text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = props.filename || 'config.yaml';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast.info(`已下载 ${link.download}`);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="confirm-mask" @click.self="emit('close')">
      <div class="preview-modal" role="dialog" aria-modal="true" aria-label="导出预览">
        <header class="row">
          <h2>{{ title }}</h2>
          <button class="icon" title="关闭预览" @click="emit('close')">✕</button>
        </header>
        <div v-if="problems.length || warnings.length" class="preview-report">
          <div v-if="problems.length" class="report-block report-bad">
            <strong>{{ problems.length }} 个问题：导出会被拦截，或将退回上一次成功渲染的版本</strong>
            <ul class="problems-list">
              <li v-for="problem in problems" :key="problem">{{ problem }}</li>
            </ul>
          </div>
          <details v-if="warnings.length" class="report-block">
            <summary>{{ warnings.length }} 条告警（不影响加载，但会改变实际行为）</summary>
            <ul class="problems-list">
              <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
            </ul>
          </details>
        </div>
        <pre class="result mono">{{ text }}</pre>
        <footer class="preview-foot">
          <button title="复制预览全文" @click="copy">复制</button>
          <button class="primary" :title="`下载为 ${filename}`" :data-filename="filename" @click="download">下载</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
