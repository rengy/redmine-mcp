import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppContext } from '../app.js';
import type { MemberRole } from '../config/schema.js';
import type {
  CompletionAnalysis,
  CompletionBucket,
  CompletionMemberBucket,
  CompletionPeriod,
  IssueStatusRef,
  ReportRoleSource,
} from '../contracts/types.js';
import { mapLimit } from '../infra/async.js';
import { addDays, startOfDayMs, todayInZone } from '../infra/time.js';
import { asArray, asNumber, asRecord } from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import { issuesPath } from '../redmine/paths.js';
import { ensureCoverage, getCacheRuntime, resolveProjectScope, resolveRolesFromUserField } from './cache-service.js';
import { getIssue } from './issue-service.js';
import { metadataLoaders } from './meta-service.js';
import { fetchAllPages } from './pagination.js';
import { getProject } from './project-service.js';

export interface AnalyzeProjectInput {
  id: string;
  name?: string;
  abbr?: string;
}

export interface AnalyzeMemberInput {
  user_id: number;
  name?: string;
  role: MemberRole;
}

export interface AnalyzeOptions {
  start?: string;
  end?: string;
  projects?: AnalyzeProjectInput[];
  members?: AnalyzeMemberInput[];
  statusAliases?: { pending_test?: string[]; completed?: string[]; closed?: string[] };
  concurrency?: number;
  maxIssues?: number;
  includePrevPeriod?: boolean;
}

interface Transition {
  at: string;
  userId?: number;
}

function dateDiffDays(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function mondayOf(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) return date;
  const weekday = new Date(ms).getUTCDay(); // 0=周日
  const offset = weekday === 0 ? 6 : weekday - 1;
  return addDays(date, -offset);
}

function resolvePeriod(timezone: string, start?: string, end?: string): CompletionPeriod {
  const today = todayInZone(timezone);
  const resolvedEnd = end ?? today;
  const resolvedStart = start ?? mondayOf(resolvedEnd);
  if (dateDiffDays(resolvedStart, resolvedEnd) < 0) {
    throw new RedmineError('INVALID_ARGUMENT', `统计周期不合法：start=${resolvedStart} 晚于 end=${resolvedEnd}`);
  }
  return {
    start: resolvedStart,
    end: resolvedEnd,
    label: resolvedStart === resolvedEnd ? resolvedStart : `${resolvedStart} ~ ${resolvedEnd}`,
    days: dateDiffDays(resolvedStart, resolvedEnd) + 1,
  };
}

/** 某天是周几：0=周日 … 6=周六 */
function weekdayOf(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms).getUTCDay() : 0;
}

function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}

function lastDayOfMonth(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return addDays(next, -1);
}

/**
 * 上一统计周期的推导规则（优先级从高到低）：
 * 1. 整周：start 是周一，且 end 是同周周日或今天（周末之前）→ 上周一 ~ 上周日
 * 2. 整月 / 月初至今：start 是 1 号，且 end 是当月最后一天或今天 → 上月 1 号 ~ 上月最后一天
 * 3. 其它：按等长向前推
 *
 * 规则会写进 `rule`，便于报告里解释「对比的是哪一段」。
 */
export function resolvePreviousPeriod(
  period: CompletionPeriod,
  timezone: string,
  today = todayInZone(timezone),
): CompletionPeriod {
  const start = period.start;
  const end = period.end;
  const days = dateDiffDays(start, end) + 1;

  const isMonday = weekdayOf(start) === 1;
  const weekEnd = addDays(start, 6);
  const weekLike = isMonday && (end === weekEnd || (end === today && end <= weekEnd));

  if (weekLike) {
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(start, -1);
    return {
      start: prevStart,
      end: prevEnd,
      label: `${prevStart} ~ ${prevEnd}`,
      days: 7,
      rule: 'week',
    };
  }

  const isFirstDay = dayOfMonth(start) === 1;
  const monthEnd = lastDayOfMonth(start);
  const monthLike = isFirstDay && (end === monthEnd || (end === today && end <= monthEnd));

  if (monthLike) {
    const prevStart = `${addDays(`${start.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
    const prevEnd = lastDayOfMonth(prevStart);
    return {
      start: prevStart,
      end: prevEnd,
      label: `${prevStart} ~ ${prevEnd}`,
      days: dateDiffDays(prevStart, prevEnd) + 1,
      rule: 'month',
    };
  }

  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));
  return {
    start: prevStart,
    end: prevEnd,
    label: prevStart === prevEnd ? prevStart : `${prevStart} ~ ${prevEnd}`,
    days,
    rule: 'equal',
  };
}

/** 用状态名解析出 id 集合；找不到时给出提示而不是静默空集 */
function statusIdsByName(statuses: IssueStatusRef[], names: string[]): Set<number> {
  const wanted = new Set(names.map((name) => name.trim()).filter(Boolean));
  const ids = new Set<number>();
  for (const status of statuses) {
    if (wanted.has(status.name)) ids.add(status.id);
  }
  return ids;
}

function withinPeriod(at: string, period: CompletionPeriod): boolean {
  const date = at.slice(0, 10);
  return date >= period.start && date <= period.end;
}

/**
 * 从本地缓存聚合（首次关闭口径）。
 *
 * 缓存不可用、或关闭集为空、或本次没有覆盖时返回 undefined，调用方降级为直连计算。
 */
