import { describe, expect, it } from 'vitest';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { selectTools } from '../../src/tools/registry.js';

const ALL = [
  'discovery',
  'metadata',
  'projects',
  'issues',
  'attachments',
  'wiki',
  'search',
  'reports',
  'admin',
  'cache',
] as const;

const config = {
  transport: 'stdio',
  timezone: 'Asia/Shanghai',
  redmine: {
    baseUrl: 'https://example.com',
    apiKey: 'k',
    apiKeySource: 'env',
    verifyTls: true,
    noProxy: [],
    timeoutMs: 1000,
    concurrency: 1,
    userAgent: 'test',
  },
  http: { host: '127.0.0.1', port: 0, path: '/mcp', allowedHosts: [], corsOrigins: [], trustProxy: false },
  tools: { mode: 'full', toolsets: [...ALL] },
  policy: {
    allowedProjects: [],
    requireConfirm: [],
    confirmSecret: 's',
    confirmTtlSeconds: 60,
    allowedUploadDirs: [],
    allowedDownloadDirs: [],
    maxUploadBytes: 1,
    maxDownloadBytes: 1,
  },
  cache: defaultCacheConfig(),
  reports: {
    outputDir: '/tmp',
    statusAliases: { pending_test: [], completed: [], closed: [] },
    roleFromUserField: { field: '岗位类别', map: {} },
    projects: [],
    members: [],
  },
  log: { level: 'silent', format: 'pretty' },
} as unknown as AppConfig;

const tools = selectTools(config);
const schemaOf = (name: string) => {
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error(`未找到工具 ${name}`);
  return tool.inputSchema;
};

describe('工具参数容错', () => {
  it('项目可以传数字 id', () => {
    const parsed = schemaOf('redmine_list_issues').parse({ project: 32 });
    expect(parsed.project).toBe('32');
  });

  it('工单 id 可以传字符串', () => {
    const parsed = schemaOf('redmine_get_issue').parse({ id: '943290' });
    expect(parsed.id).toBe(943290);
  });

  it('批量 id 支持字符串数组', () => {
    const parsed = schemaOf('redmine_get_issues').parse({ ids: ['1', '2'] });
    expect(parsed.ids).toEqual([1, 2]);
  });

  it('非法 id 仍然报错', () => {
    expect(() => schemaOf('redmine_get_issue').parse({ id: 'abc' })).toThrow();
    expect(() => schemaOf('redmine_get_issue').parse({ id: -1 })).toThrow();
  });
});
