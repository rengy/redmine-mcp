import { z } from 'zod';
import { uploadFile } from '../../services/attachment-service.js';
import { type Args, num, requiredStr, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { type ToolDefinition, WRITE } from '../types.js';

const inputSchema = z.object({
  path: z.string().describe('服务器本地文件路径，必须位于 policy.allowedUploadDirs 内'),
  filename: z.string().optional().describe('上传后的文件名，缺省用源文件名'),
  content_type: z.string().optional().describe('MIME 类型，缺省由 Redmine 推断'),
  max_bytes: z.number().int().min(1024).optional().describe('覆盖上传大小上限（不会超过全局上限）'),
});

export const uploadFileTool: ToolDefinition = {
  name: 'redmine_upload_file',
  title: '上传文件',
  description:
    '把本地文件上传到 Redmine 取得 upload token，再把 token 放进 redmine_create_issue / redmine_update_issue 的 uploads[]，' +
    '或放进 Wiki 页面的 uploads[]。Redmine 强制要求 application/octet-stream 原始体，本工具已处理。' +
    '只能读取 policy.allowedUploadDirs 内的文件。',
  toolset: 'attachments',
  minMode: 'standard',
  inputSchema,
  annotations: WRITE,
  async handler(args: Args, ctx) {
    try {
      const path = requiredStr(args, 'path', '本地文件路径');
      const filename = str(args, 'filename');
      const contentType = str(args, 'content_type');
      const maxBytes = num(args, 'max_bytes');
      const result = await uploadFile(ctx, {
        path,
        ...(filename ? { filename } : {}),
        ...(contentType ? { contentType } : {}),
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      });
      return textResult(
        [
          `已上传 ${result.filename}（${result.bytes} 字节，sha256=${result.sha256}）。`,
          `token：${result.token}`,
          '把 token 放进 uploads: [{token, filename, content_type}] 后再创建/更新工单或 Wiki 页面。',
        ].join('\n'),
        result as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
