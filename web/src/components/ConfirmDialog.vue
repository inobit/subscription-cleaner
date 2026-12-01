<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { answerConfirm, confirmState } from '../notify';

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && confirmState.value) answerConfirm(false);
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div v-if="confirmState" class="confirm-mask" @click.self="answerConfirm(false)">
      <div class="confirm-card" role="alertdialog" aria-modal="true">
        <h3>请确认</h3>
        <p>{{ confirmState.message }}</p>
        <div class="actions">
          <button @click="answerConfirm(false)">取消</button>
          <button class="primary" @click="answerConfirm(true)">确认</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
