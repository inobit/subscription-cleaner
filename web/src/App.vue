<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ApiError, api, post, put } from './api';
import { toast } from './notify';
import { statusOf, type ImpactMap } from './impact';
import { profileSummary } from './summary';
import GroupsView from './components/GroupsView.vue';
import RulesetsView from './components/RulesetsView.vue';
import ProfilesView from './components/ProfilesView.vue';
import NodesView from './components/NodesView.vue';
import LinkTokenInput from './components/LinkTokenInput.vue';
import { currentLinkToken, linkToken, TOKEN_PLACEHOLDER } from './token-store';
import RulesView from './components/RulesView.vue';
import SettingsView from './components/SettingsView.vue';
import ToastHost from './components/ToastHost.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import PreviewModal from './components/PreviewModal.vue';
import SheetDialog from './components/SheetDialog.vue';
import LogoutIcon from './components/LogoutIcon.vue';
import CopyButton from './components/CopyButton.vue';
import LoadingBlock from './components/LoadingBlock.vue';
import ReadLogPanel from './components/ReadLogPanel.vue';
import SunIcon from './components/SunIcon.vue';
import MoonIcon from './components/MoonIcon.vue';

const tabs = [
  { key: 'overview', label: '首页' },
  { key: 'groups', label: '策略组' },
  { key: 'rulesets', label: '规则集' },
  { key: 'rules', label: '标准规则' },
  { key: 'proxies', label: '节点' },
  { key: 'profiles', label: '配置' },
  { key: 'settings', label: '设置' },
] as const;

type TabKey = (typeof tabs)[number]['key'];

/** tab ↔ URL 段（/admin/<seg>，首页为空），用于 History 路由与深链 */
const TAB_PATHS: Record<TabKey, string> = {
  overview: '',
  groups: 'groups',
  rulesets: 'rulesets',
  rules: 'rules',
  proxies: 'nodes',
  profiles: 'profiles',
  settings: 'settings',
};
const PATH_TABS = new Map(Object.entries(TAB_PATHS).map(([key, seg]) => [seg, key as TabKey]));

function tabFromLocation(): TabKey {
  const seg = location.pathname.replace(/^\/admin\/?/, '').replace(/\/$/, '');
  return PATH_TABS.get(seg) ?? 'overview';
}
function pathOf(key: TabKey): string {
  const seg = TAB_PATHS[key];
  return seg ? `/admin/${seg}` : '/admin';
}
const primaryTabs: TabKey[] = ['overview', 'profiles', 'groups', 'proxies'];

const theme = ref<'dark' | 'light'>((localStorage.getItem('ui-theme') as 'dark' | 'light') || 'light');

/** 图标包分浅色/深色两套，随主题切换 favicon 与 iOS 添加到主屏图标 */
function applyThemeIcons(value: 'dark' | 'light'): void {
  const setHref = (kind: string, href: string): void => {
    const link = document.querySelector<HTMLLinkElement>(`link[data-icon="${kind}"]`);
    if (link) link.href = href;
  };
  setHref('favicon', `/favicon-${value}.ico`);
  setHref('apple-touch', `/apple-touch-icon-${value}.png`);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = value === 'dark' ? '#12151b' : '#f4f4f4';
}

watch(theme, (value) => {
  document.documentElement.dataset.theme = value;
  localStorage.setItem('ui-theme', value);
  applyThemeIcons(value);
}, { immediate: true });

const authed = ref(false);
/** 首次校验会话期间不渲染登录页，避免刷新时闪一下登录表单 */
const booting = ref(true);
const password = ref('');
const busy = ref(false);
const tab = ref<TabKey>(tabFromLocation());
const navOpen = ref(false);
const meta = ref<any>({ groups: [], rulesets: [], rules: [], profiles: [] });
const impact = ref<ImpactMap>({});
/** 每个配置实际进入产出的数量，后端算好（规则依赖闭包） */
const summaries = ref<Record<string, { target: string; rules: number; groups: number; rulesets: number }>>({});
const profilesRef = ref<InstanceType<typeof ProfilesView> | null>(null);
const previewOpen = ref(false);
const previewTitle = ref('');
const previewText = ref('');
const previewFilename = ref('config.yaml');
const previewProblems = ref<string[]>([]);
const previewWarnings = ref<string[]>([]);
/** 链接与预览原样使用的 token 占位符；用户复制链接后自行替换 */
const readToken = computed(() => linkToken.value);
const currentLabel = computed(() => tabs.find((t) => t.key === tab.value)?.label ?? '');

