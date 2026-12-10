import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppContext, createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { RedmineClient } from '../../src/redmine/client.js';
import type { RedmineError } from '../../src/redmine/errors.js';
import {
  bulkUpdateIssues,
  createIssue,
  deleteIssue,
  normalizeIssueFields,
  updateIssue,
} from '../../src/services/write-service.js';

const BASE = 'https://kb.example.com';

function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    tools: { mode: 'full', toolsets: ['issues'] },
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
      statusAliases: { pending_test: ['待测试'], completed: ['已完成'] },
      projects: [],
      members: [],
    },
    log: { level: 'silent', format: 'pretty' },
    ...overrides,
  };
}

let agent: MockAgent;

function makeContext(config: AppConfig): AppContext {
  const client = new RedmineClient(config.redmine, { dispatcher: agent as unknown as Dispatcher });
  return createAppContext(config, { logger: silentLogger(), client });
}

function issueFixture(id = 1, projectId = 32): Record<string, unknown> {
  return {
    issue: {
      id,
      subject: '样例工单',
      project: { id: projectId, name: 'demo' },
      tracker: { id: 15, name: '任务' },
      status: { id: 1, name: '新建', is_closed: false },
      created_on: '2026-12-09T00:00:00Z',
      updated_on: '2026-12-09T00:00:00Z',
    },
  };
}

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
});

afterEach(async () => {
  await agent.close();
});

describe('normalizeIssueFields', () => {
  it('把别名映射成 *_id，并把 null 转成空串', async () => {
    const ctx = makeContext(testConfig());
    const { fields } = await normalizeIssueFields(
      ctx,
      { assigned_to: null, category: 12, priority: 3, subject: 's' },
      'update',
    );
    expect(fields).toEqual({ assigned_to_id: '', category_id: 12, priority_id: 3, subject: 's' });
  });

  it('nil_fields 转成空串，非可空字段给告警', async () => {
    const ctx = makeContext(testConfig());
    const { fields, warnings } = await normalizeIssueFields(
      ctx,
      { nil_fields: ['assigned_to', 'due_date', 'subject'] },
      'update',
    );
    expect(fields).toEqual({ assigned_to_id: '', due_date: '' });
    expect(warnings.join('\n')).toContain('subject');
  });

  it('更新时丢弃仅创建可用的字段', async () => {
    const ctx = makeContext(testConfig());
    const { fields, warnings } = await normalizeIssueFields(ctx, { watcher_user_ids: [7] }, 'update');
    expect(fields).toEqual({});
    expect(warnings.join('\n')).toContain('redmine_set_issue_watchers');
  });

  it('me 会被解析成当前用户 id', async () => {
    agent
      .get(BASE)
      .intercept({ path: '/users/current.json', method: 'GET' })
      .reply(200, { user: { id: 7, login: 'demo-user' } });
    const ctx = makeContext(testConfig());
    const { fields } = await normalizeIssueFields(ctx, { assigned_to: 'me' }, 'create');
    expect(fields.assigned_to_id).toBe(7);
  });
});

describe('createIssue', () => {
  it('dry_run 只返回请求体，不发请求', async () => {
    const ctx = makeContext(testConfig());
    const outcome = await createIssue(ctx, {
      args: { project: '32', subject: '新工单', description: 'desc' },
      dryRun: true,
    });
    expect(outcome.kind).toBe('dry_run');
    if (outcome.kind === 'dry_run') {
      expect(outcome.payload).toEqual({ issue: { project_id: 32, subject: '新工单', description: 'desc' } });
    }
  });

  it('创建成功后返回 id 与链接', async () => {
    agent
      .get(BASE)
      .intercept({ path: '/issues.json', method: 'POST' })
      .reply(201, { issue: { id: 100007 } });
    const ctx = makeContext(testConfig());
    const outcome = await createIssue(ctx, { args: { project: '32', subject: '新工单' } });
    expect(outcome.kind).toBe('applied');
    if (outcome.kind === 'applied') {
      expect(outcome.value.id).toBe(100007);
      expect(outcome.value.url).toBe(`${BASE}/issues/100007`);
    }
  });

  it('项目不在白名单时拒绝', async () => {
    const ctx = makeContext(
      testConfig({
        policy: { ...testConfig().policy, allowedProjects: ['999'] },
      }),
    );
    const error = (await createIssue(ctx, { args: { project: '32', subject: 'x' } }).catch(
      (caught: unknown) => caught,
    )) as RedmineError;
    expect(error.code).toBe('POLICY_DENIED');
  });

  it('缺少 subject 时报 INVALID_ARGUMENT', async () => {
    const ctx = makeContext(testConfig());
    const error = (await createIssue(ctx, { args: { project: '32' } }).catch(
      (caught: unknown) => caught,
    )) as RedmineError;
    expect(error.code).toBe('INVALID_ARGUMENT');
  });
});

