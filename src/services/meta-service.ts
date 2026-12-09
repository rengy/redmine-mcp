import type { AppContext } from '../app.js';
import type { CustomFieldDefinition, Page, Priority, Status, Tracker, User } from '../contracts/types.js';
import {
  asArray,
  asNumber,
  mapCustomFieldDefinition,
  mapPriority,
  mapStatus,
  mapTracker,
  mapUser,
} from '../redmine/dto.js';
import { STATIC_PATHS } from '../redmine/paths.js';
import { envelope } from './pagination.js';

function matches(value: string | undefined, needle: string | undefined): boolean {
  if (!needle) return true;
  if (!value) return false;
  return value.toLowerCase().includes(needle.toLowerCase());
}

async function allTrackers(ctx: AppContext): Promise<Tracker[]> {
  return ctx.cache.memo('meta:trackers', async () => {
    const payload = await ctx.client.getJson<{ trackers?: unknown[] }>(STATIC_PATHS.trackers);
    return asArray(payload.trackers).flatMap((item) => {
      const mapped = mapTracker(item);
      return mapped ? [mapped] : [];
    });
  });
}

async function allStatuses(ctx: AppContext): Promise<Status[]> {
  return ctx.cache.memo('meta:statuses', async () => {
    const payload = await ctx.client.getJson<{ issue_statuses?: unknown[] }>(STATIC_PATHS.statuses);
    return asArray(payload.issue_statuses).flatMap((item) => {
      const mapped = mapStatus(item);
      return mapped ? [mapped] : [];
    });
  });
}

async function allPriorities(ctx: AppContext): Promise<Priority[]> {
  return ctx.cache.memo('meta:priorities', async () => {
    const payload = await ctx.client.getJson<{ issue_priorities?: unknown[] }>(STATIC_PATHS.priorities);
    return asArray(payload.issue_priorities).flatMap((item) => {
      const mapped = mapPriority(item);
      return mapped ? [mapped] : [];
    });
  });
}

export async function listTrackers(ctx: AppContext, options: { nameLike?: string } = {}): Promise<Page<Tracker>> {
  const trackers = await allTrackers(ctx);
  const items = trackers.filter((tracker) => matches(tracker.name, options.nameLike));
  return envelope({ items, totalCount: items.length, offset: 0, limit: items.length || 1 });
}

export async function listStatuses(ctx: AppContext, options: { includeClosed?: boolean } = {}): Promise<Page<Status>> {
  const statuses = await allStatuses(ctx);
  const includeClosed = options.includeClosed ?? true;
  const items = includeClosed ? statuses : statuses.filter((status) => !status.is_closed);
  return envelope({ items, totalCount: items.length, offset: 0, limit: items.length || 1 });
}

export async function listPriorities(ctx: AppContext, options: { activeOnly?: boolean } = {}): Promise<Page<Priority>> {
  const priorities = await allPriorities(ctx);
  const activeOnly = options.activeOnly ?? true;
  const items = activeOnly ? priorities.filter((priority) => priority.active !== false) : priorities;
  return envelope({ items, totalCount: items.length, offset: 0, limit: items.length || 1 });
}

export interface ListUsersOptions {
  name?: string;
  groupId?: number;
  status?: number;
  limit: number;
  offset: number;
}

export async function listUsers(ctx: AppContext, options: ListUsersOptions): Promise<Page<User>> {
  const payload = await ctx.client.getJson<{
    users?: unknown[];
    total_count?: number;
    offset?: number;
    limit?: number;
  }>(STATIC_PATHS.users, {
    ...(options.name ? { name: options.name } : {}),
    ...(options.groupId !== undefined ? { group_id: options.groupId } : {}),
    ...(options.status !== undefined ? { status: options.status } : {}),
    limit: options.limit,
    offset: options.offset,
  });

  const items = asArray(payload.users).flatMap((item) => {
    const mapped = mapUser(item);
    return mapped ? [mapped] : [];
  });
  const total = asNumber(payload.total_count) ?? items.length;
  return envelope({
    items,
    totalCount: total,
    offset: asNumber(payload.offset) ?? options.offset,
    limit: asNumber(payload.limit) ?? options.limit,
    warnings:
      items.length > 0 && total > 0 && asNumber(payload.total_count) === undefined
        ? ['服务端未返回 total_count，分页可能不准确']
        : [],
  });
}

/** 供 get_project_context 复用，避免重复请求 */
export const metadataLoaders = { allTrackers, allStatuses, allPriorities };

export interface ListCustomFieldsOptions {
  customizedType?: string;
  nameLike?: string;
}

/**
 * 全局自定义字段（需要管理员）。非管理员会收到 403，由工具层降级为 supported:false。
 */
export async function listCustomFields(
  ctx: AppContext,
  options: ListCustomFieldsOptions = {},
): Promise<Page<CustomFieldDefinition>> {
  const payload = await ctx.client.getJson<{ custom_fields?: unknown[] }>(STATIC_PATHS.customFields);
  const fields = asArray(payload.custom_fields).flatMap((item) => {
    const mapped = mapCustomFieldDefinition(item);
    return mapped ? [mapped] : [];
  });

  const needle = options.nameLike?.toLowerCase();
  const items = fields.filter((field) => {
    if (options.customizedType && field.customized_type && field.customized_type !== options.customizedType) {
      return false;
    }
    if (needle && !field.name.toLowerCase().includes(needle)) return false;
    return true;
  });

  return envelope({ items, totalCount: items.length, offset: 0, limit: items.length || 1 });
}