async function load(): Promise<void> {
  const [nextMeta, nextImpact, nextSummary] = await Promise.all([
    api<any>('/meta'), api<any>('/impact'), api<any>('/profile-summaries'),
  ]);
  meta.value = nextMeta;
  impact.value = nextImpact.impact ?? {};
  summaries.value = nextSummary.summaries ?? {};
  authed.value = true;
}

onMounted(async () => {
  // 未知路径（如 /admin/foo）回到首页
  if (location.pathname !== pathOf(tab.value)) history.replaceState({ tab: tab.value }, '', pathOf(tab.value));
  try { await load(); } catch { authed.value = false; } finally { booting.value = false; }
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

/** 保存失败的完整问题清单，用弹层展示（避免一串 toast 滚走） */
const saveProblems = ref<string[]>([]);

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
    const problems = err.problems?.length ? err.problems : [err.message ?? String(e)];
    saveProblems.value = [...new Set(problems)];
    toast.error(err.message ?? String(e));
    throw e;
  }
}

function go(key: TabKey): void {
  tab.value = key;
  navOpen.value = false;
  if (location.pathname !== pathOf(key)) history.pushState({ tab: key }, '', pathOf(key));
}

// 浏览器前进/后退与直接打开深链
function onPopState(): void { tab.value = tabFromLocation(); }
onMounted(() => window.addEventListener('popstate', onPopState));
onUnmounted(() => window.removeEventListener('popstate', onPopState));

/** 下载链接按配置名寻址（一个 target 可以有多份配置，旧版按 target 的路径仍兼容） */
function linkPrefix(profile: { name: string }): string {
  return `${location.origin}/${profile.name}?token=`;
}
function configUrl(profile: { name: string }): string {
  return `${linkPrefix(profile)}${currentLinkToken()}`;
}

async function editProfile(name: string): Promise<void> {
  go('profiles');
  await nextTick();
  profilesRef.value?.openProfile(name);
}

/** target → 预览标题与文件名；QX 习惯以 .conf 后缀整份导入 */
const PREVIEW_TITLE: Record<string, string> = { mihomo: 'mihomo YAML', loon: 'Loon conf', qx: 'Quantumult X conf' };
const PREVIEW_FILENAME: Record<string, string> = { mihomo: 'config.yaml', loon: 'config.lcf', qx: 'config.conf' };

