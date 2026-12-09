import { z } from 'zod';
import { listIssueCategories } from '../../services/project-service.js';
import { type Args, requiredStr, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  name_like: z.string().optional().describe('按类别名模糊过滤'),
});

export const listIssueCategoriesTool: ToolDefinition = {
  name: 'redmine_list_issue_categories',
  title: '工单类别列表',
  description:
    '列出项目的工单类别（issue category），用于创建/更新工单时填 category_id。' +
    '类别是项目级资源，必须走嵌套路由，全局查询不存在。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const nameLike = str(args, 'name_like');
      const page = await listIssueCategories(ctx, { project, ...(nameLike ? { nameLike } : {}) });
      const lines = page.items.map((category) => {
        const parts = [`${category.name}（id=${category.id}`];
        if (category.assigned_to) parts.push(`默认指派 ${category.assigned_to.name}`);
        return `${parts.join('，')}）`;
      });
      return textResult(
        `项目 ${project} 共 ${page.total_count} 个类别${page.items.length > 0 ? `：\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { issue_categories: page.items, total_count: page.total_count },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
