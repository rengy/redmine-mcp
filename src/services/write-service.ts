import type { AppContext } from '../app.js';
import type { ConfirmAction } from '../config/schema.js';
import type { IssueSummary } from '../contracts/types.js';
import { mapLimit } from '../infra/async.js';
import { createConfirmToken, paramsHash, verifyConfirmToken } from '../infra/confirm-token.js';
import { asNumber, asRecord } from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import {
  issuePath,
  issueRelationsPath,
  issuesPath,
  issueWatcherPath,
  issueWatchersPath,
  relationPath,
} from '../redmine/paths.js';
import { forgetIssues, markIssuesStale } from './cache-service.js';
import { getIssue } from './issue-service.js';
import { getProject } from './project-service.js';

/** 工具入参名 → Redmine 字段名 */
const FIELD_ALIASES: Record<string, string> = {
  project: 'project_id',
  tracker: 'tracker_id',
  status: 'status_id',
  priority: 'priority_id',
  assigned_to: 'assigned_to_id',
  category: 'category_id',
  fixed_version: 'fixed_version_id',
  parent_issue: 'parent_issue_id',
  author: 'author_id',
  subject: 'subject',
  description: 'description',
  start_date: 'start_date',
  due_date: 'due_date',
  done_ratio: 'done_ratio',
  estimated_hours: 'estimated_hours',
  is_private: 'is_private',
  notes: 'notes',
  private_notes: 'private_notes',
  lock_version: 'lock_version',
  watcher_user_ids: 'watcher_user_ids',
  custom_fields: 'custom_fields',
  uploads: 'uploads',
  deleted_attachment_ids: 'deleted_attachment_ids',
};

/** 可用空串清空的字段；禁止发 null（≤7.0.3 会被静默忽略） */
const NULLABLE_FIELDS = new Set([
  'assigned_to_id',
  'category_id',
  'fixed_version_id',
  'parent_issue_id',
  'start_date',
  'due_date',
  'estimated_hours',
]);

const CREATE_ONLY = new Set(['watcher_user_ids']);

function normalizeFieldName(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return (
    FIELD_ALIASES[trimmed] ??
    (trimmed in FIELD_ALIASES ? trimmed : undefined) ??
    (trimmed.endsWith('_id') ? trimmed : undefined)
  );
}

export interface NormalizedFields {
  fields: Record<string, unknown>;
  warnings: string[];
}

/**
 * 把工具入参归一成 Redmine 的 issue 字段：
 * - 别名映射（assigned_to → assigned_to_id）
 * - null / nil_fields → ""（Redmine 唯一可靠的清空方式）
 * - me → 当前用户 id
 * - 创建专属字段在更新时丢弃
 */
export async function normalizeIssueFields(
  ctx: AppContext,
  args: Record<string, unknown>,
  mode: 'create' | 'update',
): Promise<NormalizedFields> {
  const fields: Record<string, unknown> = {};
  const warnings: string[] = [];

  for (const [key, value] of Object.entries(args)) {
    if (
      key === 'nil_fields' ||
      key === 'dry_run' ||
      key === 'confirm_token' ||
      key === 'verify' ||
      key === 'concurrency'
    ) {
      continue;
    }
    const mapped = FIELD_ALIASES[key];
    if (!mapped) continue;
    if (mode === 'update' && CREATE_ONLY.has(mapped)) {
      warnings.push(`${key} 只在创建工单时生效，更新请用 redmine_set_issue_watchers`);
      continue;
    }
    if (value === undefined) continue;
    if (value === null) {
      if (NULLABLE_FIELDS.has(mapped)) fields[mapped] = '';
      else warnings.push(`${key} 不允许为 null，已忽略`);
      continue;
    }
    if (typeof value === 'string' && value.trim() === '') {
      if (NULLABLE_FIELDS.has(mapped)) fields[mapped] = '';
      continue;
    }
    fields[mapped] = value;
  }

  const nilFields = Array.isArray(args.nil_fields) ? args.nil_fields : [];
  for (const raw of nilFields) {
    if (typeof raw !== 'string') continue;
    const mapped = normalizeFieldName(raw);
    if (!mapped) {
      warnings.push(`nil_fields 里的 ${raw} 不是可清空字段，已忽略`);
      continue;
    }
    if (!NULLABLE_FIELDS.has(mapped)) {
      warnings.push(`${raw} 不是可清空字段（可清空：${[...NULLABLE_FIELDS].join(', ')}），已忽略`);
      continue;
    }
    fields[mapped] = '';
  }

  if (fields.assigned_to_id === 'me') {
    fields.assigned_to_id = await currentUserId(ctx);
  }
  if (Array.isArray(fields.watcher_user_ids)) {
    fields.watcher_user_ids = fields.watcher_user_ids.map((item) => Number(item)).filter((id) => Number.isInteger(id));
  }

  return { fields, warnings };
}

