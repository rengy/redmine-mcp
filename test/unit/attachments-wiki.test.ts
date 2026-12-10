import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Dispatcher, MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AppContext, createAppContext } from '../../src/app.js';
import { type AppConfig, defaultCacheConfig } from '../../src/config/schema.js';
import { silentLogger } from '../../src/infra/logger.js';
import { isWithinDirs, readUploadFile, resolveInDirs, safeFilename } from '../../src/infra/paths.js';
import { RedmineClient } from '../../src/redmine/client.js';
import { RedmineError } from '../../src/redmine/errors.js';
import { deleteAttachment, downloadAttachment, uploadFile } from '../../src/services/attachment-service.js';
import { listWikiPages, upsertWikiPage } from '../../src/services/wiki-service.js';

const BASE = 'https://kb.example.com';

let agent: MockAgent;
let dir: string;

function testConfig(overrides: Partial<AppConfig['policy']> = {}): AppConfig {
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
    tools: { mode: 'full', toolsets: ['attachments', 'wiki'] },
    policy: {
      allowedProjects: [],
      requireConfirm: ['delete', 'wiki_delete'],
      confirmSecret: 'secret',
      confirmTtlSeconds: 120,
      allowedUploadDirs: [dir],
      allowedDownloadDirs: [dir],
      maxUploadBytes: 1024 * 1024,
      maxDownloadBytes: 1024 * 1024,
      ...overrides,
    },
    cache: defaultCacheConfig({ metadataTtlSeconds: 0, maxEntries: 10, enabled: false }),
    reports: {
      outputDir: dir,
      statusAliases: { pending_test: ['待测试'], completed: ['已完成'] },
      projects: [],
      members: [],
    },
    log: { level: 'silent', format: 'pretty' },
  };
}

function makeContext(config: AppConfig): AppContext {
  const client = new RedmineClient(config.redmine, { dispatcher: agent as unknown as Dispatcher });
  return createAppContext(config, { logger: silentLogger(), client });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'redmine-mcp-test-'));
  agent = new MockAgent();
  agent.disableNetConnect();
});

afterEach(async () => {
  await agent.close();
});

describe('infra/paths', () => {
  it('safeFilename 去掉路径与控制字符', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd');
    expect(safeFilename('a\u0000b\u001fc.zip')).toBe('a_b_c.zip');
    expect(safeFilename('   ')).toBe('attachment.bin');
  });

  it('越界路径被拒绝', () => {
    expect(() => resolveInDirs(['/tmp/allowed'], '/etc/passwd', 'x', 'download')).toThrow(RedmineError);
    expect(isWithinDirs(['/tmp/allowed'], '/tmp/allowed/a/b.bin')).toBe(true);
    expect(isWithinDirs(['/tmp/allowed'], '/tmp/allowed-evil/a.bin')).toBe(false);
  });

  it('未配置目录时给出明确错误', () => {
    try {
      resolveInDirs([], 'a.bin', 'a.bin', 'upload');
      throw new Error('should have thrown');
    } catch (error) {
      expect((error as RedmineError).code).toBe('POLICY_DENIED');
      expect((error as RedmineError).hint).toContain('REDMINE_MCP_ALLOWED_UPLOAD_DIRS');
    }
  });

  it('超大文件被拒绝', () => {
    const path = join(dir, 'big.bin');
    writeFileSync(path, Buffer.alloc(2048));
    expect(() => readUploadFile(path, 1024)).toThrow(/超过上限/);
  });
});

describe('attachment-service', () => {
  it('下载附件写盘并给出 sha256', async () => {
    const ctx = makeContext(testConfig());
    agent
      .get(BASE)
      .intercept({ path: '/attachments/9.json', method: 'GET' })
      .reply(200, {
        attachment: {
          id: 9,
          filename: '报告.pdf',
          filesize: 5,
          content_type: 'application/pdf',
          created_on: '2026-12-09T00:00:00Z',
        },
      });
    agent
      .get(BASE)
      .intercept({ path: '/attachments/download/9', method: 'GET' })
      .reply(200, Buffer.from('hello'), { headers: { 'content-type': 'application/pdf' } });

    const result = await downloadAttachment(ctx, { id: 9 });
    expect(result.bytes).toBe(5);
    expect(result.path.startsWith(dir)).toBe(true);
    expect(readFileSync(result.path, 'utf8')).toBe('hello');
    expect(result.sha256).toHaveLength(64);
  });

  it('下载路径越界时报 POLICY_DENIED', async () => {
    const ctx = makeContext(testConfig());
    agent
      .get(BASE)
      .intercept({ path: '/attachments/9.json', method: 'GET' })
      .reply(200, {
        attachment: { id: 9, filename: 'a.bin', filesize: 1, content_type: 'x', created_on: '' },
      });
    const error = (await downloadAttachment(ctx, { id: 9, saveTo: '/etc/passwd' }).catch(
      (caught: unknown) => caught,
    )) as RedmineError;
    expect(error.code).toBe('POLICY_DENIED');
  });

  it('上传走 application/octet-stream 并返回 token', async () => {
    const ctx = makeContext(testConfig());
    const path = join(dir, 'note.txt');
    writeFileSync(path, 'hello');
    let contentType = '';
    agent
      .get(BASE)
      .intercept({ path: '/uploads.json?filename=note.txt', method: 'POST' })
      .reply((options) => {
        contentType = String((options.headers as Record<string, unknown>)['content-type'] ?? '');
        return { statusCode: 201, data: { upload: { id: 1289020, token: 'tok.en' } } };
      });

    const result = await uploadFile(ctx, { path });
    expect(result.token).toBe('tok.en');
    expect(result.bytes).toBe(5);
    expect(contentType).toBe('application/octet-stream');
  });

  it('删除附件需要二次确认', async () => {
    const ctx = makeContext(testConfig());
    const first = await deleteAttachment(ctx, { id: 9 });
    expect(first.kind).toBe('confirmation');
    if (first.kind !== 'confirmation') return;

    agent.get(BASE).intercept({ path: '/attachments/9.json', method: 'DELETE' }).reply(204, '');
    const second = await deleteAttachment(ctx, { id: 9, confirmToken: first.confirmation.token });
    expect(second.kind).toBe('applied');
  });
});

