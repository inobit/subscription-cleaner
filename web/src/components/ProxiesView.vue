<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import EntityList from './EntityList.vue';
import CopyButton from './CopyButton.vue';
import { api, del, post, put } from '../api';
import { askConfirm, toast } from '../notify';

const blank = () => ({
  name: '', type: 'vless', server: '', port: 443, uuid: '', password: '',
  network: 'tcp', tls: true, flow: '', servername: '', skipCert: false, udp: true,
  publicKey: '', shortId: '', path: '', host: '', down: '', up: '', ports: '',
});
const items = ref<Array<{ id: number; data: any }>>([]);
const form = reactive(blank());
const snapshot = ref(JSON.stringify(blank()));
const mode = ref<'object' | 'link'>('object');
const link = ref('');
const linkSnapshot = ref('');
const editing = ref<number | null>(null);
const open = ref(false);
const linkInput = ref<HTMLTextAreaElement | null>(null);
/** 切到链接视图时直接聚焦并全选，方便整体替换 */
function selectAllLink(): void { linkInput.value?.select(); }

async function load(): Promise<void> {
  items.value = (await api<any>('/proxies/items')).items ?? [];
}
onMounted(load);

/** 链接解析出关键字段用于列表展示（不在列表里贴整条链接） */
function linkSummary(link: string): string {
  try {
    const url = new URL(link);
    const proto = url.protocol.replace(':', '');
    const type = (proto === 'hy2' ? 'hysteria2' : proto).toUpperCase();
    return `${type} · ${url.hostname}:${url.port || '443'}`;
  } catch {
    return '分享链接';
  }
}
function nodeSummary(data: any): string {
  if (typeof data === 'string') return linkSummary(data);
  const type = String(data?.type ?? '').toUpperCase();
  return `${type} · ${data?.server ?? ''}:${data?.port ?? ''}`;
}
const list = computed(() => items.value.map((item) => {
  const name = typeof item.data === 'string'
    ? (() => { try { return decodeURIComponent(new URL(item.data).hash.slice(1)) || '(未命名)'; } catch { return '(未命名)'; } })()
    : (item.data?.name ?? '(未命名)');
  return { key: String(item.id), title: name, summary: nodeSummary(item.data) };
}));
const dirty = computed(() => JSON.stringify(form) !== snapshot.value || link.value !== linkSnapshot.value);

function fill(item: { id: number; data: any } | null): void {
  Object.assign(form, blank());
  link.value = '';
  if (item && typeof item.data === 'string') {
    // 链接节点也先解析成表单展示，链接视图保留原文
    link.value = item.data;
    applyLinkToForm(item.data);
    mode.value = 'object';
  } else {
    mode.value = 'object';
    const d = item?.data ?? {};
    Object.assign(form, {
      name: d.name ?? '', type: d.type ?? 'vless', server: d.server ?? '', port: d.port ?? 443,
      uuid: d.uuid ?? '', password: d.password ?? '', network: d.network ?? 'tcp',
      tls: d.tls ?? true, flow: d.flow ?? '', servername: d.servername ?? d.sni ?? '',
      skipCert: Boolean(d['skip-cert-verify']), udp: d.udp ?? true,
      publicKey: d['reality-opts']?.['public-key'] ?? '', shortId: d['reality-opts']?.['short-id'] ?? '',
      path: d['ws-opts']?.path ?? '', host: d['ws-opts']?.headers?.Host ?? '',
      down: d.down ?? '', up: d.up ?? '', ports: d.ports ?? '',
    });
  }
  snapshot.value = JSON.stringify(form);
  linkSnapshot.value = link.value;
}
function create(): void { editing.value = null; fill(null); open.value = true; }
function select(key: string): void {
  const item = items.value.find((x) => String(x.id) === key);
  if (!item) return;
  editing.value = item.id; fill(item); open.value = true;
}
function close(): void { open.value = false; editing.value = null; }

