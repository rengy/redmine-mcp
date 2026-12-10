import { parseArgs } from 'node:util';
import type { CliOverrides } from './config/load.js';
import {
  LOG_FORMATS,
  type LogFormat,
  type LogLevel,
  MODES,
  type Mode,
  TOOLSETS,
  type Toolset,
  TRANSPORTS,
  type Transport,
} from './config/schema.js';

export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

export interface CliOptions extends CliOverrides {
  help?: boolean;
  version?: boolean;
  dryRun?: boolean;
  printTools?: boolean;
  probe?: boolean;
}

function oneOf<T extends readonly string[]>(name: string, raw: string | undefined, allowed: T): T[number] | undefined {
  if (raw === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new CliError(`--${name} 取值非法：${raw}（可选：${allowed.join(' / ')}）`);
  }
  return raw as T[number];
}

function intOption(name: string, raw: string | undefined, min: number, max: number): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CliError(`--${name} 需要 ${min}..${max} 的整数，收到：${raw}`);
  }
  return value;
}

function splitList(raw: string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const items = raw
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function parseToolsets(raw: string[] | undefined): Toolset[] | undefined {
  const items = splitList(raw);
  if (!items) return undefined;
  for (const item of items) {
    if (!(TOOLSETS as readonly string[]).includes(item)) {
      throw new CliError(`--toolsets 取值非法：${item}（可选：${TOOLSETS.join(' / ')}）`);
    }
  }
  return items as Toolset[];
}

export function parseCli(argv: string[]): CliOptions {
  let values: Record<string, unknown>;
  try {
    const parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        'dry-run': { type: 'boolean' },
        'print-tools': { type: 'boolean' },
        probe: { type: 'boolean' },
        transport: { type: 'string' },
        config: { type: 'string' },
        mode: { type: 'string' },
        toolsets: { type: 'string', multiple: true },
        'log-level': { type: 'string' },
        'log-format': { type: 'string' },
        timezone: { type: 'string' },
        'timeout-ms': { type: 'string' },
        concurrency: { type: 'string' },
        'no-cache': { type: 'boolean' },
        'http-host': { type: 'string' },
        'http-port': { type: 'string' },
        'http-path': { type: 'string' },
        'auth-token': { type: 'string' },
        'confirm-secret': { type: 'string' },
      },
    });
    values = parsed.values as Record<string, unknown>;
  } catch (error) {
    throw new CliError(
      `命令行参数解析失败：${error instanceof Error ? error.message : String(error)}（使用 --help 查看用法）`,
    );
  }

  return {
    help: values.help === true,
    version: values.version === true,
    dryRun: values['dry-run'] === true,
    printTools: values['print-tools'] === true,
    probe: values.probe === true,
    transport: oneOf('transport', values.transport as string | undefined, TRANSPORTS) as Transport | undefined,
    config: values.config as string | undefined,
    mode: oneOf('mode', values.mode as string | undefined, MODES) as Mode | undefined,
    toolsets: parseToolsets(values.toolsets as string[] | undefined),
    logLevel: values['log-level'] as LogLevel | undefined,
    logFormat: oneOf('log-format', values['log-format'] as string | undefined, LOG_FORMATS) as LogFormat | undefined,
    timezone: values.timezone as string | undefined,
    timeoutMs: intOption('timeout-ms', values['timeout-ms'] as string | undefined, 1_000, 300_000),
    concurrency: intOption('concurrency', values.concurrency as string | undefined, 1, 8),
    noCache: values['no-cache'] === true ? true : undefined,
    httpHost: values['http-host'] as string | undefined,
    httpPort: intOption('http-port', values['http-port'] as string | undefined, 1, 65_535),
    httpPath: values['http-path'] as string | undefined,
    authToken: values['auth-token'] as string | undefined,
    confirmSecret: values['confirm-secret'] as string | undefined,
  };
}

export function helpText(): string {
  return `redmine-mcp — Redmine MCP server

用法：
  redmine-mcp [options]

环境变量（优先级：CLI > 环境变量 > 配置文件 > 默认值）：
  REDMINE_MCP_BASE_URL        Redmine 地址（兼容 REDMINE_API_URL）
  REDMINE_MCP_API_KEY         API Key（兼容 REDMINE_API_SK）
  REDMINE_MCP_API_KEY_FILE    API Key 文件
  REDMINE_MCP_TRANSPORT       stdio | http（默认 stdio）
  REDMINE_MCP_MODE            read-only | standard | full（默认 standard）
  REDMINE_MCP_TOOLSETS        逗号分隔，默认除 admin 外全部
  REDMINE_MCP_TIMEZONE        默认 Asia/Shanghai
  REDMINE_MCP_CONFIG          配置文件路径

传输：
  --transport <stdio|http>    传输方式（默认 stdio；http 走 streamable-http，路径 /mcp + /healthz）
  --auth-token <token>        HTTP Bearer 令牌
  --http-host / --http-port / --http-path

配置：
  --config <file>             配置文件路径
  --mode <read-only|standard|full>
  --toolsets <list>           discovery,metadata,projects,issues,attachments,wiki,search,reports,admin,cache
  --timezone <tz>
  --timeout-ms <n>            单请求超时（默认 30000）
  --concurrency <n>           并发度 1..8（默认 4）
  --no-cache                  禁用缓存（元数据 LRU 与本地统计缓存）
  --log-level <level>         trace/debug/info/warn/error/silent
  --log-format <pretty|json>

自检：
  --dry-run                   打印生效配置（密钥掩码）与配置问题
  --print-tools               打印当前配置下注册的工具清单（不需要网络）
  --probe                     连一次 Redmine，输出版本/身份/能力后退出
  -h, --help                  显示帮助
  -v, --version               显示版本
`;
}
