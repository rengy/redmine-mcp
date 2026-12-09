import { z } from 'zod';
import { listPriorities } from '../../services/meta-service.js';
import { type Args, bool } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  active_only: z.boolean().default(true).describe('只返回启用的优先级'),
});

export const listPrioritiesTool: ToolDefinition = {
  name: 'redmine_list_priorities',
  title: '优先级列表',
  description: '列出工单优先级（id、名称、是否默认、是否启用）。创建或更新工单时用 priority_id 指定。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const page = await listPriorities(ctx, { activeOnly: bool(args, 'active_only', true) });
      const lines = page.items.map(
        (priority) =>
          `${priority.name}（id=${priority.id}${priority.is_default ? '，默认' : ''}${priority.active === false ? '，已停用' : ''}）`,
      );
      return textResult(`共 ${page.total_count} 个优先级：\n${lines.map((line) => `- ${line}`).join('\n')}`, {
        priorities: page.items,
        total_count: page.total_count,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
