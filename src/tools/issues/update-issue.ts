import { z } from 'zod';
import { updateIssue } from '../../services/write-service.js';
import { type Args, bool, list, requiredNum } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const NULLABLE_HINT =
  '可清空字段：assigned_to / category / fixed_version / parent_issue / start_date / due_date / estimated_hours';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  subject: z.string().optional(),
  description: z.string().optional(),
  status: z
    .union([z.string(), z.number()])
    .optional()
    .describe('目标状态 id；先用 redmine_get_issue 看 allowed_statuses'),
  tracker: z.union([z.string(), z.number()]).optional(),
  priority: z.union([z.string(), z.number()]).optional(),
  assigned_to: z.union([z.string(), z.number()]).nullable().optional().describe('指派人 id 或 me；传 null 表示清空'),
  category: z.union([z.string(), z.number()]).nullable().optional().describe('类别 id；null 表示清空'),
  fixed_version: z.union([z.string(), z.number()]).nullable().optional().describe('目标版本 id；null 表示清空'),
  parent_issue: z.number().int().positive().nullable().optional().describe('父工单 id；null 表示解绑'),
  start_date: z.string().nullable().optional().describe('YYYY-MM-DD；null 表示清空'),
  due_date: z.string().nullable().optional().describe('YYYY-MM-DD；null 表示清空'),
  done_ratio: z.number().int().min(0).max(100).optional(),
  estimated_hours: z.number().min(0).nullable().optional().describe('预估工时；null 表示清空'),
  is_private: z.boolean().optional(),
  notes: z.string().optional().describe('同时追加一条评论'),
  private_notes: z.boolean().optional().describe('评论是否私有（需要 set_notes_private 权限）'),
  nil_fields: z
    .array(z.string())
    .optional()
    .describe(`显式声明要清空的字段名。${NULLABLE_HINT}。服务端会把它们序列化为空串（Redmine 唯一可靠的清空方式）`),
  lock_version: z.number().int().optional().describe('乐观锁版本号；与当前不一致会返回 CONFLICT'),
  custom_fields: z
    .array(z.object({ id: z.number().int(), value: z.union([z.string(), z.number(), z.array(z.string())]) }))
    .optional(),
  uploads: z
    .array(
      z.object({
        token: z.string(),
        filename: z.string(),
        content_type: z.string().optional(),
        description: z.string().optional(),
      }),
    )
    .optional()
    .describe('把 redmine_upload_file 拿到的 token 挂到本工单'),
  deleted_attachment_ids: z.array(z.number().int()).optional().describe('要移除的附件 id 列表'),
  dry_run: z.boolean().default(false).describe('true 时只返回将提交的请求体'),
  verify: z.boolean().default(false).describe('true 时更新后回读一次，返回最新摘要'),
});

export const updateIssueTool: ToolDefinition = {
  name: 'redmine_update_issue',
  title: '更新工单',
  description:
    '更新工单字段（状态、指派、标题、描述、日期、完成度、自定义字段等），可同时追加评论。' +
    '清空可空字段请用 null 或 nil_fields —— 服务端会统一转成空串，因为 Redmine ≤7.0.3 会静默忽略 null 且仍返回成功。' +
    '支持 lock_version 乐观锁，冲突时返回 CONFLICT。',
  toolset: 'issues',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const outcome = await updateIssue(ctx, {
        id,
        args,
        dryRun: bool(args, 'dry_run', false),
        verify: bool(args, 'verify', false),
      });
      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const value = outcome.value;
      return writeResult(
        outcome,
        `已更新工单 #${value.id}，字段：${value.changed.join(', ') || '(无)'}\n链接：${value.url}` +
          (list(args, 'nil_fields').length > 0 ? `\n已清空：${list(args, 'nil_fields').join(', ')}` : ''),
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
