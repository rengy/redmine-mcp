import type { AppContext } from '../app.js';
import { type CacheDatabase, loadSqlite, openCacheDatabase } from '../cache/db.js';
import { CacheStore, type TimelineRow } from '../cache/store.js';
import { buildStatusChanges, deriveTimeline, resolveAliasSets, type StatusAliasSets } from '../cache/timeline.js';
import type { MemberRole } from '../config/schema.js';
import type {
  IssueDetail,
  IssueStatusRef,
  IssueSummary,
  IssueTimelineView,
  Journal,
  TimelineActor,
} from '../contracts/types.js';
import { mapLimit } from '../infra/async.js';
import { addDays, todayInZone } from '../infra/time.js';
import { asArray, asNumber, asRecord } from '../redmine/dto.js';
import { issuesPath } from '../redmine/paths.js';
import { fetchIssueDetail, getIssue } from './issue-service.js';
import { metadataLoaders } from './meta-service.js';

/**
 * 缓存编排层：把"什么时候读缓存、什么时候写、什么时候同步"集中在这里。
 * 设计见 docs/cache-design.md。
 */

export interface CacheRuntime {
  store: CacheStore;
  database: CacheDatabase;
  alias: StatusAliasSets;
  statusNames: Map<number, string>;
  baseUrl: string;
}

const runtimes = new Map<string, Promise<CacheRuntime | undefined>>();

function runtimeKey(ctx: AppContext): string {
  return `${ctx.config.redmine.baseUrl}|${ctx.config.cache.path}`;
}

