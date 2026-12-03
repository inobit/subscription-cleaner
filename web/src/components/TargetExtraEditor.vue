<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { askConfirm, toast } from '../notify';
import { TARGETS, targetLabel, type Target } from '../targets';

type ExtraValue = string | number | boolean;
type ExtraTarget = Target;
type TargetExtra = Record<string, Record<string, ExtraValue>>;

const props = withDefaults(defineProps<{
  modelValue?: TargetExtra;
  /** 指定后即为单 target 模式：不显示 target 选择（配置/本地组本身已绑定 target） */
  target?: ExtraTarget;
}>(), { target: undefined });
const emit = defineEmits<{ (e: 'update:modelValue', value: TargetExtra): void }>();

interface Row { target: ExtraTarget; content: string }

/** 单 target 模式只有一段 JSON；多 target 模式按 target 分行 */
const single = computed(() => props.target !== undefined);
const content = ref('{}');
const rows = ref<Row[]>([]);

watch(() => props.modelValue, (value) => {
  if (single.value) {
    content.value = JSON.stringify(value?.[props.target!] ?? {}, null, 2);
    return;
  }
  rows.value = Object.entries(value ?? {}).map(([target, item]) => ({
    target: target as ExtraTarget,
    content: JSON.stringify(item ?? {}, null, 2),
  }));
}, { immediate: true, deep: true });

function parse(text: string, label: string): Record<string, ExtraValue> | null {
  try {
    const parsed = JSON.parse(text || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
    return parsed as Record<string, ExtraValue>;
  } catch {
    toast.error(`${label} 的 extra 不是合法 JSON 对象`);
    return null;
  }
}

function commit(): void {
  if (single.value) {
    const parsed = parse(content.value, props.target!);
    if (!parsed) return;
    emit('update:modelValue', { [props.target!]: parsed });
    return;
  }
  const next: TargetExtra = {};
  for (const row of rows.value) {
    const parsed = parse(row.content, row.target);
    if (!parsed) return;
    next[row.target] = parsed;
  }
  emit('update:modelValue', next);
}

function add(): void {
  const target = TARGETS.find((t) => !rows.value.some((r) => r.target === t));
  if (!target) return;
  rows.value.push({ target, content: '{}' });
  commit();
}

async function remove(index: number): Promise<void> {
  const row = rows.value[index];
  if (!row || !await askConfirm(`删除 ${row.target} 的 extra？`)) return;
  // 确认后才改本地行并回写，避免确认框停留期间 v-model 已被改写
  rows.value.splice(index, 1);
  commit();
}

function availableTargets(current: ExtraTarget): ExtraTarget[] {
  return TARGETS.filter((t) => t === current || !rows.value.some((r) => r.target === t));
}
</script>

<template>
  <div class="target-extra">
    <template v-if="single">
      <label>内容（JSON 对象）
        <textarea v-model="content" class="mono" rows="3" spellcheck="false" title="原生键值，JSON 对象" @change="commit"></textarea>
      </label>
    </template>
    <template v-else>
      <div v-for="(row, i) in rows" :key="row.target" class="target-extra-row">
        <label>目标
          <select v-model="row.target" title="该 extra 适用的 target" @change="commit">
            <option v-for="t in availableTargets(row.target)" :key="t" :value="t">{{ targetLabel(t) }}</option>
          </select>
        </label>
        <label>内容（JSON 对象）
          <textarea v-model="row.content" class="mono" rows="3" spellcheck="false" title="原生键值，JSON 对象" @change="commit"></textarea>
        </label>
        <button class="mini-btn danger" title="删除该 target 的 extra" @click="remove(i)"><svg class="mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" /></svg></button>
      </div>
      <div class="actions"><button :disabled="rows.length >= TARGETS.length" title="新增 extra 参数" @click="add">＋ 新增 extra 参数</button></div>
    </template>
  </div>
</template>
