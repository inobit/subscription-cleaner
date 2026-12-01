<script setup lang="ts">
import TokenView from './TokenView.vue';

declare const __BUILD_ID__: string;
/** 前端构建标识：用于确认浏览器加载的是最新构建 */
const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
</script>

<template>
  <section>
    <header class="page-header"><h2>设置</h2></header>
    <TokenView />
    <p class="note">前端构建：<span class="mono">{{ buildId }}</span></p>
  </section>
</template>
