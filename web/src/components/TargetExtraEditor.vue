<script setup lang="ts">
import { ref, watch } from 'vue';
import TrashIcon from './TrashIcon.vue';
import { toast } from '../notify';
type ExtraValue = string | number | boolean;
type TargetExtra = Record<string, Record<string, ExtraValue>>;

const props = defineProps<{ modelValue?: TargetExtra }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: TargetExtra): void }>();

interface Row { target: 'mihomo' | 'loon'; content: string }
const TARGETS: Array<Row['target']> = ['mihomo', 'loon'];
const rows = ref<Row[]>([]);

watch(() => props.modelValue, (value) => {
  rows.value = Object.entries(value ?? {}).map(([target, content]) => ({
    target: target as Row['target'],
    content: JSON.stringify(content ?? {}, null, 2),
  }));
}, { immediate: true, deep: true });

function commit(): void {
  const next: TargetExtra = {};
  for (const row of rows.value) {
    try {
      const parsed = JSON.parse(row.content || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
      next[row.target] = parsed;
    } catch {
      toast.error(`${row.target} 的 extra 不是合法 JSON 对象`);
      return;
    }
  }
  emit('update:modelValue', next);
}

function add(): void {
  const target = TARGETS.find((t) => !rows.value.some((r) => r.target === t));
  if (!target) return;
  rows.value.push({ target, content: '{}' });
  commit();
}

function remove(index: number): void {
  rows.value.splice(index, 1);
  commit();
}

function availableTargets(current: Row['target']): Row['target'][] {
  return TARGETS.filter((t) => t === current || !rows.value.some((r) => r.target === t));
}
</script>

<template>
  <div class="target-extra">
    <div v-for="(row, i) in rows" :key="row.target" class="target-extra-row">
      <label>目标
        <select v-model="row.target" title="该 extra 适用的 target" @change="commit">
          <option v-for="t in availableTargets(row.target)" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label>内容（JSON 对象）
        <textarea v-model="row.content" class="mono" rows="3" spellcheck="false" title="原生键值，JSON 对象" @change="commit"></textarea>
      </label>
      <button class="mini-btn danger" title="删除该 target 的 extra" @click="remove(i)"><TrashIcon /></button>
    </div>
    <div class="actions"><button :disabled="rows.length >= TARGETS.length" title="新增 extra 参数" @click="add">＋ 新增 extra 参数</button></div>
  </div>
</template>
