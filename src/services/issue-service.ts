import type { AppContext } from '../app.js';
import type {
  Attachment,
  IssueDetail,
  IssueRelation,
  IssueStatusRef,
  IssueSummary,
  Journal,
  Page,
} from '../contracts/types.js';
import { mapLimit, unique } from '../infra/async.js';
import {
  asArray,
  asIdName,
  asNumber,
  asRecord,
  asStatusRef,
  asString,
  mapAttachment,
  mapCustomFieldValues,
  mapIssueRelation,
  mapIssueSummary,
  mapJournal,
} from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import { issuePath, issueRelationsPath, issuesPath, STATIC_PATHS } from '../redmine/paths.js';
import { attachTimelines, rememberIssueDetail } from './cache-service.js';
import { envelope } from './pagination.js';

/** index 接口只支持这两个 include，其它会被 Redmine 静默忽略 */
export const INDEX_INCLUDES = new Set(['attachments', 'relations']);
export const DETAIL_INCLUDES = new Set([
  'journals',
  'children',
  'relations',
  'attachments',
  'watchers',
  'allowed_statuses',
  'changesets',
]);

export interface ListIssuesParams {
  project_id?: string;
  subproject_id?: string;
  status_id?: string;
  assigned_to_id?: string;
  tracker_id?: string;
  category_id?: string;
  priority_id?: string;
  fixed_version_id?: string;
  author_id?: string;
  created_on?: string;
  updated_on?: string;
  subject?: string;
  sort?: string;
  include?: string;
}

function normalizeMulti(values: string[], alias: Record<string, string> = {}): string | undefined {
  if (values.length === 0) return undefined;
  if (values.includes('*')) return '*';
  return values.map((value) => alias[value] ?? value).join(',');
}

/** 把工具入参归一成 Redmine 查询参数（不含分页） */
export function buildIssueQuery(input: {
  project?: string;
  subproject?: string[];
  status?: string[];
  assigned_to?: string[];
  tracker?: string[];
  category?: string[];
  priority?: string[];
  fixed_version?: string[];
  author?: string[];
  created_on?: string;
  updated_on?: string;
  keyword?: string;
  sort?: string;
  include?: string[];
}): { params: ListIssuesParams; warnings: string[] } {
  const warnings: string[] = [];
  const params: ListIssuesParams = {};

  if (input.project) params.project_id = input.project;
  const subproject = input.subproject ? normalizeMulti(input.subproject) : undefined;
  if (subproject) params.subproject_id = subproject;

  const status = input.status
    ? normalizeMulti(input.status, { open: 'o', closed: 'c', closed_issues: 'c' })
    : undefined;
  if (status) params.status_id = status;

  const assignedTo = input.assigned_to ? normalizeMulti(input.assigned_to, { me: 'me', none: '!*' }) : undefined;
  if (assignedTo) params.assigned_to_id = assignedTo;

  const tracker = input.tracker ? normalizeMulti(input.tracker) : undefined;
  if (tracker) params.tracker_id = tracker;

  const category = input.category ? normalizeMulti(input.category) : undefined;
  if (category) params.category_id = category;

  const priority = input.priority ? normalizeMulti(input.priority) : undefined;
  if (priority) params.priority_id = priority;

  const fixedVersion = input.fixed_version ? normalizeMulti(input.fixed_version) : undefined;
  if (fixedVersion) params.fixed_version_id = fixedVersion;

  const author = input.author ? normalizeMulti(input.author, { me: 'me' }) : undefined;
  if (author) params.author_id = author;

  if (input.created_on) params.created_on = input.created_on;
  if (input.updated_on) params.updated_on = input.updated_on;
  if (input.keyword) params.subject = `~${input.keyword}`;
  if (input.sort) params.sort = input.sort;

  if (input.include && input.include.length > 0) {
    const ignored = input.include.filter((item) => !INDEX_INCLUDES.has(item));
    if (ignored.length > 0) {
      warnings.push(
        `issues 列表接口不支持 include=${ignored.join(',')}（只支持 attachments/relations），已忽略；需要时用 redmine_get_issue`,
      );
    }
    const usable = input.include.filter((item) => INDEX_INCLUDES.has(item));
    if (usable.length > 0) params.include = usable.join(',');
  }

  return { params, warnings };
}

