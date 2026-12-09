import { z } from 'zod';
import { listProjectVersions } from '../../services/project-service.js';
import { type Args, list, paging, requiredStr, str } from '../shared/context.js';
import { pageNote, warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  status: z.enum(['all', 'open', 'closed', 'locked']).default('all').describe('版本状态（服务端不支持，本地过滤）'),
  keyword: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('按名称/描述模糊过滤，支持逗号分隔或多个关键词（任一命中即保留）'),
  limit: z.number().int().min(1).max(100).default(100).describe('每页条数'),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listProjectVersionsTool: ToolDefinition = {
  name: 'redmine_list_project_versions',
  title: '项目版本列表',
  description:
    '列出项目的版本（里程碑），支持按状态与关键词过滤。' +
    'Redmine 的版本接口既没有分页也没有 status 参数，本工具会全量拉取后本地筛选，因此结果里的 total_count 是筛选后的数量。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const { limit, offset } = paging(args, 100, 100);
      const status = str(args, 'status') ?? 'all';
      const keyword = list(args, 'keyword');
      const page = await listProjectVersions(ctx, {
        project,
        status: status as 'all' | 'open' | 'closed' | 'locked',
        ...(keyword.length > 0 ? { keyword } : {}),
        limit,
        offset,
      });

      const lines = page.items.map((version) => {
        const parts = [`${version.name}（id=${version.id}，${version.status}）`];
        if (version.due_date) parts.push(`截止 ${version.due_date}`);
        if (version.description) parts.push(version.description.slice(0, 60));
        return parts.join('，');
      });

      return textResult(
        `项目 ${project} 的版本：${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}${warningsNote(page.warnings)}`,
        { versions: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