/** 表单与链接是同一个节点的两种视图，切换时互相生成 / 解析 */
function shareLinkFromForm(): string {
  const name = encodeURIComponent(form.name || '节点');
  const server = form.server || 'example.com';
  const port = Number(form.port) || 443;
  if (form.type === 'vless') {
    const params: string[] = [];
    if (form.network === 'ws') {
      params.push('transport=ws', `path=${encodeURIComponent(form.path || '/')}`, `host=${encodeURIComponent(form.host || form.servername || server)}`);
    }
    if (form.flow) params.push(`flow=${encodeURIComponent(form.flow)}`);
    if (form.servername) params.push(`sni=${encodeURIComponent(form.servername)}`);
    if (form.tls || form.publicKey) params.push('over-tls=true');
    if (form.publicKey) params.push(`public-key=${encodeURIComponent(form.publicKey)}`, `short-id=${encodeURIComponent(form.shortId)}`);
    return `vless://${encodeURIComponent(form.uuid || '')}@${server}:${port}${params.length ? '?' + params.join('&') : ''}#${name}`;
  }
  const cred = encodeURIComponent(form.password || '');
  if (form.type === 'hysteria2') {
    const params: string[] = [];
    if (form.servername) params.push(`sni=${encodeURIComponent(form.servername)}`);
    if (form.skipCert) params.push('insecure=1');
    if (form.ports) params.push(`mport=${encodeURIComponent(form.ports)}`);
    if (form.up) params.push(`up=${encodeURIComponent(form.up)}`);
    if (form.down) params.push(`down=${encodeURIComponent(form.down)}`);
    return `hysteria2://${cred}@${server}:${port}/${params.length ? '?' + params.join('&') : ''}#${name}`;
  }
  return `${form.type}://${cred}@${server}:${port}#${name}`;
}

