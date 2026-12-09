import type { AppContext } from '../app.js';
import type { Page, SavedQuery, SearchResult, TimeEntry } from '../contracts/types.js';
import { asArray, asNumber, asRecord, asString } from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import { issuePath, STATIC_PATHS } from '../redmine/paths.js';
import { getIssue } from './issue-service.js';
import { envelope } from './pagination.js';
import { getProject } from './project-service.js';
import { assertProjectAllowed } from './write-service.js';

export const SEARCH_TYPES = [
  'issues',
  'news',
  'documents',
  'changesets',
  'wiki_pages',
  'messages',
  'projects',
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export interface SearchOptions {
  q: string;
  scope?: string;
  types?: SearchType[];
  allWords?: boolean;
  titlesOnly?: boolean;
  openIssues?: boolean;
  limit: number;
  offset: number;
}

export async function search(ctx: AppContext, options: SearchOptions): Promise<Page<SearchResult>> {
  const query: Record<string, string | number | boolean> = {
    q: options.q,
    limit: options.limit,
    offset: options.offset,
  };
  if (options.scope) query.scope = options.scope;
  if (options.allWords) query.all_words = true;
  if (options.titlesOnly) query.titles_only = true;
  if (options.openIssues) query.open_issues = true;
  for (const type of options.types ?? []) query[type] = 1;

  const payload = await ctx.client.getJson<{
    results?: unknown[];
    total_count?: number;
    offset?: number;
    limit?: number;
  }>(STATIC_PATHS.search, query);

  const items = asArray(payload.results).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    const title = asString(record.title);
    if (id === undefined || !title) return [];
    const result: SearchResult = {
      id,
      title,
      type: asString(record.type) ?? 'unknown',
      url: asString(record.url) ?? '',
    };
    const description = asString(record.description);
    if (description) result.description = description;
    const datetime = asString(record.datetime);
    if (datetime) result.datetime = datetime;
    return [result];
  });

  return envelope({
    items,
    totalCount: asNumber(payload.total_count) ?? items.length,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: asNumber(payload.limit) ?? options.limit,
  });
}

export async function listQueries(
  ctx: AppContext,
  options: { projectId?: number; limit: number; offset: number },
): Promise<Page<SavedQuery>> {
  const payload = await ctx.client.getJson<{ queries?: unknown[]; total_count?: number; offset?: number }>(
    STATIC_PATHS.queries,
    {
      ...(options.projectId !== undefined ? { project_id: options.projectId } : {}),
      limit: options.limit,
      offset: options.offset,
    },
  );
  const items = asArray(payload.queries).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    if (id === undefined) return [];
    const query: SavedQuery = {
      id,
      name: asString(record.name) ?? String(id),
      is_public: Boolean(record.is_public),
    };
    const projectId = asNumber(record.project_id);
    if (projectId !== undefined) query.project_id = projectId;
    return [query];
  });
  return envelope({
    items,
    totalCount: asNumber(payload.total_count) ?? items.length,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: options.limit,
  });
}

export interface ListTimeEntriesOptions {
  projectId?: string;
  issueId?: number;
  userId?: string;
  spentOn?: string;
  activityId?: number;
  limit: number;
  offset: number;
}

export async function listTimeEntries(ctx: AppContext, options: ListTimeEntriesOptions): Promise<Page<TimeEntry>> {
  const payload = await ctx.client.getJson<{
    time_entries?: unknown[];
    total_count?: number;
    offset?: number;
  }>(STATIC_PATHS.timeEntries, {
    ...(options.projectId ? { project_id: options.projectId } : {}),
    ...(options.issueId !== undefined ? { issue_id: options.issueId } : {}),
    ...(options.userId ? { user_id: options.userId } : {}),
    ...(options.spentOn ? { spent_on: options.spentOn } : {}),
    ...(options.activityId !== undefined ? { activity_id: options.activityId } : {}),
    limit: options.limit,
    offset: options.offset,
  });

  const entries = asArray(payload.time_entries).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    const hours = asNumber(record.hours);
    const spentOn = asString(record.spent_on);
    if (id === undefined || hours === undefined || !spentOn) return [];
    const entry: TimeEntry = { id, hours, spent_on: spentOn };
    const projectRecord = asRecord(record.project);
    if (projectRecord) {
      const projectId = asNumber(projectRecord.id);
      if (projectId !== undefined) {
        entry.project = { id: projectId, name: asString(projectRecord.name) ?? String(projectId) };
      }
    }
    const issueRecord = asRecord(record.issue);
    const issueId = issueRecord ? asNumber(issueRecord.id) : undefined;
    if (issueId !== undefined) entry.issue = { id: issueId };
    const userRecord = asRecord(record.user);
    if (userRecord) {
      const userId = asNumber(userRecord.id);
      if (userId !== undefined) entry.user = { id: userId, name: asString(userRecord.name) ?? String(userId) };
    }
    const activityRecord = asRecord(record.activity);
    if (activityRecord) {
      const activityId = asNumber(activityRecord.id);
      if (activityId !== undefined) {
        entry.activity = { id: activityId, name: asString(activityRecord.name) ?? String(activityId) };
      }
    }
    const comments = asString(record.comments);
    if (comments) entry.comments = comments;
    const createdOn = asString(record.created_on);
    if (createdOn) entry.created_on = createdOn;
    return [entry];
  });

  return envelope({
    items: entries,
    totalCount: asNumber(payload.total_count) ?? entries.length,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: options.limit,
  });
}

