<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { createToken, listTokens, revokeApiToken, type TokenInfo } from '../api';
import TrashIcon from './TrashIcon.vue';
import { askConfirm, toast } from '../notify';

const LIFETIMES = [
  { value: '1h', label: '1 小时' },
  { value: '1d', label: '1 天' },
  { value: '1w', label: '1 周' },
  { value: '1m', label: '1 月' },
  { value: '3m', label: '3 月' },
  { value: '1y', label: '1 年' },
  { value: 'never', label: 'Never' },
];

const tokens = ref<TokenInfo[]>([]);
const label = ref('');
const lifetime = ref('never');
const plain = ref<Record<string, string>>({});
const busy = ref(false);

async function load(): Promise<void> {
  try { tokens.value = (await listTokens()).tokens ?? []; }
  catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}
onMounted(load);

/** 过期时间固定为 yyyy/mm/dd hh:MM:ss，永不过期显示 Never */
function formatExpiry(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Never';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function create(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    const res = await createToken(label.value.trim(), lifetime.value);
    plain.value = { ...plain.value, [res.id]: res.token };
    label.value = '';
    toast.info('API token 已创建，明文只显示一次');
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}

async function revoke(token: TokenInfo): Promise<void> {
  if (!await askConfirm(`删除「${token.label}」？该 token 将立即失效。`)) return;
  try {
    await revokeApiToken(token.id);
    const next = { ...plain.value };
    delete next[token.id];
    plain.value = next;
    toast.info('API token 已删除');
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    toast.info('已复制到剪贴板');
  } catch { toast.warn('复制失败，请手动选择文本'); }
}
</script>

<template>
  <section>
    <h2 class="token-section-title">API Token</h2>

    <div class="card">
      <h2>创建 API token</h2>
      <p class="note">用于全部管理 API（含新增 / 修改节点），Bearer 或 ?token= 均可；静态 AUTH_TOKEN 继续兼容。</p>
      <div class="two">
        <label>名称<input v-model="label" placeholder="例如：家里 Loon" /></label>
        <label>有效期<select v-model="lifetime">
          <option v-for="item in LIFETIMES" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select></label>
      </div>
      <div class="actions"><button :disabled="busy" title="创建 API token" @click="create">创建</button></div>
    </div>

    <div class="card">
      <h2>API token（{{ tokens.length }}）</h2>
      <div class="token-table">
        <div class="token-head">
          <span>名称</span><span>token</span><span>过期时间</span><span />
        </div>
        <div v-for="token in tokens" :key="token.id" class="token-row">
          <span class="token-name">{{ token.label }}</span>
          <span class="mono token-value">
            <button v-if="plain[token.id]" class="link" :title="`复制 ${token.label} 的明文`" @click="copy(plain[token.id])">{{ plain[token.id] }}</button>
            <span v-else title="创建时只显示一次">••••••••</span>
          </span>
          <span class="token-expiry mono">{{ formatExpiry(token.expiresAt) }}</span>
          <button class="danger" title="删除该 token" :disabled="busy" @click="revoke(token)"><TrashIcon /></button>
        </div>
        <p v-if="!tokens.length" class="empty">还没有 token，使用上方表单创建。</p>
      </div>
    </div>
  </section>
</template>