async function currentUserId(ctx: AppContext): Promise<number> {
  return ctx.cache.memo('meta:current_user_id', async () => {
    const payload = await ctx.client.getJson<unknown>('/users/current.json');
    const id = asNumber(asRecord(asRecord(payload)?.user)?.id);
    if (id === undefined) throw new RedmineError('UPSTREAM_ERROR', '无法解析当前用户 id');
    return id;
  });
}

/** 策略：allowedProjects 非空时，写操作只允许作用于这些项目 */
export async function assertProjectAllowed(ctx: AppContext, projectId: number, projectLabel: string): Promise<void> {
  const allowed = ctx.config.policy.allowedProjects;
  if (allowed.length === 0) return;
  const allowedIds = await ctx.cache.memo('policy:allowed_project_ids', async () => {
    const set = new Set<number>();
    for (const entry of allowed) {
      if (/^\d+$/.test(entry)) {
        set.add(Number(entry));
        continue;
      }
      try {
        const project = await getProject(ctx, { project: entry });
        if (project) set.add(project.id);
      } catch {
        // 忽略无法解析的白名单条目，不阻塞其它项目
      }
    }
    return set;
  });
  if (typeof allowedIds === 'object' && allowedIds instanceof Set && !allowedIds.has(projectId)) {
    throw new RedmineError(
      'POLICY_DENIED',
      `写操作被策略拒绝：项目 ${projectLabel}(${projectId}) 不在 allowedProjects 白名单内`,
      {
        hint: `当前白名单：${allowed.join(', ')}；需要放开请调整 REDMINE_MCP_ALLOWED_PROJECTS`,
      },
    );
  }
}

async function projectIdOf(ctx: AppContext, projectRef: string): Promise<number> {
  if (/^\d+$/.test(projectRef)) return Number(projectRef);
  const project = await getProject(ctx, { project: projectRef });
  if (!project) {
    throw new RedmineError('NOT_FOUND', `项目不存在：${projectRef}`, { hint: '用 redmine_list_projects 确认' });
  }
  return project.id;
}

// ------------------------------------------------------------
// 写结果
// ------------------------------------------------------------

export interface ConfirmationRequest {
  action: ConfirmAction;
  token: string;
  expires_at: string;
  preview: string;
}

export type WriteOutcome<T> =
  | { kind: 'applied'; value: T }
  | { kind: 'dry_run'; payload: Record<string, unknown>; target: string }
  | { kind: 'confirmation'; confirmation: ConfirmationRequest };

/**
 * 二次确认闸门：策略要求时先签令牌，带令牌时校验（工具+对象+参数三重绑定）。
 * 返回非空表示还没执行，需要把 preview 给用户看后再带 confirm_token 重试。
 */
