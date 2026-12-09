import { z } from 'zod';
import { downloadAttachment } from '../../services/attachment-service.js';
import { type Args, bool, num, requiredNum, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().describe('附件 id'),
  save_to: z
    .string()
    .optional()
    .describe('保存路径（绝对路径，或相对于允许下载目录的相对路径）；缺省按原文件名存到下载目录'),
  return_base64: z.boolean().default(false).describe('是否同时返回 base64（大文件不建议）'),
  max_bytes: z.number().int().min(1024).optional().describe('覆盖下载大小上限（不会超过配置的全局上限）'),
});

export const downloadAttachmentTool: ToolDefinition = {
  name: 'redmine_download_attachment',
  title: '下载附件',
  description:
    '把附件下载到允许目录并返回路径、字节数与 sha256（便于校验）。' +
    '只能写入 policy.allowedDownloadDirs 内的路径，越界会返回 POLICY_DENIED。大文件建议先确认大小。',
  toolset: 'attachments',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '附件 id');
      const saveTo = str(args, 'save_to');
      const maxBytes = num(args, 'max_bytes');
      const result = await downloadAttachment(ctx, {
        id,
        ...(saveTo ? { saveTo } : {}),
        returnBase64: bool(args, 'return_base64', false),
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      });
      const lines = [
        `已下载附件 #${id} → ${result.path}`,
        `${result.bytes} 字节，sha256=${result.sha256}`,
        `文件名 ${result.filename}，类型 ${result.content_type}`,
      ];
      if (result.base64) lines.push(`base64 长度 ${result.base64.length}`);
      return textResult(lines.join('\n'), result as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
