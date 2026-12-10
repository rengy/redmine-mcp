import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppContext, createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { RedmineClient } from '../../src/redmine/client.js';
import {
  closeAllCaches,
  loadUsers,
  resolveRolesFromUserField,
  userFieldOptions,
} from '../../src/services/cache-service.js';

const BASE = 'https://kb.example.com';
let agent: MockAgent;
let dir: string;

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
    tools: { mode: 'read-only', toolsets: ['metadata'] },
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
    cache: defaultCacheConfig({ metadataTtlSeconds: 0, path: dir }),
    reports: {
      outputDir: '/tmp',
      statusAliases: { pending_test: ['待测试'], completed: ['已完成'], closed: ['已完成', '已拒绝'] },
      roleFromUserField: { field: '岗位类别', map: { 研发: '研发', 开发: '研发', 测试: '测试' } },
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

function userPayload(id: number, login: string, post: string): unknown {
  return {
    user: {
      id,
      login,
      firstname: 'x',
      lastname: 'y',
      display_name: `${login}-name`,
      custom_fields: [
        { id: 67, name: '岗位类别', value: post },
        { id: 15, name: '部门', value: '' },
      ],
    },
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'redmine-mcp-users-'));
  agent = new MockAgent();
  agent.disableNetConnect();
  await closeAllCaches();
});

afterEach(async () => {
  await agent.close();
  await closeAllCaches();
});

describe('用户缓存', () => {
  it('首次读取走接口，之后命中缓存', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: '/users/9.json', method: 'GET' })
      .reply(200, userPayload(9, 'tester', '测试'));

    const first = await loadUsers(ctx, [9]);
    expect(first.get(9)?.fields.岗位类别).toBe('测试');

    // 第二次不应再发请求：MockAgent 没有第二个拦截器，若再请求会抛错
    const second = await loadUsers(ctx, [9]);
    expect(second.get(9)?.login).toBe('tester');
  });

  it('接口失败时不抛出，返回空映射', async () => {
    const ctx = makeContext();
    agent.get(BASE).intercept({ path: '/users/404.json', method: 'GET' }).reply(404, '');
    const users = await loadUsers(ctx, [404]);
    expect(users.size).toBe(0);
  });
});

describe('岗位类别 → 角色', () => {
  it('按映射表解析，未命中的值不计入', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: '/users/7.json', method: 'GET' })
      .reply(200, userPayload(7, 'dev', '研发'));
    agent
      .get(BASE)
      .intercept({ path: '/users/8.json', method: 'GET' })
      .reply(200, userPayload(8, 'qa', '测试'));
    agent
      .get(BASE)
      .intercept({ path: '/users/10.json', method: 'GET' })
      .reply(200, userPayload(10, 'pm', '产品'));

    const roles = await resolveRolesFromUserField(ctx, [7, 8, 10]);
    expect(roles.get(7)).toBe('研发');
    expect(roles.get(8)).toBe('测试');
    expect(roles.has(10)).toBe(false);
  });

  it('映射表可配置（开发→研发）', async () => {
    const config = testConfig();
    config.reports.roleFromUserField.map = { 开发: '研发' };
    const ctx = makeContext(config);
    agent
      .get(BASE)
      .intercept({ path: '/users/11.json', method: 'GET' })
      .reply(200, userPayload(11, 'dev2', '开发'));
    const roles = await resolveRolesFromUserField(ctx, [11]);
    expect(roles.get(11)).toBe('研发');
  });
});

describe('可选值双来源', () => {
  it('管理员接口 403 时降级为观测值', async () => {
    const ctx = makeContext();
    agent.get(BASE).intercept({ path: '/custom_fields.json', method: 'GET' }).reply(403, '');
    agent
      .get(BASE)
      .intercept({ path: '/users/7.json', method: 'GET' })
      .reply(200, userPayload(7, 'dev', '研发'));
    agent
      .get(BASE)
      .intercept({ path: '/users/8.json', method: 'GET' })
      .reply(200, userPayload(8, 'qa', '测试'));

    await loadUsers(ctx, [7, 8]);
    const options = await userFieldOptions(ctx, '岗位类别');
    expect(options.source).toBe('observed');
    expect(options.values.sort()).toEqual(['测试', '研发'].sort());
    expect(options.note).toContain('非权威');
  });

  it('管理员可读时用接口的 possible_values', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: '/custom_fields.json', method: 'GET' })
      .reply(200, {
        custom_fields: [
          {
            id: 67,
            name: '岗位类别',
            customized_type: 'user',
            field_format: 'list',
            possible_values: [{ value: '研发' }, { value: '测试' }, { value: '产品' }],
          },
        ],
      });

    const options = await userFieldOptions(ctx, '岗位类别');
    expect(options.source).toBe('api');
    expect(options.values).toEqual(['研发', '测试', '产品']);
  });

  it('结果会缓存，第二次不再请求接口', async () => {
    const ctx = makeContext();
    agent.get(BASE).intercept({ path: '/custom_fields.json', method: 'GET' }).reply(403, '');
    const first = await userFieldOptions(ctx, '岗位类别');
    expect(first.source).toBe('unknown');

    const second = await userFieldOptions(ctx, '岗位类别');
    expect(second.cached_at).toBe(first.cached_at);
  });
});
