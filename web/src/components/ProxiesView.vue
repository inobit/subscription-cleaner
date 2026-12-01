<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import EntityDrawer from './EntityDrawer.vue';
import EntityList from './EntityList.vue';
import CopyButton from './CopyButton.vue';
import { api, del, post, put } from '../api';
import { askConfirm, toast } from '../notify';

/** 表单字段：全部都是 node 对象里真实存在的字段子集，转换一律走这两组映射 */
const blank = () => ({
  name: '', type: 'vless', server: '', port: 443, udp: true,
  uuid: '', password: '', cipher: '', plugin: '', pluginOpts: '',
  network: 'tcp', tls: true, flow: '', servername: '', skipCert: false,
  alpn: '', fingerprint: '', encryption: '',
  pbk: '', sid: '', wsPath: '', wsHost: '', grpcService: '',
  h2Host: '', h2Path: '', httpHost: '', httpPath: '',
  obfs: '', obfsPassword: '', up: '', down: '', ports: '',
});
type Form = ReturnType<typeof blank>;

/** 各协议在表单里已覆盖的字段，其余原样保留在 extra 里，保证来回转换不丢信息 */
const CONSUMED: Record<string, string[]> = {
  common: ['name', 'type', 'server', 'port', 'udp'],
  vless: ['uuid', 'network', 'tls', 'flow', 'servername', 'skip-cert-verify', 'alpn',
    'client-fingerprint', 'encryption', 'reality-opts', 'ws-opts', 'grpc-opts', 'h2-opts', 'http-opts'],
  hysteria2: ['password', 'sni', 'ports', 'up', 'down', 'obfs', 'obfs-password', 'skip-cert-verify', 'alpn', 'fingerprint'],
  trojan: ['password', 'sni', 'network', 'skip-cert-verify', 'alpn', 'client-fingerprint', 'ws-opts', 'grpc-opts'],
  ss: ['cipher', 'password', 'plugin', 'plugin-opts'],
};

function consumed(type: string): string[] {
  return [...CONSUMED.common, ...(CONSUMED[type] ?? [])];
}

const items = ref<Array<{ id: number; data: any }>>([]);
const form = reactive<Form>(blank());
const snapshot = ref(JSON.stringify(blank()));
/** 表单没覆盖到的字段（JSON 原文），保存时合并回 node */
const extra = ref('{}');
const mode = ref<'object' | 'link'>('object');
const link = ref('');
const linkSnapshot = ref('');
const editing = ref<number | null>(null);
const open = ref(false);
const latency = ref('');
const testing = ref(false);
/** 每个节点的最后一次测速结果，key 为节点 id */
const latencies = reactive<Record<number, { text: string; className: string }>>({});
const batchRunning = ref(false);
const testingIds = reactive<Record<number, boolean>>({});
const linkInput = ref<HTMLTextAreaElement | null>(null);

async function load(): Promise<void> {
  items.value = (await api<any>('/proxies/items')).items ?? [];
}
onMounted(load);

/** 单条节点（对象或分享链接）→ 节点对象；解析走服务端同一套解析器 */
async function toNode(data: any): Promise<Record<string, any>> {
  if (data && typeof data === 'object') return JSON.parse(JSON.stringify(data));
  const res = await post<{ node: Record<string, any> }>('/proxies/parse', { link: String(data ?? '') });
  return res.node;
}

function wsOpts(node: Record<string, any>): { path: string; host: string } {
  const ws = node['ws-opts'] as any;
  return { path: ws?.path ?? '', host: ws?.headers?.Host ?? '' };
}

