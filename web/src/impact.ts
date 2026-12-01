export interface FieldIssue {
  entityKind: string;
  entityName: string;
  fieldPath: string;
  rowIndex?: number;
  reason: string;
}

export interface EntityStatus {
  ok: boolean;
  reasons: string[];
  issues?: FieldIssue[];
}

export type ImpactMap = Record<string, EntityStatus>;

/** UI 合并时再做一次去重，保证同一 reason 只显示一次 */
export function uniqueReasons(reasons: string[] | undefined): string[] {
  return [...new Set(reasons ?? [])];
}

export function statusOf(impact: ImpactMap | undefined, kind: string, name: string | null | undefined): EntityStatus | null {
  if (!impact || !name) return null;
  return impact[`${kind}:${name}`] ?? null;
}

/** 精确判断某个字段/行是否需要红框 */
export function hasIssue(
  impact: ImpactMap | undefined,
  kind: string,
  name: string | null | undefined,
  fieldPath: string,
  rowIndex?: number,
): boolean {
  const status = statusOf(impact, kind, name);
  if (!status) return false;
  return (status.issues ?? []).some((issue) =>
    issue.fieldPath === fieldPath && (rowIndex === undefined || issue.rowIndex === rowIndex));
}
