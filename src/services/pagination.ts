import type { Page } from '../contracts/types.js';

export interface EnvelopeInput<T> {
  items: T[];
  totalCount: number;
  offset: number;
  limit: number;
  requests?: number;
  warnings?: string[];
}

export function envelope<T>(input: EnvelopeInput<T>): Page<T> {
  const limit = Math.max(1, input.limit);
  const total = Math.max(0, input.totalCount);
  const offset = Math.max(0, input.offset);
  const hasMore = offset + input.items.length < total;
  const pages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    items: input.items,
    total_count: total,
    offset,
    limit,
    has_more: hasMore,
    next_offset: hasMore ? offset + input.items.length : null,
    pages,
    requests: input.requests ?? 1,
    warnings: input.warnings ?? [],
  };
}

/** 对已全量拉取的集合做本地分页（versions / categories / trackers 这类无分页接口） */
export function slicePage<T>(items: readonly T[], offset: number, limit: number): { items: T[]; offset: number } {
  const start = Math.min(Math.max(0, offset), items.length);
  return { items: items.slice(start, start + Math.max(1, limit)), offset: start };
}

export interface FetchAllResult<T> {
  items: T[];
  total: number;
  truncated: boolean;
  requests: number;
}

/**
 * 按 100 一批拉全量，最多拉 maxItems 条。
 * Redmine 的 limit 硬上限是 100（超出会被静默钳制），所以必须自己分片。
 */
export async function fetchAllPages<T>(
  fetchPage: (offset: number, limit: number) => Promise<{ items: T[]; total: number }>,
  options: { maxItems?: number; pageSize?: number } = {},
): Promise<FetchAllResult<T>> {
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 100));
  const maxItems = Math.max(1, options.maxItems ?? 1_000);
  const collected: T[] = [];
  let offset = 0;
  let total = 0;
  let requests = 0;
  let truncated = false;

  while (offset < maxItems) {
    const page = await fetchPage(offset, pageSize);
    requests += 1;
    total = page.total;
    collected.push(...page.items);
    if (page.items.length === 0) break;
    offset += page.items.length;
    if (offset >= total) break;
    if (collected.length >= maxItems) {
      truncated = offset < total;
      break;
    }
  }

  const items = collected.slice(0, maxItems);
  if (items.length < collected.length) truncated = true;
  if (offset < total && items.length >= maxItems) truncated = true;
  return { items, total, truncated, requests };
}