/** node → 表单；extra 收留所有表单没覆盖的字段 */
function nodeToForm(node: Record<string, any>): void {
  const ws = wsOpts(node);
  const reality = (node['reality-opts'] ?? {}) as any;
  const grpc = (node['grpc-opts'] ?? {}) as any;
  const h2 = (node['h2-opts'] ?? {}) as any;
  const http = (node['http-opts'] ?? {}) as any;
  Object.assign(form, blank(), {
    name: node.name ?? '', type: node.type ?? 'vless', server: node.server ?? '',
    port: Number(node.port ?? 443), udp: node.udp !== false,
    uuid: node.uuid ?? '', password: node.password ?? '', cipher: node.cipher ?? '',
    plugin: node.plugin ?? '',
    pluginOpts: node['plugin-opts'] && typeof node['plugin-opts'] === 'object'
      ? Object.entries(node['plugin-opts']).map(([k, v]) => `${k}=${v}`).join(';')
      : '',
    network: node.network ?? 'tcp', tls: Boolean(node.tls),
    flow: node.flow ?? '', servername: node.servername ?? node.sni ?? '',
    skipCert: Boolean(node['skip-cert-verify']),
    alpn: Array.isArray(node.alpn) ? node.alpn.join(',') : String(node.alpn ?? ''),
    fingerprint: node['client-fingerprint'] ?? node.fingerprint ?? '',
    encryption: node.encryption ?? '',
    pbk: reality['public-key'] ?? '', sid: reality['short-id'] ?? '',
    wsPath: ws.path, wsHost: ws.host,
    grpcService: grpc['grpc-service-name'] ?? '',
    h2Host: Array.isArray(h2.host) ? h2.host.join(',') : String(h2.host ?? ''),
    h2Path: h2.path ?? '',
    httpHost: Array.isArray(http?.headers?.Host) ? http.headers.Host.join(',') : '',
    httpPath: Array.isArray(http?.path) ? http.path.join(',') : '',
    obfs: node.obfs ?? '', obfsPassword: node['obfs-password'] ?? '',
    up: node.up ?? '', down: node.down ?? '', ports: node.ports ?? '',
  });
  const rest: Record<string, any> = {};
  const skip = new Set(consumed(String(form.type)));
  for (const [key, value] of Object.entries(node)) if (!skip.has(key)) rest[key] = value;
  extra.value = JSON.stringify(rest);
}

/** 表单 + extra → node */
function formToNode(): Record<string, any> {
  const type = form.type;
  const node: Record<string, any> = {
    name: form.name.trim(), type, server: form.server.trim(),
    port: Number(form.port), udp: Boolean(form.udp),
  };
  const alpn = form.alpn.split(',').map((x) => x.trim()).filter(Boolean);
  const network = form.network;

  if (type === 'vless') {
    node.uuid = form.uuid.trim();
    node.network = network;
    node.tls = Boolean(form.tls);
    if (form.flow) node.flow = form.flow;
    if (form.servername) node.servername = form.servername;
    if (form.encryption) node.encryption = form.encryption;
    if (alpn.length) node.alpn = alpn;
    if (form.fingerprint) node['client-fingerprint'] = form.fingerprint;
    if (form.pbk) node['reality-opts'] = { 'public-key': form.pbk, 'short-id': form.sid };
    if (network === 'ws') {
      node['ws-opts'] = { path: form.wsPath || '/', ...(form.wsHost ? { headers: { Host: form.wsHost } } : {}) };
    } else if (network === 'grpc') {
      node['grpc-opts'] = { 'grpc-service-name': form.grpcService };
    } else if (network === 'h2') {
      node['h2-opts'] = { host: form.h2Host.split(',').map((x) => x.trim()).filter(Boolean), path: form.h2Path || '/' };
    } else if (network === 'http') {
      node['http-opts'] = {
        method: 'GET',
        path: [form.httpPath || '/'],
        ...(form.httpHost ? { headers: { Host: form.httpHost.split(',').map((x) => x.trim()) } } : {}),
      };
    }
  } else if (type === 'hysteria2') {
    if (form.password) node.password = form.password;
    if (form.servername) node.sni = form.servername;
    if (form.obfs) node.obfs = form.obfs;
    if (form.obfsPassword) node['obfs-password'] = form.obfsPassword;
    if (form.up) node.up = form.up;
    if (form.down) node.down = form.down;
    if (form.ports) node.ports = form.ports;
    if (alpn.length) node.alpn = alpn;
    if (form.fingerprint) node.fingerprint = form.fingerprint;
  } else if (type === 'trojan') {
    node.password = form.password;
    node.network = network;
    if (form.servername) node.sni = form.servername;
    if (alpn.length) node.alpn = alpn;
    if (form.fingerprint) node['client-fingerprint'] = form.fingerprint;
    if (network === 'ws') {
      node['ws-opts'] = { path: form.wsPath || '/', ...(form.wsHost ? { headers: { Host: form.wsHost } } : {}) };
    } else if (network === 'grpc') {
      node['grpc-opts'] = { 'grpc-service-name': form.grpcService };
    }
  } else if (type === 'ss') {
    node.cipher = form.cipher;
    node.password = form.password;
    if (form.plugin) node.plugin = form.plugin;
    if (form.pluginOpts) {
      const opts: Record<string, string> = {};
      for (const pair of form.pluginOpts.split(';')) {
        const [k, v] = pair.split('=');
        if (k?.trim()) opts[k.trim()] = (v ?? '').trim();
      }
      if (Object.keys(opts).length) node['plugin-opts'] = opts;
    }
  } else {
    throw new Error(`不支持的协议：${type}`);
  }

  if (form.skipCert) node['skip-cert-verify'] = true;

  let rest: Record<string, any> = {};
  if (extra.value.trim() && extra.value.trim() !== '{}') {
    try {
      rest = JSON.parse(extra.value);
    } catch {
      throw new Error('其它字段不是合法 JSON');
    }
  }
  return { ...rest, ...node };
}

