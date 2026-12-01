import { ref, watch } from 'vue';

/**
 * 下载链接里的 token 段：全站共享一份，保存在 sessionStorage。
 * 选 session 而不是 local：token 等同配置凭据，只在本标签页会话内保留，
 * 关闭标签页即清除，避免明文长期留在磁盘上。
 */
const KEY = 'link-api-token';
export const TOKEN_PLACEHOLDER = '<your api token>';

function read(): string {
  try {
    return sessionStorage.getItem(KEY) || TOKEN_PLACEHOLDER;
  } catch {
    return TOKEN_PLACEHOLDER;
  }
}

/** 共享状态：概览与配置编辑页改的是同一个值 */
export const linkToken = ref(read());

watch(linkToken, (value) => {
  try {
    if (!value || value === TOKEN_PLACEHOLDER) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, value);
  } catch { /* 隐私模式忽略 */ }
});

// 其它标签页改值时同步（storage 事件只在同源其他文档触发）
window.addEventListener('storage', (event) => {
  if (event.key !== KEY) return;
  const next = event.newValue || TOKEN_PLACEHOLDER;
  if (next !== linkToken.value) linkToken.value = next;
});

export function currentLinkToken(): string {
  return linkToken.value || TOKEN_PLACEHOLDER;
}
