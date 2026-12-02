import { ref } from 'vue';

/** 移动端左滑露出删除按钮：只做「滑动结束判定」，不做跟手动画 */
export function useSwipe(actionWidth = 64) {
  const openKey = ref<string | null>(null);
  let startX = 0;
  let startY = 0;
  let tracking = false;

  function onTouchStart(key: string, event: TouchEvent): void {
    const touch = event.touches[0];
    if (!touch) return;
    startX = touch.clientX;
    startY = touch.clientY;
    tracking = true;
    if (openKey.value && openKey.value !== key) openKey.value = null;
  }

  function onTouchMove(event: TouchEvent, el?: HTMLElement | null): void {
    if (!tracking || !el) return;
    const touch = event.touches[0];
    if (!touch) return;
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) <= Math.abs(dy)) return;
    el.style.setProperty('--swipe-x', `${Math.min(0, Math.max(-actionWidth, dx))}px`);
  }

  function onTouchEnd(key: string, event: TouchEvent, el?: HTMLElement | null): void {
    if (!tracking) return;
    tracking = false;
    const touch = event.changedTouches[0];
    const dx = touch ? touch.clientX - startX : 0;
    const dy = touch ? touch.clientY - startY : 0;
    if (el) el.style.removeProperty('--swipe-x');
    if (Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < -30) openKey.value = key;
    else if (dx > 30) openKey.value = null;
  }

  function close(): void { openKey.value = null; }

  return { openKey, onTouchStart, onTouchMove, onTouchEnd, close };
}
