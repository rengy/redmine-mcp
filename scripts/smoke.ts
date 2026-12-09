/**
 * 真机冒烟（只读）。
 *
 * 用法：
 *   tsx scripts/smoke.ts --dry-run       只打印将执行的步骤
 *   tsx scripts/smoke.ts                 实际调用（需要 REDMINE_MCP_BASE_URL / API key）
 *   tsx scripts/smoke.ts --project demo  指定项目（默认 demo）
 *
 * 只做读操作，不会创建/修改任何数据。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Step {
  name: string;
  args: Record<string, unknown>;
  /** 从 structuredContent 里取一个可断言的摘要 */
  check?: (payload: Record<string, unknown>) => string;
}

function parseArgs(argv: string[]): { dryRun: boolean; project: string } {
  let dryRun = false;
  let project = 'demo';
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--project') {
      const next = argv[index + 1];
      if (next) {
        project = next;
        index += 1;
      }
    }
  }
  return { dryRun, project };
}

async function main(): Promise<number> {
  const { dryRun, project } = parseArgs(process.argv.slice(2));

  if (!process.env.REDMINE_MCP_BASE_URL && !process.env.REDMINE_API_URL) {
    process.stderr.write('缺少 REDMINE_MCP_BASE_URL（或 REDMINE_API_URL）\n');
    return 2;
  }
  if (!process.env.REDMINE_MCP_API_KEY && !process.env.REDMINE_API_SK) {
    process.stderr.write('缺少 REDMINE_MCP_API_KEY（或 REDMINE_API_SK）\n');
    return 2;
  }

  const steps: Step[] = [
    {
      name: 'redmine_probe_connection',
      args: { deep: true },
      check: (payload) => `身份 ${JSON.stringify(payload.user)}，版本 ${String(payload.version_guess)}`,
    },
    {
      name: 'redmine_get_service_info',
      args: {},
      check: (payload) => `模式 ${String(payload.mode)}，注册工具 ${String(payload.registered_tools)} 个`,
    },
    {
      name: 'redmine_list_trackers',
      args: {},
      check: (payload) => `工单类型 ${String(payload.total_count)} 个`,
    },
    {
      name: 'redmine_list_statuses',
      args: { include_closed: true },
      check: (payload) => `状态 ${String(payload.total_count)} 个`,
    },
    {
      name: 'redmine_list_priorities',
      args: {},
      check: (payload) => `优先级 ${String(payload.total_count)} 个`,
    },
    {
      name: 'redmine_list_projects',
      args: { limit: 5 },
      check: (payload) => {
        const pagination = payload.pagination as { total_count?: number } | undefined;
        return `项目总数 ${pagination?.total_count ?? '?'}，本页 ${String((payload.projects as unknown[])?.length ?? 0)} 个`;
      },
    },
    {
      name: 'redmine_get_project',
      args: { project, include: ['trackers', 'issue_categories', 'issue_custom_fields', 'enabled_modules'] },
      check: (payload) =>
        `项目 ${String(payload.name)}，类型 ${String((payload.trackers as unknown[])?.length ?? 0)}，类别 ${String((payload.issue_categories as unknown[])?.length ?? 0)}`,
    },
    {
      name: 'redmine_list_project_versions',
      args: { project, status: 'open', limit: 5 },
      check: (payload) => {
        const pagination = payload.pagination as { total_count?: number } | undefined;
        return `开放版本 ${pagination?.total_count ?? '?'} 个`;
      },
    },
    {
      name: 'redmine_list_issue_categories',
      args: { project },
      check: (payload) => `类别 ${String(payload.total_count)} 个`,
    },
    {
      name: 'redmine_list_project_members',
      args: { project, limit: 10 },
      check: (payload) => {
        const pagination = payload.pagination as { total_count?: number } | undefined;
        return `成员 ${pagination?.total_count ?? '?'} 个`;
      },
    },
    {
      name: 'redmine_get_project_context',
      args: { project },
      check: (payload) => {
        const trackers = payload.trackers as unknown[] | undefined;
        const statuses = payload.statuses as unknown[] | undefined;
        const members = payload.members as unknown[] | undefined;
        return `上下文：类型 ${trackers?.length ?? 0}，状态 ${statuses?.length ?? 0}，成员 ${members?.length ?? 0}`;
      },
    },
  ];

  process.stdout.write(`[smoke] 目标项目：${project}，共 ${steps.length} 个只读步骤\n`);
  if (dryRun) {
    for (const step of steps) {
      process.stdout.write(`  - ${step.name} ${JSON.stringify(step.args)}\n`);
    }
    process.stdout.write('[smoke] --dry-run：未发起任何请求\n');
    return 0;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: { ...process.env, REDMINE_MCP_LOG_LEVEL: process.env.REDMINE_MCP_LOG_LEVEL ?? 'error' } as Record<
      string,
      string
    >,
  });
  const client = new Client({ name: 'redmine-smoke', version: '1.0.0' });
  let failures = 0;

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    process.stdout.write(`[smoke] 已注册工具：${listed.tools.length} 个\n`);

    for (const step of steps) {
      const startedAt = Date.now();
      const result = await client.callTool({ name: step.name, arguments: step.args });
      const duration = Date.now() - startedAt;
      const payload = (result.structuredContent ?? {}) as Record<string, unknown>;

      if (result.isError) {
        failures += 1;
        const text = result.content?.[0]?.type === 'text' ? result.content[0].text : JSON.stringify(payload);
        process.stdout.write(`  ✗ ${step.name}（${duration}ms） ${text.split('\n')[0]}\n`);
        continue;
      }

      const summary = step.check ? step.check(payload) : 'ok';
      process.stdout.write(`  ✓ ${step.name}（${duration}ms） ${summary}\n`);
    }
  } finally {
    await client.close();
  }

  process.stdout.write(failures === 0 ? '[smoke] 全部通过\n' : `[smoke] ${failures} 个步骤失败\n`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[smoke] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
