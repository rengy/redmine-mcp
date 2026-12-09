import type { AppContext } from '../app.js';
import type {
  CustomFieldDefinition,
  IssueCategory,
  Membership,
  Page,
  Project,
  Tracker,
  Version,
} from '../contracts/types.js';
import {
  asArray,
  asNumber,
  asRecord,
  asString,
  mapCustomFieldDefinition,
  mapIssueCategory,
  mapProject,
  mapTracker,
  mapVersion,
} from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import {
  projectCategoriesPath,
  projectMembershipsPath,
  projectPath,
  projectsPath,
  projectVersionsPath,
  STATIC_PATHS,
} from '../redmine/paths.js';
import { metadataLoaders } from './meta-service.js';
import { envelope, fetchAllPages, slicePage } from './pagination.js';

export interface ProjectDetail extends Project {
  trackers?: Tracker[];
  issue_categories?: IssueCategory[];
  issue_custom_fields?: CustomFieldDefinition[];
  enabled_modules?: string[];
}

const PROJECT_INCLUDES = [
  'trackers',
  'issue_categories',
  'issue_custom_fields',
  'enabled_modules',
  'time_entry_activities',
] as const;
export type ProjectInclude = (typeof PROJECT_INCLUDES)[number];

export function isProjectInclude(value: string): value is ProjectInclude {
  return (PROJECT_INCLUDES as readonly string[]).includes(value);
}

export interface ListProjectsOptions {
  identifier?: string;
  nameLike?: string;
  status?: number;
  limit: number;
  offset: number;
  maxScan?: number;
}

/** 项目列表：identifier 走单查；nameLike 只能本地过滤（服务端不支持 name 模糊） */
export async function listProjects(ctx: AppContext, options: ListProjectsOptions): Promise<Page<Project>> {
  const warnings: string[] = [];

  if (options.identifier) {
    try {
      const payload = await ctx.client.getJson<unknown>(projectPath(options.identifier));
      const project = mapProject(asRecord(payload)?.project);
      const items = project ? [project] : [];
      return envelope({ items, totalCount: items.length, offset: 0, limit: Math.max(1, items.length) });
    } catch (error) {
      if (error instanceof RedmineError && error.code === 'NOT_FOUND') {
        return envelope({ items: [], totalCount: 0, offset: 0, limit: options.limit });
      }
      throw error;
    }
  }

  if (options.nameLike) {
    const scanned = await fetchAllPages<Project>(
      async (offset, limit) => {
        const payload = await ctx.client.getJson<{ projects?: unknown[]; total_count?: number }>(projectsPath(), {
          limit,
          offset,
          ...(options.status !== undefined ? { status: options.status } : {}),
        });
        const items = asArray(payload.projects).flatMap((item) => {
          const mapped = mapProject(item);
          return mapped ? [mapped] : [];
        });
        return { items, total: asNumber(payload.total_count) ?? items.length };
      },
      { maxItems: options.maxScan ?? 500 },
    );
    if (scanned.truncated) {
      warnings.push(`已扫描前 ${scanned.items.length} 个项目（共 ${scanned.total}）后停止，结果可能不完整`);
    }
    const needle = options.nameLike.toLowerCase();
    const matched = scanned.items.filter(
      (project) =>
        project.name.toLowerCase().includes(needle) || (project.identifier ?? '').toLowerCase().includes(needle),
    );
    const sliced = slicePage(matched, options.offset, options.limit);
    return envelope({
      items: sliced.items,
      totalCount: matched.length,
      offset: sliced.offset,
      limit: options.limit,
      requests: scanned.requests,
      warnings,
    });
  }

  const payload = await ctx.client.getJson<{ projects?: unknown[]; total_count?: number; offset?: number }>(
    projectsPath(),
    {
      limit: options.limit,
      offset: options.offset,
      ...(options.status !== undefined ? { status: options.status } : {}),
    },
  );
  const items = asArray(payload.projects).flatMap((item) => {
    const mapped = mapProject(item);
    return mapped ? [mapped] : [];
  });
  return envelope({
    items,
    totalCount: asNumber(payload.total_count) ?? items.length,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: options.limit,
  });
}

