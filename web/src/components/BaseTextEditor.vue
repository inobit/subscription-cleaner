<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import TextSearchBar from './TextSearchBar.vue';
import ExpandIcon from './ExpandIcon.vue';
import CollapseIcon from './CollapseIcon.vue';
import { highlightLines } from '../text-search';
import { useTextSearch } from '../use-text-search';

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

const { query, current, matches, lineCount, currentDisplay, setQuery, next, prev } =
  useTextSearch(() => props.modelValue);

const expanded = ref(false);
const boxEl = ref<HTMLElement | null>(null);
const textWrapEl = ref<HTMLElement | null>(null);
const backdropEl = ref<HTMLElement | null>(null);
const textareaEl = ref<HTMLTextAreaElement | null>(null);

/** 渲染层行号：每行一段高亮分片，matchIndex 为全文本命中序号，当前命中才标记 current */
const editedLines = computed(() => highlightLines(props.modelValue, query.value));

// 只存位数：具体 ch 宽度在使用处按当时字体（桌面 13px / 移动 16px）计算，行号列才不会与文本错位
const rootStyle = computed(() => ({
  '--base-gutter-ch': String(String(lineCount.value).length),
} as Record<string, string>));

/** 拖拽高度记忆：只存非展开高度，展开不影响；读取时夹回合理范围 */
const HEIGHT_KEY = 'base-editor-height';
function loadStoredHeight(): number | null {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(value) && value >= 160 && value <= 1600 ? Math.round(value) : null;
  } catch { return null; }
}
const storedHeight = ref<number | null>(loadStoredHeight());
const boxStyle = computed(() => (storedHeight.value ? { height: `${storedHeight.value}px` } : undefined));

function persistHeight(): void {
  if (storedHeight.value) {
    try { localStorage.setItem(HEIGHT_KEY, String(storedHeight.value)); } catch { /* 隐私模式下放弃记忆 */ }
  }
}

let dragStartY = 0;
let dragStartHeight = 0;
let dragging = false;
function onResizeStart(event: PointerEvent): void {
  if (expanded.value || !boxEl.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragStartY = event.clientY;
  dragStartHeight = boxEl.value.getBoundingClientRect().height;
  dragging = true;
}
function onResizeMove(event: PointerEvent): void {
  if (!dragging) return;
  storedHeight.value = Math.min(1600, Math.max(160, Math.round(dragStartHeight + event.clientY - dragStartY)));
}
function onResizeEnd(): void {
  if (!dragging) return;
  dragging = false;
  persistHeight();
}
function onResizeKeydown(event: KeyboardEvent): void {
  if (expanded.value) return;
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const base = storedHeight.value ?? boxEl.value?.getBoundingClientRect().height ?? 440;
  storedHeight.value = Math.min(1600, Math.max(160, Math.round(base + (event.key === 'ArrowDown' ? 24 : -24))));
  persistHeight();
}

/** 底层高亮与左行号共用一个随 textarea 滚动偏移的内容层，长行折行时行号仍按逻辑行（每行一个号） */
function syncBackdrop(): void {
  const textarea = textareaEl.value;
  if (textarea && backdropEl.value) {
    backdropEl.value.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  }
}

async function scrollCurrentIntoView(): Promise<void> {
  if (current.value < 0) return;
  await nextTick();
  const textarea = textareaEl.value;
  const wrap = textWrapEl.value;
  const mark = backdropEl.value?.querySelector<HTMLElement>(`mark[data-match-index="${current.value}"]`);
  if (!textarea || !wrap || !mark) return;
  syncBackdrop();
  const markRect = mark.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const delta = markRect.top - wrapRect.top - wrapRect.height / 2 + markRect.height / 2;
  if (delta) {
    textarea.scrollTop += delta;
    syncBackdrop();
  }
}

function onQueryUpdate(value: string): void {
  setQuery(value);
  void scrollCurrentIntoView();
}
function goNext(): void { next(); void scrollCurrentIntoView(); }
function goPrev(): void { prev(); void scrollCurrentIntoView(); }

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}