interface RawIssueList {
  issues?: unknown[];
  total_count?: number;
  offset?: number;
  limit?: number;
}

/** 分页列表；limit>100 时自动分片（Redmine 会把 limit 静默钳到 100） */
export async function listIssues(
  ctx: AppContext,
  params: ListIssuesParams,
  paging: { limit: number; offset: number },
  warnings: string[] = [],
): Promise<Page<IssueSummary>> {
  const baseUrl = ctx.config.redmine.baseUrl;
  const items: IssueSummary[] = [];
  let offset = paging.offset;
  let total = 0;
  let requests = 0;

  while (items.length < paging.limit) {
    const chunk = Math.min(100, paging.limit - items.length);
    const payload = await ctx.client.getJson<RawIssueList>(issuesPath(), {
      ...params,
      limit: chunk,
      offset,
    });
    requests += 1;
    total = asNumber(payload.total_count) ?? 0;
    const page = asArray(payload.issues).flatMap((item) => {
      const mapped = mapIssueSummary(item, { baseUrl });
      return mapped ? [mapped] : [];
    });
    items.push(...page);
    offset += page.length;
    if (page.length === 0 || offset >= total) break;
  }

  try {
    await attachTimelines(ctx, items);
  } catch {
    // 富化失败不影响列表本身
  }

  return envelope({
    items,
    totalCount: total,
    offset: paging.offset,
    limit: paging.limit,
    requests,
    warnings,
  });
}

export interface GetIssueOptions {
  include?: string[];
  journalLimit?: number;
  maxDescriptionChars?: number;
}

/** 直接打 Redmine 的详情拉取（不做缓存）；sync 与缓存写入内部使用 */
export async function fetchIssueDetail(
  ctx: AppContext,
  id: number,
  options: GetIssueOptions = {},
): Promise<IssueDetail> {
  const baseUrl = ctx.config.redmine.baseUrl;
  const include = (options.include ?? []).filter((item) => DETAIL_INCLUDES.has(item));
  const payload = await ctx.client.getJson<unknown>(issuePath(id), {
    ...(include.length > 0 ? { include: include.join(',') } : {}),
  });
  const record = asRecord(asRecord(payload)?.issue);
  if (!record) throw new RedmineError('NOT_FOUND', `工单 #${id} 不存在`, { hint: '确认 id 是否正确' });

  const summary = mapIssueSummary(record, { baseUrl });
  if (!summary) throw new RedmineError('UPSTREAM_ERROR', `工单 #${id} 的响应缺少必需字段`);

  const detail: IssueDetail = { ...summary };

  const rawDescription = asString(record.description) ?? '';
  const maxChars = options.maxDescriptionChars ?? 20_000;
  if (rawDescription.length > maxChars) {
    detail.description = rawDescription.slice(0, maxChars);
    detail.description_truncated = true;
    detail.description_total_chars = rawDescription.length;
  } else {
    detail.description = rawDescription;
  }

  const fields = mapCustomFieldValues(record.custom_fields);
  if (fields.length > 0) detail.custom_fields = fields;

  if (include.includes('attachments')) {
    detail.attachments = asArray(record.attachments).flatMap((item) => {
      const mapped = mapAttachment(item, { baseUrl });
      return mapped ? [mapped] : [];
    });
  }
  if (include.includes('relations')) {
    detail.relations = asArray(record.relations).flatMap((item) => {
      const mapped = mapIssueRelation(item);
      return mapped ? [mapped] : [];
    });
  }
  if (include.includes('children')) {
    detail.children = asArray(record.children).flatMap((item) => {
      const child = asRecord(item);
      const childId = child ? asNumber(child.id) : undefined;
      if (childId === undefined || !child) return [];
      const tracker = asIdName(child.tracker);
      return [
        {
          id: childId,
          subject: asString(child.subject) ?? '',
          ...(tracker ? { tracker } : {}),
        },
      ];
    });
  }
  if (include.includes('journals')) {
    const journals: Journal[] = asArray(record.journals).flatMap((item) => {
      const mapped = mapJournal(item);
      return mapped ? [mapped] : [];
    });
    journals.sort((a, b) => b.created_on.localeCompare(a.created_on));
    detail.journals = journals.slice(0, options.journalLimit ?? 20);
  }
  if (include.includes('watchers')) {
    detail.watchers = asArray(record.watchers).flatMap((item) => {
      const watcher = asIdName(item);
      return watcher ? [watcher] : [];
    });
  }
  if (include.includes('allowed_statuses')) {
    detail.allowed_statuses = asArray(record.allowed_statuses).flatMap((item) => {
      const status: IssueStatusRef | undefined = asStatusRef(item);
      return status ? [status] : [];
    });
  }

  const totalEstimated = asNumber(record.total_estimated_hours);
  if (totalEstimated !== undefined) detail.total_estimated_hours = totalEstimated;
  const totalSpent = asNumber(record.total_spent_hours);
  if (totalSpent !== undefined) detail.total_spent_hours = totalSpent;

  return detail;
}

