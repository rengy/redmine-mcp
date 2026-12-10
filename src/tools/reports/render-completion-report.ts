import { z } from 'zod';
import type { CompletionAnalysis } from '../../contracts/types.js';
import { renderCompletionReport } from '../../services/report-service.js';
import { type Args, num, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  output_path: z
    .string()
    .optional()
    .describe('HTML 落地路径；缺省 reports.outputDir/issues-completion-<start>_<end>.html'),
  title: z.string().optional().describe('报告标题'),
  analysis: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('复用 redmine_analyze_completion 的返回值，避免重复计算；不传时按下面的参数重新统计'),
  start: z.string().optional().describe('周期开始 YYYY-MM-DD（analysis 未提供时生效）'),
  end: z.string().optional().describe('周期结束 YYYY-MM-DD'),
  compare_start: z.string().optional().describe('对比周期开始 YYYY-MM-DD；与 compare_end 同时给才生效'),
  compare_end: z.string().optional().describe('对比周期结束 YYYY-MM-DD'),
  concurrency: z.number().int().min(1).max(8).default(4),
  max_issues: z.number().int().min(10).max(5000).default(2000),
});

export const renderCompletionReportTool: ToolDefinition = {
  name: 'redmine_render_completion_report',
  title: '生成完成情况 HTML 报告',
  description:
    '把完成情况分析渲染成自包含的单文件 HTML（内联样式，无任何外部请求），便于直接打开或转 PDF。' +
    '推荐先调 redmine_analyze_completion 拿到数据，再把它的返回原样传给本工具的 analysis 参数，避免重复拉取工单。' +
    '同时传 compare_start/compare_end 会渲染成多周期月报（含项目/成员分布条形图、环比与未归属说明）。',
  toolset: 'reports',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const analysisArg = args.analysis as unknown;
      const analysis =
        analysisArg && typeof analysisArg === 'object' && 'period' in (analysisArg as Record<string, unknown>)
          ? (analysisArg as unknown as CompletionAnalysis)
          : undefined;
      const outputPath = str(args, 'output_path');
      const title = str(args, 'title');
      const start = str(args, 'start');
      const end = str(args, 'end');
      const compareStart = str(args, 'compare_start');
      const compareEnd = str(args, 'compare_end');

      const result = await renderCompletionReport(ctx, {
        ...(analysis ? { analysis } : {}),
        ...(outputPath ? { outputPath } : {}),
        ...(title ? { title } : {}),
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(compareStart && compareEnd
          ? { compare: { start: compareStart, end: compareEnd, title: `对比期 ${compareStart} ~ ${compareEnd}` } }
          : {}),
        concurrency: num(args, 'concurrency') ?? ctx.config.redmine.concurrency,
        maxIssues: num(args, 'max_issues') ?? 2_000,
      });

      return textResult(
        `已生成报告 → ${result.path}\n周期 ${result.period.label}` +
          (result.compare_period ? `，对比期 ${result.compare_period.label}` : '') +
          `，${result.bytes} 字节`,
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
