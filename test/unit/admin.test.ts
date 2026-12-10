import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppContext, createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { RedmineClient } from '../../src/redmine/client.js';
import type { RedmineError } from '../../src/redmine/errors.js';
import { listCustomFields } from '../../src/services/meta-service.js';
import { listQueries } from '../../src/services/search-service.js';
import { listCustomFieldsTool } from '../../src/tools/admin/list-custom-fields.js';

const BASE = 'https://kb.example.com';

let agent: MockAgent;

function testConfig(): AppConfig {
  return {
    transport: 'stdio',
    timezone: 'Asia/Shanghai',
    redmine: {
      baseUrl: BASE,
      apiKey: 'k',
      apiKeySource: 'env',
      verifyTls: true,
      noProxy: [],
      timeoutMs: 5_000,
      concurrency: 2,
      userAgent: 'test/0.0.0',
    },
    http: {
      host: '127.0.0.1',
      port: 0,
      path: '/mcp',
      allowedHosts: [],
      corsOrigins: [],
      trustProxy: false,
    },
    tools: { mode: 'read-only', toolsets: ['admin'] },
    policy: {
      allowedProjects: [],
      requireConfirm: [],
      confirmSecret: 'secret',
      confirmTtlSeconds: 120,
      allowedUploadDirs: [],
      allowedDownloadDirs: ['/tmp'],
      maxUploadBytes: 1024,
      maxDownloadBytes: 1024,
    },
    cache: defaultCacheConfig({ metadataTtlSeconds: 0, maxEntries: 10, enabled: false }),
    reports: {
      outputDir: '/tmp',
      statusAliases: { pending_test: [], completed: [] },
      projects: [],
      members: [],
    },
    log: { level: 'silent', format: 'pretty' },
  };
}

function makeContext(config = testConfig()): AppContext {
  const client = new RedmineClient(config.redmine, { dispatcher: agent as unknown as Dispatcher });
  return createAppContext(config, { logger: silentLogger(), client });
}

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
});

afterEach(async () => {
  await agent.close();
});

describe('admin: 自定义字段', () => {
  it('管理员可读时映射字段与可选值', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: '/custom_fields.json', method: 'GET' })
      .reply(200, {
        custom_fields: [
          {
            id: 14,
            name: '来源',
            customized_type: 'issue',
            field_format: 'list',
            is_required: false,
            is_for_all: true,
            possible_values: [{ value: '客户' }, { value: '内部' }],
          },
          { id: 15, name: '部门', customized_type: 'user', field_format: 'string' },
        ],
      });

    const page = await listCustomFields(ctx, { customizedType: 'issue' });
    expect(page.total_count).toBe(1);
    expect(page.items[0]?.name).toBe('来源');
    expect(page.items[0]?.possible_values?.map((item) => item.value)).toEqual(['客户', '内部']);
  });

  it('非管理员 403 时工具降级为 supported:false 而不是报错', async () => {
    agent.get(BASE).intercept({ path: '/custom_fields.json', method: 'GET' }).reply(403, '');
    const ctx = makeContext();

    const result = (await listCustomFieldsTool.handler({}, ctx)) as {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
    };
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent?.supported).toBe(false);
    expect(String(result.structuredContent?.reason)).toContain('管理员');
  });

  it('服务层仍抛 PERMISSION_DENIED（降级在工具层做）', async () => {
    agent.get(BASE).intercept({ path: '/custom_fields.json', method: 'GET' }).reply(403, '');
    const ctx = makeContext();
    const error = (await listCustomFields(ctx).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('PERMISSION_DENIED');
  });
});

describe('admin: 保存的查询', () => {
  it('映射查询元数据', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: /\/queries\.json\?/, method: 'GET' })
      .reply(200, {
        queries: [{ id: 874, name: '0118 - 媒资管理', is_public: true, project_id: 620 }],
        total_count: 1,
        offset: 0,
      });

    const page = await listQueries(ctx, { limit: 25, offset: 0 });
    expect(page.total_count).toBe(1);
    expect(page.items[0]).toMatchObject({ id: 874, is_public: true, project_id: 620 });
  });
});
