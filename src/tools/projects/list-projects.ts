import { z } from 'zod';
import { listProjects } from '../../services/project-service.js';
import { type Args, num, paging, str } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  identifier: z.string().optional().describe('项目 identifier，精确匹配；给了它就不再翻页'),
  name_like: z.string().optional().describe('按名称/identifier 模糊过滤（本地匹配，会先扫描最多 500 个项目）'),
  status: z.number().int().optional().describe('1=在用 5=已关闭 9=已归档'),
  limit: z.number().int().min(1).max(100).default(100).describe('每页条数，上限 100（服务端硬上限）'),
  offset: z.number().int().min(0).optional().describe('起始偏移'),
  page: z.number().int().min(1).optional().describe('页码，与 offset 二选一'),
});

export const listProjectsTool: ToolDefinition = {
  name: 'redmine_list_projects',
  title: '项目列表',
  description:
    '分页列出可见项目（id、identifier、名称、状态、父项目）。' +
    '注意：不传 limit 时服务端只返回 25 条，本工具默认取 100；精确匹配请用 identifier 参数。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const { limit, offset } = paging(args, 100, 100);
      const identifier = str(args, 'identifier');
      const nameLike = str(args, 'name_like');
      const status = num(args, 'status');
      const page = await listProjects(ctx, {
        ...(identifier ? { identifier } : {}),
        ...(nameLike ? { nameLike } : {}),
        ...(status !== undefined ? { status } : {}),
        limit,
        offset,
      });

      const lines = page.items.map((project) => {
        const parts = [`${project.identifier ?? '-'} → ${project.name}（id=${project.id}`];
        if (project.status !== undefined) parts.push(`状态码 ${project.status}`);
        if (project.parent) parts.push(`父项目 ${project.parent.name}`);
        return `${parts.join('，')}）`;
      });

      const note = identifier ? `按 identifier=${identifier} 精确查询` : pageNote(page);
      const header = identifier ? `匹配 ${page.total_count} 个项目，${note}` : `共 ${page.total_count} 个项目，${note}`;
      return textResult(`${header}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`, {
        projects: page.items,
        pagination: page,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
