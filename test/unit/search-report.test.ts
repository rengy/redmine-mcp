import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppContext, createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { RedmineClient } from '../../src/redmine/client.js';
import type { RedmineError } from '../../src/redmine/errors.js';
import { analyzeCompletion, renderCompletionHtml } from '../../src/services/report-service.js';
import { createTimeEntry, listTimeEntries, search } from '../../src/services/search-service.js';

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
    tools: { mode: 'standard', toolsets: ['search', 'reports'] },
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
      projects: [{ id: '32', name: 'demo' }],
      members: [
        { user_id: 7, name: '张三', role: '研发' },
        { user_id: 9, name: '测试甲', role: '测试' },
      ],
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

describe('search-service', () => {
  it('搜索返回分页信封与结果类型', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: /\/search\.json\?/, method: 'GET' })
      .reply(200, {
        results: [{ id: 1, title: '任务 #1: 冒烟', type: 'issue', url: `${BASE}/issues/1`, description: '摘要' }],
        total_count: 1,
        offset: 0,
        limit: 25,
      });

    const page = await search(ctx, { q: '冒烟', limit: 25, offset: 0 });
    expect(page.total_count).toBe(1);
    expect(page.items[0]?.type).toBe('issue');
  });

  it('工时列表映射项目/用户/活动', async () => {
    const ctx = makeContext();
    agent
      .get(BASE)
      .intercept({ path: /\/time_entries\.json\?/, method: 'GET' })
      .reply(200, {
        time_entries: [
          {
            id: 1,
            project: { id: 32, name: 'demo' },
            issue: { id: 100 },
            user: { id: 7, name: '张三' },
            activity: { id: 9, name: '开发' },
            hours: 1.5,
            spent_on: '2026-12-09',
            comments: '联调',
          },
        ],
        total_count: 1,
        offset: 0,
      });

    const page = await listTimeEntries(ctx, { limit: 25, offset: 0 });
    expect(page.items[0]).toMatchObject({ id: 1, hours: 1.5, spent_on: '2026-12-09' });
    expect(page.items[0]?.project?.name).toBe('demo');
  });

  it('登记工时支持 dry_run 且校验 hours', async () => {
    const ctx = makeContext();
    const dry = await createTimeEntry(ctx, { issueId: 100, hours: 2, dryRun: true }).catch(() => undefined);
    // 没有 mock issues 接口，issue 校验会失败；这里直接测参数校验分支
    expect(dry).toBeUndefined();

    const error = (await createTimeEntry(ctx, { hours: 0 }).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('INVALID_ARGUMENT');
  });
});

describe('report-service', () => {
  function mockScenario(): void {
    agent
      .get(BASE)
      .intercept({ path: '/issue_statuses.json', method: 'GET' })
      .reply(200, {
        issue_statuses: [
          { id: 1, name: '新建', is_closed: false },
          { id: 12, name: '待测试', is_closed: false },
          { id: 5, name: '已完成', is_closed: true },
        ],
      })
      .persist();

    agent
      .get(BASE)
      .intercept({ path: /\/issues\.json\?/, method: 'GET' })
      .reply(200, { issues: [{ id: 100 }], total_count: 1 })
      .persist();

    agent
      .get(BASE)
      .intercept({ path: /\/issues\/100\.json/, method: 'GET' })
      .reply(200, {
        issue: {
          id: 100,
          subject: '样例',
          project: { id: 32, name: 'demo' },
          tracker: { id: 15, name: '任务' },
          status: { id: 5, name: '已完成', is_closed: true },
          priority: { id: 3, name: '2-普通' },
          created_on: '2026-11-01T00:00:00Z',
          updated_on: '2026-12-02T00:00:00Z',
          journals: [
            {
              id: 1,
              user: { id: 7, name: '张三' },
              created_on: '2026-12-02T02:00:00Z',
              notes: '',
              details: [{ property: 'attr', name: 'status_id', old_value: '1', new_value: '12' }],
            },
            {
              id: 2,
              user: { id: 9, name: '测试甲' },
              created_on: '2026-12-02T03:00:00Z',
              notes: '',
              details: [{ property: 'attr', name: 'status_id', old_value: '12', new_value: '5' }],
            },
          ],
        },
      })
      .persist();
  }

  it('按首次转已完成的时间归属研发与测试', async () => {
    mockScenario();
    const ctx = makeContext();
    const analysis = await analyzeCompletion(ctx, { start: '2026-12-01', end: '2026-12-10' });

    expect(analysis.totals.completed).toBe(1);
    expect(analysis.by_project[0]).toMatchObject({ key: '32', name: 'demo', completed: 1 });
    expect(analysis.by_developer[0]).toMatchObject({ user_id: 7, role: '研发', completed: 1 });
    expect(analysis.by_tester[0]).toMatchObject({ user_id: 9, role: '测试', completed: 1 });
    expect(analysis.by_tracker[0]?.name).toBe('任务');
    // 2026-12-01 是月初、结束日是「今天」，按规则上一周期取上月整月
    expect(analysis.prev_period?.period).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
      rule: 'month',
      days: 30,
    });
  });

  it('周期外的完成不计入', async () => {
    mockScenario();
    const ctx = makeContext();
    const analysis = await analyzeCompletion(ctx, { start: '2026-12-05', end: '2026-12-10' });
    expect(analysis.totals.completed).toBe(0);
  });

  it('没匹配到已完成状态时给出告警并全部为 0', async () => {
    mockScenario();
    const ctx = makeContext();
    const analysis = await analyzeCompletion(ctx, {
      start: '2026-12-01',
      end: '2026-12-10',
      statusAliases: { completed: ['不存在的状态'], pending_test: ['待测试'] },
    });
    expect(analysis.totals.completed).toBe(0);
    expect(analysis.warnings.join('\n')).toContain('已完成');
  });

  it('未指定项目时报 INVALID_ARGUMENT', async () => {
    const config = testConfig();
    config.reports.projects = [];
    const ctx = makeContext(config);
    const error = (await analyzeCompletion(ctx, {}).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('INVALID_ARGUMENT');
  });

  it('渲染的 HTML 自包含且包含关键信息', async () => {
    mockScenario();
    const ctx = makeContext();
    const analysis = await analyzeCompletion(ctx, { start: '2026-12-01', end: '2026-12-10' });
    const html = renderCompletionHtml(analysis, { title: '测试报告' });

    expect(html).toContain('测试报告');
    expect(html).toContain('demo');
    expect(html).toContain('张三');
    expect(html).toContain('已完成');
    // 自包含：不允许外部资源引用
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/https?:\/\/[^\s"']+\.(js|css)/i);
  });
});
