import { z } from 'zod';
import { listWikiPages } from '../../services/wiki-service.js';
import { type Args, paging, requiredStr, str } from '../shared/context.js';
import { pageNote, warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  title_like: z.string().optional().describe('按标题模糊过滤（本地匹配）'),
  order: z.enum(['title', 'updated_on']).default('title').describe('排序字段'),
  limit: z.number().int().min(1).max(200).default(100),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listWikiPagesTool: ToolDefinition = {
  name: 'redmine_list_wiki_pages',
  title: 'Wiki 页面列表',
  description:
    '列出项目的 Wiki 页面（标题、版本、父页面、更新时间）。Redmine 的 wiki 索引没有分页参数，' +
    '本工具全量拉取后本地过滤与分页；页面很多时（实测 demo 2267 页）建议先用 title_like 收窄。',
  toolset: 'wiki',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const { limit, offset } = paging(args, 100, 200);
      const titleLike = str(args, 'title_like');
      const order = str(args, 'order') === 'updated_on' ? 'updated_on' : 'title';
      const page = await listWikiPages(ctx, {
        project,
        ...(titleLike ? { titleLike } : {}),
        limit,
        offset,
        order,
      });

      const lines = page.items.map((item) => {
        const parent = item.parent ? `（父：${item.parent.title}）` : '';
        return `${item.title} v${item.version}${parent}${item.updated_on ? ` 更新于 ${item.updated_on}` : ''}`;
      });

      return textResult(
        `项目 ${project} 的 Wiki 页面：${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}${warningsNote(page.warnings)}`,
        { wiki_pages: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