export interface CreateTimeEntryOptions {
  issueId?: number;
  projectId?: string;
  hours: number;
  spentOn?: string;
  activityId?: number;
  comments?: string;
  dryRun?: boolean;
}

/**
 * Redmine 的工时记录必须带 activity_id（否则 422「活动 不能为空字符」）。
 * 调用方没给时，从枚举接口里挑默认/第一个启用的活动。
 */
async function defaultActivityId(ctx: AppContext): Promise<number | undefined> {
  return ctx.cache.memo('meta:time_entry_activities', async () => {
    const payload = await ctx.client.getJson<{ time_entry_activities?: unknown[] }>(
      '/enumerations/time_entry_activities.json',
    );
    const activities = asArray(payload.time_entry_activities)
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== undefined);
    const active = activities.filter((item) => item.active !== false);
    const chosen = active.find((item) => item.is_default === true) ?? active[0];
    return chosen ? asNumber(chosen.id) : undefined;
  });
}

export async function createTimeEntry(
  ctx: AppContext,
  options: CreateTimeEntryOptions,
): Promise<{ id?: number; hours: number; spent_on?: string; dry_run?: boolean; payload?: Record<string, unknown> }> {
  if (options.issueId === undefined && !options.projectId) {
    throw new RedmineError('INVALID_ARGUMENT', 'issue_id 与 project 至少提供一个');
  }
  if (!(options.hours > 0)) {
    throw new RedmineError('INVALID_ARGUMENT', 'hours 必须大于 0');
  }

  let projectId: number | undefined;
  if (options.issueId !== undefined) {
    const issue = await getIssue(ctx, options.issueId, {});
    projectId = issue.project.id;
    await assertProjectAllowed(ctx, projectId, issue.project.name);
  } else if (options.projectId) {
    const project = await getProject(ctx, { project: options.projectId });
    if (!project) {
      throw new RedmineError('NOT_FOUND', `项目不存在：${options.projectId}`, {
        hint: '用 redmine_list_projects 确认 id 或 identifier',
      });
    }
    await assertProjectAllowed(ctx, project.id, project.name);
  }

  const body = {
    time_entry: {
      ...(options.issueId !== undefined ? { issue_id: options.issueId } : {}),
      ...(options.projectId ? { project_id: options.projectId } : {}),
      hours: options.hours,
      ...(options.spentOn ? { spent_on: options.spentOn } : {}),
      ...(options.activityId !== undefined ? { activity_id: options.activityId } : {}),
      ...(options.comments ? { comments: options.comments } : {}),
    },
  };

  const activityId = options.activityId ?? (await defaultActivityId(ctx));
  if (activityId === undefined) {
    throw new RedmineError('INVALID_ARGUMENT', '无法确定工时活动类型', {
      hint: '传 activity_id；或确认实例在管理里配置了「活动（工时）」，可用 redmine_get_project(include=["time_entry_activities"]) 查看',
    });
  }
  (body.time_entry as Record<string, unknown>).activity_id = activityId;

  if (options.dryRun) return { hours: options.hours, dry_run: true, payload: body };

  const payload = await ctx.client.postJson<unknown>(STATIC_PATHS.timeEntries, body);
  const created = asRecord(asRecord(payload)?.time_entry);
  const result: { id?: number; hours: number; spent_on?: string } = { hours: options.hours };
  const id = created ? asNumber(created.id) : undefined;
  if (id !== undefined) result.id = id;
  const spentOn = created ? asString(created.spent_on) : undefined;
  if (spentOn) result.spent_on = spentOn;
  return result;
}

/** 供报告复用：按 id 取工单（含 journals） */
export { issuePath };