function applyLinkToForm(value: string): boolean {
  const match = /^([a-z0-9]+):\/\/([^@?#]+)@([^:/?#]+):(\d+)([^#]*)#?(.*)$/i.exec(value.trim());
  if (!match) return false;
  const [, protocol, rawCred, server, port, rawQuery, rawName] = match;
  const cred = decodeURIComponent(rawCred);
  const query = new URLSearchParams(rawQuery.replace(/^\?/, ''));
  const type = protocol.toLowerCase() === 'hy2' ? 'hysteria2' : protocol.toLowerCase();
  const next = blank();
  Object.assign(next, {
    name: decodeURIComponent(rawName || ''), type, server, port: Number(port),
    uuid: type === 'vless' ? cred : '', password: type === 'vless' ? '' : cred,
    network: query.get('transport') === 'ws' ? 'ws' : 'tcp',
    tls: query.get('over-tls') === 'true' || Boolean(query.get('public-key')),
    flow: query.get('flow') ?? '',
    servername: query.get('sni') ?? '',
    publicKey: query.get('public-key') ?? '',
    shortId: query.get('short-id') ?? '',
    path: query.get('path') ?? '',
    host: query.get('host') ?? '',
    skipCert: query.get('skip-cert-verify') === 'true' || query.get('insecure') === '1' || query.get('insecure') === 'true',
    udp: query.get('udp') !== 'false',
    up: query.get('up') ?? query.get('upmbps') ?? '',
    down: query.get('down') ?? query.get('downmbps') ?? '',
    ports: query.get('mport') ?? query.get('ports') ?? '',
  });
  Object.assign(form, next);
  return true;
}

function switchMode(next: 'object' | 'link'): void {
  if (next === mode.value) return;
  if (next === 'link') {
    if (!link.value.trim()) link.value = shareLinkFromForm();
  } else if (link.value.trim() && !applyLinkToForm(link.value)) {
    toast.warn('链接无法解析为表单，保留当前内容');
  }
  mode.value = next;
  snapshot.value = JSON.stringify(form);
  linkSnapshot.value = link.value;
}

function build(): any {
  if (mode.value === 'link') {
    const value = link.value.trim();
    if (!/^(vless|hysteria2|hy2|trojan|ss):\/\//i.test(value)) throw new Error('分享链接协议不受支持');
    return value;
  }
  if (!form.name || !form.server) throw new Error('名称和服务器必填');
  const node: any = { name: form.name, type: form.type, server: form.server, port: Number(form.port), udp: Boolean(form.udp) };
  if (form.type === 'vless') {
    if (!form.uuid) throw new Error('VLESS 需要 uuid');
    Object.assign(node, { uuid: form.uuid, network: form.network, tls: Boolean(form.tls) });
    if (form.flow) node.flow = form.flow;
    if (form.servername) node.servername = form.servername;
    if (form.skipCert) node['skip-cert-verify'] = true;
    if (form.publicKey) node['reality-opts'] = { 'public-key': form.publicKey, 'short-id': form.shortId };
    if (form.network === 'ws') node['ws-opts'] = { path: form.path || '/', ...(form.host ? { headers: { Host: form.host } } : {}) };
  } else if (form.type === 'hysteria2') {
    if (!form.password) throw new Error('Hysteria2 需要 password');
    node.password = form.password;
    if (form.servername) node.sni = form.servername;
    if (form.skipCert) node['skip-cert-verify'] = true;
    if (form.down) node.down = String(form.down);
    if (form.up) node.up = String(form.up);
    if (form.ports) node.ports = form.ports;
  } else {
    if (!form.password) throw new Error(`${form.type} 需要 password`);
    node.password = form.password;
    if (form.servername) node.servername = form.servername;
  }
  return node;
}

const latency = ref('');
async function testLatency(): Promise<void> {
  latency.value = '测试中…';
  try {
    const res = await post<any>('/latency', { server: form.server, port: Number(form.port) });
    latency.value = res.ok ? `${res.ms} ms（${res.scheme}）` : `失败：${res.error ?? '未知原因'}`;
  } catch (e) {
    latency.value = e instanceof Error ? e.message : String(e);
  }
}

async function save(): Promise<void> {
  try {
    const body = build();
    if (editing.value) await put(`/proxies/${editing.value}`, body);
    else await post('/proxies', body);
    toast.info(editing.value ? '节点已更新' : '节点已新增');
    close();
    await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}

async function remove(): Promise<void> {
  if (!editing.value || !await askConfirm(`删除节点 #${editing.value}？`)) return;
  try {
    await del(`/proxies/${editing.value}`);
    toast.info('节点已删除');
    close(); await load();
  } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
}
</script>

<template>
  <EntityList title="手动节点" :items="list" :selected="editing ? String(editing) : null" create-label="新增节点" @select="select" @create="create" />
  <EntityDrawer
    :open="open" :title="editing ? `编辑节点 #${editing}` : '新增节点'"
    :dirty="dirty" :delete-label="editing ? '节点' : ''" @close="close" @delete="remove" @save="save"
  >
    <div class="actions">
      <button :class="{ primary: mode === 'object' }" title="表单视图" @click="switchMode('object')">表单</button>
      <button :class="{ primary: mode === 'link' }" title="链接视图" @click="switchMode('link')">链接</button>
    </div>
    <template v-if="mode === 'link'">
      <div class="section-head">
        <h3>分享链接</h3>
        <CopyButton :text="link" title="复制分享链接" />
      </div>
      <textarea
        ref="linkInput" v-model="link" class="mono" rows="5"
        placeholder="粘贴分享链接" @focus="selectAllLink"
      ></textarea>
    </template>
    <template v-else>
      <div class="two">
        <label>名称<input v-model="form.name" /></label>
        <label>协议<select v-model="form.type"><option v-for="t in ['vless', 'hysteria2', 'trojan', 'ss', 'vmess']" :key="t">{{ t }}</option></select></label>
      </div>
      <div class="two">
        <label>server<input v-model="form.server" class="mono" /></label>
        <label>port<input v-model.number="form.port" type="number" /></label>
      </div>
      <div class="inline-actions">
        <button
          title="从 Worker 直连该节点的 server:port，测的是「Worker → 节点」的连通性与握手耗时，不经过代理隧道，不代表真实代理速度"
          @click="testLatency"
        >连通性测速</button>
        <span v-if="latency" class="note mono" title="Worker 到节点的握手耗时">{{ latency }}</span>
      </div>
      <p class="note">该测试由 Worker 直连节点端口，只反映连通性与握手延迟，不等于代理转发速度。</p>
      <div class="two" v-if="form.type === 'vless'">
        <label>uuid<input v-model="form.uuid" class="mono" /></label>
        <label>flow<input v-model="form.flow" /></label>
      </div>
      <div class="two" v-else>
        <label>password<input v-model="form.password" type="password" /></label>
        <label>sni / servername<input v-model="form.servername" /></label>
      </div>
      <template v-if="form.type === 'vless'">
        <div class="two">
          <label>network<select v-model="form.network"><option>tcp</option><option>ws</option></select></label>
          <label>servername / sni<input v-model="form.servername" class="mono" /></label>
        </div>
        <div class="two" v-if="form.network === 'ws'">
          <label>ws path<input v-model="form.path" class="mono" /></label>
          <label>Host<input v-model="form.host" /></label>
        </div>
        <div class="two">
          <label>Reality public-key<input v-model="form.publicKey" class="mono" /></label>
          <label>short-id<input v-model="form.shortId" class="mono" /></label>
        </div>
      </template>
      <template v-if="form.type === 'hysteria2'">
        <div class="two">
          <label>down<input v-model="form.down" /></label>
          <label>up（Loon 会丢弃）<input v-model="form.up" /></label>
        </div>
        <label>ports<input v-model="form.ports" class="mono" /></label>
      </template>
      <label class="check" v-if="form.type === 'vless'"><input type="checkbox" v-model="form.tls" /> TLS</label>
      <label class="check"><input type="checkbox" v-model="form.skipCert" /> skip-cert-verify</label>
      <label class="check"><input type="checkbox" v-model="form.udp" /> UDP</label>
    </template>
  </EntityDrawer>
</template>
