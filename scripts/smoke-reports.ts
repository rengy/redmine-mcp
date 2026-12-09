/**
 * 真机搜索/工时/报告冒烟（仅在 demo 项目、只操作自建数据）。
 *
 * 用法：
 *   tsx scripts/smoke-reports.ts --dry-run
 *   tsx scripts/smoke-reports.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = 'demo';
const PROJECT_ID = 32;
const TRACKER_TASK = 15;
const STATUS_REJECTED = 14;
const OUTPUT_DIR = '/tmp/redmine-mcp-smoke';

interface Outcome {
  ok: boolean;
  structured: Record<string, unknown>;
  text: string;
}

function isoDate(offsetDays = 0): string {
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + offsetDays);
  return now.toISOString().slice(0, 10);
}

async function main(): Promise<number> {
  const dryRun = process.argv.includes('--dry-run');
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
  const start = isoDate(-7);
  const end = isoDate(0);

  if (dryRun) {
    process.stdout.write(`[smoke-reports] 目标项目 ${PROJECT}（${PROJECT_ID}），报告周期 ${start} ~ ${end}\n`);
    for (const step of [
      'redmine_search（scope=demo）',
      'redmine_list_time_entries（me）',
      'redmine_create_issue（占位工单）',
      'redmine_create_time_entry（1h，dry_run 与实际）',
      'redmine_list_time_entries（按 issue_id 过滤）',
      `redmine_analyze_completion（${start} ~ ${end}）`,
      'redmine_render_completion_report（复用 analysis）',
      '收尾：工单置为已拒绝',
    ]) {
      process.stdout.write(`  - ${step}\n`);
    }
    process.stdout.write('[smoke-reports] --dry-run：未发起任何请求\n');
    return 0;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: {
      ...process.env,
      REDMINE_MCP_MODE: 'standard',
      REDMINE_MCP_REPORTS_OUTPUT_DIR: OUTPUT_DIR,
      REDMINE_MCP_LOG_LEVEL: process.env.REDMINE_MCP_LOG_LEVEL ?? 'error',
    } as Record<string, string>,
  });
  const client = new Client({ name: 'redmine-smoke-reports', version: '1.0.0' });
  let failures = 0;
  let issueId: number | undefined;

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

  try {
    await client.connect(transport);
    try {
      // 1) 搜索
      const found = await expectOk('redmine_search', { q: '冒烟', scope: PROJECT, limit: 5 }, '搜索「冒烟」');
      const results = (found.structured.results as unknown[]) ?? [];
      process.stdout.write(
        `    命中 ${String((found.structured.pagination as { total_count?: number })?.total_count ?? '?')} 条，本页 ${results.length} 条\n`,
      );

      // 2) 工时列表（我做过的）
      const mine = await expectOk('redmine_list_time_entries', { user_id: 'me', limit: 5 }, '我的工时');
      const entries = (mine.structured.time_entries as unknown[]) ?? [];
      process.stdout.write(`    返回 ${entries.length} 条\n`);

      // 3) 占位工单
      const created = await expectOk(
        'redmine_create_issue',
        { project: PROJECT, tracker: TRACKER_TASK, subject: `[MCP-SMOKE-M3-${stamp}] 工时与报告冒烟` },
        '创建占位工单',
      );
      issueId = (created.structured.applied as { id?: number } | undefined)?.id;
      if (!issueId) {
        process.stderr.write('没有拿到工单 id，终止\n');
        return 1;
      }

      // 4) 记工时（先预演再实际）
      const dry = await expectOk(
        'redmine_create_time_entry',
        { issue_id: issueId, hours: 1, comments: 'M3 冒烟（预演）', dry_run: true },
        '工时预演',
      );
      if (dry.structured.dry_run !== true) {
        failures += 1;
        process.stdout.write('  ✗ 预演没有返回 dry_run=true\n');
      }
      const logged = await expectOk(
        'redmine_create_time_entry',
        { issue_id: issueId, hours: 1, comments: 'M3 冒烟' },
        '登记 1h 工时',
      );

      // 5) 按工单过滤工时
      const filtered = await expectOk('redmine_list_time_entries', { issue_id: issueId, limit: 10 }, '按工单查工时');
      const filteredEntries = (filtered.structured.time_entries as Array<{ hours?: number }>) ?? [];
      const totalHours = filteredEntries.reduce((sum, item) => sum + (item.hours ?? 0), 0);
      process.stdout.write(`    工单 #${issueId} 工时合计 ${totalHours}h${logged.ok ? '' : '（写入失败）'}\n`);

      // 6) 完成情况分析
      const analysisOutcome = await expectOk(
        'redmine_analyze_completion',
        {
          start,
          end,
          projects: [{ id: PROJECT, name: '示例产品', abbr: 'demo' }],
          members: [{ user_id: 7, name: '张三', role: '研发' }],
          max_issues: 300,
          concurrency: 4,
        },
        `完成情况分析（${start} ~ ${end}）`,
      );
      const totals = analysisOutcome.structured.totals as { completed?: number; issues_scanned?: number } | undefined;
      process.stdout.write(
        `    周期完成 ${totals?.completed ?? '?'} 个，扫描 ${totals?.issues_scanned ?? '?'} 个工单，` +
          `项目 ${((analysisOutcome.structured.by_project as unknown[]) ?? []).length} 个\n`,
      );

      // 7) 渲染 HTML（复用 analysis）
      if (analysisOutcome.ok) {
        const report = await expectOk(
          'redmine_render_completion_report',
          { analysis: analysisOutcome.structured, title: `M3 冒烟报告 ${start} ~ ${end}` },
          '生成 HTML 报告',
        );
        const path = report.structured.path as string | undefined;
        if (path && existsSync(path)) {
          const html = readFileSync(path, 'utf8');
          const externalRefs = /<script[^>]+src=|<link[^>]+href=/i.test(html);
          process.stdout.write(`    报告 ${path}（${html.length} 字符，外部引用：${externalRefs ? '有' : '无'}）\n`);
          if (externalRefs) {
            failures += 1;
            process.stdout.write('  ✗ 报告包含外部资源引用\n');
          }
        } else {
          failures += 1;
          process.stdout.write(`  ✗ 报告文件不存在：${String(path)}\n`);
        }
      }
    } finally {
      if (issueId) {
        const closed = await call('redmine_update_issue', {
          id: issueId,
          status: STATUS_REJECTED,
          notes: '[smoke-reports] M3 冒烟工单收尾：置为已拒绝。',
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

  process.stdout.write(failures === 0 ? '[smoke-reports] 全部通过\n' : `[smoke-reports] ${failures} 个步骤失败\n`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[smoke-reports] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });

void join;