export async function getProject(
  ctx: AppContext,
  options: { project: string; include?: string[] },
): Promise<ProjectDetail | undefined> {
  const include = (options.include ?? []).filter(isProjectInclude);
  const payload = await ctx.client.getJson<unknown>(projectPath(options.project), {
    ...(include.length > 0 ? { include: include.join(',') } : {}),
  });
  const record = asRecord(asRecord(payload)?.project);
  const project = mapProject(record);
  if (!project || !record) return undefined;

  const detail: ProjectDetail = { ...project };
  if (include.includes('trackers')) {
    detail.trackers = asArray(record.trackers).flatMap((item) => {
      const mapped = mapTracker(item);
      return mapped ? [mapped] : [];
    });
  }
  if (include.includes('issue_categories')) {
    detail.issue_categories = asArray(record.issue_categories).flatMap((item) => {
      const mapped = mapIssueCategory(item);
      return mapped ? [mapped] : [];
    });
  }
  if (include.includes('issue_custom_fields')) {
    detail.issue_custom_fields = asArray(record.issue_custom_fields).flatMap((item) => {
      const mapped = mapCustomFieldDefinition(item);
      return mapped ? [mapped] : [];
    });
  }
  if (include.includes('enabled_modules')) {
    detail.enabled_modules = asArray(record.enabled_modules).flatMap((item) => {
      const name = asString(asRecord(item)?.name);
      return name ? [name] : [];
    });
  }
  return detail;
}

export interface ListVersionsOptions {
  project: string;
  status?: 'all' | 'open' | 'closed' | 'locked';
  keyword?: string[];
  limit: number;
  offset: number;
}

/** 版本接口没有分页也没有 status 过滤参数，只能全量拉取后本地筛选 */
export async function listProjectVersions(ctx: AppContext, options: ListVersionsOptions): Promise<Page<Version>> {
  // demo 有 400+ 个版本，单次响应较大；版本属于项目元数据，按项目缓存
  const versions = await ctx.cache.memo(`meta:versions:${options.project}`, async () => {
    const payload = await ctx.client.getJson<{ versions?: unknown[] }>(projectVersionsPath(options.project));
    return asArray(payload.versions).flatMap((item) => {
      const mapped = mapVersion(item);
      return mapped ? [mapped] : [];
    });
  });

  const status = options.status ?? 'all';
  const keywords = (options.keyword ?? []).map((item) => item.toLowerCase()).filter(Boolean);
  const warnings: string[] = [];
  if (versions.length > 300) {
    // 实测 demo(32) 有 412 个版本，单次响应约 9 秒；该接口没有分页也没有状态过滤参数
    warnings.push(`该项目有 ${versions.length} 个版本，服务端响应较慢（实测约 9s），结果已按 limit 截断`);
  }
  const filtered = versions.filter((version) => {
    if (status !== 'all' && version.status !== status) return false;
    if (keywords.length === 0) return true;
    const haystack = `${version.name} ${version.description ?? ''}`.toLowerCase();
    return keywords.some((keyword) => haystack.includes(keyword));
  });

  const sliced = slicePage(filtered, options.offset, options.limit);
  if (filtered.length > 200) warnings.push(`当前筛选命中 ${filtered.length} 个版本，已按 limit 截断`);
  return envelope({
    items: sliced.items,
    totalCount: filtered.length,
    offset: sliced.offset,
    limit: options.limit,
    warnings,
  });
}

export async function listIssueCategories(
  ctx: AppContext,
  options: { project: string; nameLike?: string },
): Promise<Page<IssueCategory>> {
  const categories = await ctx.cache.memo(`meta:categories:${options.project}`, async () => {
    const payload = await ctx.client.getJson<{ issue_categories?: unknown[] }>(projectCategoriesPath(options.project));
    return asArray(payload.issue_categories).flatMap((item) => {
      const mapped = mapIssueCategory(item);
      return mapped ? [mapped] : [];
    });
  });
  const needle = options.nameLike?.toLowerCase();
  const items = needle ? categories.filter((category) => category.name.toLowerCase().includes(needle)) : categories;
  return envelope({ items, totalCount: items.length, offset: 0, limit: items.length || 1 });
}

