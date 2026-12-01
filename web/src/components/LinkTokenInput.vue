<script setup lang="ts">
import { computed, ref } from 'vue';

const props = defineProps<{
  /** 只读的前缀，例如 https://host/mihomo?token= */
  prefix: string;
  modelValue: string;
  ariaLabel?: string;
}>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

const input = ref<HTMLInputElement | null>(null);
/** 输入框按内容宽度自适应，避免 token 右侧出现大片空白 */
const inputWidth = computed(() => `${Math.min(Math.max(props.modelValue.length, 6) + 1, 48)}ch`);

/** 整块看起来是一个输入框，点击/聚焦时只把光标定位到可编辑的 token 段 */
function focusToken(): void {
  const el = input.value;
  if (!el) return;
  el.focus();
  el.select();
}
</script>

<template>
  <div class="link-token" @click="focusToken">
    <span class="prefix mono" :title="props.prefix">{{ props.prefix }}</span>
    <input
      ref="input"
      class="mono"
      :style="{ width: inputWidth }"
      :value="modelValue"
      :aria-label="ariaLabel ?? 'API token'"
      spellcheck="false"
      autocomplete="off"
      @focus="focusToken"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
  </div>
</template>
