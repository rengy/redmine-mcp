import { z } from 'zod';
import { deleteAttachment } from '../../services/attachment-service.js';
import { type Args, requiredNum, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('附件 id'),
  confirm_token: z.string().optional().describe('二次确认令牌'),
});

export const deleteAttachmentTool: ToolDefinition = {
  name: 'redmine_delete_attachment',
  title: '删除附件',
  description:
    '删除工单或 Wiki 上的附件（不可恢复）。只在 full 模式注册；策略要求确认时先返回 confirmation_required。' +
    '若只是想从工单上移除附件引用，redmine_update_issue 的 deleted_attachment_ids 也能做到。',
  toolset: 'attachments',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '附件 id');
      const confirmToken = str(args, 'confirm_token');
      const outcome = await deleteAttachment(ctx, { id, ...(confirmToken ? { confirmToken } : {}) });
      return writeResult(outcome, `已删除附件 #${id}`);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
