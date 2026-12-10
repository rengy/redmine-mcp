import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { type HttpRunningTransport, startHttpServer } from '../../src/transports/http.js';

function testConfig(): AppConfig {
  return {
    transport: 'http',
    timezone: 'Asia/Shanghai',
    redmine: {
      baseUrl: 'https://kb.example.com',
      apiKey: 'test-key',
      apiKeySource: 'env',
      verifyTls: true,
      noProxy: [],
      timeoutMs: 5_000,
      concurrency: 2,
      userAgent: 'redmine-mcp-test/0.0.0',
    },
    http: {
      host: '127.0.0.1',
      port: 0,
      path: '/mcp',
      authToken: 'test-token',
      allowedHosts: [],
      corsOrigins: ['https://app.example.com'],
      trustProxy: false,
    },
    tools: {
      mode: 'read-only',
      toolsets: ['discovery', 'metadata', 'projects', 'issues', 'attachments', 'wiki', 'search', 'reports', 'cache'],
    },
    policy: {
      allowedProjects: [],
      requireConfirm: ['delete'],
      confirmSecret: 'test-secret',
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
  };
}

let running: HttpRunningTransport;

beforeAll(async () => {
  const ctx = createAppContext(testConfig(), { logger: silentLogger() });
  running = await startHttpServer(ctx);
});

afterAll(async () => {
  await running.close();
});

describe('streamable http transport', () => {
  it('/healthz 不需要鉴权', async () => {
    const response = await fetch(`http://127.0.0.1:${running.port}/healthz`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      transport: string;
      tools: number;
      redmine: { api_key_source: string };
    };
    expect(body.status).toBe('ok');
    expect(body.transport).toBe('http');
    expect(body.tools).toBe(28);
    expect(body.redmine.api_key_source).toBe('env');
    // 不能泄露密钥
    expect(JSON.stringify(body)).not.toContain('test-key');
  });

  it('无令牌时返回 401', async () => {
    const response = await fetch(`http://127.0.0.1:${running.port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(response.status).toBe(401);
  });

  it('令牌错误时返回 401 且带 invalid_token', async () => {
    const response = await fetch(`http://127.0.0.1:${running.port}/mcp`, {
      method: 'POST',
      headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('invalid_token');
  });

  it('对 /mcp 的 GET 返回 405（无状态会话）', async () => {
    const response = await fetch(`http://127.0.0.1:${running.port}/mcp`, {
      headers: { authorization: 'Bearer test-token' },
    });
    expect(response.status).toBe(405);
  });

  it('CORS 只回显白名单来源', async () => {
    const allowed = await fetch(`http://127.0.0.1:${running.port}/healthz`, {
      headers: { origin: 'https://app.example.com' },
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    const denied = await fetch(`http://127.0.0.1:${running.port}/healthz`, {
      headers: { origin: 'https://evil.example.com' },
    });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('完成 MCP 握手并调用本地工具', async () => {
    const transport = new StreamableHTTPClientTransport(new URL(running.url), {
      authProvider: { token: async () => 'test-token' },
    });
    const client = new Client({ name: 'http-test', version: '1.0.0' });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools).toHaveLength(28);

      const result = await client.callTool({ name: 'redmine_get_service_info', arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ transport: 'http', mode: 'read-only' });
    } finally {
      await client.close();
    }
  }, 60_000);
});