describe('updateIssue', () => {
  it('清空字段以空串写入请求体', async () => {
    let sentBody = '';
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'GET' }).reply(200, issueFixture(1));
    agent
      .get(BASE)
      .intercept({ path: '/issues/1.json', method: 'PUT' })
      .reply((options) => {
        sentBody = String(options.body ?? '');
        return { statusCode: 204, data: '' };
      });

    const ctx = makeContext(testConfig());
    const outcome = await updateIssue(ctx, { id: 1, args: { nil_fields: ['assigned_to'] } });
    expect(outcome.kind).toBe('applied');
    expect(JSON.parse(sentBody)).toEqual({ issue: { assigned_to_id: '' } });
  });

  it('没有任何可更新字段时报 INVALID_ARGUMENT', async () => {
    const ctx = makeContext(testConfig());
    const error = (await updateIssue(ctx, { id: 1, args: {} }).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('INVALID_ARGUMENT');
  });
});

describe('deleteIssue 与确认令牌', () => {
  it('要求确认时先返回 confirmation，且不发 DELETE', async () => {
    const ctx = makeContext(testConfig({ policy: { ...testConfig().policy, requireConfirm: ['delete'] } }));
    const outcome = await deleteIssue(ctx, { id: 1 });
    expect(outcome.kind).toBe('confirmation');
    if (outcome.kind === 'confirmation') {
      expect(outcome.confirmation.action).toBe('delete');
      expect(outcome.confirmation.preview).toContain('#1');
    }
  });

  it('带错误令牌时报 CONFIRM_INVALID', async () => {
    const ctx = makeContext(testConfig({ policy: { ...testConfig().policy, requireConfirm: ['delete'] } }));
    const error = (await deleteIssue(ctx, { id: 1, confirmToken: 'bad.token' }).catch(
      (caught: unknown) => caught,
    )) as RedmineError;
    expect(error.code).toBe('CONFIRM_INVALID');
  });

  it('带正确令牌时执行删除', async () => {
    const config = testConfig({ policy: { ...testConfig().policy, requireConfirm: ['delete'] } });
    const ctx = makeContext(config);
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'GET' }).reply(200, issueFixture(1));
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'DELETE' }).reply(204, '');

    const first = await deleteIssue(ctx, { id: 1 });
    expect(first.kind).toBe('confirmation');
    if (first.kind !== 'confirmation') return;

    const second = await deleteIssue(ctx, { id: 1, confirmToken: first.confirmation.token });
    expect(second.kind).toBe('applied');
  });

  it('未要求确认时直接删除', async () => {
    const ctx = makeContext(testConfig());
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'GET' }).reply(200, issueFixture(1));
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'DELETE' }).reply(204, '');
    const outcome = await deleteIssue(ctx, { id: 1 });
    expect(outcome.kind).toBe('applied');
  });
});

describe('bulkUpdateIssues', () => {
  it('超过 50 条直接拒绝', async () => {
    const ctx = makeContext(testConfig());
    const ids = Array.from({ length: 51 }, (_, index) => index + 1);
    const error = (await bulkUpdateIssues(ctx, { ids, args: { status: 5 } }).catch(
      (caught: unknown) => caught,
    )) as RedmineError;
    expect(error.code).toBe('INVALID_ARGUMENT');
  });

  it('部分成功时返回 failed 明细', async () => {
    const ctx = makeContext(testConfig());
    agent.get(BASE).intercept({ path: '/issues/1.json', method: 'PUT' }).reply(204, '');
    agent.get(BASE).intercept({ path: '/issues/2.json', method: 'PUT' }).reply(403, '');
    const outcome = await bulkUpdateIssues(ctx, { ids: [1, 2], args: { status: 5 }, concurrency: 1 });
    expect(outcome.kind).toBe('applied');
    if (outcome.kind === 'applied') {
      expect(outcome.value.updated).toEqual([1]);
      expect(outcome.value.failed.map((item) => item.id)).toEqual([2]);
      expect(outcome.value.failed[0]?.code).toBe('PERMISSION_DENIED');
    }
  });
});
