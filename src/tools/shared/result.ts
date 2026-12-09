import type { CallToolResult } from '@modelcontextprotocol/server';
import type { AppContext } from '../../app.js';
import type { ErrorCode, ErrorPayload } from '../../contracts/types.js';
import { RedmineError } from '../../redmine/errors.js';

export function textResult(text: string, structuredContent?: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(structuredContent ? { structuredContent } : {}),
  } as CallToolResult;
}

export function errorResult(
  code: ErrorCode | string,
  message: string,
  hint?: string,
  retryable = false,
  extra?: Partial<ErrorPayload>,
): CallToolResult {
  const payload: ErrorPayload = {
    code: code as ErrorCode,
    message,
    retryable,
    ...(hint ? { hint } : {}),
    ...extra,
  };
  const text = hint ? `${code}: ${message}\n提示：${hint}` : `${code}: ${message}`;
  return {
    isError: true,
    content: [{ type: 'text', text }],
    structuredContent: { error: payload },
  } as CallToolResult;
}

export function toErrorResult(error: unknown, ctx: AppContext): CallToolResult {
  if (error instanceof RedmineError) {
    return errorResult(error.code, error.message, error.hint, error.retryable, {
      ...(error.httpStatus ? { http_status: error.httpStatus } : {}),
      ...(error.details && error.details.length > 0 ? { details: error.details } : {}),
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  ctx.logger.error('tool.error', { error: message });
  return errorResult('UPSTREAM_ERROR', message, '设置 REDMINE_MCP_LOG_LEVEL=debug 查看细节');
}