export async function listProjectMembers(
  ctx: AppContext,
  options: { project: string; roleId?: number; limit: number; offset: number },
): Promise<Page<Membership>> {
  const payload = await ctx.client.getJson<{ memberships?: unknown[]; total_count?: number; offset?: number }>(
    projectMembershipsPath(options.project),
    { limit: options.limit, offset: options.offset },
  );
  const memberships = asArray(payload.memberships).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    if (id === undefined) return [];
    return [mapMembershipRecord(record, id)];
  });
  const items =
    options.roleId === undefined
      ? memberships
      : memberships.filter((membership) => (membership.roles ?? []).some((role) => role.id === options.roleId));

  return envelope({
    items,
    totalCount: asNumber(payload.total_count) ?? memberships.length,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: options.limit,
  });
}

function mapMembershipRecord(record: Record<string, unknown>, id: number): Membership {
  const principal = asRecord(record.principal);
  const roles = asArray(record.roles).flatMap((item) => {
    const roleRecord = asRecord(item);
    const roleId = roleRecord ? asNumber(roleRecord.id) : undefined;
    if (roleId === undefined || !roleRecord) return [];
    return [{ id: roleId, name: asString(roleRecord.name) ?? String(roleId) }];
  });
  const project = asRecord(record.project);
  const projectId = project ? asNumber(project.id) : undefined;
  return {
    id,
    ...(project && projectId !== undefined
      ? { project: { id: projectId, name: asString(project.name) ?? String(projectId) } }
      : {}),
    ...(principal
      ? {
          principal: {
            id: asNumber(principal.id) ?? 0,
            name: asString(principal.name) ?? '',
            ...(asString(principal.type) ? { type: asString(principal.type) } : {}),
          },
        }
      : {}),
    ...(roles.length > 0 ? { roles } : {}),
  };
}

export interface ProjectContext {
  project: ProjectDetail;
  trackers: Tracker[];
  statuses: Awaited<ReturnType<typeof metadataLoaders.allStatuses>>;
  priorities: Awaited<ReturnType<typeof metadataLoaders.allPriorities>>;
  categories: IssueCategory[];
  custom_fields: CustomFieldDefinition[];
  members: Membership[];
  versions?: Version[];
  warnings: string[];
}

/** 建单前的一次性取数：项目 + 类型 + 状态 + 优先级 + 类别 + 自定义字段 + 成员（+ 版本） */
export async function getProjectContext(
  ctx: AppContext,
  options: { project: string; includeVersions?: boolean; includeMembers?: boolean },
): Promise<ProjectContext> {
  const include: ProjectInclude[] = ['trackers', 'issue_categories', 'issue_custom_fields', 'enabled_modules'];
  const warnings: string[] = [];

  const [project, statuses, priorities, members, versions] = await Promise.all([
    getProject(ctx, { project: options.project, include }),
    metadataLoaders.allStatuses(ctx),
    metadataLoaders.allPriorities(ctx),
    options.includeMembers === false ? Promise.resolve([] as Membership[]) : loadAllMembers(ctx, options.project),
    options.includeVersions
      ? listProjectVersions(ctx, { project: options.project, limit: 200, offset: 0 })
      : Promise.resolve(undefined),
  ]);

  if (!project) {
    throw new RedmineError('NOT_FOUND', `项目不存在：${options.project}`, {
      hint: '用 redmine_list_projects 确认 id 或 identifier',
    });
  }

  const disabledModules = new Set(project.enabled_modules ?? []);
  if (project.enabled_modules && !disabledModules.has('issue_tracking')) {
    warnings.push('该项目未启用「工单跟踪」模块，可能无法创建工单');
  }

  const context: ProjectContext = {
    project,
    trackers: project.trackers ?? [],
    statuses,
    priorities,
    categories: project.issue_categories ?? [],
    custom_fields: project.issue_custom_fields ?? [],
    members,
    warnings,
  };
  if (versions) context.versions = versions.items;
  return context;
}

async function loadAllMembers(ctx: AppContext, project: string): Promise<Membership[]> {
  const payload = await ctx.client.getJson<{ memberships?: unknown[] }>(projectMembershipsPath(project), {
    limit: 100,
    offset: 0,
  });
  return asArray(payload.memberships).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    if (id === undefined) return [];
    return [mapMembershipRecord(record, id)];
  });
}

export { STATIC_PATHS };