export function gateConfirm(
  ctx: AppContext,
  action: ConfirmAction,
  tool: string,
  target: string,
  params: Record<string, unknown>,
  confirmToken: string | undefined,
  preview: string,
): ConfirmationRequest | undefined {
  if (!ctx.config.policy.requireConfirm.includes(action)) return undefined;
  const hash = paramsHash(params);
  if (!confirmToken) {
    const issued = createConfirmToken(
      ctx.config.policy.confirmSecret,
      { tool, target, paramsHash: hash },
      ctx.config.policy.confirmTtlSeconds * 1000,
    );
    return { action, token: issued.token, expires_at: issued.expiresAt, preview };
  }
  const verified = verifyConfirmToken(ctx.config.policy.confirmSecret, confirmToken, {
    tool,
    target,
    paramsHash: hash,
  });
  if (!verified.ok) {
    throw new RedmineError('CONFIRM_INVALID', `确认令牌无效：${verified.reason}`, {
      hint: '重新调用同一工具（不带 confirm_token）以获取新的确认令牌',
    });
  }
  return undefined;
}

export interface CreateIssueOptions {
  args: Record<string, unknown>;
  dryRun?: boolean;
}

export async function createIssue(
  ctx: AppContext,
  options: CreateIssueOptions,
): Promise<WriteOutcome<{ id: number; url: string; warnings: string[] }>> {
  const projectRef = typeof options.args.project === 'string' ? options.args.project.trim() : '';
  if (!projectRef) throw new RedmineError('INVALID_ARGUMENT', '缺少必填参数 project');
  const subject = typeof options.args.subject === 'string' ? options.args.subject.trim() : '';
  if (!subject) throw new RedmineError('INVALID_ARGUMENT', '缺少必填参数 subject（工单标题）');

  const projectId = await projectIdOf(ctx, projectRef);
  await assertProjectAllowed(ctx, projectId, projectRef);

  const { fields, warnings } = await normalizeIssueFields(ctx, options.args, 'create');
  fields.project_id = projectId;
  fields.subject = subject;

  if (options.dryRun) {
    return { kind: 'dry_run', payload: { issue: fields }, target: `project:${projectId}` };
  }

  const payload = await ctx.client.postJson<unknown>(issuesPath(), { issue: fields });
  const created = asRecord(asRecord(payload)?.issue);
  const id = created ? asNumber(created.id) : undefined;
  if (id === undefined) {
    throw new RedmineError('UPSTREAM_ERROR', '创建成功但响应里没有工单 id');
  }
  await markIssuesStale(ctx, [id], 'local_write');
  return {
    kind: 'applied',
    value: { id, url: `${ctx.config.redmine.baseUrl}/issues/${id}`, warnings },
  };
}

export interface UpdateIssueOptions {
  id: number;
  args: Record<string, unknown>;
  dryRun?: boolean;
  verify?: boolean;
}

export async function updateIssue(
  ctx: AppContext,
  options: UpdateIssueOptions,
): Promise<WriteOutcome<{ id: number; changed: string[]; url: string; issue?: IssueSummary }>> {
  const { fields, warnings } = await normalizeIssueFields(ctx, options.args, 'update');
  if (Object.keys(fields).length === 0) {
    throw new RedmineError('INVALID_ARGUMENT', '没有任何可更新字段', {
      hint: '传 subject/description/status/assigned_to/notes 等；清空字段用 nil_fields',
    });
  }

  const current = await getIssue(ctx, options.id, {});
  await assertProjectAllowed(ctx, current.project.id, current.project.name);

  if (options.dryRun) {
    return { kind: 'dry_run', payload: { issue: fields }, target: `issue:${options.id}` };
  }

  await ctx.client.putJson<unknown>(issuePath(options.id), { issue: fields });
  await markIssuesStale(ctx, [options.id], 'local_write');
  const result: { id: number; changed: string[]; url: string; issue?: IssueSummary } = {
    id: options.id,
    changed: Object.keys(fields),
    url: `${ctx.config.redmine.baseUrl}/issues/${options.id}`,
  };
  if (warnings.length > 0) result.changed = result.changed.concat([]);
  if (options.verify) {
    const fresh = await getIssue(ctx, options.id, {});
    result.issue = fresh;
  }
  return { kind: 'applied', value: result };
}

