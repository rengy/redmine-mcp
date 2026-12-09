import { z } from 'zod';
import { getIssues } from '../../services/issue-service.js';
import { type Args, list, num } from '../shared/context.js';
import { warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const INCLUDE = ['journals', 'children', 'relations', 'attachments', 'watchers', 'allowed_statuses'] as const;

const inputSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(100).describe('工单 id 列表（1~100 个，超出请分批）'),
  include: z
    .array(z.enum(INCLUDE))
    .default([])
    .describe('attachments/relations 可批量取；journals/children/watchers/allowed_statuses 会退化为逐条读取'),
  concurrency: z.number().int().min(1).max(8).default(4).describe('逐条读取时的并发度'),
  journal_limit: z.number().int().min(1).max(200).default(5).describe('逐条读取时每条工单取最近 N 条历史'),
});

export const getIssuesTool: ToolDefinition = {
  name: 'redmine_get_issues',
  title: '批量取工单',
  description:
    '按 id 列表批量读取工单摘要（用 issue_id 过滤器，每批 100；超出自动分批）。' +
    '需要 journals 等列表接口不支持的 include 时会自动退化为逐条读取并并发执行，返回里会给出 requests 计数与缺失 id。',
  toolset: 'issues',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const rawIds = Array.isArray(args.ids) ? args.ids : [];
      const ids = rawIds.map((item) => Number(item)).filter((id) => Number.isInteger(id) && id > 0);
      const include = list(args, 'include');
      const result = await getIssues(ctx, ids, {
        include,
        concurrency: num(args, 'concurrency') ?? ctx.config.redmine.concurrency,
        journalLimit: num(args, 'journal_limit') ?? 5,
      });

      const lines = result.issues.map((issue) => {
        const assigned = issue.assigned_to?.name ?? '未指派';
        return `#${issue.id} [${issue.status.name}] ${issue.subject}（${issue.project.name}，${assigned}）`;
      });
      const header = `取回 ${result.issues.length}/${ids.length} 个工单，共 ${result.requests} 次请求`;
      const missing = result.missing_ids.length > 0 ? `\n不可见或不存在：${result.missing_ids.join(', ')}` : '';

      return textResult(
        `${header}${missing}${lines.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}${warningsNote(result.warnings)}`,
        {
          issues: result.issues,
          missing_ids: result.missing_ids,
          requests: result.requests,
          warnings: result.warnings,
        },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
