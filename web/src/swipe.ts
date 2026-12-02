import { ref } from 'vue';

/** 露出的操作区宽度，与样式里的 60px 保持一致 */
const ACTION_WIDTH = 60;

/**
 * 移动端左滑露出删除按钮
 * 拖动时按 0.55 的阻尼跟手，松手后按位移是否过半决定展开/回弹
 */
export function useSwipe(actionWidth = ACTION_WIDTH) {
  const openKey = ref<string | null>(null);
  let startX = 0;
  let startY = 0;
  let startOffset = 0;
  let tracking = false;

  function onTouchStart(key: string, event: TouchEvent): void {
    const touch = event.touches[0];
    if (!touch) return;
    startX = touch.clientX;
    startY = touch.clientY;
    startOffset = openKey.value === key ? actionWidth : 0;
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
    el.classList.add('swiping');
    // 阻尼：手指位移的一半映射到露出距离
    const next = Math.min(actionWidth, Math.max(0, startOffset - dx * 0.55));
    el.style.setProperty('--swipe-x', `${next}px`);
  }

  function onTouchEnd(key: string, event: TouchEvent, el?: HTMLElement | null): void {
    if (!tracking) return;
    tracking = false;
    const touch = event.changedTouches[0];
    const dx = touch ? touch.clientX - startX : 0;
    const dy = touch ? touch.clientY - startY : 0;
    if (el) {
      el.classList.remove('swiping');
      el.style.removeProperty('--swipe-x');
    }
    if (Math.abs(dx) <= Math.abs(dy)) return;
    const offset = Math.min(actionWidth, Math.max(0, startOffset - dx * 0.55));
    if (offset > actionWidth / 2) openKey.value = key;
    else if (dx > 20 || offset === 0) openKey.value = null;
  }

  function close(): void { openKey.value = null; }

  return { openKey, onTouchStart, onTouchMove, onTouchEnd, close };
}
