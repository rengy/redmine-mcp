import type { DatabaseSync } from 'node:sqlite';

/**
 * 缓存库的结构定义与迁移。
 *
 * 唯一事实来源是 docs/cache-design.md §5.2；改动这里必须同步文档与 SCHEMA_VERSION。
 */

export const SCHEMA_VERSION = 1;

/** 建表 DDL（全部 IF NOT EXISTS，可重复执行） */
export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cache_meta (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
  id                      INTEGER PRIMARY KEY,
  subject                 TEXT    NOT NULL,
  description             TEXT,
  project_id              INTEGER NOT NULL,
  project_name            TEXT,
  tracker_id              INTEGER,
  tracker_name            TEXT,
  status_id               INTEGER NOT NULL,
  status_name             TEXT,
  is_closed               INTEGER NOT NULL DEFAULT 0,
  priority_id             INTEGER,
  priority_name           TEXT,
  author_id               INTEGER,
  author_name             TEXT,
  assigned_to_id          INTEGER,
  assigned_to_name        TEXT,
  category_id             INTEGER,
  category_name           TEXT,
  fixed_version_id        INTEGER,
  fixed_version_name      TEXT,
  parent_id               INTEGER,
  start_date              TEXT,
  due_date                TEXT,
  done_ratio              INTEGER DEFAULT 0,
  is_private              INTEGER DEFAULT 0,
  estimated_hours         REAL,
  spent_hours             REAL,
  created_on              TEXT    NOT NULL,
  updated_on              TEXT    NOT NULL,
  closed_on               TEXT,

  first_pending_test_at          TEXT,
  first_pending_test_user_id     INTEGER,
  first_pending_test_user_name   TEXT,
  first_closed_at                TEXT,
  first_closed_status_id         INTEGER,
  first_closed_status_name       TEXT,
  first_closed_user_id           INTEGER,
  first_closed_user_name         TEXT,
  last_status_change_at          TEXT,
  last_status_change_user_id     INTEGER,
  last_status_change_user_name   TEXT,
  status_change_count            INTEGER NOT NULL DEFAULT 0,

  detail_fetched_at       TEXT,
  journals_fetched_at     TEXT,
  children_fetched_at     TEXT,
  relations_fetched_at    TEXT,
  attachments_fetched_at  TEXT,
  derived_at              TEXT,
  derived_alias_hash      TEXT,
  stale                   INTEGER NOT NULL DEFAULT 1,
  stale_reason            TEXT
);

