import { Agent, type Dispatcher, ProxyAgent, request } from 'undici';
import type { RedmineConfig } from '../config/schema.js';
import { sleep } from '../infra/async.js';
import type { Logger } from '../infra/logger.js';
import { mapHttpError, mapTransportError, RedmineError } from './errors.js';

export type QueryValue = string | number | boolean | readonly string[] | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: Record<string, QueryValue>;
  /** JSON 体。可空字段的清空必须在 service 层已转成 ""，禁止传 null */
  body?: unknown;
  timeoutMs?: number;
  /** DELETE / 204 场景允许空体 */
  allowEmpty?: boolean;
}

export interface RedmineResult<T> {
  status: number;
  data: T;
  durationMs: number;
}

/** 只对读请求重试；写请求重试可能造成重复创建 */
const MAX_READ_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 300;

function serializeQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      const joined = value.map((item) => String(item)).join(',');
      if (joined) params.set(key, joined);
      continue;
    }
    params.set(key, String(value));
  }
  const rendered = params.toString();
  return rendered ? `?${rendered}` : '';
}

function bypassProxy(url: string, noProxy: string[]): boolean {
  if (noProxy.length === 0) return false;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return noProxy.some((entry) => {
    const rule = entry.trim().toLowerCase();
    if (!rule) return false;
    if (rule === '*') return true;
    const bare = rule.replace(/^\*?\.?/, '');
    const hostname = host.toLowerCase();
    return hostname === bare || hostname.endsWith(`.${bare}`);
  });
}

export class RedmineClient {
  readonly config: RedmineConfig;
  private readonly logger?: Logger;
  private agent?: Dispatcher;

  constructor(config: RedmineConfig, options: { logger?: Logger; dispatcher?: Dispatcher } = {}) {
    this.config = config;
    this.logger = options.logger;
    if (options.dispatcher) this.agent = options.dispatcher;
  }

  private dispatcher(url: string): Dispatcher {
    if (this.agent) return this.agent;
    const connect = {
      rejectUnauthorized: this.config.verifyTls,
      ...(this.config.caFile ? { ca: this.config.caFile } : {}),
    };
    if (this.config.proxy && !bypassProxy(url, this.config.noProxy)) {
      this.agent = new ProxyAgent({ uri: this.config.proxy, requestTls: connect });
    } else {
      this.agent = new Agent({ connect, keepAliveTimeout: 30_000 });
    }
    return this.agent;
  }

  private headers(withBody: boolean): Record<string, string> {
    return {
      accept: 'application/json',
      'user-agent': this.config.userAgent,
      'x-redmine-api-key': this.config.apiKey,
      ...(withBody ? { 'content-type': 'application/json' } : {}),
    };
  }

  private async attempt<T>(path: string, options: RequestOptions): Promise<RedmineResult<T>> {
    const url = `${this.config.baseUrl}${path}${serializeQuery(options.query)}`;
    const method = options.method ?? 'GET';
    const timeoutMs = options.timeoutMs ?? this.config.timeoutMs;
    const startedAt = Date.now();
    let response: Dispatcher.ResponseData;
    try {
      response = await request(url, {
        method,
        headers: this.headers(options.body !== undefined),
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        dispatcher: this.dispatcher(url),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw mapTransportError(error, url, timeoutMs);
    }

    const text = await response.body.text();
    const durationMs = Date.now() - startedAt;

    // Redmine 未认证时会 302 到 /login，而不是 401
    if (response.statusCode >= 300 && response.statusCode < 400) {
      const location = String(response.headers.location ?? '');
      throw new RedmineError('AUTH_FAILED', '认证失败（被重定向到登录页）', {
        hint: /login/i.test(location)
          ? 'API Key 无效或未开启 REST web service；检查 REDMINE_MCP_API_KEY'
          : `未预期的重定向：${location}`,
        httpStatus: response.statusCode,
      });
    }

    if (response.statusCode >= 400) {
      const mapped = mapHttpError(response.statusCode, text, url);
      this.logger?.debug('redmine.http_error', {
        method,
        path,
        status: response.statusCode,
        code: mapped.code,
        duration_ms: durationMs,
      });
      throw mapped;
    }

    this.logger?.debug('redmine.http', { method, path, status: response.statusCode, duration_ms: durationMs });

    if (!text) {
      return { status: response.statusCode, data: undefined as T, durationMs };
    }
    try {
      return { status: response.statusCode, data: JSON.parse(text) as T, durationMs };
    } catch {
      throw new RedmineError('UPSTREAM_ERROR', `返回的不是 JSON：${path}`, {
        hint: text.slice(0, 120),
        httpStatus: response.statusCode,
      });
    }
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<RedmineResult<T>> {
    const method = options.method ?? 'GET';
    const maxAttempts = method === 'GET' ? MAX_READ_ATTEMPTS : 1;
    let lastError: unknown;
    for (let attemptNo = 1; attemptNo <= maxAttempts; attemptNo += 1) {
      try {
        return await this.attempt<T>(path, options);
      } catch (error) {
        lastError = error;
        const retryable = error instanceof RedmineError && error.retryable;
        if (!retryable || attemptNo >= maxAttempts) break;
        const hinted = error instanceof RedmineError ? error.retryAfterMs : undefined;
        const delay = hinted ?? BASE_BACKOFF_MS * 2 ** (attemptNo - 1);
        this.logger?.debug('redmine.retry', { path, attempt: attemptNo, delay_ms: delay });
        await sleep(delay);
      }
    }
    throw lastError instanceof Error ? lastError : new RedmineError('UPSTREAM_ERROR', String(lastError));
  }

  async getJson<T>(path: string, query?: Record<string, QueryValue>, options: RequestOptions = {}): Promise<T> {
    const result = await this.request<T>(path, { ...options, method: 'GET', ...(query ? { query } : {}) });
    return result.data;
  }

  async postJson<T>(path: string, body: unknown, query?: Record<string, QueryValue>): Promise<T> {
    const result = await this.request<T>(path, { method: 'POST', body, ...(query ? { query } : {}) });
    return result.data;
  }

  async putJson<T>(path: string, body: unknown, query?: Record<string, QueryValue>): Promise<T> {
    const result = await this.request<T>(path, { method: 'PUT', body, ...(query ? { query } : {}) });
    return result.data;
  }

  async deleteJson<T>(path: string): Promise<T> {
    const result = await this.request<T>(path, { method: 'DELETE', allowEmpty: true });
    return result.data;
  }

  async close(): Promise<void> {
    if (this.agent) {
      await this.agent.close();
      this.agent = undefined;
    }
  }
}
