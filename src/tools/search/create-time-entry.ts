import { z } from 'zod';
import { createTimeEntry } from '../../services/search-service.js';
import { type Args, bool, num, requiredNum, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  issue_id: z.number().int().positive().optional().describe('把工时记到某个工单上（与 project 二选一）'),
  project: z.string().optional().describe('只记到项目上（与 issue_id 二选一）'),
  hours: z.number().positive().describe('工时数，例如 1.5'),
  spent_on: z.string().optional().describe('日期 YYYY-MM-DD，缺省今天'),
  activity_id: z.number().int().positive().optional().describe('活动类型 id，缺省用实例默认活动'),
  comments: z.string().optional().describe('备注'),
  dry_run: z.boolean().default(false).describe('true 时只返回请求体'),
});

export const createTimeEntryTool: ToolDefinition = {
  name: 'redmine_create_time_entry',
  title: '登记工时',
  description:
    '给工单或项目登记工时。issue_id 与 project 至少提供一个；记到工单时会按其所属项目做写策略校验。' +
    '支持 dry_run 预演。',
  toolset: 'search',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const hours = requiredNum(args, 'hours', '工时数');
      const issueId = num(args, 'issue_id');
      const project = str(args, 'project');
      if (issueId === undefined && !project) {
        return textResult('需要 issue_id 或 project 之一，未做任何写入。');
      }
      const spentOn = str(args, 'spent_on');
      const activityId = num(args, 'activity_id');
      const comments = str(args, 'comments');

      const result = await createTimeEntry(ctx, {
        ...(issueId !== undefined ? { issueId } : {}),
        ...(project ? { projectId: project } : {}),
        hours,
        ...(spentOn ? { spentOn } : {}),
        ...(activityId !== undefined ? { activityId } : {}),
        ...(comments ? { comments } : {}),
        dryRun: bool(args, 'dry_run', false),
      });

      if (result.dry_run) {
        return textResult(`[预演] 未写入工时。\n请求体：\n${JSON.stringify(result.payload, null, 2)}`, {
          dry_run: true,
          payload: result.payload ?? {},
        });
      }
      return textResult(
        `已登记工时 ${result.hours}h${result.id ? `（#${result.id}）` : ''}${result.spent_on ? `，日期 ${result.spent_on}` : ''}`,
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
