<script setup lang="ts">
import { dismissToast, toasts } from '../notify';
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite">
      <div v-for="item in toasts" :key="item.id" class="toast" :class="item.kind" role="status" @click="dismissToast(item.id)">
        <span class="dot" />
        <span>{{ item.message }}</span>
      </div>
    </div>
  </Teleport>
</template>
