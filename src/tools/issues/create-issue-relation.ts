import { z } from 'zod';
import { createIssueRelation } from '../../services/write-service.js';
import { type Args, num, requiredNum, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const relationTypes = [
  'relates',
  'duplicates',
  'duplicated',
  'blocks',
  'blocked',
  'precedes',
  'follows',
  'copied_to',
  'copied_from',
] as const;

const inputSchema = z.object({
  id: z.number().int().positive().describe('源工单 id'),
  issue_to_id: z.number().int().positive().describe('目标工单 id'),
  relation_type: z.enum(relationTypes).default('relates').describe('关联类型'),
  delay: z.number().int().min(0).optional().describe('仅 precedes/follows 需要：间隔天数'),
});

export const createIssueRelationTool: ToolDefinition = {
  name: 'redmine_create_issue_relation',
  title: '创建工单关联',
  description:
    '在两个工单之间建立关联。precedes/follows 表示排期先后，需要 delay 天数；blocks/blocked 表示阻塞关系。' +
    '重复创建同一关系会返回 422。',
  toolset: 'issues',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '源工单 id');
      const issueToId = requiredNum(args, 'issue_to_id', '目标工单 id');
      const relationType = str(args, 'relation_type') ?? 'relates';
      const delay = num(args, 'delay');
      const result = await createIssueRelation(ctx, {
        id,
        issueToId,
        relationType,
        ...(delay !== undefined ? { delay } : {}),
      });
      return textResult(
        `已建立关联 relation #${result.relationId}：工单 #${id} —${relationType}→ #${issueToId}`,
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