export async function addIssueNote(
  ctx: AppContext,
  options: { id: number; notes: string; privateNotes?: boolean; verify?: boolean },
): Promise<{ journalId?: number; url: string }> {
  const current = await getIssue(ctx, options.id, {});
  await assertProjectAllowed(ctx, current.project.id, current.project.name);

  await ctx.client.putJson<unknown>(issuePath(options.id), {
    issue: {
      notes: options.notes,
      ...(options.privateNotes !== undefined ? { private_notes: options.privateNotes } : {}),
    },
  });

  await markIssuesStale(ctx, [options.id], 'local_write');
  const result: { journalId?: number; url: string } = {
    url: `${ctx.config.redmine.baseUrl}/issues/${options.id}`,
  };
  if (options.verify) {
    const fresh = await getIssue(ctx, options.id, { include: ['journals'], journalLimit: 1 });
    const latest = fresh.journals?.[0];
    if (latest) result.journalId = latest.id;
  }
  return result;
}

export async function createIssueRelation(
  ctx: AppContext,
  options: { id: number; issueToId: number; relationType: string; delay?: number },
): Promise<{ relationId: number }> {
  if (options.id === options.issueToId) {
    throw new RedmineError('INVALID_ARGUMENT', '不能把工单关联到自己');
  }
  const payload = await ctx.client.postJson<unknown>(issueRelationsPath(options.id), {
    relation: {
      issue_to_id: options.issueToId,
      relation_type: options.relationType,
      ...(options.delay !== undefined ? { delay: options.delay } : {}),
    },
  });
  const relationId = asNumber(asRecord(asRecord(payload)?.relation)?.id);
  if (relationId === undefined) throw new RedmineError('UPSTREAM_ERROR', '创建关联成功但响应里没有关系 id');
  await markIssuesStale(ctx, [options.id, options.issueToId], 'local_write');
  return { relationId };
}

export async function deleteIssueRelation(
  ctx: AppContext,
  options: { relationId: number; confirmToken?: string },
): Promise<WriteOutcome<{ relationId: number }>> {
  const preview = `将删除工单关联 #${options.relationId}（不可恢复）`;
  const confirmation = gateConfirm(
    ctx,
    'delete',
    'redmine_delete_issue_relation',
    `relation:${options.relationId}`,
    { relation_id: options.relationId },
    options.confirmToken,
    preview,
  );
  if (confirmation) return { kind: 'confirmation', confirmation };

  await ctx.client.deleteJson<unknown>(relationPath(options.relationId));
  return { kind: 'applied', value: { relationId: options.relationId } };
}

export interface WatcherOutcome {
  added: number[];
  removed: number[];
  errors: Array<{ user_id: number; message: string }>;
}

