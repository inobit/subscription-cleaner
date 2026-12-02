<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { createToken, listTokens, post, revokeApiToken, type TokenInfo } from '../api';
import TrashIcon from './TrashIcon.vue';
import RotateIcon from './RotateIcon.vue';
import LoadingBlock from './LoadingBlock.vue';
import { askConfirm, toast } from '../notify';
import { useSwipe } from '../swipe';
import { formatTime } from '../time';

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
const { openKey, onTouchStart, onTouchMove, onTouchEnd } = useSwipe();
const busy = ref(false);
const loading = ref(true);

async function load(): Promise<void> {
  loading.value = true;
  try { tokens.value = (await listTokens()).tokens ?? []; }
  catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  finally { loading.value = false; }
}
onMounted(load);

/** 过期时间统一格式，永不过期显示 Never */
function formatExpiry(value?: string | null): string {
  return value ? formatTime(value, 'Never') : 'Never';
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

/** 轮换：同一行换新 token，名称与有效期不变，新明文就地展示 */
async function rotate(token: TokenInfo): Promise<void> {
  if (!await askConfirm(`为「${token.label}」生成新 token？旧 token 会立即失效。`)) return;
  busy.value = true;
  try {
    const res = await post<{ token: string }>(`/tokens/${token.id}/rotate`, {});
    plain.value = { ...plain.value, [token.id]: res.token };
    toast.info('已生成新 token');
    await load();
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally {
    busy.value = false;
  }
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
      <p class="note">用于全部管理 API（含新增 / 修改节点），Bearer 或 ?token= 均可。</p>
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
      <LoadingBlock v-if="loading" fill label="正在加载 token…" />
      <div v-else class="token-table">
        <div class="token-head">
          <span>名称</span><span>token</span><span>过期时间</span><span /><span />
        </div>
        <div
          v-for="token in tokens" :key="token.id" class="token-row swipe-row"
          :class="{ open: openKey === token.id }"
          @touchstart="onTouchStart(token.id, $event)"
          @touchmove="onTouchMove($event, $event.currentTarget as HTMLElement)"
          @touchend="onTouchEnd(token.id, $event, $event.currentTarget as HTMLElement)"
        >
          <div class="token-card-body swipe-target">
            <span class="token-name">{{ token.label }}</span>
            <span class="mono token-value">
              <button v-if="plain[token.id]" class="link" :title="`复制 ${token.label} 的明文`" @click="copy(plain[token.id])">{{ plain[token.id] }}</button>
              <span v-else title="创建时只显示一次">••••••••</span>
            </span>
            <span class="token-expiry mono">{{ formatExpiry(token.expiresAt) }}</span>
            <button class="mini-btn" title="生成新 token（旧 token 立即失效）" :disabled="busy" @click="rotate(token)"><RotateIcon /></button>
            <button class="mini-btn danger only-desktop" title="删除该 token" :disabled="busy" @click="revoke(token)"><TrashIcon /></button>
          </div>
          <button class="swipe-delete only-mobile" title="删除该 token" :disabled="busy" @click="revoke(token)"><TrashIcon /></button>
        </div>
        <p v-if="!tokens.length" class="empty">还没有 token，使用上方表单创建。</p>
      </div>
    </div>
  </section>
</template>
