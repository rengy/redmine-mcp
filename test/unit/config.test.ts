import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/load.js';

const emptyCwd = '/tmp/redmine-mcp-test-cwd';

describe('loadConfig', () => {
  it('环境变量优先于默认值，并识别兼容变量', () => {
    const { config, problems } = loadConfig(
      {},
      {
        env: { REDMINE_API_URL: 'https://kb.example.com/', REDMINE_API_SK: 'legacy-key' },
        cwd: emptyCwd,
      },
    );

    expect(problems.filter((problem) => problem.severity === 'error')).toHaveLength(0);
    expect(config.redmine.baseUrl).toBe('https://kb.example.com');
    expect(config.redmine.apiKey).toBe('legacy-key');
    expect(config.redmine.apiKeySource).toBe('legacy-env');
    expect(config.tools.mode).toBe('standard');
    expect(config.tools.toolsets).not.toContain('admin');
  });

  it('专用变量优先于兼容变量', () => {
    const { config } = loadConfig(
      {},
      {
        env: {
          REDMINE_API_URL: 'https://legacy.example.com',
          REDMINE_API_SK: 'legacy-key',
          REDMINE_MCP_BASE_URL: 'https://mcp.example.com',
          REDMINE_MCP_API_KEY: 'mcp-key',
        },
        cwd: emptyCwd,
      },
    );
    expect(config.redmine.baseUrl).toBe('https://mcp.example.com');
    expect(config.redmine.apiKey).toBe('mcp-key');
    expect(config.redmine.apiKeySource).toBe('env');
  });

  it('CLI 覆盖环境变量', () => {
    const { config } = loadConfig(
      { mode: 'read-only', concurrency: 2, noCache: true },
      {
        env: {
          REDMINE_MCP_BASE_URL: 'https://kb.example.com',
          REDMINE_MCP_API_KEY: 'k',
          REDMINE_MCP_MODE: 'full',
          REDMINE_MCP_CONCURRENCY: '8',
        },
        cwd: emptyCwd,
      },
    );
    expect(config.tools.mode).toBe('read-only');
    expect(config.redmine.concurrency).toBe(2);
    expect(config.cache.metadataTtlSeconds).toBe(0);
  });

  it('收集配置问题而不是提前抛出', () => {
    const { problems } = loadConfig(
      {},
      {
        env: { REDMINE_MCP_BASE_URL: 'ftp://nope', REDMINE_MCP_TIMEZONE: 'Mars/Base' },
        cwd: emptyCwd,
      },
    );
    const paths = problems.filter((problem) => problem.severity === 'error').map((problem) => problem.path);
    expect(paths).toContain('redmine.baseUrl');
    expect(paths).toContain('timezone');
    expect(paths).toContain('redmine.apiKey');
  });

  it('非法布尔与整数会被报告', () => {
    const { problems } = loadConfig(
      {},
      {
        env: {
          REDMINE_MCP_BASE_URL: 'https://kb.example.com',
          REDMINE_MCP_API_KEY: 'k',
          REDMINE_MCP_VERIFY_TLS: 'maybe',
          REDMINE_MCP_CONCURRENCY: '99',
          REDMINE_MCP_MODE: 'yolo',
        },
        cwd: emptyCwd,
      },
    );
    const messages = problems.map((problem) => problem.message).join('\n');
    expect(messages).toContain('REDMINE_MCP_VERIFY_TLS');
    expect(messages).toContain('REDMINE_MCP_CONCURRENCY');
    expect(messages).toContain('REDMINE_MCP_MODE');
  });

  it('requireCredentials=false 时允许无凭据', () => {
    const { problems } = loadConfig(
      {},
      {
        env: { REDMINE_MCP_BASE_URL: 'https://kb.example.com' },
        cwd: emptyCwd,
        requireCredentials: false,
      },
    );
    expect(problems.filter((problem) => problem.path === 'redmine.apiKey')).toHaveLength(0);
  });

  it('非回环监听且无令牌时给出警告', () => {
    const { problems } = loadConfig(
      { transport: 'http', httpHost: '0.0.0.0' },
      {
        env: { REDMINE_MCP_BASE_URL: 'https://kb.example.com', REDMINE_MCP_API_KEY: 'k' },
        cwd: emptyCwd,
      },
    );
    const warning = problems.find((problem) => problem.path === 'http.authToken');
    expect(warning?.severity).toBe('warning');
  });
});

describe('波浪号展开', () => {
  it('`~/` 展开到用户主目录', async () => {
    const { expandHome } = await import('../../src/config/secrets.js');
    const { homedir } = await import('node:os');
    const { join } = await import('node:path');
    expect(expandHome('~')).toBe(homedir());
    expect(expandHome('~/a/b')).toBe(join(homedir(), 'a/b'));
  });

  it('`~\\` 在 Windows 风格的斜杠下同样展开', async () => {
    const { expandHome } = await import('../../src/config/secrets.js');
    const { homedir } = await import('node:os');
    const { join } = await import('node:path');
    expect(expandHome('~\\a')).toBe(join(homedir(), 'a'));
  });

  it('不支持的写法原样返回', async () => {
    const { expandHome } = await import('../../src/config/secrets.js');
    expect(expandHome('~user/x')).toBe('~user/x');
    expect(expandHome('/abs/path')).toBe('/abs/path');
    expect(expandHome('relative/path')).toBe('relative/path');
  });

  it('相对路径按 cwd 解析，绝对路径保持不变', async () => {
    const { resolvePath } = await import('../../src/config/secrets.js');
    const { isAbsolute } = await import('node:path');
    expect(isAbsolute(resolvePath('rel/dir', '/base'))).toBe(true);
    expect(resolvePath('/abs/dir', '/base')).toBe('/abs/dir');
  });
});
