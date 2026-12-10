import { z } from 'zod';
import { cacheStatus } from '../../services/cache-service.js';
import type { Args } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { LOCAL_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({});

export const cacheStatusTool: ToolDefinition = {
  name: 'redmine_cache_status',
  title: '缓存状态',
  description:
    '查看本地持久缓存的状态：库文件、大小、工单/评论/状态变更行数、各项目的同步水位与覆盖区间。' +
    '不访问 Redmine。缓存关闭或当前 Node 不支持 node:sqlite 时返回 available:false 与原因。',
  toolset: 'cache',
  minMode: 'read-only',
  inputSchema,
  annotations: LOCAL_READ_ONLY,
  async handler(_args: Args, ctx) {
    try {
      const status = await cacheStatus(ctx);
      const lines = [
        status.available
          ? `缓存可用：${status.issues} 个工单 / ${status.status_changes} 条状态变更 / ${status.journals} 条评论`
          : '缓存不可用',
      ];
      if (status.path) lines.push(`库文件：${status.path}（${formatBytes(status.size_bytes ?? 0)}）`);
      if (status.max_updated_on) lines.push(`最新 updated_on：${status.max_updated_on}`);
      if (status.coverage.length > 0) {
        lines.push(
          `覆盖情况：${status.coverage
            .map((item) => `${item.project}→${item.coverage_from ?? '未同步'}~${item.watermark ?? '未同步'}`)
            .join('；')}`,
        );
      }
      for (const warning of status.warnings) lines.push(`注意：${warning}`);

      return textResult(lines.join('\n'), status as unknown as Record<string, unknown>);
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
