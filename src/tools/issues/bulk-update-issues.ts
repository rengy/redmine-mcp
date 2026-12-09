import { z } from 'zod';
import { bulkUpdateIssues } from '../../services/write-service.js';
import { type Args, bool, num, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(50).describe('工单 id 列表（上限 50）'),
  changes: z
    .record(z.string(), z.unknown())
    .default({})
    .describe('要统一更新的字段，与 redmine_update_issue 同构，例如 {"status":5,"assigned_to":7}'),
  notes: z.string().optional().describe('给每个工单追加同一条评论'),
  concurrency: z.number().int().min(1).max(8).default(4),
  stop_on_error: z.boolean().default(false).describe('true 时遇到第一个失败就中断'),
  dry_run: z.boolean().default(false),
  confirm_token: z.string().optional().describe('二次确认令牌'),
});

export const bulkUpdateIssuesTool: ToolDefinition = {
  name: 'redmine_bulk_update_issues',
  title: '批量更新工单',
  description:
    '对多个工单施加同一组字段变更（可同时追加评论），并发逐条提交并返回部分成功结果。' +
    'Redmine 的批量接口是 HTML 表单，API 无法直接复用，因此本工具按条提交；破坏性，只在 full 模式注册。',
  toolset: 'issues',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const ids = Array.isArray(args.ids) ? args.ids.map(Number).filter((id) => Number.isInteger(id) && id > 0) : [];
      const changes = (args.changes ?? {}) as Record<string, unknown>;
      const notes = str(args, 'notes');
      const confirmToken = str(args, 'confirm_token');

      const outcome = await bulkUpdateIssues(ctx, {
        ids,
        args: changes,
        ...(notes ? { notes } : {}),
        concurrency: num(args, 'concurrency') ?? ctx.config.redmine.concurrency,
        stopOnError: bool(args, 'stop_on_error', false),
        dryRun: bool(args, 'dry_run', false),
        ...(confirmToken ? { confirmToken } : {}),
      });

      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const value = outcome.value;
      const lines = [
        `批量更新完成：成功 ${value.updated.length} 个，失败 ${value.failed.length} 个，耗时 ${value.duration_ms}ms`,
      ];
      if (value.failed.length > 0) {
        lines.push(
          `失败明细：\n${value.failed.map((item) => `- #${item.id} ${item.code}: ${item.message}`).join('\n')}`,
        );
      }
      return textResult(lines.join('\n'), value as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
