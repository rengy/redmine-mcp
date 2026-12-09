/**
 * 真机附件与 Wiki 冒烟（仅在 demo 项目、只操作自建数据）。
 *
 * 用法：
 *   tsx scripts/smoke-files.ts --dry-run
 *   tsx scripts/smoke-files.ts
 *
 * 会用到 /tmp/redmine-mcp-smoke 作为上传/下载目录，脚本自动创建。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORK_DIR = '/tmp/redmine-mcp-smoke';
const PROJECT = 'demo';
const TRACKER_TASK = 15;
const STATUS_REJECTED = 14;

interface Outcome {
  ok: boolean;
  structured: Record<string, unknown>;
  text: string;
}

function parseArgs(argv: string[]): { dryRun: boolean } {
  return { dryRun: argv.includes('--dry-run') };
}

async function main(): Promise<number> {
  const { dryRun } = parseArgs(process.argv.slice(2));
  if (!process.env.REDMINE_MCP_BASE_URL && !process.env.REDMINE_API_URL) {
    process.stderr.write('缺少 REDMINE_MCP_BASE_URL（或 REDMINE_API_URL）\n');
    return 2;
  }
  if (!process.env.REDMINE_MCP_API_KEY && !process.env.REDMINE_API_SK) {
    process.stderr.write('缺少 REDMINE_MCP_API_KEY（或 REDMINE_API_SK）\n');
    return 2;
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
  const fileName = `mcp-smoke-${stamp}.txt`;
  const filePath = join(WORK_DIR, fileName);
  const content = `redmine-mcp M2 smoke ${stamp}\n${'x'.repeat(64)}\n`;
  const localSha = createHash('sha256').update(content).digest('hex');

  process.stdout.write(`[smoke-files] 工作目录 ${WORK_DIR}\n`);
  if (dryRun) {
    for (const step of [
      'redmine_create_issue（占位工单）',
      'redmine_upload_file',
      'redmine_update_issue（挂附件）',
      'redmine_get_issue → 取附件 id',
      'redmine_download_attachment → 校验 sha256',
      'redmine_delete_attachment（二次确认两段式）',
      'redmine_upsert_wiki_page（新建）',
      'redmine_upsert_wiki_page（不加 overwrite_ok，预期 CONFLICT）',
      'redmine_upsert_wiki_page（overwrite_ok + 二次确认）',
      'redmine_get_wiki_page',
      'redmine_delete_wiki_page（二次确认两段式）',
      '收尾：工单置为已拒绝',
    ]) {
      process.stdout.write(`  - ${step}\n`);
    }
    process.stdout.write('[smoke-files] --dry-run：未发起任何请求\n');
    return 0;
  }

  mkdirSync(WORK_DIR, { recursive: true });
  writeFileSync(filePath, content);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: {
      ...process.env,
      REDMINE_MCP_MODE: 'full',
      REDMINE_MCP_ALLOWED_UPLOAD_DIRS: WORK_DIR,
      REDMINE_MCP_ALLOWED_DOWNLOAD_DIRS: WORK_DIR,
      REDMINE_MCP_REQUIRE_CONFIRM: 'delete,bulk,wiki_delete,wiki_overwrite',
      REDMINE_MCP_LOG_LEVEL: process.env.REDMINE_MCP_LOG_LEVEL ?? 'error',
    } as Record<string, string>,
  });
  const client = new Client({ name: 'redmine-smoke-files', version: '1.0.0' });
  let failures = 0;
  let issueId: number | undefined;
  const wikiTitle = `mcp-smoke-${stamp}`;

  const call = async (name: string, args: Record<string, unknown>): Promise<Outcome> => {
    const result = await client.callTool({ name, arguments: args });
    return {
      ok: !result.isError,
      structured: (result.structuredContent ?? {}) as Record<string, unknown>,
      text: result.content?.[0]?.type === 'text' ? result.content[0].text : '',
    };
  };

  const expectOk = async (name: string, args: Record<string, unknown>, note: string): Promise<Outcome> => {
    const outcome = await call(name, args);
    if (outcome.ok) {
      process.stdout.write(`  ✓ ${name} ${note}\n`);
    } else {
      failures += 1;
      process.stdout.write(`  ✗ ${name} ${outcome.text.split('\n')[0]}\n`);
    }
    return outcome;
  };

  const expectErrorCode = async (
    name: string,
    args: Record<string, unknown>,
    code: string,
    note: string,
  ): Promise<void> => {
    const outcome = await call(name, args);
    const error = outcome.structured.error as { code?: string } | undefined;
    if (!outcome.ok && error?.code === code) {
      process.stdout.write(`  ✓ ${name} 按预期返回 ${code} ${note}\n`);
      return;
    }
    failures += 1;
    process.stdout.write(`  ✗ ${name} 期望 ${code}，实际 ${outcome.ok ? '成功' : String(error?.code)} ${note}\n`);
  };

  try {
    await client.connect(transport);

    try {
      // 1) 占位工单
      const created = await expectOk(
        'redmine_create_issue',
        { project: PROJECT, tracker: TRACKER_TASK, subject: `[MCP-SMOKE-M2-${stamp}] 附件与 Wiki 冒烟` },
        '创建占位工单',
      );
      issueId = (created.structured.applied as { id?: number } | undefined)?.id;
      if (!issueId) {
        process.stderr.write('没有拿到工单 id，终止\n');
        return 1;
      }

      // 2) 上传
      const uploaded = await expectOk('redmine_upload_file', { path: filePath }, '上传本地文件');
      const token = uploaded.structured.token as string | undefined;
      const uploadSha = uploaded.structured.sha256 as string | undefined;
      if (!token) {
        process.stderr.write('没有拿到 upload token，终止\n');
        return 1;
      }
      if (uploadSha !== localSha) {
        failures += 1;
        process.stdout.write('  ✗ 上传返回的 sha256 与本地不一致\n');
      }

      // 3) 挂到工单
      await expectOk(
        'redmine_update_issue',
        { id: issueId, uploads: [{ token, filename: fileName, content_type: 'text/plain' }] },
        '把附件挂到工单',
      );

      // 4) 取附件 id
      const detail = await expectOk('redmine_get_issue', { id: issueId, include: ['attachments'] }, '读取附件列表');
      const attachments = (detail.structured.attachments as Array<{ id: number; filename: string }>) ?? [];
      const attachment = attachments.find((item) => item.filename === fileName);
      if (!attachment) {
        failures += 1;
        process.stdout.write(`  ✗ 工单上找不到附件 ${fileName}\n`);
      } else {
        process.stdout.write(`    附件 id=${attachment.id}\n`);

        // 5) 下载并校验
        const downloaded = await expectOk(
          'redmine_download_attachment',
          { id: attachment.id, save_to: join(WORK_DIR, `dl-${fileName}`) },
          '下载附件',
        );
        const remoteSha = downloaded.structured.sha256 as string | undefined;
        if (remoteSha === localSha) {
          process.stdout.write('  ✓ 下载内容 sha256 与本地一致\n');
        } else {
          failures += 1;
          process.stdout.write(`  ✗ sha256 不一致：local=${localSha} remote=${String(remoteSha)}\n`);
        }
        const savedPath = downloaded.structured.path as string | undefined;
        if (savedPath) rmSync(savedPath, { force: true });

        // 6) 删除附件（两段式）
        const first = await call('redmine_delete_attachment', { id: attachment.id });
        const deleteToken = first.structured.token as string | undefined;
        if (first.ok && deleteToken) {
          process.stdout.write('  ✓ redmine_delete_attachment 返回 confirmation_required\n');
          await expectOk(
            'redmine_delete_attachment',
            { id: attachment.id, confirm_token: deleteToken },
            '带令牌删除附件',
          );
        } else {
          failures += 1;
          process.stdout.write(`  ✗ 未拿到删除附件令牌：${first.text.split('\n')[0]}\n`);
        }
      }

      // 7) Wiki：新建
      const createdPage = await expectOk(
        'redmine_upsert_wiki_page',
        { project: PROJECT, title: wikiTitle, text: `# M2 冒烟\n\n创建于 ${stamp}` },
        '新建 Wiki 页面',
      );
      const firstVersion = createdPage.structured.applied as { version?: number } | undefined;
      process.stdout.write(`    新页面版本 v${firstVersion?.version ?? '?'}\n`);

      // 8) 不加 overwrite_ok → CONFLICT
      await expectErrorCode(
        'redmine_upsert_wiki_page',
        { project: PROJECT, title: wikiTitle, text: '第二次写入' },
        'CONFLICT',
        '（未允许覆盖）',
      );

      // 9) overwrite_ok + 二次确认
      const overwriteFirst = await call('redmine_upsert_wiki_page', {
        project: PROJECT,
        title: wikiTitle,
        text: `# M2 冒烟（已更新）\n\n更新于 ${stamp}`,
        overwrite_ok: true,
        comments: 'M2 冒烟覆盖',
      });
      const overwriteToken = overwriteFirst.structured.token as string | undefined;
      if (overwriteFirst.ok && overwriteToken) {
        process.stdout.write('  ✓ redmine_upsert_wiki_page 覆盖前返回 confirmation_required\n');
        await expectOk(
          'redmine_upsert_wiki_page',
          {
            project: PROJECT,
            title: wikiTitle,
            text: `# M2 冒烟（已更新）\n\n更新于 ${stamp}`,
            overwrite_ok: true,
            comments: 'M2 冒烟覆盖',
            confirm_token: overwriteToken,
          },
          '带令牌覆盖页面',
        );
      } else {
        failures += 1;
        process.stdout.write(`  ✗ 未拿到覆盖令牌：${overwriteFirst.text.split('\n')[0]}\n`);
      }

      // 10) 读回
      const page = await expectOk('redmine_get_wiki_page', { project: PROJECT, title: wikiTitle }, '读取 Wiki 页面');
      const text = page.structured.text as string | undefined;
      process.stdout.write(`    正文长度 ${text?.length ?? 0}\n`);

      // 11) 删除 Wiki（两段式）
      const delFirst = await call('redmine_delete_wiki_page', { project: PROJECT, title: wikiTitle });
      const wikiToken = delFirst.structured.token as string | undefined;
      if (delFirst.ok && wikiToken) {
        process.stdout.write('  ✓ redmine_delete_wiki_page 返回 confirmation_required\n');
        const delSecond = await call('redmine_delete_wiki_page', {
          project: PROJECT,
          title: wikiTitle,
          confirm_token: wikiToken,
        });
        const delError = delSecond.structured.error as { code?: string } | undefined;
        if (delSecond.ok) {
          process.stdout.write('  ✓ 带令牌删除页面\n');
        } else if (delError?.code === 'PERMISSION_DENIED') {
          process.stdout.write('  ✓ 删除页面按预期返回 PERMISSION_DENIED（该角色无 delete_wiki_pages 权限）\n');
        } else {
          failures += 1;
          process.stdout.write(`  ✗ 删除页面失败：${delSecond.text.split('\n')[0]}\n`);
        }
      } else {
        failures += 1;
        process.stdout.write(`  ✗ 未拿到删除页面令牌：${delFirst.text.split('\n')[0]}\n`);
      }
    } finally {
      if (issueId) {
        const closed = await call('redmine_update_issue', {
          id: issueId,
          status: STATUS_REJECTED,
          notes: '[smoke-files] M2 冒烟工单收尾：无 delete 权限，置为已拒绝。',
        });
        process.stdout.write(
          closed.ok ? `  ✓ 收尾：工单 #${issueId} 已置为「已拒绝」\n` : `  ✗ 收尾失败：${closed.text.split('\n')[0]}\n`,
        );
        if (!closed.ok) failures += 1;
      }
      rmSync(filePath, { force: true });
    }
  } finally {
    await client.close();
  }

  process.stdout.write(failures === 0 ? '[smoke-files] 全部通过\n' : `[smoke-files] ${failures} 个步骤失败\n`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[smoke-files] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
