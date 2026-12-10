import { z } from 'zod';
import { analyzeCompletion } from '../../services/report-service.js';
import { type Args, bool, num, str } from '../shared/context.js';
import { warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const projectSchema = z.object({
  id: z.union([z.string(), z.number()]).describe('项目 id 或 identifier'),
  name: z.string().optional(),
  abbr: z.string().optional(),
});

const memberSchema = z.object({
  user_id: z.number().int().positive(),
  name: z.string().optional(),
  role: z.enum(['研发', '测试']),
});

const inputSchema = z.object({
  start: z.string().optional().describe('周期开始 YYYY-MM-DD，缺省本周一'),
  end: z.string().optional().describe('周期结束 YYYY-MM-DD，缺省今天'),
  projects: z.array(projectSchema).optional().describe('统计项目；缺省用配置 reports.projects'),
  members: z.array(memberSchema).optional().describe('成员与角色；缺省用配置 reports.members'),
  status_aliases: z
    .object({
      pending_test: z.array(z.string()).optional(),
      completed: z.array(z.string()).optional(),
      closed: z.array(z.string()).optional(),
    })
    .optional()
    .describe('状态别名，例如 {"completed":["已完成"],"pending_test":["待测试"],"closed":["已完成","已拒绝"]}'),
  include_prev_period: z.boolean().default(true).describe('是否计算上一周期（环比）'),
  concurrency: z.number().int().min(1).max(8).default(4),
  max_issues: z.number().int().min(10).max(5000).default(2000),
});

export const analyzeCompletionTool: ToolDefinition = {
  name: 'redmine_analyze_completion',
  title: '完成情况分析',
  description:
    '统计指定周期内的工单完成情况：项目分布、研发/测试人员完成数、类型与优先级分布，以及与上一周期的环比。' +
    '口径为「首次转关闭」（已完成 + 已拒绝），时间取自变更历史里第一次改为关闭状态的那一刻；' +
    '人员归属优先用 reports.members，其次用用户字段「岗位类别」，都没有时退化为按动作推断，规则会随结果一起返回。' +
    '优先读取本地缓存（必要时自动补同步），缓存不可用时降级为直连现算。只读，不会修改任何数据。',
  toolset: 'reports',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const start = str(args, 'start');
      const end = str(args, 'end');
      const projects = Array.isArray(args.projects)
        ? (args.projects as Array<{ id: string; name?: string; abbr?: string }>)
        : undefined;
      const members = Array.isArray(args.members)
        ? (args.members as Array<{ user_id: number; name?: string; role: '研发' | '测试' }>)
        : undefined;
      const aliases = args.status_aliases as
        | { pending_test?: string[]; completed?: string[]; closed?: string[] }
        | undefined;

      const analysis = await analyzeCompletion(ctx, {
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(projects
          ? {
              projects: projects.map((item) => ({
                id: String(item.id),
                ...(item.name ? { name: item.name } : {}),
                ...(item.abbr ? { abbr: item.abbr } : {}),
              })),
            }
          : {}),
        ...(members ? { members } : {}),
        ...(aliases ? { statusAliases: aliases } : {}),
        includePrevPeriod: bool(args, 'include_prev_period', true),
        concurrency: num(args, 'concurrency') ?? ctx.config.redmine.concurrency,
        maxIssues: num(args, 'max_issues') ?? 2_000,
      });

      const prevText = analysis.prev_period
        ? `，上期 ${analysis.prev_period.period.label} 完成 ${analysis.prev_period.totals.completed}`
        : '';
      const projectLines = analysis.by_project.map(
        (bucket) =>
          `${bucket.name}：${bucket.completed}${bucket.delta_pct !== null ? `（环比 ${bucket.delta_pct}%）` : '（上期无数据）'}`,
      );
      const memberLines = analysis.by_developer.map((member) => `${member.name}：${member.completed}`);
      const testerLines = analysis.by_tester.map((member) => `${member.name}：${member.completed}`);

      const lines = [
        `周期 ${analysis.period.label}：完成 ${analysis.totals.completed} 个工单（扫描 ${analysis.totals.issues_scanned} 个）${prevText}`,
        projectLines.length > 0 ? `项目分布：${projectLines.join('；')}` : '项目分布：无数据',
        memberLines.length > 0 ? `研发完成：${memberLines.join('；')}` : '研发完成：无归属数据',
        testerLines.length > 0 ? `测试完成：${testerLines.join('；')}` : '测试完成：无归属数据',
      ];

      return textResult(
        `${lines.join('\n')}${warningsNote(analysis.warnings)}`,
        analysis as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
