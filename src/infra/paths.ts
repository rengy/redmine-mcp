import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { RedmineError } from '../redmine/errors.js';

/** 去掉路径分隔符与危险字符，避免用上游文件名做目录穿越 */
export function safeFilename(raw: string, fallback = 'attachment.bin'): string {
  const base = basename(raw.replace(/\\/g, '/')).trim();
  // 上游附件名可能带控制字符，这里是有意剔除
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 需要过滤文件名中的控制字符
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '');
  return cleaned.length > 0 ? cleaned.slice(0, 180) : fallback;
}

function withinDir(dir: string, target: string): boolean {
  const rel = relative(resolve(dir), resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** 判断路径是否落在任一允许目录内（不要求目录已存在） */
export function isWithinDirs(dirs: string[], target: string): boolean {
  return dirs.some((dir) => withinDir(dir, target));
}

/**
 * 把用户给的路径解析成允许目录内的绝对路径。
 * - 允许绝对路径或相对路径；
 * - 相对路径按第一个允许目录拼接；
 * - 越界一律 POLICY_DENIED，不做「静默改写到允许目录」这种危险兜底。
 */
export function resolveInDirs(
  dirs: string[],
  candidate: string | undefined,
  fallbackName: string,
  purpose: 'upload' | 'download',
): string {
  if (dirs.length === 0) {
    throw new RedmineError('POLICY_DENIED', purpose === 'upload' ? '未配置允许上传的目录' : '未配置允许下载的目录', {
      hint:
        purpose === 'upload'
          ? '设置 REDMINE_MCP_ALLOWED_UPLOAD_DIRS 指向要上传的目录'
          : '设置 REDMINE_MCP_ALLOWED_DOWNLOAD_DIRS 指向下载目录',
    });
  }

  const target = candidate
    ? isAbsolute(candidate)
      ? candidate
      : join(dirs[0] as string, candidate)
    : join(dirs[0] as string, fallbackName);

  if (!isWithinDirs(dirs, target)) {
    throw new RedmineError('POLICY_DENIED', `路径不在允许目录内：${target}`, {
      hint: `允许的目录：${dirs.join(', ')}`,
    });
  }
  return resolve(target);
}

/** 读取上传文件并做大小校验 */
export function readUploadFile(path: string, maxBytes: number): { data: Buffer; bytes: number } {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch (error) {
    throw new RedmineError('INVALID_ARGUMENT', `无法读取文件：${path}`, {
      hint: error instanceof Error ? error.message : String(error),
    });
  }
  if (!stat.isFile()) {
    throw new RedmineError('INVALID_ARGUMENT', `不是普通文件：${path}`);
  }
  if (stat.size > maxBytes) {
    throw new RedmineError('FILE_TOO_LARGE', `文件 ${stat.size} 字节，超过上限 ${maxBytes}`, {
      hint: '调大 REDMINE_MCP_MAX_UPLOAD_BYTES',
    });
  }
  const data = readFileSync(path);
  return { data, bytes: data.byteLength };
}

/** 写文件（自动建父目录），返回真实路径 */
export function writeDownloadFile(path: string, data: Buffer): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  return path;
}
