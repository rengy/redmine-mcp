import { z } from 'zod';
import { getIssueJournals } from '../../services/issue-service.js';
import { type Args, num, paging, requiredNum, str } from '../shared/context.js';
import { oneLine, pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
  order: z.enum(['asc', 'desc']).default('desc').describe('按创建时间排序'),
  filter: z
    .enum(['all', 'notes_only', 'changes_only'])
    .default('all')
    .describe('all=全部；notes_only=只看评论；changes_only=只看字段变更'),
  since: z.string().optional().describe('只要该时间之后的记录（ISO 字符串）'),
  user_id: z.number().int().positive().optional().describe('只看某个人的操作'),
});

export const getIssueJournalsTool: ToolDefinition = {
  name: 'redmine_get_issue_journals',
  title: '工单变更历史',
  description:
    '分页读取工单的变更历史（评论 + 字段变更），支持按人、时间与类型过滤，可正序/倒序。' +
    '审计「谁在什么时候把状态改成了什么」时用它；只要少量历史时 redmine_get_issue 的 include=journals 更省。',
  toolset: 'issues',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const { limit, offset } = paging(args, 50, 200);
      const order = str(args, 'order') === 'asc' ? 'asc' : 'desc';
      const filter = (str(args, 'filter') ?? 'all') as 'all' | 'notes_only' | 'changes_only';
      const since = str(args, 'since');
      const userId = num(args, 'user_id');

      const page = await getIssueJournals(ctx, id, {
        limit,
        offset,
        order,
        filter,
        ...(since ? { since } : {}),
        ...(userId !== undefined ? { userId } : {}),
      });

      const lines = page.items.map((journal) => {
        const who = journal.user?.name ?? '-';
        const changes = (journal.details ?? [])
          .map((item) => `${item.name}: ${item.old_value ?? '空'}→${item.new_value ?? '空'}`)
          .join('; ');
        const note = journal.notes ? oneLine(journal.notes, 200) : '';
        return `#${journal.id} ${journal.created_on} ${who}${note ? `：${note}` : ''}${changes ? `（${changes}）` : ''}`;
      });

      return textResult(
        `工单 #${id} 的变更历史：${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { journals: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