async function analysisFromCache(
  ctx: AppContext,
  options: AnalyzeOptions,
  period: CompletionPeriod,
  prevPeriod: CompletionPeriod,
  includePrev: boolean,
): Promise<CompletionAnalysis | undefined> {
  const runtime = await getCacheRuntime(ctx);
  if (!runtime || runtime.alias.closed.size === 0) return undefined;

  const projectInputs = (options.projects ?? ctx.config.reports.projects).map((item) => ({
    id: String(item.id),
    ...(item.name ? { name: item.name } : {}),
    ...(item.abbr ? { abbr: item.abbr } : {}),
  }));
  if (projectInputs.length === 0) return undefined;

  const coverage = await ensureCoverage(
    ctx,
    projectInputs.map((item) => item.id),
    prevPeriod.start,
  );

  // 项目 identifier → 数字 id（缓存里存的是数字）
  const resolved: Array<{ key: string; name: string; numericId?: number }> = [];
  for (const item of projectInputs) {
    let numericId = /^\d+$/.test(item.id) ? Number(item.id) : undefined;
    if (numericId === undefined) {
      try {
        const project = await getProject(ctx, { project: item.id });
        numericId = project?.id;
      } catch {
        numericId = undefined;
      }
    }
    resolved.push({ key: String(numericId ?? item.id), name: item.name ?? item.abbr ?? item.id, numericId });
  }
  // 父项目的筛选会带出子项目，统计要把它们一起算上
  const scopeIds: string[] = [];
  for (const item of resolved) {
    if (item.numericId === undefined) continue;
    const recorded = runtime.store.projectScope(item.key);
    const scope = recorded.length > 0 ? recorded : await resolveProjectScope(ctx, runtime, item.numericId);
    for (const id of scope) scopeIds.push(String(id));
  }
  const numericIds = [...new Set(scopeIds)];
  if (numericIds.length === 0) return undefined;

  const startMs = startOfDayMs(period.start, ctx.config.timezone);
  const endMs = startOfDayMs(addDays(period.end, 1), ctx.config.timezone) - 1;
  const prevStartMs = startOfDayMs(prevPeriod.start, ctx.config.timezone);
  const prevEndMs = startOfDayMs(addDays(prevPeriod.end, 1), ctx.config.timezone) - 1;
  if (![startMs, endMs, prevStartMs, prevEndMs].every((value) => Number.isFinite(value))) return undefined;

  const current = runtime.store.selectClosed(numericIds, isoUtc(startMs), isoUtc(endMs));
  const previous = includePrev ? runtime.store.selectClosed(numericIds, isoUtc(prevStartMs), isoUtc(prevEndMs)) : [];

  const warnings: string[] = [];
  if (coverage.warning) warnings.push(coverage.warning);
  if (coverage.syncedProjects && coverage.syncedProjects.length > 0) {
    warnings.push(`已自动同步缓存：${coverage.syncedProjects.join(', ')}`);
  }

  const memberRole = new Map<number, MemberRole>();
  const memberName = new Map<number, string>();
  const configuredMembers = options.members ?? ctx.config.reports.members;
  for (const member of configuredMembers) {
    memberRole.set(member.user_id, member.role);
    if (member.name) memberName.set(member.user_id, member.name);
  }

  // 没配成员表时用「岗位类别」这类用户字段解析角色；都拿不到则退回按动作归属
  let roleSource: ReportRoleSource = configuredMembers.length > 0 ? 'members' : 'by_action';
  if (configuredMembers.length === 0) {
    const actorIds = new Set<number>();
    for (const row of [...current, ...previous]) {
      if (row.first_pending_test_user_id !== null) actorIds.add(row.first_pending_test_user_id);
      if (row.first_closed_user_id !== null) actorIds.add(row.first_closed_user_id);
    }
    if (actorIds.size > 0) {
      const resolvedRoles = await resolveRolesFromUserField(ctx, [...actorIds]);
      if (resolvedRoles.size > 0) {
        roleSource = 'user_field';
        for (const [userId, role] of resolvedRoles) memberRole.set(userId, role);
      }
    }
  }

  const projectIds = resolved.flatMap((item) => (item.numericId !== undefined ? [String(item.numericId)] : []));
  const totals = aggregate(current, projectIds, memberRole);
  const prevTotals = includePrev ? aggregate(previous, projectIds, memberRole) : undefined;

  const toBuckets = (
    map: Map<string, { name: string; count: number }>,
    prevMap?: Map<string, number>,
  ): CompletionBucket[] =>
    [...map.entries()]
      .map(([key, value]) => ({
        key,
        name: value.name,
        completed: value.count,
        delta_pct: deltaOf(value.count, prevMap?.get(key) ?? 0),
      }))
      .sort((a, b) => b.completed - a.completed);

  // 主项目的名称在配置里（如 demo → 示例产品），子项目名称来自工单行
  const projectNameById = new Map(
    resolved.filter((item) => item.numericId !== undefined).map((item) => [String(item.numericId), item.name]),
  );
  const projectPrev = prevTotals?.byProject ?? new Map<string, number>();
  const trackerPrev = prevTotals?.byTracker ?? new Map<string, number>();
  const priorityPrev = prevTotals?.byPriority ?? new Map<string, number>();

  return {
    period,
    totals: {
      completed: current.length,
      issues_scanned: current.length,
      projects: numericIds.length,
      members: memberRole.size,
    },
    by_project: [...totals.byProjectBuckets.entries()]
      .map(([key, value]) => ({
        key,
        name: projectNameById.get(key) ?? value.name,
        completed: value.count,
        delta_pct: deltaOf(value.count, projectPrev.get(key) ?? 0),
      }))
      .filter((bucket) => bucket.completed > 0)
      .sort((a, b) => b.completed - a.completed),
    by_developer: [...totals.byDeveloper.entries()]
      .map(([userId, value]) => ({
        user_id: userId,
        name: memberName.get(userId) ?? value.name,
        role: memberRole.get(userId) ?? '研发',
        completed: value.count,
        with_test: 0,
      }))
      .sort((a, b) => b.completed - a.completed),
    by_tester: [...totals.byTester.entries()]
      .map(([userId, value]) => ({
        user_id: userId,
        name: memberName.get(userId) ?? value.name,
        role: memberRole.get(userId) ?? '测试',
        completed: value.count,
        with_test: 0,
      }))
      .sort((a, b) => b.completed - a.completed),
    by_tracker: toBuckets(totals.byTrackerBuckets, trackerPrev),
    by_priority: toBuckets(totals.byPriorityBuckets, priorityPrev),
    prev_period: includePrev ? { period: prevPeriod, totals: { completed: previous.length } } : null,
    role_source: roleSource,
    unattributed: totals.unattributed,
    rules: {
      attribution:
        '口径为「首次转关闭」：工单在周期内第一次被改为关闭状态（已完成或已拒绝）时计入，取自变更历史里的 status_id 变更',
      developer:
        roleSource === 'by_action'
          ? '第一次把状态改为待测试的人；没有待测试记录的不计入研发维度'
          : '第一次把状态改为待测试的研发成员；没有待测试记录时取关单经办人中的研发成员',
      tester:
        roleSource === 'by_action'
          ? '关单的人'
          : `关单经办人为测试成员（角色取自用户字段「${ctx.config.reports.roleFromUserField.field}」）`,
    },
    warnings,
  };
}

function isoUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function deltaOf(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

interface UserBucket {
  name: string;
  count: number;
}

interface CacheAggregate {
  unattributed: number;
  byProject: Map<string, number>;
  byProjectBuckets: Map<string, { name: string; count: number }>;
  byTrackerBuckets: Map<string, { name: string; count: number }>;
  byPriorityBuckets: Map<string, { name: string; count: number }>;
  byTracker: Map<string, number>;
  byPriority: Map<string, number>;
  byDeveloper: Map<number, UserBucket>;
  byTester: Map<number, UserBucket>;
}

function aggregate(
  rows: import('../cache/store.js').ClosedIssueRow[],
  projectIds: string[],
  memberRole: Map<number, MemberRole>,
): CacheAggregate {
  const byProject = new Map<string, number>();
  const byProjectBuckets = new Map<string, { name: string; count: number }>();
  for (const id of projectIds) {
    byProject.set(id, 0);
    byProjectBuckets.set(id, { name: id, count: 0 });
  }
  const byTrackerBuckets = new Map<string, { name: string; count: number }>();
  const byPriorityBuckets = new Map<string, { name: string; count: number }>();
  const byTracker = new Map<string, number>();
  const byPriority = new Map<string, number>();
  const byDeveloper = new Map<number, UserBucket>();
  const byTester = new Map<number, UserBucket>();
  let unattributed = 0;
  // 没有配置成员与角色时，按「谁把状态改成待测试/关闭」直接归属
  const roleFilter = memberRole.size > 0;
  const bump = (map: Map<number, UserBucket>, userId: number, name: string | null): void => {
    const entry = map.get(userId) ?? { name: name ?? String(userId), count: 0 };
    entry.count += 1;
    if (name && entry.name === String(userId)) entry.name = name;
    map.set(userId, entry);
  };

  for (const row of rows) {
    const projectKey = String(row.project_id);
    byProject.set(projectKey, (byProject.get(projectKey) ?? 0) + 1);
    const projectBucket = byProjectBuckets.get(projectKey) ?? {
      name: row.project_name ?? projectKey,
      count: 0,
    };
    projectBucket.count += 1;
    byProjectBuckets.set(projectKey, projectBucket);

    const trackerKey = row.tracker_id !== null ? String(row.tracker_id) : 'none';
    const trackerBucket = byTrackerBuckets.get(trackerKey) ?? { name: row.tracker_name ?? '未设置', count: 0 };
    trackerBucket.count += 1;
    byTrackerBuckets.set(trackerKey, trackerBucket);
    byTracker.set(trackerKey, (byTracker.get(trackerKey) ?? 0) + 1);

    const priorityKey = row.priority_id !== null ? String(row.priority_id) : 'none';
    const priorityBucket = byPriorityBuckets.get(priorityKey) ?? { name: row.priority_name ?? '未设置', count: 0 };
    priorityBucket.count += 1;
    byPriorityBuckets.set(priorityKey, priorityBucket);
    byPriority.set(priorityKey, (byPriority.get(priorityKey) ?? 0) + 1);

    // 没配置成员表时只能按动作归属：研发 = 把状态改成待测试的人，测试 = 关单的人。
    // 配置了成员表才允许「关单人兜底为研发」，否则会把测试人员也算成研发。
    const developerId = !roleFilter
      ? (row.first_pending_test_user_id ?? undefined)
      : row.first_pending_test_user_id !== null && memberRole.get(row.first_pending_test_user_id) === '研发'
        ? row.first_pending_test_user_id
        : row.first_closed_user_id !== null && memberRole.get(row.first_closed_user_id) === '研发'
          ? row.first_closed_user_id
          : undefined;
    if (developerId !== undefined && developerId !== null) {
      const name =
        developerId === row.first_pending_test_user_id ? row.first_pending_test_user_name : row.first_closed_user_name;
      bump(byDeveloper, developerId, name);
    }

    const closerRole = row.first_closed_user_id !== null ? memberRole.get(row.first_closed_user_id) : undefined;
    const testerId =
      row.first_closed_user_id !== null && (!roleFilter || closerRole === '测试')
        ? row.first_closed_user_id
        : undefined;
    if (testerId !== undefined && testerId !== null) {
      bump(byTester, testerId, row.first_closed_user_name);
    }
    // 有角色来源但关单人既不是研发也不是测试（如产品、空岗）时单列
    if (roleFilter && closerRole === undefined) unattributed += 1;
  }

  return {
    unattributed,
    byProject,
    byProjectBuckets,
    byTrackerBuckets,
    byPriorityBuckets,
    byTracker,
    byPriority,
    byDeveloper,
    byTester,
  };
}

/**
 * 完成情况分析：复刻技能脚本的归属规则，但状态名与成员角色都来自配置/接口，不硬编码。
 *
 * 规则：
 * - 完成：工单在周期内第一次被改为「已完成」类状态
 * - 研发：第一次把状态改为「待测试」的研发角色成员；否则第一次改为「已完成」的研发角色成员
 * - 测试：把状态改为「已完成」的测试角色成员
 */
export async function analyzeCompletion(ctx: AppContext, options: AnalyzeOptions = {}): Promise<CompletionAnalysis> {
  const period = resolvePeriod(ctx.config.timezone, options.start, options.end);
  const prevPeriod = resolvePreviousPeriod(period, ctx.config.timezone);
  const includePrev = options.includePrevPeriod ?? true;

  const fromCache = await analysisFromCache(ctx, options, period, prevPeriod, includePrev).catch(() => undefined);
  if (fromCache) return fromCache;

  const projects = (options.projects ?? ctx.config.reports.projects).map((item) => ({
    id: String(item.id),
    ...(item.name ? { name: item.name } : {}),
    ...(item.abbr ? { abbr: item.abbr } : {}),
  }));
  if (projects.length === 0) {
    throw new RedmineError('INVALID_ARGUMENT', '未指定统计项目', {
      hint: '传 projects=[{id:"demo"}]，或在配置 reports.projects 里设定默认值',
    });
  }

  const members = options.members ?? ctx.config.reports.members;
  const memberRole = new Map<number, MemberRole>();
  const memberName = new Map<number, string>();
  for (const member of members) {
    memberRole.set(member.user_id, member.role);
    if (member.name) memberName.set(member.user_id, member.name);
  }

  const aliases = {
    pending_test: options.statusAliases?.pending_test ?? ctx.config.reports.statusAliases.pending_test,
    completed: options.statusAliases?.completed ?? ctx.config.reports.statusAliases.completed,
    closed: options.statusAliases?.closed ?? ctx.config.reports.statusAliases.closed,
  };

  const statuses = (await metadataLoaders.allStatuses(ctx)) as IssueStatusRef[];
  const completedIds = statusIdsByName(statuses, aliases.completed);
  const pendingIds = statusIdsByName(statuses, aliases.pending_test);

  const warnings: string[] = [];
  if (completedIds.size === 0) {
    warnings.push(`没有匹配到「已完成」状态（配置值：${aliases.completed.join('、')}），完成数将全部为 0`);
  }
  if (pendingIds.size === 0) {
    warnings.push(
      `没有匹配到「待测试」状态（配置值：${aliases.pending_test.join('、')}），研发归属将退回「首次转已完成」`,
    );
  }

  const since = includePrev ? prevPeriod.start : period.start;
  const maxIssues = options.maxIssues ?? 2_000;
  const concurrency = Math.min(8, Math.max(1, options.concurrency ?? ctx.config.redmine.concurrency));

  const seen = new Set<number>();
  const ids: number[] = [];
  let truncated = false;

  for (const project of projects) {
    const scanned = await fetchAllPages<number>(
      async (offset, limit) => {
        const payload = await ctx.client.getJson<{ issues?: unknown[]; total_count?: number }>(issuesPath(), {
          project_id: project.id,
          status_id: '*',
          updated_on: `>=${since}`,
          sort: 'updated_on:desc',
          limit,
          offset,
        });
        const pageIds = asArray(payload.issues)
          .map((item) => asNumber(asRecord(item)?.id))
          .filter((id): id is number => id !== undefined);
        return { items: pageIds, total: asNumber(payload.total_count) ?? pageIds.length };
      },
      { maxItems: maxIssues },
    );
    if (scanned.truncated) truncated = true;
    for (const id of scanned.items) {
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (ids.length >= maxIssues) {
      truncated = true;
      break;
    }
  }
  if (truncated) {
    warnings.push(`候选工单超过 ${maxIssues} 条已截断，统计可能不完整；可缩小周期或调大 max_issues`);
  }

  const details = await mapLimit(ids.slice(0, maxIssues), concurrency, async (id) => {
    try {
      return await getIssue(ctx, id, { include: ['journals'], journalLimit: 500 });
    } catch {
      return undefined;
    }
  });

  const cur = { completed: 0 };
  const prev = { completed: 0 };
  const byProject = new Map<string, { name: string; cur: number; prev: number }>();
  const byDeveloper = new Map<number, { cur: number; prev: number }>();
  const byTester = new Map<number, { cur: number; prev: number }>();
  const byTracker = new Map<string, { name: string; cur: number; prev: number }>();
  const byPriority = new Map<string, { name: string; cur: number; prev: number }>();

  for (const project of projects) {
    byProject.set(project.id, { name: project.name ?? project.abbr ?? project.id, cur: 0, prev: 0 });
  }

  let missingJournals = 0;

  for (const issue of details) {
    if (!issue) continue;
    const journals = [...(issue.journals ?? [])].sort((a, b) => a.created_on.localeCompare(b.created_on));
    if (journals.length === 0) missingJournals += 1;

    let firstPending: Transition | undefined;
    let firstCompleted: Transition | undefined;
    for (const journal of journals) {
      for (const detail of journal.details ?? []) {
        if (detail.property !== 'attr' || detail.name !== 'status_id') continue;
        const newId = detail.new_value ? Number(detail.new_value) : Number.NaN;
        if (!Number.isFinite(newId)) continue;
        const transition: Transition = {
          at: journal.created_on,
          ...(journal.user?.id !== undefined ? { userId: journal.user.id } : {}),
        };
        if (!firstPending && pendingIds.has(newId)) firstPending = transition;
        if (!firstCompleted && completedIds.has(newId)) firstCompleted = transition;
      }
      if (firstPending && firstCompleted) break;
    }
    if (!firstCompleted) continue;

    const bucket = withinPeriod(firstCompleted.at, period)
      ? cur
      : withinPeriod(firstCompleted.at, prevPeriod)
        ? prev
        : undefined;
    if (!bucket) continue;
    bucket.completed += 1;

    const projectKey = String(issue.project.id);
    const projectBucket = byProject.get(projectKey) ?? { name: issue.project.name, cur: 0, prev: 0 };
    if (bucket === cur) projectBucket.cur += 1;
    else projectBucket.prev += 1;
    byProject.set(projectKey, projectBucket);

    const trackerKey = String(issue.tracker.id);
    const trackerBucket = byTracker.get(trackerKey) ?? { name: issue.tracker.name, cur: 0, prev: 0 };
    if (bucket === cur) trackerBucket.cur += 1;
    else trackerBucket.prev += 1;
    byTracker.set(trackerKey, trackerBucket);

    const priorityKey = issue.priority ? String(issue.priority.id) : 'none';
    const priorityBucket = byPriority.get(priorityKey) ?? {
      name: issue.priority?.name ?? '未设置',
      cur: 0,
      prev: 0,
    };
    if (bucket === cur) priorityBucket.cur += 1;
    else priorityBucket.prev += 1;
    byPriority.set(priorityKey, priorityBucket);

    const developerId =
      firstPending?.userId !== undefined && memberRole.get(firstPending.userId) === '研发'
        ? firstPending.userId
        : firstCompleted.userId !== undefined && memberRole.get(firstCompleted.userId) === '研发'
          ? firstCompleted.userId
          : undefined;
    if (developerId !== undefined) {
      const entry = byDeveloper.get(developerId) ?? { cur: 0, prev: 0 };
      if (bucket === cur) entry.cur += 1;
      else entry.prev += 1;
      byDeveloper.set(developerId, entry);
    }

    const testerId =
      firstCompleted.userId !== undefined && memberRole.get(firstCompleted.userId) === '测试'
        ? firstCompleted.userId
        : undefined;
    if (testerId !== undefined) {
      const entry = byTester.get(testerId) ?? { cur: 0, prev: 0 };
      if (bucket === cur) entry.cur += 1;
      else entry.prev += 1;
      byTester.set(testerId, entry);
    }
  }

  if (missingJournals > 0) {
    warnings.push(`${missingJournals} 个工单没有变更历史，无法判定完成时间，已跳过`);
  }

  const delta = (current: number, previous: number): number | null => {
    if (previous === 0) return current === 0 ? 0 : null;
    return Math.round(((current - previous) / previous) * 1000) / 10;
  };

  const toBuckets = (map: Map<string, { name: string; cur: number; prev: number }>): CompletionBucket[] =>
    [...map.entries()]
      .map(([key, value]) => ({
        key,
        name: value.name,
        completed: value.cur,
        delta_pct: delta(value.cur, value.prev),
      }))
      .sort((a, b) => b.completed - a.completed);

  const toMemberBuckets = (map: Map<number, { cur: number; prev: number }>): CompletionMemberBucket[] =>
    [...map.entries()]
      .map(([userId, value]) => ({
        user_id: userId,
        name: memberName.get(userId) ?? String(userId),
        role: memberRole.get(userId) ?? '研发',
        completed: value.cur,
        with_test: value.prev,
      }))
      .sort((a, b) => b.completed - a.completed);

  const analysis: CompletionAnalysis = {
    period,
    totals: {
      completed: cur.completed,
      issues_scanned: details.filter(Boolean).length,
      projects: projects.length,
      members: members.length,
    },
    by_project: toBuckets(byProject),
    by_developer: toMemberBuckets(byDeveloper),
    by_tester: toMemberBuckets(byTester),
    by_tracker: toBuckets(byTracker),
    by_priority: toBuckets(byPriority),
    prev_period: includePrev ? { period: prevPeriod, totals: { completed: prev.completed } } : null,
    rules: {
      attribution: '工单在周期内「第一次」被改为已完成类状态时计入；只看工单变更历史里的 status_id 变更',
      developer: '第一次把状态改为待测试的研发成员；否则第一次改为已完成的研发成员',
      tester: '把状态改为已完成的测试成员',
    },
    warnings,
  };

  return analysis;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function table(headers: string[], rows: string[][]): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('');
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('\n');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function deltaBadge(value: number | null): string {
  if (value === null) return '<span class="badge warn">新增</span>';
  if (value > 0) return `<span class="badge up">+${value}%</span>`;
  if (value < 0) return `<span class="badge down">${value}%</span>`;
  return '<span class="badge flat">持平</span>';
}

/** 渲染自包含 HTML（无外部请求），用于汇报 */
export function renderCompletionHtml(
  analysis: CompletionAnalysis,
  options: { title?: string; baseUrl?: string } = {},
): string {
  const title = options.title ?? `工单完成情况 ${analysis.period.label}`;
  const projectRows = analysis.by_project.map((bucket) => [
    escapeHtml(bucket.name),
    String(bucket.completed),
    deltaBadge(bucket.delta_pct),
  ]);
  const developerRows = analysis.by_developer.map((member) => [
    escapeHtml(member.name),
    escapeHtml(member.role),
    String(member.completed),
  ]);
  const testerRows = analysis.by_tester.map((member) => [
    escapeHtml(member.name),
    escapeHtml(member.role),
    String(member.completed),
  ]);
  const trackerRows = analysis.by_tracker.map((bucket) => [escapeHtml(bucket.name), String(bucket.completed)]);
  const priorityRows = analysis.by_priority.map((bucket) => [escapeHtml(bucket.name), String(bucket.completed)]);

  const prevTotal = analysis.prev_period?.totals.completed ?? 0;
  const prevDelta =
    prevTotal === 0 ? null : Math.round(((analysis.totals.completed - prevTotal) / prevTotal) * 1000) / 10;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: #f6f7f9; color: #1f2328; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 28px 0 10px; }
  .meta { color: #6b7280; font-size: 13px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin: 20px 0; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px 16px; }
  .card .label { font-size: 12px; color: #6b7280; }
  .card .value { font-size: 26px; font-weight: 600; margin-top: 6px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; }
  th, td { padding: 9px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #f0f1f3; }
  th { background: #fafbfc; color: #4b5563; font-weight: 600; }
  tr:last-child td { border-bottom: none; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; }
  .badge.up { background: #e7f6ec; color: #1a7f37; }
  .badge.down { background: #fdecec; color: #b42318; }
  .badge.flat { background: #eef0f3; color: #4b5563; }
  .badge.warn { background: #fff4e5; color: #b26a00; }
  .rules { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px 18px; font-size: 13px; color: #4b5563; }
  .rules li { margin: 4px 0; }
  .warn-list { color: #b26a00; }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">统计周期 ${escapeHtml(analysis.period.start)} ~ ${escapeHtml(analysis.period.end)} · 扫描工单 ${analysis.totals.issues_scanned} 个 · 生成于 ${new Date().toISOString()}</div>

  <div class="cards">
    <div class="card"><div class="label">周期内完成</div><div class="value">${analysis.totals.completed}</div></div>
    <div class="card"><div class="label">上期完成</div><div class="value">${prevTotal}</div></div>
    <div class="card"><div class="label">环比</div><div class="value">${deltaBadge(prevDelta)}</div></div>
    <div class="card"><div class="label">参与成员</div><div class="value">${analysis.totals.members}</div></div>
  </div>

  <h2>项目分布</h2>
  ${table(['项目', '完成数', '环比'], projectRows)}
  <h2>研发完成</h2>
  ${table(['成员', '角色', '完成数'], developerRows)}
  <h2>测试验证</h2>
  ${table(['成员', '角色', '完成数'], testerRows)}
  <h2>按类型</h2>
  ${table(['类型', '完成数'], trackerRows)}
  <h2>按优先级</h2>
  ${table(['优先级', '完成数'], priorityRows)}

  <h2>口径说明</h2>
  <div class="rules"><ul>
    <li>${escapeHtml(analysis.rules.attribution)}</li>
    <li>研发：${escapeHtml(analysis.rules.developer)}</li>
    <li>测试：${escapeHtml(analysis.rules.tester)}</li>
  </ul>
  ${
    analysis.warnings.length > 0
      ? `<div class="warn-list">注意：<ul>${analysis.warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : ''
  }
  </div>
</body>
</html>
`;
}

export interface ReportSection {
  heading: string;
  analysis: CompletionAnalysis;
}

function formatLocalNow(timezone?: string): string {
  const now = new Date();
  if (!timezone) return now.toISOString();
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
  } catch {
    return now.toISOString();
  }
}

function barList(items: Array<{ label: string; value: number; note?: string }>): string {
  if (items.length === 0) return '<p class="empty">无数据</p>';
  const max = Math.max(...items.map((item) => item.value), 1);
  const rows = items
    .map((item) => {
      const width = Math.max(2, Math.round((item.value / max) * 100));
      const note = item.note ? `<span class="bar-note">${escapeHtml(item.note)}</span>` : '';
      return `<div class="bar-row">
        <span class="bar-label">${escapeHtml(item.label)}</span>
        <span class="bar"><i style="width:${width}%"></i></span>
        <span class="bar-value">${item.value}${note}</span>
      </div>`;
    })
    .join('\n');
  return `<div class="bars">${rows}</div>`;
}

const RULE_LABEL: Record<string, string> = { week: '上周', month: '上月', equal: '等长周期' };

function overviewCards(analysis: CompletionAnalysis): string {
  const prev = analysis.prev_period?.totals.completed ?? 0;
  const delta = prev === 0 ? null : Math.round(((analysis.totals.completed - prev) / prev) * 1000) / 10;
  const days = Math.max(
    1,
    Math.round(
      (Date.parse(`${analysis.period.end}T00:00:00Z`) - Date.parse(`${analysis.period.start}T00:00:00Z`)) / 86_400_000,
    ) + 1,
  );
  const average = Math.round((analysis.totals.completed / days) * 10) / 10;
  const prevPeriod = analysis.prev_period?.period;
  const ruleLabel = (prevPeriod?.rule && RULE_LABEL[prevPeriod.rule]) || '等长周期';
  const prevDays = prevPeriod?.days ?? days;
  const prevAverage = prevDays > 0 ? Math.round((prev / prevDays) * 10) / 10 : 0;
  // 周期长度不同时（月初至今 vs 上月全月），同时给出日均口径，避免误读
  const deltaHint =
    prevDays !== days && prev > 0
      ? `日均 ${average} vs ${prevAverage}（${average >= prevAverage ? '+' : ''}${Math.round(((average - prevAverage) / prevAverage) * 1000) / 10}%）`
      : '对比等长周期';
  return `<div class="cards">
    <div class="card"><div class="label">关单数（含拒绝）</div><div class="value">${analysis.totals.completed}</div><div class="hint">共 ${days} 天</div></div>
    <div class="card"><div class="label">上一周期（${escapeHtml(ruleLabel)}）</div><div class="value">${prev}</div><div class="hint">${analysis.prev_period ? `${escapeHtml(analysis.prev_period.period.label)}${prevPeriod?.days ? `，${prevPeriod.days} 天` : ''}` : '未计算'}</div></div>
    <div class="card"><div class="label">环比</div><div class="value">${deltaBadge(delta)}</div><div class="hint">${escapeHtml(deltaHint)}</div></div>
    <div class="card"><div class="label">日均</div><div class="value">${average}</div><div class="hint">个/天</div></div>
    <div class="card"><div class="label">未归属</div><div class="value">${analysis.unattributed ?? 0}</div><div class="hint">产品/空岗关单</div></div>
  </div>`;
}

function sectionBody(analysis: CompletionAnalysis): string {
  const projectItems = analysis.by_project.map((bucket) => ({
    label: bucket.name,
    value: bucket.completed,
    ...(bucket.delta_pct !== null ? { note: ` (${bucket.delta_pct > 0 ? '+' : ''}${bucket.delta_pct}%)` } : {}),
  }));
  const developerItems = analysis.by_developer.map((member) => ({ label: member.name, value: member.completed }));
  const testerItems = analysis.by_tester.map((member) => ({ label: member.name, value: member.completed }));
  const trackerRows = analysis.by_tracker.map((bucket) => [escapeHtml(bucket.name), String(bucket.completed)]);
  const priorityRows = analysis.by_priority.map((bucket) => [escapeHtml(bucket.name), String(bucket.completed)]);

  return `${overviewCards(analysis)}
  <div class="grid2">
    <div><h3>项目分布</h3>${barList(projectItems)}</div>
    <div><h3>按类型</h3>${table(['类型', '关单数'], trackerRows)}</div>
  </div>
  <div class="grid2">
    <div><h3>研发（把状态改为待测试）</h3>${barList(developerItems)}</div>
    <div><h3>测试（测试岗关单）</h3>${barList(testerItems)}</div>
  </div>
  <div class="grid2">
    <div><h3>按优先级</h3>${table(['优先级', '关单数'], priorityRows)}</div>
    <div class="rules-inline">
      <h3>本节口径</h3>
      <ul>
        <li>${escapeHtml(analysis.rules.attribution)}</li>
        <li>研发：${escapeHtml(analysis.rules.developer)}</li>
        <li>测试：${escapeHtml(analysis.rules.tester)}</li>
        <li>归属来源：<code>${analysis.role_source ?? 'by_action'}</code></li>
      </ul>
    </div>
  </div>
  ${
    analysis.warnings.length > 0
      ? `<div class="warn-list">注意：<ul>${analysis.warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : ''
  }`;
}

/** 渲染多周期 HTML 月报（自包含、无外部请求） */
export function renderMonthlyHtml(
  sections: ReportSection[],
  options: { title?: string; subtitle?: string; timezone?: string } = {},
): string {
  const title = options.title ?? '工单完成情况月报';
  const nav = sections.map((section, index) => `<a href="#s${index + 1}">${escapeHtml(section.heading)}</a>`).join('');
  const body = sections
    .map(
      (section, index) => `<section id="s${index + 1}">
        <h2>${escapeHtml(section.heading)}</h2>
        ${sectionBody(section.analysis)}
      </section>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; --line: #e5e7eb; --muted: #6b7280; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 40px 64px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: #f6f7f9; color: #111827; }
  header { border-bottom: 1px solid var(--line); padding-bottom: 16px; margin-bottom: 8px; }
  h1 { font-size: 26px; margin: 0 0 6px; }
  h2 { font-size: 18px; margin: 32px 0 12px; padding-top: 8px; border-top: 2px solid #111827; }
  h3 { font-size: 14px; margin: 0 0 10px; color: #374151; }
  .meta { color: var(--muted); font-size: 13px; line-height: 1.7; }
  nav { display: flex; gap: 14px; flex-wrap: wrap; margin: 14px 0 4px; font-size: 13px; }
  nav a { color: #1d4ed8; text-decoration: none; }
  nav a:hover { text-decoration: underline; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 14px 0 6px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .card .label { font-size: 12px; color: var(--muted); }
  .card .value { font-size: 26px; font-weight: 650; margin-top: 4px; }
  .card .hint { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 20px; }
  @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } body { padding: 20px; } }
  .bars { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; }
  .bar-row { display: grid; grid-template-columns: 130px 1fr 70px; align-items: center; gap: 10px; padding: 4px 0; font-size: 13px; }
  .bar-label { color: #374151; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar { background: #eef1f5; border-radius: 999px; height: 10px; overflow: hidden; }
  .bar i { display: block; height: 100%; background: linear-gradient(90deg, #2563eb, #60a5fa); border-radius: 999px; }
  .bar-value { text-align: right; font-variant-numeric: tabular-nums; color: #111827; }
  .bar-note { color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  th, td { padding: 8px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #f3f4f6; }
  th { background: #fafbfc; color: #4b5563; font-weight: 600; }
  tr:last-child td { border-bottom: none; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .badge.up { background: #e7f6ec; color: #15803d; }
  .badge.down { background: #fdecec; color: #b42318; }
  .badge.flat { background: #eef0f3; color: #4b5563; }
  .badge.warn { background: #fff4e5; color: #b26a00; }
  .rules-inline ul, .rules ul { margin: 0; padding-left: 18px; font-size: 13px; color: #4b5563; line-height: 1.8; }
  code { background: #eef1f5; padding: 1px 6px; border-radius: 6px; font-size: 12px; }
  .empty { color: var(--muted); font-size: 13px; }
  .warn-list { margin-top: 14px; background: #fff8ec; border: 1px solid #f6ddb0; border-radius: 10px; padding: 10px 14px; font-size: 13px; color: #92400e; }
  footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.8; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">${escapeHtml(options.subtitle ?? '')}<br>生成时间 ${escapeHtml(formatLocalNow(options.timezone))}</div>
    <nav>${nav}</nav>
  </header>
  ${body}
  <footer>
    口径：首次转关闭（已完成 + 已拒绝）· 时间取自工单变更历史里的 status_id 变更 ·
    数据来自本地缓存（<code>redmine_analyze_completion</code>）· 本文件自包含，无任何外部请求。
  </footer>
</body>
</html>
`;
}

export interface RenderOptions {
  analysis?: CompletionAnalysis;
  outputPath?: string;
  title?: string;
  /** 对比周期（例如「12 月至今」） */
  compare?: { start: string; end: string; title?: string };
}

export interface RenderResult {
  path: string;
  bytes: number;
  period: CompletionPeriod;
  compare_period?: CompletionPeriod;
}

export async function renderCompletionReport(
  ctx: AppContext,
  options: RenderOptions & AnalyzeOptions,
): Promise<RenderResult> {
  const analysis = options.analysis ?? (await analyzeCompletion(ctx, options));

  // 传了 compare 就渲染成多周期月报
  const compareAnalysis = options.compare
    ? await analyzeCompletion(ctx, {
        ...options,
        ...(options.analysis ? {} : {}),
        start: options.compare.start,
        end: options.compare.end,
      })
    : undefined;

  const html = compareAnalysis
    ? renderMonthlyHtml(
        [
          { heading: `本期 ${analysis.period.label}`, analysis },
          {
            heading: options.compare?.title ?? `对比期 ${compareAnalysis.period.label}`,
            analysis: compareAnalysis,
          },
        ],
        {
          title: options.title ?? '',
          subtitle: '',
          timezone: ctx.config.timezone,
        },
      )
    : renderCompletionHtml(analysis, {
        ...(options.title ? { title: options.title } : {}),
        baseUrl: ctx.config.redmine.baseUrl,
      });

  const filename = compareAnalysis
    ? `issues-completion-${analysis.period.start}_${analysis.period.end}-vs-${compareAnalysis.period.start}_${compareAnalysis.period.end}.html`
    : `issues-completion-${analysis.period.start}_${analysis.period.end}.html`;
  const target = options.outputPath ?? join(ctx.config.reports.outputDir, filename);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html, 'utf8');

  return {
    path: target,
    bytes: Buffer.byteLength(html),
    period: analysis.period,
    ...(compareAnalysis ? { compare_period: compareAnalysis.period } : {}),
  };
}
