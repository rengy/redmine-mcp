import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RedmineConfig } from '../../src/config/schema.js';
import { RedmineClient } from '../../src/redmine/client.js';
import { RedmineError } from '../../src/redmine/errors.js';

const config: RedmineConfig = {
  baseUrl: 'https://kb.example.com',
  apiKey: 'test-key',
  apiKeySource: 'env',
  verifyTls: true,
  noProxy: [],
  timeoutMs: 5_000,
  concurrency: 2,
  userAgent: 'redmine-mcp-test/0.0.0',
};

let agent: MockAgent;
let client: RedmineClient;

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
  client = new RedmineClient(config, { dispatcher: agent as unknown as Dispatcher });
});

afterEach(async () => {
  await agent.close();
});

function pool() {
  return agent.get('https://kb.example.com');
}

describe('RedmineClient', () => {
  it('发送 API Key 头并解析 JSON', async () => {
    let seenHeaders: Record<string, unknown> = {};
    pool()
      .intercept({ path: '/users/current.json', method: 'GET' })
      .reply((options) => {
        seenHeaders = options.headers as Record<string, unknown>;
        return { statusCode: 200, data: { user: { id: 7, login: 'demo-user' } } };
      });

    const payload = await client.getJson<{ user: { id: number } }>('/users/current.json');
    expect(payload.user.id).toBe(7);
    expect(seenHeaders['x-redmine-api-key']).toBe('test-key');
    expect(String(seenHeaders.accept)).toContain('application/json');
  });

  it('把 422 的 errors[] 映射成 VALIDATION_ERROR 详情', async () => {
    pool()
      .intercept({ path: '/issues.json', method: 'POST' })
      .reply(422, { errors: ['主题 不能为空字符', '项目 不能为空字符'] });

    const error = await client.postJson('/issues.json', { issue: {} }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RedmineError);
    const redmineError = error as RedmineError;
    expect(redmineError.code).toBe('VALIDATION_ERROR');
    expect(redmineError.details).toEqual(['主题 不能为空字符', '项目 不能为空字符']);
    expect(redmineError.retryable).toBe(false);
  });

  it('401 映射为 AUTH_FAILED 且不重试', async () => {
    pool().intercept({ path: '/issues.json', method: 'GET' }).reply(401, '').times(1);
    const error = (await client.getJson('/issues.json').catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('AUTH_FAILED');
    expect(error.retryable).toBe(false);
  });

  it('302 到登录页也映射为 AUTH_FAILED', async () => {
    pool()
      .intercept({ path: '/issues.json', method: 'GET' })
      .reply(302, '', { headers: { location: 'https://kb.example.com/login?back_url=/' } });
    const error = (await client.getJson('/issues.json').catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('AUTH_FAILED');
    expect(error.message).toContain('重定向');
  });

  it('403 映射为 PERMISSION_DENIED', async () => {
    pool().intercept({ path: '/custom_fields.json', method: 'GET' }).reply(403, '');
    const error = (await client.getJson('/custom_fields.json').catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('PERMISSION_DENIED');
  });

  it('GET 遇到 5xx 会重试后成功', async () => {
    pool().intercept({ path: '/trackers.json', method: 'GET' }).reply(503, '').times(1);
    pool().intercept({ path: '/trackers.json', method: 'GET' }).reply(200, { trackers: [] });
    const payload = await client.getJson<{ trackers: unknown[] }>('/trackers.json');
    expect(payload.trackers).toEqual([]);
  });

  it('写请求不重试', async () => {
    pool().intercept({ path: '/issues.json', method: 'POST' }).reply(503, '').times(1);
    const error = (await client
      .postJson('/issues.json', { issue: {} })
      .catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('SERVER_ERROR');
    expect(error.retryable).toBe(true);
  });

  it('DELETE 允许空体', async () => {
    pool().intercept({ path: '/issues/1.json', method: 'DELETE' }).reply(204, '');
    const result = await client.deleteJson('/issues/1.json');
    expect(result).toBeUndefined();
  });
});