async function previewProfile(profile: any): Promise<void> {
  try {
    const res = await post<any>('/preview', { scope: 'config', target: profile.target, profile, token: currentLinkToken() });
    previewText.value = res.rendered ?? JSON.stringify(res, null, 2);
    previewTitle.value = `${profile.name} · ${PREVIEW_TITLE[profile.target] ?? profile.target}`;
    previewFilename.value = PREVIEW_FILENAME[profile.target] ?? 'config.txt';
    previewProblems.value = res.report?.problems ?? [];
    previewWarnings.value = res.report?.warnings ?? [];
    previewOpen.value = true;
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

function showPreview(payload: { text: string; title: string; filename: string; problems?: string[]; warnings?: string[] }): void {
  previewText.value = payload.text;
  previewTitle.value = payload.title;
  previewFilename.value = payload.filename;
  previewProblems.value = payload.problems ?? [];
  previewWarnings.value = payload.warnings ?? [];
  previewOpen.value = true;
}
</script>

<template>
  <ToastHost />
  <ConfirmDialog />
  <SheetDialog :open="saveProblems.length > 0" :title="`保存失败 · ${saveProblems.length} 处问题`" fill @close="saveProblems = []">
    <ul class="problems-list">
      <li v-for="problem in saveProblems" :key="problem">{{ problem }}</li>
    </ul>
  </SheetDialog>

  <PreviewModal
    :open="previewOpen" :title="previewTitle" :text="previewText" :filename="previewFilename"
    :problems="previewProblems" :warnings="previewWarnings" @close="previewOpen = false"
  />

  <LoadingBlock v-if="booting" full label="正在加载…" />

  <div v-else-if="!authed" class="login-wrap">
    <form class="card login" @submit.prevent="login">
      <div class="login-brand">
        <img class="login-logo" :src="theme === 'dark' ? '/logo-dark.png' : '/logo-light.png'" alt="" width="40" height="40" />
        <h1>配置管理</h1>
      </div>
      <p class="muted">输入管理员密码登录</p>
      <input v-model="password" type="password" autocomplete="current-password" placeholder="管理员密码" />
      <div class="actions"><button type="submit" class="primary" :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button></div>
    </form>
  </div>

  <div v-else class="shell">
    <aside class="sidebar">
      <div class="brand">
        <img class="brand-logo" :src="theme === 'dark' ? '/logo-dark.png' : '/logo-light.png'" alt="" width="22" height="22" />
        配置管理
      </div>
      <button v-for="t in tabs" :key="t.key" :class="{ active: tab === t.key }" @click="go(t.key)">{{ t.label }}</button>
      <div class="spacer" />
      <button :title="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'" @click="theme = theme === 'dark' ? 'light' : 'dark'">
        <component :is="theme === 'dark' ? SunIcon : MoonIcon" />{{ theme === 'dark' ? '浅色' : '深色' }}
      </button>
      <button title="退出登录" @click="logout"><LogoutIcon /> 退出</button>
    </aside>

    <header class="appbar">
      <button class="nav-toggle" title="打开导航菜单" @click="navOpen = true">
        <svg class="mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      <h1>{{ currentLabel }}</h1>
    </header>

    <nav v-if="navOpen" class="nav-drawer">
      <div class="nav-mask" @click="navOpen = false" />
      <aside>
        <div class="nav-brand">
          <img class="brand-logo" :src="theme === 'dark' ? '/logo-dark.png' : '/logo-light.png'" alt="" width="22" height="22" />
          配置管理
        </div>
        <button v-for="t in tabs" :key="t.key" :class="{ active: tab === t.key }" @click="go(t.key)">{{ t.label }}</button>
        <div class="spacer" />
        <button @click="theme = theme === 'dark' ? 'light' : 'dark'">
          <component :is="theme === 'dark' ? SunIcon : MoonIcon" />{{ theme === 'dark' ? '浅色主题' : '深色主题' }}
        </button>
        <button title="退出登录" @click="logout"><LogoutIcon /> 退出</button>
      </aside>
    </nav>

    <div class="body-grid">
      <main>
        <section v-if="tab === 'overview'">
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
              <p class="muted">{{ summaries[p.name] ? `${summaries[p.name].target} · ${summaries[p.name].rules} 条规则 · ${summaries[p.name].groups} 个策略组 · ${summaries[p.name].rulesets} 个规则集` : profileSummary(p, meta) }}</p>
              <div v-if="statusOf(impact, 'profile', p.name) && !statusOf(impact, 'profile', p.name)!.ok" class="badges">
                <span class="badge impact" :title="statusOf(impact, 'profile', p.name)!.reasons.join('；')">待校验</span>
              </div>
              <div class="link-row">
                <LinkTokenInput
                  :prefix="linkPrefix(p)"
                  :model-value="linkToken"
                  :aria-label="`${p.name} API token`"
                  @update:model-value="(v: string) => (linkToken = v)"
                />
                <CopyButton :text="configUrl(p)" :title="`复制 ${p.name} 的配置下载链接`" />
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
        <ProfilesView v-else-if="tab === 'profiles'" ref="profilesRef" :meta="meta" :save="saveMeta" :impact="impact" :token="readToken" :summaries="summaries" @preview="showPreview" />
        <NodesView v-else-if="tab === 'proxies'" />
        <SettingsView v-else-if="tab === 'settings'" />
      </main>

      <ReadLogPanel />
    </div>

    <nav class="bottom-nav">
      <button v-for="key in primaryTabs" :key="key" :class="{ active: tab === key }" :title="tabs.find((t) => t.key === key)?.label" @click="go(key)">
        <span class="label">{{ tabs.find((t) => t.key === key)?.label }}</span>
      </button>
    </nav>
  </div>
</template>
