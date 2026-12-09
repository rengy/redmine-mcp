import type { Page } from '../../contracts/types.js';

/** 折叠换行与多余空白，用于单行展示 */
export function oneLine(text: string | null | undefined, max = 160): string {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function truncate(
  text: string | null | undefined,
  max: number,
): { text: string; truncated: boolean; total: number } {
  if (!text) return { text: '', truncated: false, total: 0 };
  if (text.length <= max) return { text, truncated: false, total: text.length };
  return { text: text.slice(0, max), truncated: true, total: text.length };
}

export function bullets(lines: string[]): string {
  return lines.map((line) => `- ${line}`).join('\n');
}

export function numbered(items: string[]): string {
  return items.map((item, index) => `${index + 1}. ${item}`).join('\n');
}

/** 分页提示：模型据此决定是否继续翻页 */
export function pageNote(page: {
  total_count: number;
  offset: number;
  limit: number;
  has_more: boolean;
  next_offset: number | null;
  requests?: number;
}): string {
  const from = page.total_count === 0 ? 0 : page.offset + 1;
  const to = Math.min(page.offset + page.limit, page.total_count);
  const head = `共 ${page.total_count} 条（第 ${from}–${to} 条）`;
  const tail = page.has_more ? `还有更多，next_offset=${page.next_offset}` : '已到末页';
  const requests = page.requests && page.requests > 1 ? `，实际请求 ${page.requests} 次` : '';
  return `${head}${requests}，${tail}`;
}

export function warningsNote(warnings: string[] | undefined): string {
  if (!warnings || warnings.length === 0) return '';
  return `\n注意：\n${bullets(warnings)}`;
}

/** 把 Page<T> 投影成给模型的文本 + structuredContent */
export function pagePayload<T>(page: Page<T>): { text: string; structured: Record<string, unknown> } {
  return {
    text: pageNote(page),
    structured: { ...page } as unknown as Record<string, unknown>,
  };
}

export function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '-';
  return raw.replace('T', ' ').replace('Z', ' UTC');
}
