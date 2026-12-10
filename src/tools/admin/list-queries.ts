import { z } from 'zod';
import { listQueries } from '../../services/search-service.js';
import { type Args, num, paging } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project_id: z.coerce.number().int().positive().optional().describe('只看某个项目下的查询'),
  limit: z.number().int().min(1).max(100).default(25).describe('每页条数；更多用返回的 next_offset 继续'),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listQueriesTool: ToolDefinition = {
  name: 'redmine_list_queries',
  title: '保存的查询列表',
  description: '列出系统里保存的查询（视图）；只能列出与参考，不能直接套用其筛选条件。',
  toolset: 'admin',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const { limit, offset } = paging(args, 25, 100);
      const projectId = num(args, 'project_id');
      const page = await listQueries(ctx, {
        ...(projectId !== undefined ? { projectId } : {}),
        limit,
        offset,
      });

      const lines = page.items.map(
        (query) =>
          `${query.name}（id=${query.id}${query.is_public ? '，公开' : '，私有'}${query.project_id ? `，项目 ${query.project_id}` : ''}）`,
      );

      return textResult(
        `共 ${page.total_count} 个保存的查询，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}\n` +
          '提醒：这些查询无法通过 API 应用，只能作为「有哪些视图」的参考。',
        { queries: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
