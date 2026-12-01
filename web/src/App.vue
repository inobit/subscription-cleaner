<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { ApiError, api, post, put } from './api';
import { toast } from './notify';
import { statusOf, type ImpactMap } from './impact';
import GroupsView from './components/GroupsView.vue';
import RulesetsView from './components/RulesetsView.vue';
import ProfilesView from './components/ProfilesView.vue';
import SourcesView from './components/SourcesView.vue';
import ProxiesView from './components/ProxiesView.vue';
import LinkTokenInput from './components/LinkTokenInput.vue';
import { currentLinkToken, linkToken, TOKEN_PLACEHOLDER } from './token-store';
import RulesView from './components/RulesView.vue';
import SettingsView from './components/SettingsView.vue';
import ToastHost from './components/ToastHost.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import PreviewModal from './components/PreviewModal.vue';
import LogoutIcon from './components/LogoutIcon.vue';
import CopyButton from './components/CopyButton.vue';

const icons: Record<string, string> = {
  overview: '▦', groups: '◈', rulesets: '▤', rules: '≡',
  profiles: '▣', sources: '🔗', proxies: '⬡', settings: '⚙',
};

const tabs = [
  { key: 'overview', label: '首页' },
  { key: 'groups', label: '策略组' },
  { key: 'rulesets', label: '规则集' },
  { key: 'rules', label: '标准规则' },
  { key: 'proxies', label: '节点' },
  { key: 'sources', label: '订阅源' },
  { key: 'profiles', label: '配置' },
  { key: 'settings', label: '设置' },
] as const;

type TabKey = (typeof tabs)[number]['key'];
const primaryTabs: TabKey[] = ['overview', 'proxies', 'profiles', 'groups'];

const theme = ref<'dark' | 'light'>((localStorage.getItem('ui-theme') as 'dark' | 'light') || 'light');
watch(theme, (value) => {
  document.documentElement.dataset.theme = value;
  localStorage.setItem('ui-theme', value);
}, { immediate: true });

const authed = ref(false);
const password = ref('');
const busy = ref(false);
const tab = ref<TabKey>('overview');
const navOpen = ref(false);
const meta = ref<any>({ groups: [], rulesets: [], rules: [], profiles: [] });
const impact = ref<ImpactMap>({});
const profilesRef = ref<InstanceType<typeof ProfilesView> | null>(null);
const previewOpen = ref(false);
const previewTitle = ref('');
const previewText = ref('');
const previewFilename = ref('config.yaml');
/** 链接与预览原样使用的 token 占位符；用户复制链接后自行替换 */
const readToken = computed(() => linkToken.value);
const currentLabel = computed(() => tabs.find((t) => t.key === tab.value)?.label ?? '');

async function load(): Promise<void> {
  const [nextMeta, nextImpact] = await Promise.all([api<any>('/meta'), api<any>('/impact')]);
  meta.value = nextMeta;
  impact.value = nextImpact.impact ?? {};
  authed.value = true;
}

onMounted(async () => {
  try { await load(); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); authed.value = false; }
});

async function login(): Promise<void> {
  busy.value = true;
  try {
    await post('/login', { password: password.value });
    password.value = '';
    await load();
    toast.info('登录成功');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  } finally { busy.value = false; }
}

async function logout(): Promise<void> {
  await post('/logout', {});
  authed.value = false;
  toast.info('已退出');
}

async function saveMeta(next: any): Promise<void> {
  try {
    const res = await put<{ warnings?: string[]; affected?: string[] }>('/meta', next);
    await load();
    toast.info('已保存');
    for (const warning of res.warnings ?? []) toast.warn(warning);
    if (res.affected?.length) {
      const names = res.affected.map((key) => key.includes(':') ? key.slice(key.indexOf(':') + 1) : key);
      toast.warn(`待校验：${names.join('、')}`);
    } else {
      toast.info('没有待校验的实体');
    }
  } catch (e) {
    const err = e as ApiError;
    toast.error(err.message ?? String(e));
    for (const problem of err.problems ?? []) toast.error(problem);
    throw e;
  }
}

function go(key: TabKey): void {
  tab.value = key;
  navOpen.value = false;
}

function linkPrefix(target: string): string {
  return `${location.origin}/${target}?token=`;
}
function configUrl(target: string): string {
  return `${linkPrefix(target)}${currentLinkToken()}`;
}

async function editProfile(name: string): Promise<void> {
  go('profiles');
  await nextTick();
  profilesRef.value?.openProfile(name);
}

