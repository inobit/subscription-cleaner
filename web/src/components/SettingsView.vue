<script setup lang="ts">
import { onMounted, ref } from 'vue';
import TokenView from './TokenView.vue';
import { api, put } from '../api';
import { toast } from '../notify';

declare const __BUILD_ID__: string;
/** 前端构建标识：用于确认浏览器加载的是最新构建 */
const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

const testUrl = ref('http://www.gstatic.com/generate_204');
const saving = ref(false);

onMounted(async () => {
  try {
    testUrl.value = (await api<{ testUrl: string }>('/settings')).testUrl;
  } catch { /* 读取失败时保留默认值 */ }
});

async function save(): Promise<void> {
  saving.value = true;
  try {
    const res = await put<{ testUrl: string }>('/settings', { testUrl: testUrl.value.trim() });
    testUrl.value = res.testUrl;
    toast.info('测试地址已保存');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section>
    <header class="page-header"><h2>设置</h2></header>

    <div class="card">
      <h3>测速测试地址</h3>
      <p class="note">订阅源测速会拉取整份内容并计时；节点测速只测 server:port 的连通性与耗时。</p>
      <label>测试地址<input v-model="testUrl" class="mono" placeholder="http://www.gstatic.com/generate_204" /></label>
      <button :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
    </div>

    <TokenView />
    <p class="note">前端构建：<span class="mono">{{ buildId }}</span></p>
  </section>
</template>
