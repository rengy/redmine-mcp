/**
 * Redmine 路径构造。
 *
 * 注意几个易错点（已在 redmine.example.com 实测）：
 * - versions / issue_categories / memberships 只有嵌套路由，全局 ?project_id= 会 404；
 * - 关联工单走 shallow 路由：/issues/:id/relations 与 /relations/:id；
 * - wiki 标题里的 `/` 表示子页面，需要按段编码而不是整体编码。
 */

export function projectRef(ref: string): string {
  return encodeURIComponent(ref);
}

export function issuePath(id: number | string): string {
  return `/issues/${encodeURIComponent(String(id))}.json`;
}

export function issuesPath(): string {
  return '/issues.json';
}

export function projectPath(ref: string): string {
  return `/projects/${projectRef(ref)}.json`;
}

export function projectsPath(): string {
  return '/projects.json';
}

export function projectVersionsPath(ref: string): string {
  return `/projects/${projectRef(ref)}/versions.json`;
}

export function projectCategoriesPath(ref: string): string {
  return `/projects/${projectRef(ref)}/issue_categories.json`;
}

export function projectMembershipsPath(ref: string): string {
  return `/projects/${projectRef(ref)}/memberships.json`;
}

export function projectWikiIndexPath(ref: string): string {
  return `/projects/${projectRef(ref)}/wiki/index.json`;
}

/**
 * Wiki 标题整体编码。
 *
 * Redmine 的路由是 `/projects/:id/wiki/:title`（单段），标题里的 `/` 无法寻址；
 * 页面层级由 `parent_title` 建立，而不是靠标题里的斜杠。这里把整个标题编码，
 * 含 `/` 的标题会变成 %2F —— 若实例不支持会返回 404，此时应改用 parent_title。
 */
export function encodeWikiTitle(title: string): string {
  return encodeURIComponent(title);
}

export function projectWikiPagePath(ref: string, title: string): string {
  return `/projects/${projectRef(ref)}/wiki/${encodeWikiTitle(title)}.json`;
}

export function issueRelationsPath(id: number | string): string {
  return `/issues/${encodeURIComponent(String(id))}/relations.json`;
}

export function relationPath(id: number | string): string {
  return `/relations/${encodeURIComponent(String(id))}.json`;
}

export function issueWatchersPath(id: number | string): string {
  return `/issues/${encodeURIComponent(String(id))}/watchers`;
}

export function issueWatcherPath(id: number | string, userId: number | string): string {
  return `/issues/${encodeURIComponent(String(id))}/watchers/${encodeURIComponent(String(userId))}`;
}

export function journalPath(id: number | string): string {
  return `/journals/${encodeURIComponent(String(id))}.json`;
}

export function attachmentPath(id: number | string): string {
  return `/attachments/${encodeURIComponent(String(id))}.json`;
}

/** 短形式下载路径：不带文件名，避免 6.1+ 的 :format 约束把 .zip 当格式后缀。 */
export function attachmentDownloadPath(id: number | string): string {
  return `/attachments/download/${encodeURIComponent(String(id))}`;
}

export function uploadsPath(): string {
  return '/uploads.json';
}

export const STATIC_PATHS = {
  currentUser: '/users/current.json',
  users: '/users.json',
  trackers: '/trackers.json',
  statuses: '/issue_statuses.json',
  priorities: '/enumerations/issue_priorities.json',
  customFields: '/custom_fields.json',
  queries: '/queries.json',
  search: '/search.json',
  timeEntries: '/time_entries.json',
  roles: '/roles.json',
} as const;