function validate(node: Record<string, any>): void {
  if (!node.name) throw new Error('名称必填');
  if (!node.server) throw new Error('server 必填');
  if (!node.port) throw new Error('port 必填');
  if (node.type === 'vless' && !node.uuid) throw new Error('VLESS 需要 uuid');
  if (node.type === 'ss' && (!node.cipher || !node.password)) throw new Error('Shadowsocks 需要 cipher 和 password');
  if ((node.type === 'trojan' || node.type === 'hysteria2') && !node.password) throw new Error(`${node.type} 需要 password`);
}

const dirty = computed(() => JSON.stringify(form) !== snapshot.value
  || JSON.stringify(extra.value) !== extraSnapshot.value
  || link.value !== linkSnapshot.value);
const extraSnapshot = ref('{}');

async function fill(item: { id: number; data: any } | null): Promise<void> {
  Object.assign(form, blank());
  extra.value = '{}';
  link.value = '';
  if (item) {
    try {
      nodeToForm(await toNode(item.data));
    } catch (e) {
      toast.error(`解析失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  snapshot.value = JSON.stringify(form);
  extraSnapshot.value = extra.value;
  linkSnapshot.value = link.value;
}

async function create(): Promise<void> {
  editing.value = null;
  latency.value = '';
  mode.value = 'object';
  await fill(null);
  open.value = true;
}

async function select(entryKey: string): Promise<void> {
  const id = Number(entryKey);
  const item = items.value.find((x) => x.id === id);
  if (!item) return;
  editing.value = id;
  latency.value = '';
  mode.value = 'object';
  await fill(item);
  open.value = true;
}

function close(): void { open.value = false; editing.value = null; }

/** 切到链接视图：用服务端发射器生成链接（表达不了就留在表单，避免生成残缺链接） */
async function switchToLink(): Promise<void> {
  if (mode.value === 'link') return;
  try {
    const node = formToNode();
    validate(node);
    const res = await post<{ link: string }>('/proxies/link', { node });
    link.value = res.link;
    linkSnapshot.value = res.link;
    mode.value = 'link';
  } catch (e) {
    toast.warn(e instanceof Error ? e.message : String(e));
  }
}

/** 切回表单：用服务端解析器把链接解析成 node，再映射成表单，信息不丢 */
async function switchToForm(): Promise<void> {
  if (mode.value === 'object') return;
  const value = link.value.trim();
  if (!value) { mode.value = 'object'; return; }
  try {
    const node = await toNode(value);
    nodeToForm(node);
    snapshot.value = JSON.stringify(form);
    extraSnapshot.value = extra.value;
    linkSnapshot.value = link.value;
    mode.value = 'object';
  } catch (e) {
    toast.error(`链接无法解析：${e instanceof Error ? e.message : String(e)}`);
  }
}

async function save(): Promise<void> {
  try {
    const node = mode.value === 'link' ? await toNode(link.value) : formToNode();
    validate(node);
    if (editing.value) await put(`/proxies/${editing.value}`, node);
    else await post('/proxies', node);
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

/** UDP 协议（hysteria2）不监听 TCP，探测无意义，显示占位符 */
function isUdpType(type: unknown): boolean {
  return String(type).toLowerCase() === 'hysteria2' || String(type).toLowerCase() === 'hy2';
}

/** 延迟颜色分级：越快越绿 */
function latencyClass(ms: number): string {
  if (ms < 200) return 'lat-fast';
  if (ms < 500) return 'lat-mid';
  if (ms < 1000) return 'lat-slow';
  return 'lat-fail';
}

/** 节点测速：Worker 直连 server:port，只说明连通性与握手耗时 */
async function testNode(server: string, port: number, type?: string): Promise<{ ok: boolean; text: string; className: string }> {
  if (isUdpType(type)) return { ok: false, text: '-', className: 'lat-na' };
  try {
    const res = await post<any>('/latency', { server, port });
    return res.ok
      ? { ok: true, text: `${res.ms} ms`, className: latencyClass(Number(res.ms)) }
      : { ok: false, text: '不通', className: 'lat-fail' };
  } catch {
    return { ok: false, text: '不通', className: 'lat-fail' };
  }
}

async function testCurrent(): Promise<void> {
  if (!form.server) { toast.warn('先填写 server'); return; }
  testing.value = true;
  latency.value = '测速中…';
  try {
    const res = await testNode(form.server, Number(form.port), form.type);
    latency.value = res.text;
  } finally {
    testing.value = false;
  }
}

async function testOne(id: number): Promise<void> {
  const item = items.value.find((x) => x.id === id);
  if (!item) return;
  testingIds[id] = true;
  try {
    const node = await toNode(item.data);
    const res = await testNode(String(node.server ?? ''), Number(node.port ?? 0), node.type);
    latencies[id] = { text: res.text, className: res.className };
  } catch {
    latencies[id] = { text: '解析失败', className: 'lat-fail' };
  } finally {
    testingIds[id] = false;
  }
}

/** 批量测速：并发 4，逐个把结果写回列表 */
async function testAll(): Promise<void> {
  if (batchRunning.value || !items.value.length) return;
  batchRunning.value = true;
  const queue = [...items.value];
  const worker = async (): Promise<void> => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      testingIds[item.id] = true;
      try {
        const node = await toNode(item.data);
        const res = await testNode(String(node.server ?? ''), Number(node.port ?? 0), node.type);
        latencies[item.id] = { text: res.text, className: res.className };
      } catch {
        latencies[item.id] = { text: '解析失败', className: 'lat-fail' };
      } finally {
        testingIds[item.id] = false;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.value.length) }, worker));
  batchRunning.value = false;
  toast.info('批量测速完成');
}

/** 列表摘要：类型 + server:port，不再贴整条链接 */
function nodeSummary(data: any): string {
  if (typeof data === 'string') {
    try {
      const url = new URL(data);
      const proto = url.protocol.replace(':', '');
      return `${(proto === 'hy2' ? 'hysteria2' : proto).toUpperCase()} · ${url.hostname}:${url.port || '443'}`;
    } catch { return '分享链接'; }
  }
  return `${String(data?.type ?? '').toUpperCase()} · ${data?.server ?? ''}:${data?.port ?? ''}`;
}
const list = computed(() => items.value.map((item) => {
  const data = item.data;
  const name = typeof data === 'string'
    ? (() => { try { return decodeURIComponent(new URL(data).hash.slice(1)) || '(未命名)'; } catch { return '(未命名)'; } })()
    : (data?.name ?? '(未命名)');
  return { key: String(item.id), title: name, summary: nodeSummary(data), latency: latencies[item.id] };
}));
</script>

<template>
  <EntityList title="手动节点" :items="list" :selected="editing ? String(editing) : null" create-label="新增节点" @select="select" @create="create">
    <template #header-extra>
      <button :disabled="batchRunning || !items.length" class="with-icon" title="并发测试所有节点" @click="testAll">
        <span v-if="batchRunning" class="spinner" aria-hidden="true" />{{ batchRunning ? '测速中…' : '测速' }}
      </button>
    </template>
    <template #row-extra="{ entry }">
      <button
        class="icon" :class="{ spinning: testingIds[Number(entry.key)] }"
        :disabled="testingIds[Number(entry.key)]"
        title="测试该节点（Worker 直连 server:port，只反映连通性与握手延迟）"
        @click.stop="testOne(Number(entry.key))"
      >⚡</button>
    </template>
  </EntityList>

  <EntityDrawer
    :open="open" :title="editing ? `编辑节点 #${editing}` : '新增节点'"
    :dirty="dirty" :delete-label="editing ? '节点' : ''" @close="close" @delete="remove" @save="save"
  >
    <template #header-actions>
      <button
        class="with-icon" :disabled="testing"
        title="该测试由 Worker 直连节点端口，只反映连通性与握手延迟，不等于代理转发速度。"
        @click="testCurrent"
      >
        <span v-if="testing" class="spinner" aria-hidden="true" />{{ testing ? '测速中…' : '测速' }}
      </button>
      <span v-if="latency" class="lat" :class="latencyClass(Number.parseInt(latency, 10) || 9999)">{{ latency }}</span>
    </template>

    <div class="actions">
      <button :class="{ primary: mode === 'object' }" title="表单视图" @click="switchToForm">表单</button>
      <button :class="{ primary: mode === 'link' }" title="链接视图" @click="switchToLink">链接</button>
    </div>

    <template v-if="mode === 'link'">
      <div class="section-head">
        <h3>分享链接</h3>
        <CopyButton :text="link" title="复制分享链接" />
      </div>
      <textarea
        ref="linkInput" v-model="link" class="mono" rows="5"
        placeholder="vless://uuid@host:port?参数#名称"
        @focus="linkInput?.select()"
      ></textarea>
    </template>

    <template v-else>
      <div class="two">
        <label>名称<input v-model="form.name" /></label>
        <label>协议<select v-model="form.type">
          <option v-for="t in ['vless', 'hysteria2', 'trojan', 'ss']" :key="t">{{ t }}</option>
        </select></label>
      </div>
      <div class="two">
        <label>server<input v-model="form.server" class="mono" /></label>
        <label>port<input v-model.number="form.port" type="number" /></label>
      </div>

      <template v-if="form.type === 'vless'">
        <label>uuid<input v-model="form.uuid" class="mono" /></label>
        <div class="two">
          <label>传输<select v-model="form.network">
            <option v-for="n in ['tcp', 'ws', 'grpc', 'h2', 'http']" :key="n">{{ n }}</option>
          </select></label>
          <label>SNI / servername<input v-model="form.servername" class="mono" /></label>
        </div>
        <div class="two">
          <label>flow<input v-model="form.flow" class="mono" placeholder="xtls-rprx-vision" /></label>
          <label>指纹 fp<input v-model="form.fingerprint" class="mono" placeholder="chrome" /></label>
        </div>
        <div class="two">
          <label>REALITY public-key<input v-model="form.pbk" class="mono" /></label>
          <label>REALITY short-id<input v-model="form.sid" class="mono" /></label>
        </div>
        <div class="two">
          <label>ws path<input v-model="form.wsPath" class="mono" /></label>
          <label>ws Host<input v-model="form.wsHost" class="mono" /></label>
        </div>
        <div class="two">
          <label>grpc service<input v-model="form.grpcService" class="mono" /></label>
          <label>alpn<input v-model="form.alpn" class="mono" placeholder="h2,http/1.1" /></label>
        </div>
        <label class="check"><input type="checkbox" v-model="form.tls" /> TLS</label>
      </template>

      <template v-else-if="form.type === 'hysteria2'">
        <label>password<input v-model="form.password" class="mono" /></label>
        <div class="two">
          <label>SNI<input v-model="form.servername" class="mono" /></label>
          <label>端口跳变 mport<input v-model="form.ports" class="mono" placeholder="20000-30000" /></label>
        </div>
        <div class="two">
          <label>up (Mbps)<input v-model="form.up" class="mono" /></label>
          <label>down (Mbps)<input v-model="form.down" class="mono" /></label>
        </div>
        <div class="two">
          <label>obfs<input v-model="form.obfs" class="mono" placeholder="salamander" /></label>
          <label>obfs-password<input v-model="form.obfsPassword" class="mono" /></label>
        </div>
        <div class="two">
          <label>alpn<input v-model="form.alpn" class="mono" /></label>
          <label>证书指纹<input v-model="form.fingerprint" class="mono" /></label>
        </div>
      </template>

      <template v-else-if="form.type === 'trojan'">
        <label>password<input v-model="form.password" class="mono" /></label>
        <div class="two">
          <label>传输<select v-model="form.network"><option v-for="n in ['tcp', 'ws', 'grpc']" :key="n">{{ n }}</option></select></label>
          <label>SNI<input v-model="form.servername" class="mono" /></label>
        </div>
        <div class="two">
          <label>ws path<input v-model="form.wsPath" class="mono" /></label>
          <label>ws Host<input v-model="form.wsHost" class="mono" /></label>
        </div>
      </template>

      <template v-else>
        <div class="two">
          <label>cipher<input v-model="form.cipher" class="mono" placeholder="aes-256-gcm" /></label>
          <label>password<input v-model="form.password" class="mono" /></label>
        </div>
        <div class="two">
          <label>plugin<input v-model="form.plugin" class="mono" placeholder="obfs" /></label>
          <label>plugin-opts<input v-model="form.pluginOpts" class="mono" placeholder="obfs=tls;obfs-host=x" /></label>
        </div>
      </template>

      <label class="check"><input type="checkbox" v-model="form.skipCert" /> 跳过证书校验（insecure）</label>
      <label class="check"><input type="checkbox" v-model="form.udp" /> 启用 UDP</label>

      <details class="advanced">
        <summary>其它字段（JSON，原样保留）</summary>
        <textarea v-model="extra" class="mono" rows="4" placeholder="{}"></textarea>
      </details>
    </template>
  </EntityDrawer>
</template>
