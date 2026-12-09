import { z } from 'zod';
import { deleteIssueRelation } from '../../services/write-service.js';
import { type Args, requiredNum, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  relation_id: z.number().int().positive().describe('关联 id（从 redmine_list_issue_relations 获取）'),
  confirm_token: z.string().optional().describe('二次确认令牌；首次调用不传，拿到 confirmation_required 后再带回来'),
});

export const deleteIssueRelationTool: ToolDefinition = {
  name: 'redmine_delete_issue_relation',
  title: '删除工单关联',
  description:
    '删除一条工单关联。破坏性操作，只在 full 模式注册；策略要求确认时会先返回 confirmation_required，' +
    '把 preview 给用户确认后再带 confirm_token 重试。',
  toolset: 'issues',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const relationId = requiredNum(args, 'relation_id', '关联 id');
      const confirmToken = str(args, 'confirm_token');
      const outcome = await deleteIssueRelation(ctx, {
        relationId,
        ...(confirmToken ? { confirmToken } : {}),
      });
      return writeResult(outcome, `已删除工单关联 #${relationId}`);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
