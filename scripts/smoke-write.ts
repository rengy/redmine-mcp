/**
 * 真机写操作冒烟（仅在 demo 项目、只操作自建工单）。
 *
 * 用法：
 *   tsx scripts/smoke-write.ts --dry-run   只打印将执行的步骤
 *   tsx scripts/smoke-write.ts              实际执行（需 REDMINE_* 凭据）
 *
 * 收尾约定：当前账号在 demo 没有 delete_issues 权限，因此最后一步先尝试删除（预期 403），
 * 无论成功与否都会把工单置为「已拒绝」并留一条说明性评论。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = 'demo';
const TRACKER_TASK = 15;
const STATUS_IN_PROGRESS = 11; // 开发中
const STATUS_REJECTED = 14; // 已拒绝

interface CallOutcome {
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
  const subject = `[MCP-SMOKE-${stamp}] 工单读写冒烟（自动收尾）`;

  process.stdout.write(`[smoke-write] 目标项目 ${PROJECT}，将创建 1 个工单并置为「已拒绝」收尾\n`);
  if (dryRun) {
    for (const step of [
      'redmine_create_issue (dry_run)',
      'redmine_create_issue',
      'redmine_update_issue（开发中 + 指派给我）',
      'redmine_add_issue_note',
      'redmine_get_issue_journals',
      'redmine_set_issue_watchers（加我 → 移除我）',
      'redmine_create_issue_relation（关联到探测工单）',
      'redmine_delete_issue_relation（二次确认两段式）',
      'redmine_delete_issue（预期 403 PERMISSION_DENIED）',
      'redmine_update_issue（置为已拒绝 + 收尾评论）',
    ]) {
      process.stdout.write(`  - ${step}\n`);
    }
    process.stdout.write('[smoke-write] --dry-run：未发起任何请求\n');
    return 0;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: {
      ...process.env,
      REDMINE_MCP_MODE: 'full',
      REDMINE_MCP_LOG_LEVEL: process.env.REDMINE_MCP_LOG_LEVEL ?? 'error',
    } as Record<string, string>,
  });
  const client = new Client({ name: 'redmine-smoke-write', version: '1.0.0' });
  let failures = 0;
  let issueId: number | undefined;

  const call = async (name: string, args: Record<string, unknown>): Promise<CallOutcome> => {
    const result = await client.callTool({ name, arguments: args });
    const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
    const text = result.content?.[0]?.type === 'text' ? result.content[0].text : '';
    return { ok: !result.isError, structured, text };
  };

  const expectOk = async (name: string, args: Record<string, unknown>, note: string): Promise<CallOutcome> => {
    const outcome = await call(name, args);
    if (outcome.ok) {
      process.stdout.write(`  ✓ ${name} ${note}\n`);
    } else {
      failures += 1;
      process.stdout.write(`  ✗ ${name} ${outcome.text.split('\n')[0]}\n`);
    }
    return outcome;
  };

  try {
    await client.connect(transport);

    try {
      // 1) dry_run：不应产生工单
      const dry = await expectOk(
        'redmine_create_issue',
        {
          project: PROJECT,
          tracker: TRACKER_TASK,
          subject,
          description: 'redmine-mcp M1 真机冒烟（dry_run 预演）',
          dry_run: true,
        },
        '（dry_run 预演）',
      );
      if (!dry.ok) return 1;

      // 2) 真正创建
      const created = await expectOk(
        'redmine_create_issue',
        {
          project: PROJECT,
          tracker: TRACKER_TASK,
          subject,
          description: 'redmine-mcp M1 真机冒烟，收尾会置为已拒绝。',
          assigned_to: 'me',
        },
        '创建工单',
      );
      if (!created.ok) return 1;
      const applied = created.structured.applied as { id?: number } | undefined;
      issueId = applied?.id;
      if (!issueId) {
        process.stderr.write('创建成功但没有拿到工单 id\n');
        return 1;
      }
      process.stdout.write(`    工单 #${issueId}\n`);

      // 3) 更新状态与指派
      await expectOk(
        'redmine_update_issue',
        {
          id: issueId,
          status: STATUS_IN_PROGRESS,
          done_ratio: 20,
          verify: true,
        },
        '改为「开发中」并回读',
      );

      // 4) 追加评论
      await expectOk(
        'redmine_add_issue_note',
        {
          id: issueId,
          notes: 'M1 冒烟：验证 add_issue_note 与 journals 读取。',
          verify: true,
        },
        '追加评论',
      );

      // 5) 读变更历史
      const journals = await expectOk('redmine_get_issue_journals', { id: issueId, limit: 10 }, '读取变更历史');
      const journalItems = (journals.structured.journals as unknown[]) ?? [];

      // 6) 关注者：加我 → 移除我
      await expectOk('redmine_set_issue_watchers', { id: issueId, add_me: true }, '把自己加为关注者');
      await expectOk('redmine_set_issue_watchers', { id: issueId, remove: [7] }, '把自己移出关注者');

      // 7) 关联到自己的探测工单（若存在）
      const probeId = 100001;
      const relation = await expectOk(
        'redmine_create_issue_relation',
        {
          id: issueId,
          issue_to_id: probeId,
          relation_type: 'relates',
        },
        `关联到 #${probeId}`,
      );
      const relationId = (relation.structured.relationId as number | undefined) ?? undefined;

      // 8) 删除关联：两段式确认
      if (relationId) {
        const first = await call('redmine_delete_issue_relation', { relation_id: relationId });
        const token = first.structured.token as string | undefined;
        if (first.ok && token) {
          process.stdout.write('  ✓ redmine_delete_issue_relation 返回 confirmation_required\n');
          await expectOk(
            'redmine_delete_issue_relation',
            { relation_id: relationId, confirm_token: token },
            '带令牌删除关联',
          );
        } else {
          failures += 1;
          process.stdout.write(`  ✗ 未拿到确认令牌：${first.text.split('\n')[0]}\n`);
        }
      }

      // 9) 尝试删除工单：预期 403（当前角色无权限）
      const del = await call('redmine_delete_issue', { id: issueId });
      const delToken = del.structured.token as string | undefined;
      const delResult = delToken ? await call('redmine_delete_issue', { id: issueId, confirm_token: delToken }) : del;
      const error = delResult.structured.error as { code?: string } | undefined;
      if (!delResult.ok && error?.code === 'PERMISSION_DENIED') {
        process.stdout.write('  ✓ redmine_delete_issue 按预期返回 PERMISSION_DENIED（该角色无 delete_issues 权限）\n');
      } else {
        process.stdout.write(
          `  ! redmine_delete_issue 结果：${delResult.ok ? '删除成功' : delResult.text.split('\n')[0]}\n`,
        );
      }

      process.stdout.write(`    变更历史条数：${journalItems.length}\n`);
    } finally {
      // 10) 无论成败都要收尾：置为已拒绝 + 留痕
      if (issueId) {
        const closed = await call('redmine_update_issue', {
          id: issueId,
          status: STATUS_REJECTED,
          notes: '[smoke-write] M1 冒烟工单收尾：当前角色无 delete_issues 权限，改为关闭并留痕。',
        });
        process.stdout.write(
          closed.ok ? `  ✓ 收尾：工单 #${issueId} 已置为「已拒绝」\n` : `  ✗ 收尾失败：${closed.text.split('\n')[0]}\n`,
        );
        if (!closed.ok) failures += 1;
      }
    }
  } finally {
    await client.close();
  }

  process.stdout.write(failures === 0 ? '[smoke-write] 全部通过\n' : `[smoke-write] ${failures} 个步骤失败\n`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[smoke-write] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