export interface GetIssuesResult {
  issues: IssueDetail[];
  missing_ids: number[];
  requests: number;
  warnings: string[];
}

/**
 * 批量取工单。
 * - 只需要基础字段时用 issue_id 过滤器（每批 ≤100）；
 * - 需要 journals/children/watchers/allowed_statuses 时 index 不支持，退化为逐条 GET。
 */
export async function getIssues(
  ctx: AppContext,
  ids: number[],
  options: { include?: string[]; concurrency?: number; journalLimit?: number } = {},
): Promise<GetIssuesResult> {
  const baseUrl = ctx.config.redmine.baseUrl;
  const wanted = unique(ids);
  const include = options.include ?? [];
  const needsDetail = include.some((item) => !INDEX_INCLUDES.has(item));
  const warnings: string[] = [];
  let requests = 0;

  if (needsDetail) {
    const concurrency = Math.min(8, Math.max(1, options.concurrency ?? ctx.config.redmine.concurrency));
    const results = await mapLimit(wanted, concurrency, async (id) => {
      try {
        const issue = await getIssue(ctx, id, {
          include,
          ...(options.journalLimit !== undefined ? { journalLimit: options.journalLimit } : {}),
        });
        return { issue, requests: 1 };
      } catch (error) {
        if (error instanceof RedmineError && error.code === 'NOT_FOUND') return { issue: undefined, requests: 1 };
        throw error;
      }
    });
    requests = results.length;
    const issues = results.flatMap((result) => (result.issue ? [result.issue] : []));
    const found = new Set(issues.map((issue) => issue.id));
    return {
      issues,
      missing_ids: wanted.filter((id) => !found.has(id)),
      requests,
      warnings,
    };
  }

  const issues: IssueDetail[] = [];
  for (let index = 0; index < wanted.length; index += 100) {
    const batch = wanted.slice(index, index + 100);
    const payload = await ctx.client.getJson<RawIssueList>(issuesPath(), {
      issue_id: batch.join(','),
      status_id: '*',
      limit: batch.length,
      ...(include.length > 0 ? { include: include.join(',') } : {}),
    });
    requests += 1;
    const mapped = asArray(payload.issues).flatMap((item) => {
      const summary = mapIssueSummary(item, { baseUrl });
      return summary ? [summary] : [];
    });
    issues.push(...mapped);
  }

  const found = new Set(issues.map((issue) => issue.id));
  const missing = wanted.filter((id) => !found.has(id));
  if (missing.length > 0) warnings.push(`有 ${missing.length} 个工单不可见或不存在：${missing.join(',')}`);

  return { issues, missing_ids: missing, requests, warnings };
}

export interface JournalsOptions {
  limit: number;
  offset: number;
  order: 'asc' | 'desc';
  filter: 'all' | 'notes_only' | 'changes_only';
  since?: string;
  userId?: number;
}

