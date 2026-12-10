import { z } from 'zod';
import { listTimeEntries } from '../../services/search-service.js';
import { type Args, num, paging, str } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.coerce.string().optional().describe('项目 id 或 identifier'),
  issue_id: z.coerce.number().int().positive().optional().describe('限定某个工单'),
  user_id: z
    .union([z.number().int(), z.literal('me')])
    .optional()
    .describe('限定某个用户，或 me'),
  spent_on: z.string().optional().describe('工时日期：>=2026-12-01 / <=2026-12-31 / 裸日期'),
  activity_id: z.coerce.number().int().positive().optional().describe('活动类型 id'),
  limit: z.number().int().min(1).max(100).default(25).describe('每页条数；更多用返回的 next_offset 继续'),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listTimeEntriesTool: ToolDefinition = {
  name: 'redmine_list_time_entries',
  title: '工时列表',
  description: '按项目、工单、成员、日期与活动类型查已登记工时。',
  toolset: 'search',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const { limit, offset } = paging(args, 25, 100);
      const project = str(args, 'project');
      const issueId = num(args, 'issue_id');
      const rawUser = args.user_id;
      const userId = rawUser === 'me' ? 'me' : typeof rawUser === 'number' ? String(rawUser) : undefined;
      const spentOn = str(args, 'spent_on');
      const activityId = num(args, 'activity_id');

      const page = await listTimeEntries(ctx, {
        ...(project ? { projectId: project } : {}),
        ...(issueId !== undefined ? { issueId } : {}),
        ...(userId ? { userId } : {}),
        ...(spentOn ? { spentOn } : {}),
        ...(activityId !== undefined ? { activityId } : {}),
        limit,
        offset,
      });

      const lines = page.items.map((entry) => {
        const who = entry.user?.name ?? '-';
        const issue = entry.issue ? `#${entry.issue.id}` : '-';
        return `${entry.spent_on} ${who} ${entry.hours}h ${issue} ${entry.activity?.name ?? ''} ${entry.comments ?? ''}`.trim();
      });

      return textResult(
        `共 ${page.total_count} 条工时，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { time_entries: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
