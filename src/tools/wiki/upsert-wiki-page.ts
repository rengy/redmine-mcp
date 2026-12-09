import { z } from 'zod';
import { upsertWikiPage } from '../../services/wiki-service.js';
import { type Args, bool, num, requiredStr, str } from '../shared/context.js';
import { toErrorResult } from '../shared/result.js';
import { writeResult } from '../shared/write-result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  title: z.string().describe('页面标题（平铺字符串；层级用 parent_title 建立）'),
  text: z.string().describe('页面正文（格式由实例设置决定：CommonMark 或 Textile）'),
  comments: z.string().optional().describe('版本说明'),
  parent_title: z.string().optional().describe('父页面标题'),
  expected_version: z.number().int().positive().optional().describe('乐观锁：当前版本不等于它会返回 CONFLICT'),
  overwrite_ok: z.boolean().default(false).describe('页面已存在时必须显式设 true 才覆盖'),
  dry_run: z.boolean().default(false).describe('true 时只返回将提交的请求体'),
  confirm_token: z.string().optional().describe('二次确认令牌（策略要求 wiki_overwrite 时）'),
});

export const upsertWikiPageTool: ToolDefinition = {
  name: 'redmine_upsert_wiki_page',
  title: '新建或更新 Wiki 页面',
  description:
    'Redmine 的 Wiki 保存接口本身就是「找不到就新建」，因此新建与更新用同一个工具。' +
    '已存在的页面必须显式传 overwrite_ok=true 才会覆盖；需要防止覆盖他人改动时用 expected_version。' +
    '写操作会在返回里给出新版本号。',
  toolset: 'wiki',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const title = requiredStr(args, 'title', '页面标题');
      const text = requiredStr(args, 'text', '页面正文');
      const comments = str(args, 'comments');
      const parentTitle = str(args, 'parent_title');
      const expectedVersion = num(args, 'expected_version');
      const confirmToken = str(args, 'confirm_token');

      const outcome = await upsertWikiPage(ctx, {
        project,
        title,
        text,
        ...(comments ? { comments } : {}),
        ...(parentTitle ? { parentTitle } : {}),
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        overwriteOk: bool(args, 'overwrite_ok', false),
        dryRun: bool(args, 'dry_run', false),
        ...(confirmToken ? { confirmToken } : {}),
      });

      if (outcome.kind !== 'applied') return writeResult(outcome, '');
      const value = outcome.value;
      return writeResult(
        outcome,
        `${value.action === 'created' ? '已创建' : '已更新'} Wiki 页面「${value.title}」${value.version !== undefined ? `（v${value.version}）` : ''}\n链接：${value.url}`,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
