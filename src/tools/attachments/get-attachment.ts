import { z } from 'zod';
import { getAttachment } from '../../services/attachment-service.js';
import { type Args, requiredNum } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('附件 id'),
});

export const getAttachmentTool: ToolDefinition = {
  name: 'redmine_get_attachment',
  title: '附件元数据',
  description:
    '读取附件元数据（文件名、大小、MIME、作者、时间、下载链接），不下载内容。下载用 redmine_download_attachment。',
  toolset: 'attachments',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '附件 id');
      const attachment = await getAttachment(ctx, id);
      const lines = [
        `附件 #${attachment.id}：${attachment.filename}`,
        `${attachment.filesize} 字节 · ${attachment.content_type}`,
        `作者 ${attachment.author?.name ?? '-'}，创建 ${attachment.created_on}`,
        `下载：${attachment.download_url ?? ''}`,
      ];
      if (attachment.description) lines.push(`说明：${attachment.description}`);
      return textResult(lines.join('\n'), attachment as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
