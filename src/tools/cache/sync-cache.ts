import { z } from 'zod';
import { syncIssues } from '../../services/cache-service.js';
import { type Args, bool, num, optionalList, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  projects: z.array(z.string()).optional().describe('要同步的项目（id 或 identifier）；缺省用配置 reports.projects'),
  start: z.string().optional().describe('统计窗口开始 YYYY-MM-DD；缺省按 syncWindowDays 回推'),
  end: z.string().optional().describe('统计窗口结束 YYYY-MM-DD；缺省今天'),
  full: z.boolean().default(false).describe('忽略水位，从 start 起重扫（用于修复）'),
  max_issues: z.number().int().min(10).max(50000).optional().describe('本次最多处理多少工单'),
  concurrency: z.number().int().min(1).max(8).optional(),
});

export const syncCacheTool: ToolDefinition = {
  name: 'redmine_sync_cache',
  title: '同步缓存',
  description:
    '把指定项目在时间窗口内的工单增量同步到本地缓存，并重算「首次转待测试 / 首次转关闭」时间线。' +
    '同步只读取 Redmine（用 updated_on 水位挑变化的工单，再逐条拉详情），不修改任何 Redmine 数据。' +
    '报告前如果覆盖不足，本工具会自动被调用一次。',
  toolset: 'cache',
  minMode: 'standard',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const projects = optionalList(args, 'projects') ?? ctx.config.reports.projects.map((item) => item.id);
      if (projects.length === 0) {
        return textResult('没有可同步的项目：请传 projects，或在配置 reports.projects 里设定默认项目。');
      }
      const start = str(args, 'start');
      const end = str(args, 'end');
      const maxIssues = num(args, 'max_issues');
      const concurrency = num(args, 'concurrency');

      const result = await syncIssues(ctx, {
        projects,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        full: bool(args, 'full', false),
        ...(maxIssues !== undefined ? { maxIssues } : {}),
        ...(concurrency !== undefined ? { concurrency } : {}),
      });

      const lines = [
        `同步完成：窗口 ${result.window.start} ~ ${result.window.end}，项目 ${result.projects.join(', ')}`,
        `扫描 ${result.fetched} 个工单，更新 ${result.changed} 个，跳过 ${result.skipped} 个，失败 ${result.failed} 个（${result.duration_ms} ms）`,
      ];
      if (result.truncated) lines.push('部分工单超出单次上限未处理，可再执行一次继续');
      for (const warning of result.warnings.slice(0, 5)) lines.push(`注意：${warning}`);

      return textResult(lines.join('\n'), result as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