/** 取（或初始化）缓存运行时；不可用时返回 undefined 并记录一次 warning */
export async function getCacheRuntime(ctx: AppContext): Promise<CacheRuntime | undefined> {
  const config = ctx.config.cache;
  if (!config.enabled || config.driver === 'off') return undefined;

  const key = runtimeKey(ctx);
  const existing = runtimes.get(key);
  if (existing) return existing;

  const created = (async (): Promise<CacheRuntime | undefined> => {
    if (!(await loadSqlite())) {
      ctx.logger.warn('cache.unavailable', {
        message: '当前 Node 不支持 node:sqlite（Node 22 需 --experimental-sqlite），已降级为无缓存模式',
      });
      return undefined;
    }
    try {
      const database = await openCacheDatabase({
        dir: config.path,
        baseUrl: ctx.config.redmine.baseUrl,
      });
      if (database.rebuilt) {
        ctx.logger.warn('cache.rebuilt', { path: database.path });
      }
      const store = new CacheStore(database.db);
      // 元数据拉取失败不应让整个缓存不可用（用户缓存、同步水位仍可工作）
      let statuses: IssueStatusRef[] = [];
      try {
        statuses = (await metadataLoaders.allStatuses(ctx)) as IssueStatusRef[];
      } catch (error) {
        ctx.logger.warn('cache.statuses_failed', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
      const alias = resolveAliasSets(statuses, ctx.config.reports.statusAliases);
      const statusNames = new Map(statuses.map((status) => [status.id, status.name]));

      // 配置指纹变化 → 标记需要重算
      const aliasKey = `alias_hash:${ctx.config.redmine.baseUrl}`;
      const previous = store.getMeta(aliasKey);
      if (previous && previous !== alias.hash) {
        const marked = store.markTimelineStale(alias.hash);
        ctx.logger.info('cache.alias_changed', { marked, hash: alias.hash });
      }
      store.setMeta(aliasKey, alias.hash);

      const runtime: CacheRuntime = {
        store,
        database,
        alias,
        statusNames,
        baseUrl: ctx.config.redmine.baseUrl,
      };
      pruneRuntimeHandles(runtime);
      return runtime;
    } catch (error) {
      ctx.logger.warn('cache.open_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  })();

  runtimes.set(key, created);
  return created;
}

/** 保留最近 8 个运行时句柄，避免多 baseUrl 时累积 */
function pruneRuntimeHandles(current: CacheRuntime): void {
  if (runtimes.size <= 8) return;
  for (const [key, promise] of runtimes) {
    void promise.then((runtime) => {
      if (runtime && runtime !== current) {
        runtime.database.close();
        runtimes.delete(key);
      }
    });
  }
}

/** 测试/CLI 用：关闭所有缓存句柄 */
export async function closeAllCaches(): Promise<void> {
  for (const promise of runtimes.values()) {
    const runtime = await promise.catch(() => undefined);
    runtime?.database.close();
  }
  runtimes.clear();
}

// ------------------------------------------------------------ 写入

/**
 * 把一次详情拉取的结果写进缓存（含 journals → 状态变更 → 时间线）。
 * 失败只记 warning：缓存不能影响主流程。
 */
export async function rememberIssueDetail(ctx: AppContext, detail: IssueDetail): Promise<void> {
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) return;

  try {
    const now = new Date().toISOString();
    const journals: Journal[] = detail.journals ?? [];
    runtime.store.transaction(() => {
      runtime.store.upsertIssue({
        issue: detail,
        description: detail.description ?? null,
        detailFetchedAt: now,
        journalsFetchedAt: now,
        ...(detail.children ? { childrenFetchedAt: now } : {}),
        ...(detail.relations ? { relationsFetchedAt: now } : {}),
        ...(detail.attachments ? { attachmentsFetchedAt: now } : {}),
      });

      if (ctx.config.cache.storeJournals) {
        runtime.store.replaceJournals(detail.id, journals);
      }
      const changes = buildStatusChanges(detail.id, journals, runtime.alias, runtime.statusNames);
      runtime.store.replaceStatusChanges(detail.id, changes);
      runtime.store.updateTimeline(detail.id, deriveTimeline(changes), runtime.alias.hash, now);

      if (detail.children) runtime.store.replaceChildren(detail.id, detail.children);
      if (detail.relations) runtime.store.replaceRelations(detail.id, detail.relations);
      if (detail.attachments) runtime.store.replaceAttachments(detail.id, detail.attachments);
    });
  } catch (error) {
    ctx.logger.warn('cache.write_failed', {
      issue_id: detail.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 本地写操作后标脏：不猜结果，等下次读取时重新拉 */
export async function markIssuesStale(ctx: AppContext, ids: number[], reason = 'local_write'): Promise<void> {
  if (ids.length === 0) return;
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) return;
  try {
    runtime.store.markStale(ids, reason);
  } catch (error) {
    ctx.logger.warn('cache.mark_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 删除缓存行（本地删除工单后调用） */
export async function forgetIssues(ctx: AppContext, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) return;
  try {
    runtime.store.transaction(() => {
      for (const id of ids) runtime.store.deleteIssue(id);
    });
  } catch (error) {
    ctx.logger.warn('cache.delete_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

// ------------------------------------------------------------ 读取

function toActor(id: number | null, name: string | null): TimelineActor | undefined {
  if (id === null) return undefined;
  return { id, name: name ?? String(id) };
}

/** 把物化列转换成对外视图 */
export function toTimelineView(
  row: {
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
  },
  state: IssueTimelineView['state'],
  derivedAt?: string,
): IssueTimelineView {
  const pendingBy = toActor(row.first_pending_test_user_id, row.first_pending_test_user_name);
  const closedBy = toActor(row.first_closed_user_id, row.first_closed_user_name);
  const lastBy = toActor(row.last_status_change_user_id, row.last_status_change_user_name);

  return {
    first_pending_test: row.first_pending_test_at
      ? { at: row.first_pending_test_at, ...(pendingBy ? { by: pendingBy } : {}) }
      : null,
    first_closed:
      row.first_closed_at && row.first_closed_status_id !== null
        ? {
            at: row.first_closed_at,
            status: { id: row.first_closed_status_id, name: row.first_closed_status_name ?? '' },
            ...(closedBy ? { by: closedBy } : {}),
          }
        : null,
    last_status_change: row.last_status_change_at
      ? { at: row.last_status_change_at, ...(lastBy ? { by: lastBy } : {}) }
      : null,
    status_change_count: row.status_change_count,
    state,
    ...(derivedAt ? { derived_at: derivedAt } : {}),
    source: 'cache',
  };
}

export interface AttachTimelineOptions {
  /** 列表里最多补多少条未缓存的工单（0 = 不补） */
  autoFillLimit?: number;
  concurrency?: number;
}

/**
 * 给一批工单附加时间线。
 *
 * - 已缓存 → 直接用
 * - 未缓存且允许 autoFill → 限量补拉（避免列表接口被拖慢）
 */
export async function attachTimelines(
  ctx: AppContext,
  issues: IssueSummary[],
  options: AttachTimelineOptions = {},
): Promise<void> {
  if (issues.length === 0) return;
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) return;

  const ids = issues.map((issue) => issue.id);
  let rows: TimelineRow[];

  try {
    rows = runtime.store.getTimelines(ids);
  } catch (error) {
    ctx.logger.warn('cache.read_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  const known = new Map(rows.map((row) => [row.id, row]));
  const missing = issues.filter((issue) => {
    const row = known.get(issue.id);
    return !row || row.journals_fetched_at === null;
  });

  const limit = options.autoFillLimit ?? ctx.config.cache.autoFillLimit;
  if (limit > 0 && missing.length > 0) {
    const targets = missing.slice(0, limit).map((issue) => issue.id);
    const concurrency = Math.min(8, Math.max(1, options.concurrency ?? ctx.config.redmine.concurrency));
    await mapLimit(targets, concurrency, async (id) => {
      try {
        await getIssue(ctx, id, { include: ['journals'], journalLimit: 1 });
      } catch {
        // 单条失败不影响整页
      }
      return id;
    });
    try {
      rows = runtime.store.getTimelines(ids);
    } catch {
      // 忽略
    }
    known.clear();
    for (const row of rows) known.set(row.id, row);
  }

  for (const issue of issues) {
    const row = known.get(issue.id);
    if (!row || row.journals_fetched_at === null) {
      issue.timeline = {
        first_pending_test: null,
        first_closed: null,
        last_status_change: null,
        status_change_count: 0,
        state: 'missing',
        source: 'cache',
      };
      continue;
    }
    issue.timeline = toTimelineView(row, row.stale === 1 ? 'stale' : 'ready', row.derived_at ?? undefined);
  }
}

// ------------------------------------------------------------ 同步

export interface SyncOptions {
  projects: string[];
  start?: string;
  end?: string;
  full?: boolean;
  maxIssues?: number;
  concurrency?: number;
}

export interface SyncResult {
  projects: string[];
  window: { start: string; end: string };
  fetched: number;
  changed: number;
  skipped: number;
  failed: number;
  truncated: boolean;
  warnings: string[];
  duration_ms: number;
}

function syncKey(project: string): string {
  return `issues:project:${project}`;
}

/** 增量同步：按 updated_on 水位拉列表，再对变化的工单拉详情并重算时间线 */
export async function syncIssues(ctx: AppContext, options: SyncOptions): Promise<SyncResult> {
  const runtime = await getCacheRuntime(ctx);
  if (!runtime) {
    throw new Error('缓存未启用或不可用（node:sqlite 不可用/配置关闭）');
  }

  const startedAt = Date.now();
  const config = ctx.config.cache;
  const end = options.end ?? todayInZone(ctx.config.timezone);
  const start = options.start ?? addDays(end, -(config.syncWindowDays - 1));
  const maxIssues = options.maxIssues ?? config.maxSyncIssuesPerRun;
  const concurrency = Math.min(8, Math.max(1, options.concurrency ?? config.syncConcurrency));

  const warnings: string[] = [];
  let fetched = 0;
  let changed = 0;
  let skippedTotal = 0;
  let failed = 0;
  let truncated = false;

  for (const project of options.projects) {
    const key = syncKey(project);
    const state = runtime.store.getSyncState(key);
    const watermark = options.full ? start : (state?.watermark ?? addDays(start, -config.coverageGuardDays));

    // 按 updated_on 倒序翻页：已缓存的行直接跳过，逐次调用会向后推进，
    // 保证「最近的数据」优先进入缓存（截断时也不会漏掉当前统计窗口）。
    const ids: number[] = [];
    const updatedOn = new Map<number, string>();
    const projectNames = new Map<number, string>();
    let offset = 0;
    let skipped = 0;
    let exhausted = false;

    while (ids.length < maxIssues) {
      const payload = await ctx.client.getJson<{ issues?: unknown[]; total_count?: number }>(issuesPath(), {
        project_id: project,
        status_id: '*',
        updated_on: `>=${watermark}`,
        sort: 'updated_on:desc',
        limit: 100,
        offset,
      });
      const page = asArray(payload.issues);
      if (page.length === 0) {
        exhausted = true;
        break;
      }

      const pageUpdated = new Map<number, string>();
      for (const item of page) {
        const record = asRecord(item);
        const id = record ? asNumber(record.id) : undefined;
        if (id === undefined) continue;
        pageUpdated.set(id, String(record?.updated_on ?? ''));
        const projectRecord = asRecord(record?.project);
        const projectId = projectRecord ? asNumber(projectRecord.id) : undefined;
        if (projectId !== undefined) {
          projectNames.set(projectId, String(projectRecord?.name ?? projectId));
        }
      }

      const staleIds = runtime.store.staleAgainst([...pageUpdated.keys()], pageUpdated);
      skipped += pageUpdated.size - staleIds.length;
      for (const id of staleIds) {
        if (ids.length >= maxIssues) break;
        ids.push(id);
        updatedOn.set(id, pageUpdated.get(id) ?? '');
      }

      offset += page.length;
      const total = asNumber(payload.total_count) ?? 0;
      if (page.length < 100 || offset >= total) {
        exhausted = true;
        break;
      }
    }

    // 记录本次覆盖到的项目（父项目的筛选会带出子项目）
    if (projectNames.size > 0) {
      runtime.store.rememberProjectScope(project, [...projectNames.keys()], projectNames);
    }
    fetched += ids.length;
    skippedTotal += skipped;
    const stale = ids;

    const details = await mapLimit(stale, concurrency, async (id) => {
      try {
        return await fetchIssueDetail(ctx, id, { include: ['journals'], journalLimit: 10_000 });
      } catch (error) {
        failed += 1;
        warnings.push(`#${id} 拉取失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    });

    for (const detail of details) {
      if (!detail) continue;
      await rememberIssueDetail(ctx, detail);
      changed += 1;
    }

    const maxUpdated = [...updatedOn.values()].sort().pop();
    if (!exhausted) truncated = true;
    const previousCoverage = state?.coverage_from ?? null;
    const nextCoverage = exhausted
      ? previousCoverage && previousCoverage < start
        ? previousCoverage
        : start
      : previousCoverage;
    runtime.store.setSyncState(key, {
      lastSyncAt: new Date().toISOString(),
      ...(maxUpdated ? { watermark: maxUpdated } : {}),
      ...(nextCoverage ? { coverageFrom: nextCoverage } : {}),
      lastResult: JSON.stringify({ fetched: ids.length, changed: stale.length, failed, exhausted }),
    });
  }

  if (truncated) {
    warnings.push(
      `候选工单超过单次上限 ${maxIssues}，本次只同步了一部分（已优先覆盖最近的工单），可再执行一次继续往前推进`,
    );
  }

  return {
    projects: options.projects,
    window: { start, end },
    fetched,
    changed,
    skipped: skippedTotal,
    failed,
    truncated,
    warnings,
    duration_ms: Date.now() - startedAt,
  };
}

// ------------------------------------------------------------ 状态与清理

export interface CacheStatus {
  enabled: boolean;
  available: boolean;
  path?: string;
  size_bytes?: number;
  schema_version?: number;
  alias_hash?: string;
  issues?: number;
  journals?: number;
  status_changes?: number;
  max_updated_on?: string | null;
  last_sync_at?: string | null;
  coverage: Array<{
    project: string;
    watermark: string | null;
    coverage_from: string | null;
    last_sync_at: string | null;
  }>;
  warnings: string[];
}

export async function cacheStatus(ctx: AppContext): Promise<CacheStatus> {
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) {
    return {
      enabled: ctx.config.cache.enabled,
      available: false,
      coverage: [],
      warnings: ['缓存未启用或当前 Node 不支持 node:sqlite'],
    };
  }
  const stats = runtime.store.stats();
  const coverage = ctx.config.reports.projects.map((project) => {
    const state = runtime.store.getSyncState(syncKey(project.id));
    return {
      project: project.id,
      watermark: state?.watermark ?? null,
      coverage_from: state?.coverage_from ?? null,
      last_sync_at: state?.last_sync_at ?? null,
    };
  });
  return {
    enabled: true,
    available: true,
    path: runtime.database.path,
    size_bytes: (await import('../cache/db.js')).databaseSizeBytes(runtime.database.path),
    schema_version: (await import('../cache/db.js')).SUPPORTED_SCHEMA_VERSION,
    alias_hash: runtime.alias.hash,
    issues: stats.issues,
    journals: stats.journals,
    status_changes: stats.statusChanges,
    max_updated_on: stats.maxUpdatedOn,
    last_sync_at: stats.lastSyncAt,
    coverage,
    warnings:
      runtime.alias.closed.size === 0
        ? ['未匹配到任何「关闭」状态，时间线将全部为空，请检查 reports.statusAliases.closed']
        : [],
  };
}

export interface PruneResult {
  deleted: number;
  size_before: number;
  size_after: number;
  days: number;
}

export async function pruneCache(ctx: AppContext, days?: number): Promise<PruneResult> {
  const runtime = await getCacheRuntime(ctx);
  if (!runtime) throw new Error('缓存未启用或不可用');
  const keepDays = days ?? ctx.config.cache.pruneAfterDays;
  const cutoff = new Date(Date.now() - keepDays * 86_400_000).toISOString();
  const db = await import('../cache/db.js');
  const before = db.databaseSizeBytes(runtime.database.path);
  let deleted = 0;
  runtime.store.transaction(() => {
    deleted = runtime.store.pruneClosedBefore(cutoff);
  });
  runtime.store.vacuum();
  return { deleted, size_before: before, size_after: db.databaseSizeBytes(runtime.database.path), days: keepDays };
}

/**
 * 报告前的覆盖检查：若 start-coverageGuardDays 之前的窗口没同步过，按需补一次增量同步。
 * 缓存不可用或关闭自动同步时返回 synced:false + 原因，由调用方决定是否降级为直连。
 */
export async function ensureCoverage(
  ctx: AppContext,
  projects: string[],
  startDate: string,
): Promise<{ synced: boolean; warning?: string; syncedProjects?: string[] }> {
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (!runtime) return { synced: false, warning: '缓存未启用或不可用' };

  const need = addDays(startDate, -ctx.config.cache.coverageGuardDays);
  const missing = projects.filter((project) => {
    const state = runtime.store.getSyncState(syncKey(project));
    return !state?.coverage_from || state.coverage_from > need;
  });
  if (missing.length === 0) return { synced: true };

  if (!ctx.config.cache.autoSyncBeforeReport) {
    return { synced: false, warning: `缓存覆盖不足（缺 ${missing.join(', ')}），且未开启自动同步` };
  }

  const result = await syncIssues(ctx, { projects: missing, start: need });
  return {
    synced: true,
    syncedProjects: missing,
    ...(result.truncated ? { warning: '同步达到单次上限，统计可能不完整' } : {}),
  };
}

/**
 * 解析一个项目在 Redmine 里的完整范围（自身 + 所有子项目）。
 *
 * 优先用同步时记录的范围；没有记录时按项目列表的 parent 关系展开，并把结果写回缓存。
 * 因为父项目筛选会带出子项目，统计必须按同一范围进行，否则会漏掉子项目的工单。
 */
export async function resolveProjectScope(ctx: AppContext, runtime: CacheRuntime, rootId: number): Promise<number[]> {
  const recorded = runtime.store.projectScope(String(rootId));
  if (recorded.length > 0) return recorded;

  const parentOf = new Map<number, number | null>();
  const names = new Map<number, string>();
  let offset = 0;
  for (let page = 0; page < 50; page += 1) {
    const payload = await ctx.client.getJson<{ projects?: unknown[]; total_count?: number }>('/projects.json', {
      limit: 100,
      offset,
    });
    const rows = asArray(payload.projects);
    if (rows.length === 0) break;
    for (const item of rows) {
      const record = asRecord(item);
      const id = record ? asNumber(record.id) : undefined;
      if (id === undefined) continue;
      const parent = record ? asRecord(record.parent) : undefined;
      parentOf.set(id, parent ? (asNumber(parent.id) ?? null) : null);
      names.set(id, String(record?.name ?? id));
    }
    offset += rows.length;
    if (offset >= (asNumber(payload.total_count) ?? 0)) break;
  }

  const scope = [rootId];
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift() as number;
    for (const [id, parent] of parentOf) {
      if (parent === current && !scope.includes(id)) {
        scope.push(id);
        queue.push(id);
      }
    }
  }

  if (scope.length > 1) runtime.store.rememberProjectScope(String(rootId), scope, names);
  return scope;
}

// ------------------------------------------------------------ 用户与岗位类别

export interface UserProfile {
  id: number;
  login?: string;
  name: string;
  /** 自定义字段名 → 值（空值也会出现，值为空串） */
  fields: Record<string, string>;
}

const USER_TTL_MS = 24 * 3600_000;

function parseUserPayload(
  payload: string,
): { login?: string; name: string; fields: Record<string, string> } | undefined {
  try {
    const parsed = JSON.parse(payload) as {
      login?: string;
      firstname?: string;
      lastname?: string;
      display_name?: string;
      custom_fields?: Array<{ name: string; value: string | string[] | null }>;
    };
    const fields: Record<string, string> = {};
    for (const field of parsed.custom_fields ?? []) {
      const value = Array.isArray(field.value) ? field.value.join(',') : (field.value ?? '');
      fields[field.name] = value;
    }
    // Redmine 的 /users/:id.json 不返回 display_name，需要自己拼「姓名」
    const composed = `${parsed.lastname ?? ''}${parsed.firstname ?? ''}`.trim();
    const name = parsed.display_name?.trim() || composed || parsed.login || '';
    return { ...(parsed.login ? { login: parsed.login } : {}), name, fields };
  } catch {
    return undefined;
  }
}

/** 批量取用户信息：先查缓存，缺失或过期的按需补拉（并发 4） */
export async function loadUsers(ctx: AppContext, ids: number[]): Promise<Map<number, UserProfile>> {
  const result = new Map<number, UserProfile>();
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id)))];
  if (unique.length === 0) return result;

  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  const now = Date.now();
  const missing: number[] = [];

  if (runtime) {
    for (const row of runtime.store.getUsers(unique)) {
      const age = now - Date.parse(row.synced_at);
      const parsed = parseUserPayload(row.payload);
      if (!parsed) {
        missing.push(row.id);
        continue;
      }
      if (age > USER_TTL_MS) missing.push(row.id);
      result.set(row.id, {
        id: row.id,
        name: parsed.name || (row.name ?? String(row.id)),
        ...(parsed.login ? { login: parsed.login } : {}),
        fields: parsed.fields,
      });
    }
    for (const id of unique) if (!result.has(id)) missing.push(id);
  } else {
    missing.push(...unique);
  }

  if (missing.length > 0) {
    const fresh = await mapLimit([...new Set(missing)], 4, async (id) => {
      try {
        const payload = await ctx.client.getJson<{ user?: unknown }>(`/users/${id}.json`);
        const user = asRecord(payload?.user);
        return { id, user };
      } catch {
        return { id, user: undefined };
      }
    });
    for (const item of fresh) {
      if (!item.user) continue;
      const parsed = parseUserPayload(JSON.stringify(item.user));
      if (!parsed) continue;
      result.set(item.id, {
        id: item.id,
        name: parsed.name || String(item.id),
        ...(parsed.login ? { login: parsed.login } : {}),
        fields: parsed.fields,
      });
      runtime?.store.putUser(item.id, parsed.name || null, item.user);
    }
  }

  return result;
}

function readCachedOptions(
  runtime: CacheRuntime,
  field: string,
): { values: string[]; source: string; at: string } | undefined {
  const raw = runtime.store.getMeta(`user_field_options:${field}`);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as { values: string[]; source: string; at: string };
  } catch {
    return undefined;
  }
}

/**
 * 自定义字段「可选值」的双来源：
 * 1. 管理员可读 `/custom_fields.json` → 权威 possible_values
 * 2. 非管理员降级为「已缓存用户里实际出现的值」→ source='observed'
 */
export async function userFieldOptions(
  ctx: AppContext,
  field: string,
): Promise<{
  field: string;
  values: string[];
  source: 'api' | 'observed' | 'unknown';
  cached_at?: string;
  note?: string;
}> {
  const runtime = await getCacheRuntime(ctx).catch(() => undefined);
  if (runtime) {
    const cached = readCachedOptions(runtime, field);
    if (cached && Date.now() - Date.parse(cached.at) < USER_TTL_MS) {
      return {
        field,
        values: cached.values,
        source: cached.source === 'api' ? 'api' : 'observed',
        cached_at: cached.at,
        ...(cached.source === 'api' ? {} : { note: '非权威列表：来自已缓存用户的实际取值' }),
      };
    }
  }

  // 先试管理员接口
  try {
    const payload = await ctx.client.getJson<{ custom_fields?: unknown[] }>('/custom_fields.json');
    const match = asArray(payload.custom_fields)
      .map((item) => asRecord(item))
      .find((item) => item && item.name === field);
    if (match) {
      const values = asArray(match.possible_values)
        .map((item) => (asRecord(item) ? String(asRecord(item)?.value ?? '') : String(item)))
        .filter(Boolean);
      const at = new Date().toISOString();
      runtime?.store.setMeta(`user_field_options:${field}`, JSON.stringify({ values, source: 'api', at }));
      return { field, values, source: 'api', cached_at: at };
    }
  } catch (error) {
    ctx.logger.debug('cache.field_options_api_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }

  // 降级：从已缓存用户汇总
  const observed = new Set<string>();
  if (runtime) {
    for (const payload of runtime.store.allUserPayloads()) {
      const parsed = parseUserPayload(payload);
      const value = parsed?.fields[field];
      if (value?.trim()) observed.add(value);
    }
  }
  const values = [...observed].sort();
  const at = new Date().toISOString();
  runtime?.store.setMeta(`user_field_options:${field}`, JSON.stringify({ values, source: 'observed', at }));
  return {
    field,
    values,
    source: values.length > 0 ? 'observed' : 'unknown',
    cached_at: at,
    ...(values.length > 0
      ? { note: '非权威列表：来自已缓存用户的实际取值，管理员可获取完整选项' }
      : { note: '尚无已缓存用户，请先用 redmine_sync_cache 或 redmine_get_user 采集' }),
  };
}

/** 按岗位类别解析成员角色（配置里未命中的值返回 undefined，代表该人不计入研发/测试维度） */
export async function resolveRolesFromUserField(ctx: AppContext, userIds: number[]): Promise<Map<number, MemberRole>> {
  const config = ctx.config.reports.roleFromUserField;
  const users = await loadUsers(ctx, userIds);
  const roles = new Map<number, MemberRole>();
  for (const [id, profile] of users) {
    const raw = profile.fields[config.field]?.trim();
    if (!raw) continue;
    const mapped = config.map[raw];
    if (mapped) roles.set(id, mapped);
  }
  return roles;
}
