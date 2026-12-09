import { z } from 'zod';
import { setIssueWatchers } from '../../services/write-service.js';
import { type Args, bool, requiredNum } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  add: z.array(z.number().int().positive()).optional().describe('要添加的关注者用户 id'),
  remove: z.array(z.number().int().positive()).optional().describe('要移除的关注者用户 id'),
  add_me: z.boolean().default(false).describe('把自己加为关注者'),
});

export const setIssueWatchersTool: ToolDefinition = {
  name: 'redmine_set_issue_watchers',
  title: '设置工单关注者',
  description:
    '增删工单关注者（部分成功：返回 added/removed/errors）。' +
    'Redmine 没有关注者列表 API，读取请用 redmine_get_issue 的 include=watchers。',
  toolset: 'issues',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const add = Array.isArray(args.add) ? args.add.map(Number).filter(Number.isInteger) : [];
      const remove = Array.isArray(args.remove) ? args.remove.map(Number).filter(Number.isInteger) : [];
      if (add.length === 0 && remove.length === 0 && !bool(args, 'add_me', false)) {
        return textResult('需要至少提供 add / remove / add_me 之一，未做任何修改。');
      }
      const outcome = await setIssueWatchers(ctx, {
        id,
        ...(add.length > 0 ? { add } : {}),
        ...(remove.length > 0 ? { remove } : {}),
        addMe: bool(args, 'add_me', false),
      });

      const lines = [`工单 #${id} 关注者已更新：新增 ${outcome.added.length} 个，移除 ${outcome.removed.length} 个`];
      if (outcome.added.length > 0) lines.push(`新增：${outcome.added.join(', ')}`);
      if (outcome.removed.length > 0) lines.push(`移除：${outcome.removed.join(', ')}`);
      if (outcome.errors.length > 0) {
        lines.push(`失败：${outcome.errors.map((item) => `#${item.user_id}(${item.message})`).join('；')}`);
      }
      return textResult(lines.join('\n'), outcome as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