/** 同一 DOM 切换展开类：内容、光标、滚动位置与搜索状态原样保留，不重挂载；
 * 展开时浏览器会把贴底的 scrollTop 钳到新上限，收起时按展开前的值恢复 */
let collapsedScrollTop = 0;
let savedBodyOverflow: string | null = null;
function setExpanded(value: boolean): void {
  if (value === expanded.value) return;
  if (value && textareaEl.value) collapsedScrollTop = textareaEl.value.scrollTop;
  // 展开是全屏浮层：锁住页面滚动，滚轮不要落到下面的页上
  if (value) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  } else if (savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
  expanded.value = value;
  void nextTick(() => {
    if (!value && textareaEl.value) textareaEl.value.scrollTop = collapsedScrollTop;
    syncBackdrop();
  });
}
function toggleExpanded(): void {
  setExpanded(!expanded.value);
}

/** 展开时 Esc 收起；搜索输入里有词时由搜索框先清搜索并 stopPropagation，不会落到这里 */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (expanded.value && event.key === 'Escape') setExpanded(false);
}

watch(() => props.modelValue, () => { void nextTick(syncBackdrop); });

onMounted(() => window.addEventListener('keydown', onDocumentKeydown));
onUnmounted(() => {
  window.removeEventListener('keydown', onDocumentKeydown);
  if (savedBodyOverflow !== null) document.body.style.overflow = savedBodyOverflow;
});
</script>

<template>
  <div class="base-editor-root" :class="{ expanded }" :style="rootStyle">
    <div class="section-head base-head">
      <h3>base 原文</h3>
      <slot name="head-actions" />
      <span class="spacer" />
      <button
        type="button" class="base-expand-btn"
        :title="expanded ? '收起编辑区' : '展开编辑区'"
        @click="toggleExpanded"
      >
        <CollapseIcon v-if="expanded" /><ExpandIcon v-else />{{ expanded ? '收起' : '展开' }}
      </button>
    </div>
    <TextSearchBar
      :model-value="query" :current="currentDisplay" :total="matches.length"
      :line-count="lineCount" @update:model-value="onQueryUpdate" @next="goNext" @prev="goPrev"
    />
    <div ref="boxEl" class="base-editor-box" :style="boxStyle">
      <div ref="textWrapEl" class="base-text-wrap">
        <div class="base-gutter-bg mono" aria-hidden="true" />
        <div ref="backdropEl" class="base-backdrop mono" aria-hidden="true">
          <div v-for="(segments, i) in editedLines" :key="i" class="base-line">
            <span class="base-line-no">{{ i + 1 }}</span><template
              v-for="(seg, j) in segments" :key="j"
            ><mark
              v-if="seg.matchIndex !== undefined" :data-match-index="seg.matchIndex"
              :class="{ current: seg.matchIndex === current }"
            >{{ seg.text }}</mark><template v-else>{{ seg.text }}</template></template>
          </div>
        </div>
        <textarea
          ref="textareaEl" :value="modelValue" class="mono base-textarea" wrap="soft"
          spellcheck="false" placeholder="mihomo YAML / Loon conf / Quantumult X conf 原文"
          aria-label="base 原文编辑区" @input="onInput" @scroll="syncBackdrop"
        />
        <div
          class="base-resize-handle" role="separator" tabindex="0"
          aria-label="拖拽调整编辑区高度" title="拖拽调整高度"
          @pointerdown="onResizeStart" @pointermove="onResizeMove"
          @pointerup="onResizeEnd" @pointercancel="onResizeEnd" @keydown="onResizeKeydown"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <path d="M4 16 16 4M9 18 18 9M14 18l4-4" />
          </svg>
        </div>
      </div>
    </div>
  </div>
</template>