async function previewProfile(profile: any): Promise<void> {
  try {
    const res = await post<any>('/preview', { scope: 'config', target: profile.target, profile, token: currentLinkToken() });
    previewText.value = res.rendered ?? JSON.stringify(res, null, 2);
    previewTitle.value = `${profile.name} · ${profile.target === 'mihomo' ? 'mihomo YAML' : 'Loon conf'}`;
    previewFilename.value = profile.target === 'mihomo' ? 'config.yaml' : 'config.lcf';
    previewOpen.value = true;
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

function showPreview(payload: { text: string; title: string; filename: string }): void {
  previewText.value = payload.text;
  previewTitle.value = payload.title;
  previewFilename.value = payload.filename;
  previewOpen.value = true;
}
</script>

<template>
  <ToastHost />
  <ConfirmDialog />
  <PreviewModal :open="previewOpen" :title="previewTitle" :text="previewText" :filename="previewFilename" @close="previewOpen = false" />

  <div v-if="!authed" class="login-wrap">
    <form class="card login" @submit.prevent="login">
      <h1>配置管理</h1>
      <p class="muted">输入管理员密码登录</p>
      <input v-model="password" type="password" autocomplete="current-password" placeholder="管理员密码" />
      <div class="actions"><button type="submit" class="primary" :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button></div>
    </form>
  </div>

  <div v-else class="shell">
    <aside class="sidebar">
      <div class="brand">配置管理</div>
      <button v-for="t in tabs" :key="t.key" :class="{ active: tab === t.key }" @click="go(t.key)">
        <span>{{ icons[t.key] }}</span>{{ t.label }}
      </button>
      <div class="spacer" />
      <button :title="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'" @click="theme = theme === 'dark' ? 'light' : 'dark'">
        {{ theme === 'dark' ? '☀ 浅色' : '☾ 深色' }}
      </button>
      <button title="退出登录" @click="logout"><LogoutIcon /> 退出</button>
    </aside>

    <header class="appbar">
      <button class="icon nav-toggle" title="打开导航菜单" @click="navOpen = true">☰</button>
      <h1>{{ currentLabel }}</h1>
    </header>

    <nav v-if="navOpen" class="nav-drawer">
      <div class="nav-mask" @click="navOpen = false" />
      <aside>
        <h2>全部页面</h2>
        <button v-for="t in tabs" :key="t.key" :class="{ active: tab === t.key }" @click="go(t.key)">
          <span>{{ icons[t.key] }}</span>{{ t.label }}
        </button>
        <div class="spacer" />
        <button @click="theme = theme === 'dark' ? 'light' : 'dark'">{{ theme === 'dark' ? '☀ 浅色主题' : '☾ 深色主题' }}</button>
        <button title="退出登录" @click="logout"><LogoutIcon /> 退出</button>
      </aside>
    </nav>

    <main>
      <section v-if="tab === 'overview'">
        <header class="page-header"><h2>概览</h2></header>
        <div class="card">
          <h2>全局数量</h2>
          <div class="stats">
            <div class="stat"><span class="muted">策略组</span><strong>{{ meta.groups?.length ?? 0 }}</strong></div>
            <div class="stat"><span class="muted">规则集</span><strong>{{ meta.rulesets?.length ?? 0 }}</strong></div>
            <div class="stat"><span class="muted">标准规则</span><strong>{{ meta.rules?.length ?? 0 }}</strong></div>
            <div class="stat"><span class="muted">配置数</span><strong>{{ meta.profiles?.length ?? 0 }}</strong></div>
          </div>
        </div>
        <div class="grid">
          <div v-for="p in meta.profiles ?? []" :key="p.name" class="card">
            <h2>{{ p.name }}</h2>
            <p class="muted">{{ p.target }} · {{ p.rules?.length ?? 0 }} 条规则 · {{ p.groups?.length ?? 0 }} 个选组</p>
            <div v-if="statusOf(impact, 'profile', p.name) && !statusOf(impact, 'profile', p.name)!.ok" class="badges">
              <span class="badge impact" :title="statusOf(impact, 'profile', p.name)!.reasons.join('；')">待校验</span>
            </div>
            <div class="link-row">
              <LinkTokenInput
                :prefix="linkPrefix(p.target)"
                :model-value="linkToken"
                :aria-label="`${p.target} API token`"
                @update:model-value="(v: string) => (linkToken = v)"
              />
              <CopyButton :text="configUrl(p.target)" :title="`复制 ${p.name} 的配置下载链接`" />
            </div>
            <div class="actions">
              <button class="primary" :title="`编辑配置 ${p.name}`" @click="editProfile(p.name)">编辑</button>
              <button :title="`预览 ${p.name} 的完整导出`" @click="previewProfile(p)">预览</button>
            </div>
          </div>
          <p v-if="!(meta.profiles ?? []).length" class="empty">还没有配置，请在「配置」页新增。</p>
        </div>
      </section>

      <GroupsView v-else-if="tab === 'groups'" :meta="meta" :save="saveMeta" :impact="impact" />
      <RulesetsView v-else-if="tab === 'rulesets'" :meta="meta" :save="saveMeta" :impact="impact" />
      <RulesView v-else-if="tab === 'rules'" :meta="meta" :save="saveMeta" :impact="impact" />
      <ProfilesView v-else-if="tab === 'profiles'" ref="profilesRef" :meta="meta" :save="saveMeta" :impact="impact" :token="readToken" @preview="showPreview" />
      <SourcesView v-else-if="tab === 'sources'" />
      <ProxiesView v-else-if="tab === 'proxies'" />
      <SettingsView v-else-if="tab === 'settings'" />
    </main>

    <nav class="bottom-nav">
      <button v-for="key in primaryTabs" :key="key" :class="{ active: tab === key }" :title="tabs.find((t) => t.key === key)?.label" @click="go(key)">
        <span class="ico">{{ icons[key] }}</span><span class="label">{{ tabs.find((t) => t.key === key)?.label }}</span>
      </button>
    </nav>
  </div>
</template>
