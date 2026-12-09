import { z } from 'zod';
import { getWikiPage } from '../../services/wiki-service.js';
import { type Args, num, requiredStr } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  title: z.string().describe('页面标题（平铺字符串；层级用 parent_title 建立）'),
  version: z.number().int().positive().optional().describe('读取指定历史版本'),
  max_chars: z.number().int().min(0).max(500000).default(50000).describe('正文截断长度'),
});

export const getWikiPageTool: ToolDefinition = {
  name: 'redmine_get_wiki_page',
  title: '读取 Wiki 页面',
  description:
    '按项目与标题读取 Wiki 页面的正文与元信息，可指定历史版本。标题是平铺字符串，页面层级由 parent_title 表达。' +
    '正文超过 max_chars 会截断，并在返回值里给出总长度。',
  toolset: 'wiki',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const title = requiredStr(args, 'title', '页面标题');
      const version = num(args, 'version');
      const page = await getWikiPage(ctx, {
        project,
        title,
        ...(version !== undefined ? { version } : {}),
        maxChars: num(args, 'max_chars') ?? 50_000,
      });

      const lines = [
        `# ${page.title}（v${page.version}）`,
        `项目 ${page.project?.name ?? project}，作者 ${page.author?.name ?? '-'}，更新 ${page.updated_on ?? '-'}`,
      ];
      if (page.parent) lines.push(`父页面：${page.parent.title}`);
      if (page.comments) lines.push(`版本说明：${page.comments}`);
      if (page.url) lines.push(`链接：${page.url}`);
      if (page.text_truncated) lines.push(`正文共 ${page.text_total_chars} 字，已截断到 ${page.text?.length ?? 0} 字`);
      if (page.text) lines.push('', page.text);

      return textResult(lines.join('\n'), page as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
