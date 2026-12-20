<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { toast } from '../notify';
import { highlightLines } from '../text-search';
import { useTextSearch } from '../use-text-search';
import TextSearchBar from './TextSearchBar.vue';

const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  text: string;
  filename?: string;
  problems?: string[];
  warnings?: string[];
}>(), { filename: 'config.yaml', problems: () => [], warnings: () => [] });

const emit = defineEmits<{ (e: 'close'): void }>();

const { query, current, matches, lineCount, currentDisplay, setQuery, clear, next, prev } =
  useTextSearch(() => props.text);
const lines = computed(() => highlightLines(props.text, query.value));
const preRef = ref<HTMLElement | null>(null);
const wrapStyle = computed(() => ({
  '--preview-gutter-ch': String(String(lineCount.value).length),
} as Record<string, string>));

async function scrollCurrentIntoView(): Promise<void> {
  if (current.value < 0) return;
  await nextTick();
  const container = preRef.value;
  const mark = container?.querySelector<HTMLElement>(`mark[data-match-index="${current.value}"]`);
  if (!container || !mark) return;
  const markRect = mark.getBoundingClientRect();
  const boxRect = container.getBoundingClientRect();
  container.scrollTop += markRect.top - boxRect.top - boxRect.height / 2 + markRect.height / 2;
}

function onQueryUpdate(value: string): void {
  setQuery(value);
  void scrollCurrentIntoView();
}
function goNext(): void { next(); void scrollCurrentIntoView(); }
function goPrev(): void { prev(); void scrollCurrentIntoView(); }

let savedBodyOverflow: string | null = null;
watch(() => props.open, (open) => {
  if (!open) {
    if (savedBodyOverflow !== null) {
      document.body.style.overflow = savedBodyOverflow;
      savedBodyOverflow = null;
    }
    return;
  }
  // 锁住页面滚动：内容没溢出没有滚动条、或滚到底时，滚轮也不落到下面的页上
  savedBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  clear();
  void nextTick(() => { if (preRef.value) preRef.value.scrollTop = 0; });
});

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  if (savedBodyOverflow !== null) document.body.style.overflow = savedBodyOverflow;
});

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
    <div v-if="open" class="confirm-mask preview-mask" @click.self="emit('close')">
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
        <TextSearchBar
          :model-value="query" :current="currentDisplay" :total="matches.length"
          :line-count="lineCount" @update:model-value="onQueryUpdate" @next="goNext" @prev="goPrev"
        />
        <div class="preview-text-wrap" :style="wrapStyle">
          <div class="preview-gutter-bg mono" aria-hidden="true" />
          <pre ref="preRef" class="result mono text-preview"><div
            v-for="(segments, i) in lines" :key="i" class="preview-line"
          ><span class="preview-line-no">{{ i + 1 }}</span><template
            v-for="(seg, j) in segments" :key="j"
          ><mark
            v-if="seg.matchIndex !== undefined" :data-match-index="seg.matchIndex"
            :class="{ current: seg.matchIndex === current }"
          >{{ seg.text }}</mark><template v-else>{{ seg.text }}</template></template></div></pre>
        </div>
        <footer class="preview-foot">
          <button title="复制预览全文" @click="copy">复制</button>
          <button class="primary" :title="`下载为 ${filename}`" :data-filename="filename" @click="download">下载</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
