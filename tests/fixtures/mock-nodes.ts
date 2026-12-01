/** 按真实节点形态造的 mock 数据（凭据均为占位符，不含真实密钥） */
import type { ProxyNode } from '../../src/core/types.ts';

const UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PUBLIC_KEY = 'UO-bGL_Q6O6w7T_OSF8X9GupG30Rkb6g_RcjpgrO5fc';

const reality = (name: string, servername: string, shortId: string, port = 443): ProxyNode => ({
  name,
  type: 'vless',
  server: `${name.replace(/[^\w]/g, '-').toLowerCase()}.example.com`,
  port,
  uuid: UUID,
  network: 'tcp',
  tls: true,
  udp: true,
  flow: 'xtls-rprx-vision',
  servername,
  'client-fingerprint': 'chrome',
  'reality-opts': { 'public-key': PUBLIC_KEY, 'short-id': shortId },
});

const ws = (name: string, path: string, host: string, fingerprint = false): ProxyNode => ({
  name,
  type: 'vless',
  server: `${name.replace(/[^\w]/g, '-').toLowerCase()}.example.com`,
  port: 443,
  uuid: UUID,
  network: 'ws',
  tls: true,
  udp: true,
  servername: host,
  ...(fingerprint ? { 'client-fingerprint': 'chrome' } : {}),
  'ws-opts': { path, headers: { Host: host } },
});

export const mockNodes: ProxyNode[] = [
  {
    name: 'mine-hy2',
    type: 'hysteria2',
    server: 'hy2.example.com',
    port: 443,
    udp: true,
    password: 'MOCK_PASSWORD',
    sni: 'hy2.example.com',
    'skip-cert-verify': true,
    up: '20',
    down: '50',
  },
  reality('mine-reality', 'www.microsoft.com', '10bd7bdc691e638a'),
  ...(
    [
      ['mine-[实验] 香港 01', 'speed.cloudflare.com', '4be19182', 29901],
      ['mine-[实验] 新加坡', 'www.bing.com', '672ac7ff', 29911],
      ['mine-[实验] 台湾 01', 'speed.cloudflare.com', '4be19182', 29991],
      ['mine-[实验] 日本', 'speed.cloudflare.com', '4be19182', 29921],
      ['mine-[实验] 美国 01', 'speed.cloudflare.com', '4be19182', 29941],
      ['mine-[实验] 澳大利亚', 'www.bing.com', '672ac7ff', 29971],
      ['mine-[高级] 德国', 'www.bing.com', '672ac7ff', 443],
    ] as Array<[string, string, string, number]>
  ).map(([name, sni, shortId, port]) => reality(name, sni, shortId, port)),
  ws('mine-cf-ws', '/websocket', 'n.opts.ccwu.cc'),
  ...(
    [
      ['mine-cloady-vless-us-west1', '/0ab99b960644172e'],
      ['mine-cloady-vless-us-east1', '/ab77deb587b0c56f'],
      ['mine-cloady-vless-jp1', '/f11c7bf4118f59f0'],
      ['mine-cloady-vless-de-eu1', '/8231fe2342b60999'],
      ['mine-cloady-vless-us-west2', '/42fd2d5fe772550a'],
    ] as Array<[string, string]>
  ).map(([name, path]) => ws(name, path, 'cdn.example.com')),
  ws('mine-ws-Nodaroo-Stockholm', '/3c02c4b59c059b79', 'cdn.example.com', true),
];
