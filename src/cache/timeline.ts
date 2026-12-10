import { createHash } from 'node:crypto';
import type { IssueStatusRef, Journal } from '../contracts/types.js';

/**
 * 时间线：从变更历史推导「首次转待测试」与「首次转关闭」。
 *
 * 口径见 docs/cache-design.md §6：
 * - 只认 journal.details 里 property='attr' 且 name='status_id' 的变更
 * - 状态名集合来自配置（pending_test / completed / closed），按名称解析成 id，不硬编码
 */

export interface StatusAliases {
  pending_test: string[];
  completed: string[];
  closed: string[];
}

export interface StatusAliasSets {
  pendingTest: Set<number>;
  completed: Set<number>;
  closed: Set<number>;
  /** 配置指纹：集合变化时用于触发重算 */
  hash: string;
}

export interface StatusChangeRow {
  issueId: number;
  journalId: number;
  changedAt: string;
  userId?: number;
  userName?: string;
  fromStatusId?: number;
  fromStatusName?: string;
  toStatusId: number;
  toStatusName: string;
  isPendingTest: boolean;
  isClosed: boolean;
}

export interface IssueTimelineColumns {
  firstPendingTestAt: string | null;
  firstPendingTestUserId: number | null;
  firstPendingTestUserName: string | null;
  firstClosedAt: string | null;
  firstClosedStatusId: number | null;
  firstClosedStatusName: string | null;
  firstClosedUserId: number | null;
  firstClosedUserName: string | null;
  lastStatusChangeAt: string | null;
  lastStatusChangeUserId: number | null;
  lastStatusChangeUserName: string | null;
  statusChangeCount: number;
}

export const EMPTY_TIMELINE: IssueTimelineColumns = {
  firstPendingTestAt: null,
  firstPendingTestUserId: null,
  firstPendingTestUserName: null,
  firstClosedAt: null,
  firstClosedStatusId: null,
  firstClosedStatusName: null,
  firstClosedUserId: null,
  firstClosedUserName: null,
  lastStatusChangeAt: null,
  lastStatusChangeUserId: null,
  lastStatusChangeUserName: null,
  statusChangeCount: 0,
};

/** 把状态别名解析成 id 集合；找不到的名字会被忽略（调用方负责告警） */
export function resolveAliasSets(statuses: IssueStatusRef[], aliases: StatusAliases): StatusAliasSets {
  const byName = new Map(statuses.map((status) => [status.name, status.id]));
  const collect = (names: string[]): Set<number> => {
    const ids = new Set<number>();
    for (const name of names) {
      const id = byName.get(name.trim());
      if (id !== undefined) ids.add(id);
    }
    return ids;
  };

  const pendingTest = collect(aliases.pending_test);
  const completed = collect(aliases.completed);
  const closed = collect(aliases.closed);
  // 已完成一定属于关闭；配置漏写时兜底
  for (const id of completed) closed.add(id);

  const hash = createHash('sha256')
    .update([...pendingTest].sort((a, b) => a - b).join(','))
    .update('|')
    .update([...completed].sort((a, b) => a - b).join(','))
    .update('|')
    .update([...closed].sort((a, b) => a - b).join(','))
    .digest('hex')
    .slice(0, 16);

  return { pendingTest, completed, closed, hash };
}

/** 从一批 journals 里抽取状态变更，按时间升序 */
export function buildStatusChanges(
  issueId: number,
  journals: Journal[],
  sets: StatusAliasSets,
  statusNames: Map<number, string>,
): StatusChangeRow[] {
  const rows: StatusChangeRow[] = [];
  const ordered = [...journals].sort((a, b) => a.created_on.localeCompare(b.created_on));

  for (const journal of ordered) {
    for (const detail of journal.details ?? []) {
      if (detail.property !== 'attr' || detail.name !== 'status_id') continue;
      const toStatusId = toNumber(detail.new_value);
      if (toStatusId === undefined) continue;
      const fromStatusId = toNumber(detail.old_value);
      rows.push({
        issueId,
        journalId: journal.id,
        changedAt: journal.created_on,
        ...(journal.user?.id !== undefined ? { userId: journal.user.id } : {}),
        ...(journal.user?.name !== undefined ? { userName: journal.user.name } : {}),
        ...(fromStatusId !== undefined ? { fromStatusId } : {}),
        ...(fromStatusId !== undefined ? { fromStatusName: statusNames.get(fromStatusId) ?? `#${fromStatusId}` } : {}),
        toStatusId,
        toStatusName: statusNames.get(toStatusId) ?? `#${toStatusId}`,
        isPendingTest: sets.pendingTest.has(toStatusId),
        isClosed: sets.closed.has(toStatusId),
      });
    }
  }

  return rows;
}

/** 从状态变更序列物化时间线列 */
export function deriveTimeline(rows: StatusChangeRow[]): IssueTimelineColumns {
  if (rows.length === 0) return { ...EMPTY_TIMELINE };

  const ordered = [...rows].sort((a, b) => a.changedAt.localeCompare(b.changedAt));
  const firstPendingTest = ordered.find((row) => row.isPendingTest);
  const firstClosed = ordered.find((row) => row.isClosed);
  const last = ordered[ordered.length - 1];

  return {
    firstPendingTestAt: firstPendingTest?.changedAt ?? null,
    firstPendingTestUserId: firstPendingTest?.userId ?? null,
    firstPendingTestUserName: firstPendingTest?.userName ?? null,
    firstClosedAt: firstClosed?.changedAt ?? null,
    firstClosedStatusId: firstClosed?.toStatusId ?? null,
    firstClosedStatusName: firstClosed?.toStatusName ?? null,
    firstClosedUserId: firstClosed?.userId ?? null,
    firstClosedUserName: firstClosed?.userName ?? null,
    lastStatusChangeAt: last?.changedAt ?? null,
    lastStatusChangeUserId: last?.userId ?? null,
    lastStatusChangeUserName: last?.userName ?? null,
    statusChangeCount: ordered.length,
  };
}

function toNumber(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