export async function setIssueWatchers(
  ctx: AppContext,
  options: { id: number; add?: number[]; remove?: number[]; addMe?: boolean },
): Promise<WatcherOutcome> {
  const add = [...(options.add ?? [])];
  if (options.addMe) add.push(await currentUserId(ctx));
  const remove = options.remove ?? [];

  const outcome: WatcherOutcome = { added: [], removed: [], errors: [] };

  if (add.length > 0) {
    try {
      await ctx.client.postJson<unknown>(issueWatchersPath(options.id), { watcher: { user_ids: add } });
      outcome.added = add;
    } catch (error) {
      for (const userId of add) {
        outcome.errors.push({ user_id: userId, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  for (const userId of remove) {
    try {
      await ctx.client.deleteJson<unknown>(issueWatcherPath(options.id, userId));
      outcome.removed.push(userId);
    } catch (error) {
      outcome.errors.push({ user_id: userId, message: error instanceof Error ? error.message : String(error) });
    }
  }

  await markIssuesStale(ctx, [options.id], 'local_write');
  return outcome;
}

export interface BulkUpdateOptions {
  ids: number[];
  args: Record<string, unknown>;
  notes?: string;
  concurrency?: number;
  stopOnError?: boolean;
  dryRun?: boolean;
  confirmToken?: string;
}

export interface BulkUpdateResult {
  updated: number[];
  failed: Array<{ id: number; code: string; message: string }>;
  requests: number;
  duration_ms: number;
}

export async function bulkUpdateIssues(
  ctx: AppContext,
  options: BulkUpdateOptions,
): Promise<WriteOutcome<BulkUpdateResult>> {
  const ids = [...new Set(options.ids)];
  if (ids.length === 0) throw new RedmineError('INVALID_ARGUMENT', 'ids 不能为空');
  if (ids.length > 50) {
    throw new RedmineError('INVALID_ARGUMENT', `批量更新上限 50 条，收到 ${ids.length}`, {
      hint: '拆成多次调用；Redmine 的批量接口是 HTML 表单，无法直接复用',
    });
  }

  const { fields } = await normalizeIssueFields(ctx, options.args, 'update');
  if (Object.keys(fields).length === 0 && !options.notes) {
    throw new RedmineError('INVALID_ARGUMENT', 'changes 与 notes 至少提供一个');
  }

  const preview = `将更新 ${ids.length} 个工单：${ids.join(', ')}\n字段：${Object.keys(fields).join(', ') || '(无)'}${options.notes ? '\n并追加同一条评论' : ''}`;
  const confirmation = gateConfirm(
    ctx,
    'bulk',
    'redmine_bulk_update_issues',
    `issues:${ids.join(',')}`,
    { ids, fields, notes: options.notes ?? '' },
    options.confirmToken,
    preview,
  );
  if (confirmation) return { kind: 'confirmation', confirmation };

  if (options.dryRun) {
    return {
      kind: 'dry_run',
      payload: { ids, issue: fields, ...(options.notes ? { notes: options.notes } : {}) },
      target: `issues:${ids.join(',')}`,
    };
  }

  const startedAt = Date.now();
  const concurrency = Math.min(8, Math.max(1, options.concurrency ?? ctx.config.redmine.concurrency));
  const results = await mapLimit(ids, concurrency, async (id) => {
    try {
      await ctx.client.putJson<unknown>(issuePath(id), {
        issue: {
          ...fields,
          ...(options.notes ? { notes: options.notes } : {}),
        },
      });
      return { id, ok: true as const };
    } catch (error) {
      if (options.stopOnError) throw error;
      const code = error instanceof RedmineError ? error.code : 'UPSTREAM_ERROR';
      return { id, ok: false as const, code, message: error instanceof Error ? error.message : String(error) };
    }
  });

  const updated = results.flatMap((item) => (item.ok ? [item.id] : []));
  await markIssuesStale(ctx, updated, 'local_write');
  const failed = results.flatMap((item) => (item.ok ? [] : [{ id: item.id, code: item.code, message: item.message }]));

  return {
    kind: 'applied',
    value: { updated, failed, requests: ids.length, duration_ms: Date.now() - startedAt },
  };
}

export async function deleteIssue(
  ctx: AppContext,
  options: { id: number; confirmToken?: string; backup?: boolean },
): Promise<WriteOutcome<{ id: number; backed_up?: IssueSummary }>> {
  const preview = `将删除工单 #${options.id}（不可恢复；当前角色可能没有删除权限）`;
  const confirmation = gateConfirm(
    ctx,
    'delete',
    'redmine_delete_issue',
    `issue:${options.id}`,
    { id: options.id },
    options.confirmToken,
    preview,
  );
  if (confirmation) return { kind: 'confirmation', confirmation };

  let backedUp: IssueSummary | undefined;
  if (options.backup !== false) {
    try {
      backedUp = await getIssue(ctx, options.id, {});
    } catch {
      backedUp = undefined;
    }
  }

  await ctx.client.deleteJson<unknown>(issuePath(options.id));
  await forgetIssues(ctx, [options.id]);
  return {
    kind: 'applied',
    value: { id: options.id, ...(backedUp ? { backed_up: backedUp } : {}) },
  };
}
