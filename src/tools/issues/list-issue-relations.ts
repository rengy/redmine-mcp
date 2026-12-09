import { z } from 'zod';
import { listIssueRelations } from '../../services/issue-service.js';
import { type Args, bool, requiredNum } from '../shared/context.js';
import { warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  expand: z.boolean().default(true).describe('是否补充对端工单摘要（多 1 批请求）'),
});

export const listIssueRelationsTool: ToolDefinition = {
  name: 'redmine_list_issue_relations',
  title: '工单关联列表',
  description:
    '列出一个工单的所有关联（relates/duplicates/blocks/precedes 等），可展开对端工单摘要。' +
    'relation_type 的含义：blocks=本单阻塞对方，blocked=本单被对方阻塞，precedes/follows 带 delay 天数。',
  toolset: 'issues',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const { relations, warnings } = await listIssueRelations(ctx, id, { expand: bool(args, 'expand', true) });

      const lines = relations.map((relation) => {
        const isSource = relation.issue_id === id;
        const otherId = isSource ? relation.issue_to_id : relation.issue_id;
        const direction = isSource ? '→' : '←';
        const subject = relation.other_issue ? ` ${relation.other_issue.subject}` : '';
        const delay = relation.delay ? `（delay ${relation.delay} 天）` : '';
        return `${relation.relation_type} ${direction} #${otherId}${subject}${delay} [relation #${relation.id}]`;
      });

      return textResult(
        `工单 #${id} 共 ${relations.length} 条关联${relations.length > 0 ? `：\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}${warningsNote(warnings)}`,
        { relations, warnings },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
