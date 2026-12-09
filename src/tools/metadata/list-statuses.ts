import { z } from 'zod';
import { listStatuses } from '../../services/meta-service.js';
import { type Args, bool } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  include_closed: z.boolean().default(true).describe('是否包含已关闭状态'),
});

export const listStatusesTool: ToolDefinition = {
  name: 'redmine_list_statuses',
  title: '状态列表',
  description:
    '列出全部工单状态（id、名称、是否已关闭）。改状态前用它确认 status_id；' +
    '某工单实际可切换的状态还要看 redmine_get_issue 返回的 allowed_statuses（受工作流约束）。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const page = await listStatuses(ctx, { includeClosed: bool(args, 'include_closed', true) });
      const lines = page.items.map(
        (status) => `${status.name}（id=${status.id}${status.is_closed ? '，已关闭' : ''}）`,
      );
      return textResult(`共 ${page.total_count} 个状态：\n${lines.map((line) => `- ${line}`).join('\n')}`, {
        statuses: page.items,
        total_count: page.total_count,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
