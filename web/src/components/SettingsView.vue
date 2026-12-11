<script setup lang="ts">
import TokenView from './TokenView.vue';

declare const __BUILD_ID__: string;
declare const __BUILD_VERSION__: string;
/** 前端构建标识：用于确认浏览器加载的是最新构建 */
const buildId = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
/** 构建版本：最新提交有 tag 时为 tag，否则为该提交的短 hash */
const version = typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : buildId;
</script>

<template>
  <section>
    <TokenView />
    <div class="card">
      <h2>关于</h2>
      <p class="note">版本 <span class="mono">{{ version }}</span></p>
      <p class="note">前端构建：<span class="mono">{{ buildId }}</span></p>
    </div>
  </section>
</template>
