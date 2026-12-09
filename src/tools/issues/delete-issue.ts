import { z } from 'zod';
import { deleteIssue } from '../../services/write-service.js';
import { type Args, bool, requiredNum, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  backup: z.boolean().default(true).describe('删除前回读一遍摘要放进返回值，便于追溯'),
  confirm_token: z.string().optional().describe('二次确认令牌'),
});

export const deleteIssueTool: ToolDefinition = {
  name: 'redmine_delete_issue',
  title: '删除工单',
  description:
    '删除工单（不可恢复）。只在 full 模式注册，且策略要求确认时先返回 confirmation_required。' +
    '当前测试账号在 demo 项目没有 delete_issues 权限，调用会返回 PERMISSION_DENIED —— 这正是预期行为，请如实转述。',
  toolset: 'issues',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const confirmToken = str(args, 'confirm_token');
      const outcome = await deleteIssue(ctx, {
        id,
        backup: bool(args, 'backup', true),
        ...(confirmToken ? { confirmToken } : {}),
      });
      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const backedUp = outcome.value.backed_up;
      return writeResult(outcome, `已删除工单 #${id}${backedUp ? `（原标题：${backedUp.subject}）` : ''}`);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
