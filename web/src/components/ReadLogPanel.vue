<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api';
import { formatTime } from '../time';
import RotateIcon from './RotateIcon.vue';

interface ReadEntry {
  at: string;
  target: string;
  profile: string;
  ip: string;
  outcome: string;
}

const reads = ref<ReadEntry[]>([]);
const loading = ref(false);
const loaded = ref(false);

/** 拉取条数：固定展示最近 10 条（右侧栏是旁路信息，不做无限列表与「加载更多」） */
const LIMIT = 10;

/** 静默拉取：卡片是旁路信息，失败就保留上一次内容，不弹 toast */
async function refresh(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    const res = await api<{ reads: ReadEntry[] }>(`/reads?limit=${LIMIT}`);
    reads.value = res.reads ?? [];
    loaded.value = true;
  } catch { /* 忽略：下次 focus / 刷新再试 */ } finally {
    loading.value = false;
  }
}

function nameOf(entry: ReadEntry): string {
  if (entry.profile) return entry.profile;
  return entry.target === 'subscription' ? '节点订阅' : entry.target;
}

onMounted(refresh);
/** 回到页面时刷新一次，不做轮询 */
function onFocus(): void { if (!document.hidden) void refresh(); }
onMounted(() => window.addEventListener('focus', onFocus));
onUnmounted(() => window.removeEventListener('focus', onFocus));
</script>

<template>
  <aside class="read-log" aria-label="配置请求记录">
    <header class="read-log-head">
      <h2>配置请求记录</h2>
      <button
        class="mini-btn" :class="{ 'icon-spin': loading }"
        :disabled="loading" title="刷新记录" aria-label="刷新记录" @click="refresh"
      ><RotateIcon /></button>
    </header>
    <ul v-if="reads.length" class="read-list">
      <li v-for="(entry, index) in reads" :key="`${entry.at}-${index}-${entry.ip}`">
        <span class="read-time mono">{{ formatTime(entry.at) }}</span>
        <span class="read-name" :title="`${nameOf(entry)} · ${entry.target}`">
          {{ nameOf(entry) }}
          <span
            v-if="entry.outcome !== 'ok'" class="badge warn"
            title="自检未通过，返回的是上一次成功渲染的旧快照"
          >last-good</span>
        </span>
        <span class="read-meta mono">{{ entry.target }} · {{ entry.ip || '未知 IP' }}</span>
      </li>
    </ul>
    <p v-else-if="loaded" class="empty">暂无请求记录</p>
    <p v-else class="empty">正在加载…</p>
  </aside>
</template>
