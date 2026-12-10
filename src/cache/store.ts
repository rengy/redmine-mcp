import type { DatabaseSync } from 'node:sqlite';
import type { Attachment, IdName, IssueRelation, IssueStatusRef, IssueSummary, Journal } from '../contracts/types.js';
import type { IssueTimelineColumns, StatusChangeRow } from './timeline.js';

/**
 * 缓存库的读写层：只做 SQL，不关心业务策略。
 * 调用方（services/cache-service.ts）负责新鲜度判定与事务边界。
 */

export type SqlValue = string | number | null;

export interface IssueWriteInput {
  issue: IssueSummary;
  description?: string | null;
  detailFetchedAt?: string;
  journalsFetchedAt?: string;
  childrenFetchedAt?: string;
  relationsFetchedAt?: string;
  attachmentsFetchedAt?: string;
}

export interface CachedIssueRow {
  id: number;
  subject: string;
  project_id: number;
  project_name: string | null;
  status_id: number;
  status_name: string | null;
  is_closed: number;
  updated_on: string;
  closed_on: string | null;
  detail_fetched_at: string | null;
  journals_fetched_at: string | null;
  derived_alias_hash: string | null;
  stale: number;
  stale_reason: string | null;
}

export interface ClosedIssueRow {
  id: number;
  project_id: number;
  project_name: string | null;
  tracker_id: number | null;
  tracker_name: string | null;
  priority_id: number | null;
  priority_name: string | null;
  first_pending_test_at: string | null;
  first_pending_test_user_id: number | null;
  first_pending_test_user_name: string | null;
  first_closed_at: string;
  first_closed_status_name: string | null;
  first_closed_user_id: number | null;
  first_closed_user_name: string | null;
}

export interface TimelineRow {
  id: number;
  first_pending_test_at: string | null;
  first_pending_test_user_id: number | null;
  first_pending_test_user_name: string | null;
  first_closed_at: string | null;
  first_closed_status_id: number | null;
  first_closed_status_name: string | null;
  first_closed_user_id: number | null;
  first_closed_user_name: string | null;
  last_status_change_at: string | null;
  last_status_change_user_id: number | null;
  last_status_change_user_name: string | null;
  status_change_count: number;
  derived_at: string | null;
  stale: number;
  journals_fetched_at: string | null;
}

export interface CacheStats {
  issues: number;
  journals: number;
  statusChanges: number;
  maxUpdatedOn: string | null;
  lastSyncAt: string | null;
}

/** 核心列（每次 upsert 都会覆盖） */
const CORE_COLUMNS = [
  'id',
  'subject',
  'project_id',
  'project_name',
  'tracker_id',
  'tracker_name',
  'status_id',
  'status_name',
  'is_closed',
  'priority_id',
  'priority_name',
  'author_id',
  'author_name',
  'assigned_to_id',
  'assigned_to_name',
  'category_id',
  'category_name',
  'fixed_version_id',
  'fixed_version_name',
  'parent_id',
  'start_date',
  'due_date',
  'done_ratio',
  'is_private',
  'estimated_hours',
  'spent_hours',
  'created_on',
  'updated_on',
  'closed_on',
] as const;

/** 软列：列表接口没有的字段，更新时用 COALESCE 保留旧值 */
const SOFT_COLUMNS = ['description'] as const;

/** 新鲜度列：更新时用 COALESCE，未提供的保持原值 */
const FRESHNESS_COLUMNS = [
  'detail_fetched_at',
  'journals_fetched_at',
  'children_fetched_at',
  'relations_fetched_at',
  'attachments_fetched_at',
] as const;

const UPSERT_SQL = (() => {
  const columns = [...CORE_COLUMNS, ...SOFT_COLUMNS, ...FRESHNESS_COLUMNS, 'stale', 'stale_reason'];
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter((column) => column !== 'id')
    .map((column) =>
      (FRESHNESS_COLUMNS as readonly string[]).includes(column) || (SOFT_COLUMNS as readonly string[]).includes(column)
        ? `${column} = COALESCE(excluded.${column}, issues.${column})`
        : `${column} = excluded.${column}`,
    )
    .join(', ');
  return `INSERT INTO issues (${columns.join(', ')}) VALUES (${placeholders})
    ON CONFLICT(id) DO UPDATE SET ${updates}`;
})();

