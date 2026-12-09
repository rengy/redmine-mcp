import { z } from 'zod';
import { SEARCH_TYPES, search } from '../../services/search-service.js';
import { type Args, bool, paging, requiredStr, str } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  q: z.string().min(1).describe('搜索词'),
  scope: z.string().optional().describe('限定项目（identifier）；不传则全站'),
  types: z.array(z.enum(SEARCH_TYPES)).default([]).describe('限定结果类型；不传则返回全部类型'),
  all_words: z.boolean().default(false).describe('要求命中全部关键词'),
  titles_only: z.boolean().default(false).describe('只搜标题'),
  open_issues: z.boolean().default(false).describe('只搜未关闭的工单'),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const searchTool: ToolDefinition = {
  name: 'redmine_search',
  title: '全站搜索',
  description:
    '在 Redmine 全站或指定项目内搜索工单、Wiki、新闻、文档、变更集等。' +
    '注意：全站搜索只索引标题与正文，且对中文分词不敏感；只按标题找工单时用 redmine_list_issues(keyword=...) 更准。',
  toolset: 'search',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const q = requiredStr(args, 'q', '搜索词');
      const { limit, offset } = paging(args, 25, 100);
      const scope = str(args, 'scope');
      const types = Array.isArray(args.types) ? args.types.map(String) : [];
      const page = await search(ctx, {
        q,
        ...(scope ? { scope } : {}),
        types: types.filter((item): item is (typeof SEARCH_TYPES)[number] =>
          (SEARCH_TYPES as readonly string[]).includes(item),
        ),
        allWords: bool(args, 'all_words', false),
        titlesOnly: bool(args, 'titles_only', false),
        openIssues: bool(args, 'open_issues', false),
        limit,
        offset,
      });

      const lines = page.items.map((item) => `[${item.type}] ${item.title} → ${item.url}`);
      return textResult(
        `搜索「${q}」命中 ${page.total_count} 条，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { results: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
