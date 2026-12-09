import { z } from 'zod';
import { addIssueNote } from '../../services/write-service.js';
import { type Args, bool, requiredNum, requiredStr } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  notes: z.string().min(1).describe('评论内容'),
  private_notes: z.boolean().default(false).describe('是否私有评论（需要 set_notes_private 权限）'),
  verify: z.boolean().default(false).describe('true 时回读一次以返回 journal id'),
});

export const addIssueNoteTool: ToolDefinition = {
  name: 'redmine_add_issue_note',
  title: '追加工单评论',
  description:
    '只追加工单评论，不修改其它字段。与 redmine_update_issue 分开是为了让"加评论"这类高频操作不会误改状态或指派，' +
    '也便于在变更历史里追溯。',
  toolset: 'issues',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const notes = requiredStr(args, 'notes', '评论内容');
      const result = await addIssueNote(ctx, {
        id,
        notes,
        privateNotes: bool(args, 'private_notes', false),
        verify: bool(args, 'verify', false),
      });
      return textResult(
        `已给工单 #${id} 追加评论${result.journalId ? `（journal #${result.journalId}）` : ''}。\n链接：${result.url}`,
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
