import { ref } from 'vue';

export type ToastKind = 'info' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export const toasts = ref<ToastItem[]>([]);
let seq = 0;

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

function push(kind: ToastKind, message: string, ttl: number): void {
  const id = ++seq;
  toasts.value.push({ id, kind, message });
  window.setTimeout(() => dismissToast(id), ttl);
}

export const toast = {
  info: (message: string) => push('info', message, 4000),
  warn: (message: string) => push('warn', message, 6000),
  error: (message: string) => push('error', message, 7000),
};

interface ConfirmState {
  message: string;
  resolve: (value: boolean) => void;
}

export const confirmState = ref<ConfirmState | null>(null);

/** 统一确认弹窗，替代 alert / window.confirm */
export function askConfirm(message: string): Promise<boolean> {
  return new Promise((resolve) => { confirmState.value = { message, resolve }; });
}

export function answerConfirm(value: boolean): void {
  const state = confirmState.value;
  confirmState.value = null;
  state?.resolve(value);
}
