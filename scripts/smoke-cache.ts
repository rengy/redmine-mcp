/**
 * 真机缓存冒烟（仅在 demo 项目、只读 Redmine）。
 *
 * 用法：
 *   tsx scripts/smoke-cache.ts --dry-run
 *   REDMINE_MCP_CACHE_PATH=/tmp/redmine-mcp-smoke-cache tsx scripts/smoke-cache.ts
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = 'demo';

interface Outcome {
  ok: boolean;
  structured: Record<string, unknown>;
  text: string;
}

function isoDate(offsetDays = 0): string {
  const now = new Date(Date.now() + offsetDays * 86_400_000);
  return now.toISOString().slice(0, 10);
}

async function main(): Promise<number> {
  const dryRun = process.argv.includes('--dry-run');
  const start = isoDate(-14);
  const end = isoDate(0);
  const cachePath = process.env.REDMINE_MCP_CACHE_PATH ?? '/tmp/redmine-mcp-smoke-cache';

  if (dryRun) {
    process.stdout.write(`[smoke-cache] 项目 ${PROJECT}，窗口 ${start} ~ ${end}，缓存目录 ${cachePath}\n`);
    for (const step of [
      'redmine_cache_status（同步前）',
      'redmine_sync_cache（增量同步）',
      'redmine_cache_status（同步后）',
      'redmine_analyze_completion（应走缓存）',
      'redmine_list_issues（检查 timeline 字段）',
    ]) {
      process.stdout.write(`  - ${step}\n`);
    }
    return 0;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: {
      ...process.env,
      REDMINE_MCP_MODE: 'full',
      REDMINE_MCP_CACHE_PATH: cachePath,
      REDMINE_MCP_TOOLSETS: 'issues,reports,cache,projects',
      REDMINE_MCP_LOG_LEVEL: process.env.REDMINE_MCP_LOG_LEVEL ?? 'error',
    } as Record<string, string>,
  });

  const client = new Client({ name: 'redmine-smoke-cache', version: '1.0.0' });
  let failures = 0;

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Outcome> => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 15 * 60 * 1000 });
    return {
      ok: !result.isError,
      structured: (result.structuredContent ?? {}) as Record<string, unknown>,
      text: result.content?.[0]?.type === 'text' ? result.content[0].text : '',
    };
  };

  const expectOk = async (name: string, args: Record<string, unknown>, note: string): Promise<Outcome> => {
    const started = Date.now();
    const outcome = await call(name, args);
    const elapsed = Date.now() - started;
    if (outcome.ok) {
      process.stdout.write(`  ✓ ${name} ${note}（${elapsed} ms）\n`);
    } else {
      failures += 1;
      process.stdout.write(`  ✗ ${name} ${outcome.text.split('\n')[0]}\n`);
    }
    return outcome;
  };

  try {
    await client.connect(transport);

    const before = await expectOk('redmine_cache_status', {}, '同步前状态');
    process.stdout.write(
      `    可用=${String(before.structured.available)} 工单=${String(before.structured.issues ?? 0)}\n`,
    );

    const sync = await expectOk('redmine_sync_cache', { projects: [PROJECT], start, end, max_issues: 400 }, '增量同步');
    process.stdout.write(
      `    扫描 ${String(sync.structured.fetched ?? '?')} / 更新 ${String(sync.structured.changed ?? '?')} / 跳过 ${String(sync.structured.skipped ?? '?')}\n`,
    );

    const after = await expectOk('redmine_cache_status', {}, '同步后状态');
    process.stdout.write(
      `    工单=${String(after.structured.issues ?? 0)} 状态变更=${String(after.structured.status_changes ?? 0)} 库=${String(after.structured.size_bytes ?? 0)} 字节\n`,
    );
    const coverage = (after.structured.coverage as Array<{ project: string; coverage_from: string | null }>) ?? [];
    for (const item of coverage) {
      process.stdout.write(`    覆盖 ${item.project}: from=${item.coverage_from ?? '未同步'}\n`);
    }

    const report = await expectOk(
      'redmine_analyze_completion',
      { start, end, projects: [{ id: PROJECT, name: '示例产品', abbr: 'demo' }] },
      `完成情况（${start} ~ ${end}）`,
    );
    const totals = report.structured.totals as { completed?: number; issues_scanned?: number } | undefined;
    const warnings = (report.structured.warnings as string[]) ?? [];
    process.stdout.write(
      `    关单 ${totals?.completed ?? '?'} 个；项目维度 ${((report.structured.by_project as unknown[]) ?? []).length} 个\n`,
    );
    for (const warning of warnings.slice(0, 3)) process.stdout.write(`    注意：${warning}\n`);

    const list = await expectOk('redmine_list_issues', { project: PROJECT, limit: 5 }, '列表富化');
    const issues =
      (list.structured.issues as Array<{ id: number; timeline?: { state: string; first_closed: unknown } }>) ?? [];
    const states = issues.map((issue) => issue.timeline?.state ?? 'none');
    process.stdout.write(`    timeline 状态：${states.join(', ')}\n`);
    if (states.includes('missing')) {
      process.stdout.write('    提示：存在 missing 行（该工单未同步到缓存），属正常现象\n');
    }

    // 报告应走缓存：再跑一次看耗时
    const againStarted = Date.now();
    const again = await call('redmine_analyze_completion', {
      start,
      end,
      projects: [{ id: PROJECT, name: '示例产品', abbr: 'demo' }],
    });
    const againElapsed = Date.now() - againStarted;
    const againTotals = (again.structured.totals as { completed?: number } | undefined)?.completed;
    if (again.ok) {
      process.stdout.write(`  ✓ 二次分析（命中缓存）${againElapsed} ms，关单 ${String(againTotals ?? '?')} 个\n`);
    } else {
      failures += 1;
      process.stdout.write(`  ✗ 二次分析失败：${again.text.split('\n')[0]}\n`);
    }
  } finally {
    await client.close();
  }

  process.stdout.write(failures === 0 ? '[smoke-cache] 全部通过\n' : `[smoke-cache] ${failures} 个步骤失败\n`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[smoke-cache] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
