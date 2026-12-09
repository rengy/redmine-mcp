import { z } from 'zod';
import { deleteWikiPage } from '../../services/wiki-service.js';
import { type Args, bool, requiredStr, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { DESTRUCTIVE, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  title: z.string().describe('页面标题'),
  backup: z.boolean().default(true).describe('删除前回读正文（最多 2000 字）放进返回值'),
  confirm_token: z.string().optional().describe('二次确认令牌'),
});

export const deleteWikiPageTool: ToolDefinition = {
  name: 'redmine_delete_wiki_page',
  title: '删除 Wiki 页面',
  description:
    '删除 Wiki 页面及其全部历史版本（不可恢复）。只在 full 模式注册；策略要求确认时先返回 confirmation_required，' +
    '把 preview 给用户确认后再带 confirm_token 重试。',
  toolset: 'wiki',
  minMode: 'full',
  inputSchema,
  annotations: DESTRUCTIVE,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const title = requiredStr(args, 'title', '页面标题');
      const confirmToken = str(args, 'confirm_token');
      const outcome = await deleteWikiPage(ctx, {
        project,
        title,
        backup: bool(args, 'backup', true),
        ...(confirmToken ? { confirmToken } : {}),
      });
      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const backedUp = outcome.value.backed_up_text;
      return writeResult(
        outcome,
        `已删除 Wiki 页面「${outcome.value.title}」${backedUp ? `\n（已备份 ${backedUp.length} 字正文到 structuredContent）` : ''}`,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
