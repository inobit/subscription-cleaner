/** 配置管理系统的目标无关元数据（D2–D11） */

export type Target = 'mihomo' | 'loon' | 'qx';

/** target 全集：遍历矩阵一律用它，避免新增端时漏改 */
export const TARGETS: Target[] = ['mihomo', 'loon', 'qx'];

export type Member =
  | { node: string }
  | { group: string }
  | { builtin: string }
  | { filter: { include?: string; exclude?: string } };

export type GroupType = 'select' | 'url-test' | 'fallback';

export type ExtraValue = string | number | boolean;
/** target 特有字段：content 统一存成 JSON 对象，同一 target 只能一条 */
export type TargetExtra = Partial<Record<Target, Record<string, ExtraValue>>>;

export interface GroupMeta {
  name: string;
  type: GroupType;
  /** 图标 URL：mihomo 输出 icon，Loon 输出 img-url */
  icon?: string;
  testUrl?: string;
  interval?: number;
  tolerance?: number;
  members: Member[];
  /** 公共定义之外的 target 特有参数，优先级低于配置选组记录的 extra */
  extra?: TargetExtra;
}

export type RuleFormat = 'clash-yaml' | 'text' | 'loon-list' | 'mrs' | 'lsr' | 'unknown';
export type RuleBehavior = 'domain' | 'ipcidr' | 'classical';

export interface RuleSource {
  url: string;
  /** 面向用户的字段：这个 URL 供哪个端使用；缺省的旧数据视为三端通用 */
  target?: Target;
  /** 旧数据的内部格式提示；新数据从 URL / 内容推断真实格式 */
  format?: RuleFormat;
}

export interface RuleSetMeta {
  slug: string;
  name: string;
  behavior: RuleBehavior;
  sources: RuleSource[];
  /** 转换结果缓存时长（小时）；不填按 24 小时 */
  cacheTtlHours?: CacheTtlHours;
}

/** 规则集缓存时长可选项 */
export type CacheTtlHours = 1 | 6 | 24;

export interface StandardRule {
  slug: string;
  name: string;
  /** 公共规则类型，渲染时映射为各端具体名称 */
  type: string;
  value: string;
  params?: string[];
  defaultPolicy?: string;
  /** IP 类标准规则在配置里默认带 no-resolve；配置规则行可单独覆盖 */
  noResolve?: boolean;
}

export type RuleEntry =
  /** name 是 Loon [Remote Rule] 的 tag；不填时按 slug（no-resolve 变体为 slug-nr）自动生成 */
  | { ruleset: string; policy: string; noResolve?: boolean; name?: string; only?: Target[] }
  | { rule: string; policy?: string; noResolve?: boolean; name?: string; only?: Target[] }
  | { type: string; value: string; policy?: string; params?: string[]; noResolve?: boolean; name?: string; only?: Target[] }
  | { inline: string; only?: Target[] }
  | { final: string; only?: Target[] };

export interface SelectedGroup {
  group: string;
  type?: GroupType;
  interval?: number;
  tolerance?: number;
  extra?: Record<string, string | number | boolean>;
}

export interface ProfileMeta {
  name: string;
  target: Target;
  /** 整份配置所有节点的默认参数；节点自身解析出的字段优先 */
  extra?: TargetExtra;
  /** 原生格式原文，不含组装器拥有的段落（D3） */
  base: string;
  groups: SelectedGroup[];
  /** 本配置专用策略组：编辑方式与组库一致，随配置一起存储与渲染 */
  localGroups?: GroupMeta[];
  /** 本配置专用规则集：与标准规则集库一同参与规则引用 */
  rules: RuleEntry[];
}

export interface Meta {
  groups: GroupMeta[];
  rulesets: RuleSetMeta[];
  /** 标准规则库：配置只引用，不在配置内重定义（与标准策略组同一范式） */
  rules: StandardRule[];
  profiles: ProfileMeta[];
}

export interface RenderOptions {
  nodes: import('../types.ts').ProxyNode[];
  meta: Meta;
  profile: ProfileMeta;
  /** 规则集服务的根 URL，例如 https://worker.example.com */
  rulesBaseUrl: string;
  /** 追加到规则 URL 的 API token（仅读） */
  token?: string;
}

export interface RenderReport {
  problems: string[];
  warnings: string[];
  groupCounts: Record<string, number>;
}
