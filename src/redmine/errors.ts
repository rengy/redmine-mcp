export type RedmineErrorCode =
  | 'AUTH_FAILED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'CONFIG_ERROR'
  | 'INVALID_ARGUMENT'
  | 'POLICY_DENIED'
  | 'CONFIRM_REQUIRED'
  | 'CONFIRM_INVALID'
  | 'UNSUPPORTED_VERSION'
  | 'FILE_TOO_LARGE'
  | 'UPSTREAM_ERROR';

export class RedmineError extends Error {
  readonly code: RedmineErrorCode;
  readonly hint?: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly details?: string[];
  /** 429 时服务端建议的等待时间 */
  readonly retryAfterMs?: number;

  constructor(
    code: RedmineErrorCode,
    message: string,
    options: {
      hint?: string;
      retryable?: boolean;
      httpStatus?: number;
      details?: string[];
      retryAfterMs?: number;
    } = {},
  ) {
    super(message);
    this.name = 'RedmineError';
    this.code = code;
    this.hint = options.hint;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus;
    this.details = options.details;
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
  }

  toPayload(): {
    code: RedmineErrorCode;
    message: string;
    hint?: string;
    retryable: boolean;
    http_status?: number;
    details?: string[];
  } {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      retryable: this.retryable,
      ...(this.httpStatus ? { http_status: this.httpStatus } : {}),
      ...(this.details && this.details.length > 0 ? { details: this.details } : {}),
    };
  }
}

/** Redmine 422 body: {"errors":["主题 不能为空字符", ...]} */
export function parseValidationErrors(bodyText: string): string[] {
  if (!bodyText) return [];
  try {
    const parsed = JSON.parse(bodyText) as { errors?: unknown; error?: unknown };
    if (Array.isArray(parsed.errors)) return parsed.errors.map((item) => String(item));
    if (typeof parsed.errors === 'string') return [parsed.errors];
    if (typeof parsed.error === 'string') return [parsed.error];
  } catch {
    // 非 JSON（例如 500 的 HTML 错误页）走片段兜底
  }
  return [];
}

function snippet(bodyText: string): string {
  return bodyText.replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function mapHttpError(status: number, bodyText: string, url: string): RedmineError {
  const details = parseValidationErrors(bodyText);
  const tail = snippet(bodyText);

  if (status === 401) {
    return new RedmineError('AUTH_FAILED', '认证失败（401）', {
      hint: '检查 REDMINE_MCP_API_KEY / REDMINE_API_SK 是否有效；Redmine 侧需开启「REST web service」',
      httpStatus: status,
    });
  }
  if (status === 403) {
    return new RedmineError('PERMISSION_DENIED', '权限不足（403）', {
      hint: details[0] ?? '当前账号无权访问该资源；custom_fields 等接口还需要管理员权限',
      httpStatus: status,
      ...(details.length > 0 ? { details } : {}),
    });
  }
  if (status === 404) {
    return new RedmineError('NOT_FOUND', '资源不存在（404）', {
      hint: '检查 id 是否正确；versions / issue_categories / memberships 必须走 /projects/:id/... 嵌套路由',
      httpStatus: status,
    });
  }
  if (status === 409) {
    return new RedmineError('CONFLICT', '版本冲突（409）', {
      hint: 'lock_version 或 wiki 版本不匹配，请重新读取最新数据后重试',
      httpStatus: status,
    });
  }
  if (status === 422) {
    return new RedmineError('VALIDATION_ERROR', '参数校验失败（422）', {
      hint: details[0] ?? tail ?? '检查必填字段与可选值',
      httpStatus: status,
      ...(details.length > 0 ? { details } : {}),
    });
  }
  if (status === 429) {
    return new RedmineError('RATE_LIMITED', '请求过于频繁（429）', {
      hint: '稍后重试；可下调 REDMINE_MCP_CONCURRENCY',
      retryable: true,
      httpStatus: status,
    });
  }
  if (status >= 500) {
    return new RedmineError('SERVER_ERROR', `Redmine 服务端错误（${status}）`, {
      hint: tail || '稍后重试；持续失败请联系 Redmine 管理员',
      retryable: true,
      httpStatus: status,
    });
  }
  return new RedmineError('UPSTREAM_ERROR', `未预期的响应（${status}）`, {
    hint: tail || url,
    httpStatus: status,
  });
}

export function mapTransportError(error: unknown, url: string, timeoutMs: number): RedmineError {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|aborted/i.test(message)) {
    return new RedmineError('TIMEOUT', `请求超时（${timeoutMs}ms）`, {
      hint: '调大 REDMINE_MCP_TIMEOUT_MS，或检查网络/代理',
      retryable: true,
    });
  }
  if (/certificate|self.signed|CERT_|UNABLE_TO_VERIFY|ERR_TLS/i.test(message)) {
    return new RedmineError('CONFIG_ERROR', `TLS 证书校验失败：${url}`, {
      hint: '配置 REDMINE_MCP_CA_FILE 指向企业根证书，或（仅测试）设置 REDMINE_MCP_VERIFY_TLS=false',
    });
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EPIPE|socket hang up/i.test(message)) {
    return new RedmineError('NETWORK_ERROR', `无法连接 ${url}`, {
      hint: message,
      retryable: true,
    });
  }
  return new RedmineError('NETWORK_ERROR', `请求发送失败：${url}`, { hint: message, retryable: true });
}