CREATE INDEX IF NOT EXISTS idx_issues_project      ON issues(project_id);
CREATE INDEX IF NOT EXISTS idx_issues_status       ON issues(status_id);
CREATE INDEX IF NOT EXISTS idx_issues_assigned     ON issues(assigned_to_id);
CREATE INDEX IF NOT EXISTS idx_issues_tracker      ON issues(tracker_id);
CREATE INDEX IF NOT EXISTS idx_issues_updated      ON issues(updated_on DESC);
CREATE INDEX IF NOT EXISTS idx_issues_stale        ON issues(stale) WHERE stale = 1;
CREATE INDEX IF NOT EXISTS idx_issues_pending_test ON issues(first_pending_test_at)
  WHERE first_pending_test_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_issues_closed       ON issues(project_id, first_closed_at)
  WHERE first_closed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS issue_status_changes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id         INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  journal_id       INTEGER NOT NULL,
  changed_at       TEXT    NOT NULL,
  user_id          INTEGER,
  user_name        TEXT,
  from_status_id   INTEGER,
  from_status_name TEXT,
  to_status_id     INTEGER NOT NULL,
  to_status_name   TEXT    NOT NULL,
  is_pending_test  INTEGER NOT NULL DEFAULT 0,
  is_closed        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (journal_id, to_status_id)
);
CREATE INDEX IF NOT EXISTS idx_changes_issue ON issue_status_changes(issue_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_changes_user  ON issue_status_changes(user_id, changed_at);

CREATE TABLE IF NOT EXISTS issue_journals (
  journal_id    INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id       INTEGER,
  user_name     TEXT,
  created_on    TEXT NOT NULL,
  notes         TEXT,
  private_notes INTEGER NOT NULL DEFAULT 0,
  has_details   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_journals_issue   ON issue_journals(issue_id, created_on);
CREATE INDEX IF NOT EXISTS idx_journals_created ON issue_journals(created_on);

CREATE TABLE IF NOT EXISTS journal_details (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id INTEGER NOT NULL REFERENCES issue_journals(journal_id) ON DELETE CASCADE,
  issue_id   INTEGER NOT NULL,
  property   TEXT NOT NULL,
  name       TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT
);
CREATE INDEX IF NOT EXISTS idx_details_journal ON journal_details(journal_id);
CREATE INDEX IF NOT EXISTS idx_details_status  ON journal_details(property, name)
  WHERE property = 'attr' AND name = 'status_id';

CREATE TABLE IF NOT EXISTS issue_children (
  parent_issue_id    INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  child_issue_id     INTEGER NOT NULL,
  child_subject      TEXT,
  child_tracker_id   INTEGER,
  child_tracker_name TEXT,
  child_status_id    INTEGER,
  child_status_name  TEXT,
  PRIMARY KEY (parent_issue_id, child_issue_id)
);

CREATE TABLE IF NOT EXISTS issue_relations (
  relation_id   INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  issue_to_id   INTEGER NOT NULL,
  relation_type TEXT NOT NULL,
  delay         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_relations_issue ON issue_relations(issue_id);
CREATE INDEX IF NOT EXISTS idx_relations_to    ON issue_relations(issue_to_id);

CREATE TABLE IF NOT EXISTS issue_attachments (
  attachment_id INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  filesize      INTEGER,
  content_type  TEXT,
  description   TEXT,
  author_id     INTEGER,
  author_name   TEXT,
  created_on    TEXT,
  content_url   TEXT
);
CREATE INDEX IF NOT EXISTS idx_attachments_issue ON issue_attachments(issue_id);

CREATE TABLE IF NOT EXISTS meta_entities (
  kind      TEXT NOT NULL,
  scope     TEXT NOT NULL DEFAULT '',
  id        INTEGER NOT NULL,
  name      TEXT,
  payload   TEXT,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (kind, scope, id)
);
CREATE INDEX IF NOT EXISTS idx_meta_kind ON meta_entities(kind, scope, synced_at);

CREATE TABLE IF NOT EXISTS sync_state (
  key           TEXT PRIMARY KEY,
  last_sync_at  TEXT,
  watermark     TEXT,
  coverage_from TEXT,
  last_result   TEXT
);
`;

export interface SchemaState {
  /** 建库后读到的 user_version */
  version: number;
  /** 是否是本次新建的库 */
  created: boolean;
}

/**
 * 应用 schema。
 *
 * - 新库：建表 + 写 user_version
 * - 旧库同版本：只补建缺失的表/索引（DDL 全部 IF NOT EXISTS）
 * - 版本高于代码：抛错，由调用方改名备份后重建
 */
export function applySchema(db: DatabaseSync): SchemaState {
  const before = readUserVersion(db);
  const created = before === 0 && !tableExists(db, 'issues');

  if (before > SCHEMA_VERSION) {
    throw new Error(`缓存库版本 ${before} 高于当前代码支持的 ${SCHEMA_VERSION}`);
  }

  db.exec(SCHEMA_DDL);
  if (before < SCHEMA_VERSION) {
    db.prepare('INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      SCHEMA_VERSION,
      new Date().toISOString(),
    );
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  return { version: readUserVersion(db), created };
}

export function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  return row?.user_version ?? 0;
}

export function tableExists(db: DatabaseSync, name: string): boolean {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name);
  return row !== undefined;
}