describe('wiki-service', () => {
  it('列表按标题过滤并分页', async () => {
    const ctx = makeContext(testConfig());
    agent
      .get(BASE)
      .intercept({ path: '/projects/demo/wiki/index.json', method: 'GET' })
      .reply(200, {
        wiki_pages: [
          { title: 'B', version: 2, project: { id: 32, name: 'demo' } },
          { title: 'A', version: 1 },
          { title: 'C/子页', version: 3 },
        ],
      })
      .times(2);

    const page = await listWikiPages(ctx, { project: 'demo', limit: 2, offset: 0 });
    expect(page.total_count).toBe(3);
    expect(page.items.map((item) => item.title)).toEqual(['A', 'B']);
    expect(page.has_more).toBe(true);

    const filtered = await listWikiPages(ctx, { project: 'demo', titleLike: '子页', limit: 10, offset: 0 });
    expect(filtered.items.map((item) => item.title)).toEqual(['C/子页']);
  });

  it('已存在页面未允许覆盖时返回 CONFLICT', async () => {
    const ctx = makeContext(testConfig());
    agent
      .get(BASE)
      .intercept({ path: '/projects/demo/wiki/PRD.json', method: 'GET' })
      .reply(200, { wiki_page: { title: 'PRD', version: 3, text: 'old' } });

    const error = (await upsertWikiPage(ctx, {
      project: 'demo',
      title: 'PRD',
      text: 'new',
    }).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('CONFLICT');
    expect(error.hint).toContain('overwrite_ok');
  });

  it('expected_version 不匹配时返回 CONFLICT', async () => {
    const ctx = makeContext(testConfig());
    agent
      .get(BASE)
      .intercept({ path: '/projects/demo/wiki/PRD.json', method: 'GET' })
      .reply(200, { wiki_page: { title: 'PRD', version: 3, text: 'old' } });

    const error = (await upsertWikiPage(ctx, {
      project: 'demo',
      title: 'PRD',
      text: 'new',
      overwriteOk: true,
      expectedVersion: 2,
    }).catch((caught: unknown) => caught)) as RedmineError;
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('版本不匹配');
  });

  it('新建页面成功并回读版本', async () => {
    const ctx = makeContext(testConfig());
    agent.get(BASE).intercept({ path: '/projects/demo/wiki/NEW.json', method: 'GET' }).reply(404, '');
    agent.get(BASE).intercept({ path: '/projects/demo/wiki/NEW.json', method: 'PUT' }).reply(201, {});
    agent
      .get(BASE)
      .intercept({ path: '/projects/demo/wiki/NEW.json', method: 'GET' })
      .reply(200, { wiki_page: { title: 'NEW', version: 1, text: 'x' } });

    const outcome = await upsertWikiPage(ctx, { project: 'demo', title: 'NEW', text: 'x' });
    expect(outcome.kind).toBe('applied');
    if (outcome.kind === 'applied') {
      expect(outcome.value.action).toBe('created');
      expect(outcome.value.version).toBe(1);
    }
  });

  it('覆盖已存在页面需要二次确认', async () => {
    const ctx = makeContext(testConfig({ requireConfirm: ['delete', 'wiki_delete', 'wiki_overwrite'] }));
    agent
      .get(BASE)
      .intercept({ path: '/projects/demo/wiki/PRD.json', method: 'GET' })
      .reply(200, { wiki_page: { title: 'PRD', version: 3, text: 'old' } });

    const outcome = await upsertWikiPage(ctx, {
      project: 'demo',
      title: 'PRD',
      text: 'new',
      overwriteOk: true,
    });
    expect(outcome.kind).toBe('confirmation');
    if (outcome.kind === 'confirmation') expect(outcome.confirmation.action).toBe('wiki_overwrite');
  });
});