const TIMELINE_SQL = `UPDATE issues SET
  first_pending_test_at = ?, first_pending_test_user_id = ?, first_pending_test_user_name = ?,
  first_closed_at = ?, first_closed_status_id = ?, first_closed_status_name = ?,
  first_closed_user_id = ?, first_closed_user_name = ?,
  last_status_change_at = ?, last_status_change_user_id = ?, last_status_change_user_name = ?,
  status_change_count = ?, derived_at = ?, derived_alias_hash = ?
  WHERE id = ?`;

export class CacheStore {
  constructor(private readonly db: DatabaseSync) {}

  /** 简易事务包装（node:sqlite 没有 better-sqlite3 的 transaction 助手） */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 回滚失败时保留原始错误
      }
      throw error;
    }
  }

  // ---------------------------------------------------------- issues

  upsertIssue(input: IssueWriteInput): void {
    const { issue } = input;
    const values: SqlValue[] = [
      issue.id,
      issue.subject,
      issue.project.id,
      issue.project.name ?? null,
      issue.tracker.id,
      issue.tracker.name ?? null,
      issue.status.id,
      issue.status.name ?? null,
      issue.status.is_closed ? 1 : 0,
      issue.priority?.id ?? null,
      issue.priority?.name ?? null,
      issue.author?.id ?? null,
      issue.author?.name ?? null,
      issue.assigned_to?.id ?? null,
      issue.assigned_to?.name ?? null,
      issue.category?.id ?? null,
      issue.category?.name ?? null,
      issue.fixed_version?.id ?? null,
      issue.fixed_version?.name ?? null,
      issue.parent?.id ?? null,
      issue.start_date ?? null,
      issue.due_date ?? null,
      issue.done_ratio ?? 0,
      issue.is_private ? 1 : 0,
      issue.estimated_hours ?? null,
      issue.spent_hours ?? null,
      issue.created_on,
      issue.updated_on,
      issue.closed_on ?? null,
      input.description ?? null,
      input.detailFetchedAt ?? null,
      input.journalsFetchedAt ?? null,
      input.childrenFetchedAt ?? null,
      input.relationsFetchedAt ?? null,
      input.attachmentsFetchedAt ?? null,
      0,
      null,
    ];

    this.db.prepare(UPSERT_SQL).run(...values);
  }

  getIssue(id: number): CachedIssueRow | undefined {
    return this.db
      .prepare(
        `SELECT id, subject, project_id, project_name, status_id, status_name, is_closed,
                updated_on, closed_on, detail_fetched_at, journals_fetched_at,
                derived_alias_hash, stale, stale_reason
         FROM issues WHERE id = ?`,
      )
      .get(id) as CachedIssueRow | undefined;
  }

  getIssues(ids: number[]): CachedIssueRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT id, subject, project_id, project_name, status_id, status_name, is_closed,
                updated_on, closed_on, detail_fetched_at, journals_fetched_at,
                derived_alias_hash, stale, stale_reason
         FROM issues WHERE id IN (${placeholders})`,
      )
      .all(...ids) as unknown as CachedIssueRow[];
  }

  getTimelines(ids: number[]): TimelineRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT id, first_pending_test_at, first_pending_test_user_id, first_pending_test_user_name,
                first_closed_at, first_closed_status_id, first_closed_status_name,
                first_closed_user_id, first_closed_user_name,
                last_status_change_at, last_status_change_user_id, last_status_change_user_name,
                status_change_count, derived_at, stale, journals_fetched_at
         FROM issues WHERE id IN (${placeholders})`,
      )
      .all(...ids) as unknown as TimelineRow[];
  }

  updateTimeline(issueId: number, timeline: IssueTimelineColumns, aliasHash: string, now: string): void {
    this.db
      .prepare(TIMELINE_SQL)
      .run(
        timeline.firstPendingTestAt,
        timeline.firstPendingTestUserId,
        timeline.firstPendingTestUserName,
        timeline.firstClosedAt,
        timeline.firstClosedStatusId,
        timeline.firstClosedStatusName,
        timeline.firstClosedUserId,
        timeline.firstClosedUserName,
        timeline.lastStatusChangeAt,
        timeline.lastStatusChangeUserId,
        timeline.lastStatusChangeUserName,
        timeline.statusChangeCount,
        now,
        aliasHash,
        issueId,
      );
  }

  markStale(ids: number[], reason: string): void {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    this.db.prepare(`UPDATE issues SET stale = 1, stale_reason = ? WHERE id IN (${placeholders})`).run(reason, ...ids);
  }

  /** 标脏时间线（别名变化时用，不动详情新鲜度） */
  markTimelineStale(aliasHash: string): number {
    const result = this.db
      .prepare(
        `UPDATE issues SET stale = 1, stale_reason = 'alias_changed'
         WHERE derived_alias_hash IS NULL OR derived_alias_hash <> ?`,
      )
      .run(aliasHash);
    return Number(result.changes);
  }
  deleteIssue(id: number): void {
    this.db.prepare('DELETE FROM issues WHERE id = ?').run(id);
  }

  setTimelineRaw(issueId: number, timeline: IssueTimelineColumns, aliasHash: string): void {
    this.updateTimeline(issueId, timeline, aliasHash, new Date().toISOString());
  }

  // ---------------------------------------------------- status changes

  replaceStatusChanges(issueId: number, rows: StatusChangeRow[]): void {
    this.db.prepare('DELETE FROM issue_status_changes WHERE issue_id = ?').run(issueId);
    const insert = this.db.prepare(
      `INSERT INTO issue_status_changes
        (issue_id, journal_id, changed_at, user_id, user_name, from_status_id, from_status_name,
         to_status_id, to_status_name, is_pending_test, is_closed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(
        issueId,
        row.journalId,
        row.changedAt,
        row.userId ?? null,
        row.userName ?? null,
        row.fromStatusId ?? null,
        row.fromStatusName ?? null,
        row.toStatusId,
        row.toStatusName,
        row.isPendingTest ? 1 : 0,
        row.isClosed ? 1 : 0,
      );
    }
  }

  countStatusChanges(issueId: number): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM issue_status_changes WHERE issue_id = ?').get(issueId) as
      | { count: number }
      | undefined;
    return row?.count ?? 0;
  }

  // --------------------------------------------------------- journals

  replaceJournals(issueId: number, journals: Journal[]): void {
    this.db.prepare('DELETE FROM issue_journals WHERE issue_id = ?').run(issueId);
    const insertJournal = this.db.prepare(
      `INSERT INTO issue_journals (journal_id, issue_id, user_id, user_name, created_on, notes, private_notes, has_details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertDetail = this.db.prepare(
      `INSERT INTO journal_details (journal_id, issue_id, property, name, old_value, new_value)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const journal of journals) {
      insertJournal.run(
        journal.id,
        issueId,
        journal.user?.id ?? null,
        journal.user?.name ?? null,
        journal.created_on,
        journal.notes ?? null,
        journal.private_notes ? 1 : 0,
        journal.details && journal.details.length > 0 ? 1 : 0,
      );
      for (const detail of journal.details ?? []) {
        insertDetail.run(journal.id, issueId, detail.property, detail.name, detail.old_value, detail.new_value);
      }
    }
  }

  // ------------------------------------ children / relations / attachments

  replaceChildren(parentId: number, children: Array<{ id: number; subject: string; tracker?: IdName }>): void {
    this.db.prepare('DELETE FROM issue_children WHERE parent_issue_id = ?').run(parentId);
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO issue_children
        (parent_issue_id, child_issue_id, child_subject, child_tracker_id, child_tracker_name,
         child_status_id, child_status_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const child of children) {
      insert.run(
        parentId,
        child.id,
        child.subject ?? null,
        child.tracker?.id ?? null,
        child.tracker?.name ?? null,
        null,
        null,
      );
    }
  }

  replaceRelations(issueId: number, relations: IssueRelation[]): void {
    this.db.prepare('DELETE FROM issue_relations WHERE issue_id = ?').run(issueId);
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO issue_relations (relation_id, issue_id, issue_to_id, relation_type, delay)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const relation of relations) {
      insert.run(relation.id, issueId, relation.issue_to_id, relation.relation_type, relation.delay ?? null);
    }
  }

  replaceAttachments(issueId: number, attachments: Attachment[]): void {
    this.db.prepare('DELETE FROM issue_attachments WHERE issue_id = ?').run(issueId);
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO issue_attachments
        (attachment_id, issue_id, filename, filesize, content_type, description, author_id, author_name, created_on, content_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const attachment of attachments) {
      insert.run(
        attachment.id,
        issueId,
        attachment.filename,
        attachment.filesize ?? null,
        attachment.content_type ?? null,
        attachment.description ?? null,
        attachment.author?.id ?? null,
        attachment.author?.name ?? null,
        attachment.created_on ?? null,
        attachment.content_url ?? null,
      );
    }
  }

  // ------------------------------------------------------------ meta

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM cache_meta WHERE key = ?').get(key) as
      | { value: string | null }
      | undefined;
    return row?.value ?? undefined;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT OR REPLACE INTO cache_meta (key, value, updated_at) VALUES (?, ?, ?)')
      .run(key, value, new Date().toISOString());
  }

  getSyncState(key: string):
    | {
        last_sync_at: string | null;
        watermark: string | null;
        coverage_from: string | null;
        last_result: string | null;
      }
    | undefined {
    return this.db
      .prepare('SELECT last_sync_at, watermark, coverage_from, last_result FROM sync_state WHERE key = ?')
      .get(key) as
      | {
          last_sync_at: string | null;
          watermark: string | null;
          coverage_from: string | null;
          last_result: string | null;
        }
      | undefined;
  }

  setSyncState(
    key: string,
    patch: { lastSyncAt?: string; watermark?: string; coverageFrom?: string; lastResult?: string },
  ): void {
    const existing = this.getSyncState(key);
    this.db
      .prepare(
        `INSERT INTO sync_state (key, last_sync_at, watermark, coverage_from, last_result)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           last_sync_at = excluded.last_sync_at,
           watermark = excluded.watermark,
           coverage_from = excluded.coverage_from,
           last_result = excluded.last_result`,
      )
      .run(
        key,
        patch.lastSyncAt ?? existing?.last_sync_at ?? null,
        patch.watermark ?? existing?.watermark ?? null,
        patch.coverageFrom ?? existing?.coverage_from ?? null,
        patch.lastResult ?? existing?.last_result ?? null,
      );
  }

  /** 记录某个同步范围实际包含的项目 id（父项目筛选会带出子项目） */
  rememberProjectScope(scope: string, projectIds: number[], names: Map<number, string>): void {
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO meta_entities (kind, scope, id, name, payload, synced_at)
       VALUES ('project_scope', ?, ?, ?, NULL, ?)`,
    );
    const now = new Date().toISOString();
    for (const id of projectIds) {
      insert.run(scope, id, names.get(id) ?? null, now);
    }
  }

  /** 取某个同步范围的项目 id 集合（含子项目）；为空时返回空数组 */
  projectScope(scope: string): number[] {
    const rows = this.db
      .prepare("SELECT id FROM meta_entities WHERE kind = 'project_scope' AND scope = ?")
      .all(scope) as unknown as Array<{ id: number }>;
    return rows.map((row) => row.id);
  }

  // ----------------------------------------------------------- users

  /** 用户（含自定义字段）缓存，复用 meta_entities(kind='users') */
  putUser(id: number, name: string | null, payload: unknown): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO meta_entities (kind, scope, id, name, payload, synced_at)
         VALUES ('users', '', ?, ?, ?, ?)`,
      )
      .run(id, name, JSON.stringify(payload), new Date().toISOString());
  }

  getUser(id: number): { id: number; name: string | null; payload: string; synced_at: string } | undefined {
    return this.db
      .prepare("SELECT id, name, payload, synced_at FROM meta_entities WHERE kind = 'users' AND id = ?")
      .get(id) as { id: number; name: string | null; payload: string; synced_at: string } | undefined;
  }

  getUsers(ids: number[]): Array<{ id: number; name: string | null; payload: string; synced_at: string }> {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT id, name, payload, synced_at FROM meta_entities
         WHERE kind = 'users' AND id IN (${placeholders})`,
      )
      .all(...ids) as unknown as Array<{ id: number; name: string | null; payload: string; synced_at: string }>;
  }

  /** 已缓存用户的全部 payload（用于汇总自定义字段的观测值） */
  allUserPayloads(): string[] {
    const rows = this.db
      .prepare("SELECT payload FROM meta_entities WHERE kind = 'users' AND payload IS NOT NULL")
      .all() as unknown as Array<{ payload: string }>;
    return rows.map((row) => row.payload);
  }

  // ------------------------------------------------------ statistics

  stats(): CacheStats {
    const count = (table: string): number => {
      const row = this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number } | undefined;
      return row?.count ?? 0;
    };
    const maxUpdated = this.db.prepare('SELECT MAX(updated_on) AS value FROM issues').get() as
      | { value: string | null }
      | undefined;
    const lastSync = this.db.prepare('SELECT MAX(last_sync_at) AS value FROM sync_state').get() as
      | { value: string | null }
      | undefined;
    return {
      issues: count('issues'),
      journals: count('issue_journals'),
      statusChanges: count('issue_status_changes'),
      maxUpdatedOn: maxUpdated?.value ?? null,
      lastSyncAt: lastSync?.value ?? null,
    };
  }

  /** 报告用：取周期内关闭的工单（含归属所需字段） */
  selectClosed(projectIds: string[], startUtc: string, endUtc: string): ClosedIssueRow[] {
    if (projectIds.length === 0) return [];
    const placeholders = projectIds.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT id, project_id, project_name, tracker_id, tracker_name, priority_id, priority_name,
                first_pending_test_at, first_pending_test_user_id, first_pending_test_user_name,
                first_closed_at, first_closed_status_name, first_closed_user_id, first_closed_user_name
         FROM issues
         WHERE project_id IN (${placeholders})
           AND first_closed_at IS NOT NULL
           AND first_closed_at >= ? AND first_closed_at <= ?
         ORDER BY first_closed_at ASC`,
      )
      .all(...projectIds.map((id) => Number(id)), startUtc, endUtc) as unknown as ClosedIssueRow[];
  }

  /** 哪些 id 需要重新拉详情（不存在或 updated_on 变了） */
  staleAgainst(ids: number[], updatedOnById: Map<number, string>): number[] {
    const rows = this.getIssues(ids);
    const known = new Map(rows.map((row) => [row.id, row]));
    const result: number[] = [];
    for (const id of ids) {
      const cached = known.get(id);
      if (!cached || cached.stale === 1 || cached.updated_on !== updatedOnById.get(id)) result.push(id);
    }
    return result;
  }

  pruneClosedBefore(cutoffIso: string): number {
    const result = this.db
      .prepare('DELETE FROM issues WHERE first_closed_at IS NOT NULL AND first_closed_at < ?')
      .run(cutoffIso);
    return Number(result.changes);
  }

  vacuum(): void {
    this.db.exec('VACUUM');
  }

  close(): void {
    this.db.close();
  }
}

export function mapStatusNames(statuses: IssueStatusRef[]): Map<number, string> {
  return new Map(statuses.map((status) => [status.id, status.name]));
}
