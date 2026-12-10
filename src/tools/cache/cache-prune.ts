import { z } from 'zod';
import { pruneCache } from '../../services/cache-service.js';
import { gateConfirm } from '../../services/write-service.js';
import { type Args, num, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  days: z.number().int().min(7).max(3650).optional().describe('保留最近多少天的已关闭工单，缺省用配置'),
  confirm_token: z.string().optional().describe('二次确认令牌（首次调用不传，拿令牌后重试）'),
});

export const cachePruneTool: ToolDefinition = {
  name: 'redmine_cache_prune',
  title: '清理缓存',
  description:
    '删除本地缓存中「已关闭且超过保留天数」的工单及其评论、状态变更记录，然后 VACUUM 收缩文件。' +
    '只影响本地缓存，不会删除 Redmine 上的任何数据；需要二次确认令牌。',
  toolset: 'cache',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const days = num(args, 'days') ?? ctx.config.cache.pruneAfterDays;
      const confirmToken = str(args, 'confirm_token');
      const preview = `将清理本地缓存中已关闭超过 ${days} 天的工单记录（仅本地文件，不影响 Redmine）`;
      const confirmation = gateConfirm(
        ctx,
        'delete',
        'redmine_cache_prune',
        `cache:prune:${days}`,
        { days },
        confirmToken,
        preview,
      );
      if (confirmation) {
        return textResult(`需要二次确认：${confirmation.preview}\n确认令牌：${confirmation.token}`, {
          confirmation_required: true,
          action: confirmation.action,
          token: confirmation.token,
          expires_at: confirmation.expires_at,
          preview: confirmation.preview,
        });
      }

      const result = await pruneCache(ctx, days);
      return textResult(
        `已清理 ${result.deleted} 个工单缓存，文件 ${formatBytes(result.size_before)} → ${formatBytes(result.size_after)}`,
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
