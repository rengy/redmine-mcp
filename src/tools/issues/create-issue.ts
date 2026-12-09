import { z } from 'zod';
import { createIssue } from '../../services/write-service.js';
import { type Args, bool, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier（必填）'),
  subject: z.string().min(1).describe('标题（必填）'),
  description: z.string().optional().describe('描述，支持 CommonMark/Textile（取决于实例设置）'),
  tracker: z.union([z.string(), z.number()]).optional().describe('工单类型 id；缺省用项目默认类型'),
  status: z.union([z.string(), z.number()]).optional().describe('初始状态 id；缺省用类型的默认状态'),
  priority: z.union([z.string(), z.number()]).optional().describe('优先级 id'),
  assigned_to: z.union([z.string(), z.number()]).optional().describe('指派人 id 或 me'),
  category: z.union([z.string(), z.number()]).optional().describe('类别 id'),
  fixed_version: z.union([z.string(), z.number()]).optional().describe('目标版本 id'),
  parent_issue: z.number().int().positive().optional().describe('父工单 id（需要 manage_subtasks 权限）'),
  start_date: z.string().optional().describe('开始日期 YYYY-MM-DD'),
  due_date: z.string().optional().describe('截止日期 YYYY-MM-DD'),
  done_ratio: z.number().int().min(0).max(100).optional().describe('完成度 0-100'),
  estimated_hours: z.number().min(0).optional().describe('预估工时'),
  is_private: z.boolean().optional().describe('是否私有'),
  custom_fields: z
    .array(z.object({ id: z.number().int(), value: z.union([z.string(), z.number(), z.array(z.string())]) }))
    .optional()
    .describe('自定义字段值；id 来自 redmine_get_project_context 的 custom_fields'),
  watcher_user_ids: z.array(z.number().int()).optional().describe('关注者用户 id（仅创建时生效）'),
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
    .describe('先调用 redmine_upload_file 拿 token，再在这里引用'),
  dry_run: z.boolean().default(false).describe('true 时只返回将提交的请求体，不实际创建'),
});

export const createIssueTool: ToolDefinition = {
  name: 'redmine_create_issue',
  title: '创建工单',
  description:
    '在指定项目创建工单。建单前建议先 redmine_get_project_context 取齐 tracker/status/priority/category/member 的 id，' +
    '因为「工单类型」决定了哪些标准字段可用。all 字段都可通过 dry_run 预演，确认请求体后再实际提交。',
  toolset: 'issues',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const outcome = await createIssue(ctx, { args, dryRun: bool(args, 'dry_run', false) });
      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const value = outcome.value;
      const warningText =
        value.warnings.length > 0 ? `\n注意：\n${value.warnings.map((item) => `- ${item}`).join('\n')}` : '';
      return writeResult(
        outcome,
        `已创建工单 #${value.id}：${str(args, 'subject') ?? ''}\n链接：${value.url}${warningText}`,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
