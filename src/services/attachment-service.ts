import { createHash } from 'node:crypto';
import type { AppContext } from '../app.js';
import type { Attachment } from '../contracts/types.js';
import { readUploadFile, resolveInDirs, safeFilename, writeDownloadFile } from '../infra/paths.js';
import { asNumber, asRecord, asString, mapAttachment } from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import { attachmentDownloadPath, attachmentPath, uploadsPath } from '../redmine/paths.js';
import { gateConfirm, type WriteOutcome } from './write-service.js';

export async function getAttachment(ctx: AppContext, id: number): Promise<Attachment> {
  const payload = await ctx.client.getJson<unknown>(attachmentPath(id));
  const attachment = mapAttachment(asRecord(payload)?.attachment, { baseUrl: ctx.config.redmine.baseUrl });
  if (!attachment) throw new RedmineError('NOT_FOUND', `附件 #${id} 不存在`);
  return attachment;
}

export interface DownloadResult {
  path: string;
  filename: string;
  bytes: number;
  sha256: string;
  content_type: string;
  base64?: string;
}

export async function downloadAttachment(
  ctx: AppContext,
  options: { id: number; saveTo?: string; returnBase64?: boolean; maxBytes?: number },
): Promise<DownloadResult> {
  const attachment = await getAttachment(ctx, options.id);
  const filename = safeFilename(attachment.filename, `attachment-${options.id}.bin`);
  const target = resolveInDirs(ctx.config.policy.allowedDownloadDirs, options.saveTo, filename, 'download');
  const maxBytes = Math.min(options.maxBytes ?? ctx.config.policy.maxDownloadBytes, ctx.config.policy.maxDownloadBytes);

  const binary = await ctx.client.getBinary(attachmentDownloadPath(options.id), { maxBytes });
  writeDownloadFile(target, binary.data);

  const result: DownloadResult = {
    path: target,
    filename,
    bytes: binary.bytes,
    sha256: binary.sha256,
    content_type: attachment.content_type,
  };
  if (options.returnBase64) result.base64 = binary.data.toString('base64');
  return result;
}

export interface UploadResult {
  token: string;
  upload_id?: number;
  filename: string;
  bytes: number;
  sha256: string;
}

export async function uploadFile(
  ctx: AppContext,
  options: { path: string; filename?: string; contentType?: string; maxBytes?: number },
): Promise<UploadResult> {
  const source = resolveInDirs(ctx.config.policy.allowedUploadDirs, options.path, 'upload.bin', 'upload');
  const maxBytes = Math.min(options.maxBytes ?? ctx.config.policy.maxUploadBytes, ctx.config.policy.maxUploadBytes);
  const { data, bytes } = readUploadFile(source, maxBytes);
  const filename = safeFilename(options.filename ?? source.split('/').pop() ?? 'upload.bin');

  const payload = await ctx.client.postBinary<{ upload?: { id?: number; token?: string } }>(uploadsPath(), data, {
    filename,
    ...(options.contentType ? { content_type: options.contentType } : {}),
  });
  const upload = asRecord(payload?.upload);
  const token = upload ? asString(upload.token) : undefined;
  if (!token) throw new RedmineError('UPSTREAM_ERROR', '上传成功但响应里没有 token');

  return {
    token,
    ...(asNumber(upload?.id) !== undefined ? { upload_id: asNumber(upload?.id) } : {}),
    filename,
    bytes,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
}

export async function deleteAttachment(
  ctx: AppContext,
  options: { id: number; confirmToken?: string },
): Promise<WriteOutcome<{ id: number }>> {
  const confirmation = gateConfirm(
    ctx,
    'delete',
    'redmine_delete_attachment',
    `attachment:${options.id}`,
    { id: options.id },
    options.confirmToken,
    `将删除附件 #${options.id}（不可恢复）`,
  );
  if (confirmation) return { kind: 'confirmation', confirmation };

  await ctx.client.deleteJson<unknown>(attachmentPath(options.id));
  return { kind: 'applied', value: { id: options.id } };
}
