<script setup lang="ts">
import { ref } from 'vue';

/** 只读的通用抽屉：用于 YAML 预览这类纯展示内容 */
withDefaults(defineProps<{ open: boolean; title: string; fill?: boolean }>(), { fill: false });
const emit = defineEmits<{ (e: 'close'): void }>();

const maskPressed = ref(false);
function onMaskDown(event: MouseEvent): void { maskPressed.value = event.target === event.currentTarget; }
function onMaskClick(event: MouseEvent): void {
  if (event.target === event.currentTarget && maskPressed.value) emit('close');
  maskPressed.value = false;
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="drawer-mask" @mousedown="onMaskDown" @click="onMaskClick">
      <section class="drawer" role="dialog" aria-modal="true" :aria-label="title">
        <header class="drawer-head">
          <h2>{{ title }}</h2>
          <slot name="head" />
          <button class="icon" title="关闭（Esc）" @click="emit('close')">✕</button>
        </header>
        <div class="drawer-body" :class="{ fill }"><slot /></div>
      </section>
    </div>
  </Teleport>
</template>