export async function getIssueJournals(ctx: AppContext, id: number, options: JournalsOptions): Promise<Page<Journal>> {
  const detail = await getIssue(ctx, id, { include: ['journals'], journalLimit: 10_000 });
  let journals = detail.journals ?? [];

  if (options.userId !== undefined) {
    journals = journals.filter((journal) => journal.user?.id === options.userId);
  }
  if (options.since) {
    const sinceMs = Date.parse(options.since);
    if (Number.isFinite(sinceMs)) {
      journals = journals.filter((journal) => {
        const ms = Date.parse(journal.created_on);
        return Number.isFinite(ms) && ms >= sinceMs;
      });
    }
  }
  if (options.filter === 'notes_only') {
    journals = journals.filter((journal) => (journal.notes ?? '').trim().length > 0);
  } else if (options.filter === 'changes_only') {
    journals = journals.filter((journal) => (journal.details ?? []).length > 0);
  }

  journals.sort((a, b) =>
    options.order === 'asc' ? a.created_on.localeCompare(b.created_on) : b.created_on.localeCompare(a.created_on),
  );

  const slice = journals.slice(options.offset, options.offset + options.limit);
  return envelope({
    items: slice,
    totalCount: journals.length,
    offset: options.offset,
    limit: options.limit,
  });
}

export async function listIssueRelations(
  ctx: AppContext,
  id: number,
  options: { expand?: boolean } = {},
): Promise<{ relations: IssueRelation[]; warnings: string[] }> {
  const payload = await ctx.client.getJson<unknown>(issueRelationsPath(id));
  const relations = asArray(asRecord(payload)?.relations).flatMap((item) => {
    const mapped = mapIssueRelation(item);
    return mapped ? [mapped] : [];
  });

  const warnings: string[] = [];
  if (options.expand && relations.length > 0) {
    const otherIds = unique(
      relations.map((relation) => (relation.issue_id === id ? relation.issue_to_id : relation.issue_id)),
    );
    try {
      const expanded = await getIssues(ctx, otherIds, {});
      const byId = new Map(expanded.issues.map((issue) => [issue.id, issue]));
      for (const relation of relations) {
        const otherId = relation.issue_id === id ? relation.issue_to_id : relation.issue_id;
        const other = byId.get(otherId);
        if (other) relation.other_issue = other;
      }
      if (expanded.missing_ids.length > 0) {
        warnings.push(`有 ${expanded.missing_ids.length} 个关联工单不可见：${expanded.missing_ids.join(',')}`);
      }
    } catch (error) {
      warnings.push(`展开关联工单失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { relations, warnings };
}

/** 供工时/报告等后续功能复用：一次拿到 statuses 的 id→名称映射 */
/**
 * 取工单详情。
 *
 * 缓存启用时会顺带把 journals 拉全并写入缓存（供时间线与统计），
 * 但**响应仍来自实时请求**，避免回放陈旧数据。
 */
export async function getIssue(ctx: AppContext, id: number, options: GetIssueOptions = {}): Promise<IssueDetail> {
  const cacheEnabled = ctx.config.cache.enabled && ctx.config.cache.driver !== 'off';
  if (!cacheEnabled) return fetchIssueDetail(ctx, id, options);

  const include = [...new Set([...(options.include ?? []), 'journals'])];
  const detail = await fetchIssueDetail(ctx, id, {
    ...options,
    include,
    journalLimit: Math.max(options.journalLimit ?? 20, 1_000),
  });

  await rememberIssueDetail(ctx, detail);

  const limit = options.journalLimit ?? 20;
  if (detail.journals && detail.journals.length > limit) {
    detail.journals = detail.journals.slice(0, limit);
  }
  return detail;
}

export async function statusMap(ctx: AppContext): Promise<Map<number, string>> {
  const payload = await ctx.cache.memo('meta:statuses', async () =>
    ctx.client.getJson<{ issue_statuses?: unknown[] }>(STATIC_PATHS.statuses),
  );
  const map = new Map<number, string>();
  for (const item of asArray((payload as { issue_statuses?: unknown[] }).issue_statuses)) {
    const record = asRecord(item);
    const id = record ? asNumber(record.id) : undefined;
    const name = record ? asString(record.name) : undefined;
    if (id !== undefined && name) map.set(id, name);
  }
  return map;
}

export type { Attachment };
