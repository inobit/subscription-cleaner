<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { askConfirm } from '../notify';
import { uniqueReasons } from '../impact';

const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  dirty?: boolean;
  deleteLabel?: string;
  previewLabel?: string;
  impact?: { ok: boolean; reasons: string[] } | null;
  impactKey?: string;
}>(), { dirty: false, deleteLabel: '', previewLabel: '', impact: null, impactKey: '' });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'delete'): void;
  (e: 'preview'): void;
  (e: 'save'): void;
}>();

async function requestClose(): Promise<void> {
  if (props.dirty && !await askConfirm('有未保存的修改，确定关闭吗？')) return;
  emit('close');
}

function onKey(event: KeyboardEvent): void {
  if (props.open && event.key === 'Escape') requestClose();
}

watch(() => props.open, (open) => {
  document.body.style.overflow = open ? 'hidden' : '';
});
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  document.body.style.overflow = '';
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="drawer-mask" @click.self="requestClose">
      <section class="drawer" role="dialog" aria-modal="true" :aria-label="title">
        <header class="drawer-head">
          <h2>{{ title }}</h2>
          <button v-if="deleteLabel" class="danger" :title="`删除${deleteLabel}`" @click="emit('delete')">删除</button>
          <button class="icon" title="关闭（Esc）" @click="requestClose">✕</button>
        </header>
        <div class="drawer-body">
          <div v-if="impact && !impact.ok" class="impact-bar" :data-impact-key="impactKey" role="alert">
            <strong>该实体待校验，当前配置不可发布</strong>
            <ul><li v-for="reason in uniqueReasons(impact.reasons)" :key="reason">{{ reason }}</li></ul>
          </div>
          <slot />
        </div>
        <footer class="drawer-foot">
          <span class="spacer" />
          <button v-if="previewLabel" title="预览导出" @click="emit('preview')">{{ previewLabel }}</button>
          <button title="取消并关闭" @click="requestClose">取消</button>
          <button class="primary" title="保存修改" @click="$emit('save')">保存</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
