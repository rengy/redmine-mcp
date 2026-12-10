import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { splitList } from '../infra/async.js';
import { isValidTimeZone } from '../infra/time.js';
import {
  type AppConfig,
  type ConfigFile,
  configFileSchema,
  DEFAULT_DOWNLOAD_DIR,
  DEFAULT_TOOLSETS,
  DEFAULTS,
  LOG_FORMATS,
  LOG_LEVELS,
  type LogFormat,
  type LogLevel,
  MEMBER_ROLES,
  MODES,
  type Mode,
  type PolicyConfig,
  TOOLSETS,
  type Toolset,
  TRANSPORTS,
  type Transport,
} from './schema.js';
import { expandHome, resolveApiKey, resolveEnvValue, resolvePath } from './secrets.js';

const ENV_PREFIX = 'REDMINE_MCP_';
const SERVER_TITLE = 'redmine-mcp';

export interface ConfigProblem {
  path: string;
  message: string;
  hint?: string;
  severity: 'error' | 'warning';
}

export interface CliOverrides {
  config?: string;
  transport?: Transport;
  mode?: Mode;
  toolsets?: Toolset[];
  logLevel?: LogLevel;
  logFormat?: LogFormat;
  timezone?: string;
  timeoutMs?: number;
  concurrency?: number;
  httpHost?: string;
  httpPort?: number;
  httpPath?: string;
  authToken?: string;
  noCache?: boolean;
  confirmSecret?: string;
}

export interface ConfigLoadOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** --print-tools / --dry-run 时允许无凭据 */
  requireCredentials?: boolean;
}

export interface ConfigLoadResult {
  config: AppConfig;
  problems: ConfigProblem[];
  sources: {
    file?: string;
    envKeys: string[];
    cliKeys: string[];
    apiKeySource: string;
    baseUrlSource: string;
  };
}

function findConfigFile(cli: CliOverrides, env: NodeJS.ProcessEnv, cwd: string): { path?: string; explicit: boolean } {
  const explicit = cli.config ?? env[`${ENV_PREFIX}CONFIG`];
  if (explicit) return { path: resolvePath(explicit, cwd), explicit: true };
  const candidates = [
    join(cwd, `${SERVER_TITLE}.config.json`),
    join(homedir(), '.config', SERVER_TITLE, 'config.json'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  return found ? { path: found, explicit: false } : { explicit: false };
}

function readConfigFile(path: string, problems: ConfigProblem[]): ConfigFile | undefined {
  try {
    const parsed = configFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push({
          path: `file:${issue.path.join('.') || '(root)'}`,
          message: `配置文件校验失败：${issue.path.join('.') || '(root)'} ${issue.message}`,
          hint: path,
          severity: 'error',
        });
      }
      return undefined;
    }
    return parsed.data;
  } catch (error) {
    problems.push({
      path: 'file',
      message: `无法读取配置文件：${path}`,
      hint: error instanceof Error ? error.message : String(error),
      severity: 'error',
    });
    return undefined;
  }
}

interface EnvReader {
  seen: string[];
}

function envString(reader: EnvReader, env: NodeJS.ProcessEnv, name: string, fallbackName?: string): string | undefined {
  const hit = resolveEnvValue(name, env, fallbackName);
  if (hit.value !== undefined && hit.key) {
    if (!reader.seen.includes(hit.key)) reader.seen.push(hit.key);
    return hit.value;
  }
  return undefined;
}

function envBool(
  reader: EnvReader,
  env: NodeJS.ProcessEnv,
  name: string,
  problems: ConfigProblem[],
): boolean | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  reader.seen.push(name);
  const normalized = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  problems.push({
    path: name,
    message: `${name} 需要布尔值，收到：${raw}`,
    hint: '可用 1/0、true/false、yes/no、on/off',
    severity: 'error',
  });
  return undefined;
}

function envInt(
  reader: EnvReader,
  env: NodeJS.ProcessEnv,
  name: string,
  min: number,
  max: number,
  problems: ConfigProblem[],
): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  reader.seen.push(name);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    problems.push({
      path: name,
      message: `${name} 需要 ${min}..${max} 的整数，收到：${raw}`,
      severity: 'error',
    });
    return undefined;
  }
  return value;
}

function envList(reader: EnvReader, env: NodeJS.ProcessEnv, name: string): string[] | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  reader.seen.push(name);
  return splitList(raw);
}

function oneOf<T extends string>(
  reader: EnvReader,
  env: NodeJS.ProcessEnv,
  name: string,
  allowed: readonly T[],
  problems: ConfigProblem[],
): T | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  reader.seen.push(name);
  const value = raw.trim();
  if (!(allowed as readonly string[]).includes(value)) {
    problems.push({
      path: name,
      message: `${name} 取值非法：${value}`,
      hint: `可选：${allowed.join(' / ')}`,
      severity: 'error',
    });
    return undefined;
  }
  return value as T;
}

function pickToolsets(raw: string[] | undefined, problems: ConfigProblem[], where: string): Toolset[] | undefined {
  if (!raw) return undefined;
  const out: Toolset[] = [];
  for (const item of raw) {
    if (!(TOOLSETS as readonly string[]).includes(item)) {
      problems.push({
        path: where,
        message: `工具集取值非法：${item}`,
        hint: `可选：${TOOLSETS.join(' / ')}`,
        severity: 'error',
      });
      continue;
    }
    out.push(item as Toolset);
  }
  return out.length > 0 ? out : undefined;
}

export function loadConfig(cli: CliOverrides = {}, options: ConfigLoadOptions = {}): ConfigLoadResult {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const requireCredentials = options.requireCredentials ?? true;
  const problems: ConfigProblem[] = [];
  const reader: EnvReader = { seen: [] };
  const cliKeys: string[] = [];

  const located = findConfigFile(cli, env, cwd);
  let file: ConfigFile | undefined;
  if (located.path) {
    if (located.explicit && !existsSync(located.path)) {
      problems.push({
        path: 'file',
        message: `配置文件不存在：${located.path}`,
        hint: '检查 --config 或 REDMINE_MCP_CONFIG 的路径',
        severity: 'error',
      });
    } else {
      file = readConfigFile(located.path, problems);
    }
  }

  // ---- 基础标量 ----
  const transportFromEnv = oneOf(reader, env, `${ENV_PREFIX}TRANSPORT`, TRANSPORTS, problems);
  const transport = cli.transport ?? transportFromEnv ?? file?.transport ?? 'stdio';
  if (cli.transport) cliKeys.push('transport');

  const timezone =
    cli.timezone ?? envString(reader, env, `${ENV_PREFIX}TIMEZONE`) ?? file?.timezone ?? DEFAULTS.timezone;
  if (cli.timezone) cliKeys.push('timezone');
  if (!isValidTimeZone(timezone)) {
    problems.push({
      path: 'timezone',
      message: `时区无法识别：${timezone}`,
      hint: '使用 IANA 名称，例如 Asia/Shanghai',
      severity: 'error',
    });
  }

  // ---- Redmine 连接 ----
  const baseUrlHit = resolveEnvValue(`${ENV_PREFIX}BASE_URL`, env, 'REDMINE_API_URL');
  if (baseUrlHit.value && baseUrlHit.key) reader.seen.push(baseUrlHit.key);
  const rawBaseUrl = baseUrlHit.value ?? file?.redmine?.baseUrl ?? '';
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  if (!baseUrl) {
    problems.push({
      path: 'redmine.baseUrl',
      message: '未配置 Redmine 地址',
      hint: 'export REDMINE_MCP_BASE_URL="https://redmine.example.com"（也兼容 REDMINE_API_URL）',
      severity: 'error',
    });
  } else if (!/^https?:\/\/[^\s]+$/i.test(baseUrl)) {
    problems.push({
      path: 'redmine.baseUrl',
      message: `Redmine 地址不合法：${baseUrl}`,
      hint: '需要 http(s):// 开头、不带 /api 前缀',
      severity: 'error',
    });
  }

  const key = resolveApiKey(
    {
      ...(file?.redmine?.apiKey ? { inline: file.redmine.apiKey } : {}),
      ...(file?.redmine?.apiKeyEnv ? { envName: file.redmine.apiKeyEnv } : {}),
      ...(file?.redmine?.apiKeyFile ? { filePath: file.redmine.apiKeyFile } : {}),
    },
    env,
    cwd,
  );
  if (key.warning) {
    problems.push({
      path: 'redmine.apiKey',
      message: key.warning.message,
      hint: key.warning.hint,
      severity: 'warning',
    });
  }
  if (!key.apiKey && requireCredentials) {
    problems.push({
      path: 'redmine.apiKey',
      message: key.problem?.message ?? '未配置 Redmine API Key',
      ...(key.problem?.hint ? { hint: key.problem.hint } : {}),
      severity: 'error',
    });
  }

  const verifyTls = envBool(reader, env, `${ENV_PREFIX}VERIFY_TLS`, problems) ?? file?.redmine?.verifyTls ?? true;
  const caFileRaw = envString(reader, env, `${ENV_PREFIX}CA_FILE`) ?? file?.redmine?.caFile;
  const caFile = caFileRaw ? expandHome(caFileRaw) : undefined;
  const proxy = envString(reader, env, `${ENV_PREFIX}PROXY`) ?? file?.redmine?.proxy;
  const noProxy = envList(reader, env, `${ENV_PREFIX}NO_PROXY`) ?? file?.redmine?.noProxy ?? [];
  const timeoutMs =
    cli.timeoutMs ??
    envInt(reader, env, `${ENV_PREFIX}TIMEOUT_MS`, 1_000, 300_000, problems) ??
    file?.redmine?.timeoutMs ??
    DEFAULTS.timeoutMs;
  if (cli.timeoutMs) cliKeys.push('timeoutMs');
  const concurrency =
    cli.concurrency ??
    envInt(reader, env, `${ENV_PREFIX}CONCURRENCY`, 1, 8, problems) ??
    file?.redmine?.concurrency ??
    DEFAULTS.concurrency;
  if (cli.concurrency) cliKeys.push('concurrency');

  const userAgent = file?.redmine?.userAgent ?? `${SERVER_TITLE}/${readVersion()}`;

  // ---- 工具暴露 ----
  const modeFromEnv = oneOf(reader, env, `${ENV_PREFIX}MODE`, MODES, problems);
  const mode = cli.mode ?? modeFromEnv ?? file?.tools?.mode ?? 'standard';
  if (cli.mode) cliKeys.push('mode');

  const toolsetsFromEnv = envList(reader, env, `${ENV_PREFIX}TOOLSETS`);
  const toolsets = cli.toolsets ??
    pickToolsets(toolsetsFromEnv, problems, `${ENV_PREFIX}TOOLSETS`) ??
    pickToolsets(file?.tools?.toolsets as string[] | undefined, problems, 'tools.toolsets') ?? [...DEFAULT_TOOLSETS];
  if (cli.toolsets) cliKeys.push('toolsets');
  if (toolsets.length === 0) {
    problems.push({
      path: 'tools.toolsets',
      message: '工具集为空，将不会注册任何工具',
      hint: `可选：${TOOLSETS.join(' / ')}`,
      severity: 'error',
    });
  }

  // ---- 策略 ----
  const allowedProjectsRaw = envList(reader, env, `${ENV_PREFIX}ALLOWED_PROJECTS`) ?? undefined;
  const allowedProjects = (allowedProjectsRaw ?? file?.policy?.allowedProjects ?? []).map((item) => String(item));
  const requireConfirmRaw = envList(reader, env, `${ENV_PREFIX}REQUIRE_CONFIRM`);
  const requireConfirm = (requireConfirmRaw ??
    file?.policy?.requireConfirm ?? ['delete', 'bulk', 'wiki_delete']) as PolicyConfig['requireConfirm'];
  for (const action of requireConfirm) {
    if (!['delete', 'bulk', 'wiki_delete', 'wiki_overwrite'].includes(action)) {
      problems.push({
        path: 'policy.requireConfirm',
        message: `未知的确认动作：${String(action)}`,
        hint: '可选：delete / bulk / wiki_delete / wiki_overwrite',
        severity: 'error',
      });
    }
  }
  const confirmSecret =
    cli.confirmSecret ??
    envString(reader, env, `${ENV_PREFIX}CONFIRM_SECRET`) ??
    file?.policy?.confirmSecret ??
    randomUUID();
  if (cli.confirmSecret) cliKeys.push('confirmSecret');

  const confirmTtlSeconds =
    envInt(reader, env, `${ENV_PREFIX}CONFIRM_TTL_SECONDS`, 30, 600, problems) ??
    file?.policy?.confirmTtlSeconds ??
    DEFAULTS.confirmTtlSeconds;

  const allowedUploadDirs = (
    envList(reader, env, `${ENV_PREFIX}ALLOWED_UPLOAD_DIRS`) ??
    file?.policy?.allowedUploadDirs ??
    []
  ).map((dir) => resolvePath(dir, cwd));
  const allowedDownloadDirs = (
    envList(reader, env, `${ENV_PREFIX}ALLOWED_DOWNLOAD_DIRS`) ??
    file?.policy?.allowedDownloadDirs ?? [DEFAULT_DOWNLOAD_DIR]
  ).map((dir) => resolvePath(dir, cwd));

  const maxUploadBytes =
    envInt(reader, env, `${ENV_PREFIX}MAX_UPLOAD_BYTES`, 1_024, 2_147_483_648, problems) ??
    file?.policy?.maxUploadBytes ??
    DEFAULTS.maxUploadBytes;
  const maxDownloadBytes =
    envInt(reader, env, `${ENV_PREFIX}MAX_DOWNLOAD_BYTES`, 1_024, 2_147_483_648, problems) ??
    file?.policy?.maxDownloadBytes ??
    DEFAULTS.maxDownloadBytes;

  // ---- HTTP ----
  const httpHost =
    cli.httpHost ?? envString(reader, env, `${ENV_PREFIX}HTTP_HOST`) ?? file?.http?.host ?? DEFAULTS.httpHost;
  if (cli.httpHost) cliKeys.push('httpHost');
  const httpPort =
    cli.httpPort ??
    envInt(reader, env, `${ENV_PREFIX}HTTP_PORT`, 1, 65_535, problems) ??
    file?.http?.port ??
    DEFAULTS.httpPort;
  if (cli.httpPort) cliKeys.push('httpPort');
  const httpPathRaw =
    cli.httpPath ?? envString(reader, env, `${ENV_PREFIX}HTTP_PATH`) ?? file?.http?.path ?? DEFAULTS.httpPath;
  if (cli.httpPath) cliKeys.push('httpPath');
  const httpPath = httpPathRaw.startsWith('/') ? httpPathRaw : `/${httpPathRaw}`;
  const authToken =
    cli.authToken ??
    envString(reader, env, `${ENV_PREFIX}HTTP_AUTH_TOKEN`) ??
    (file?.http?.authTokenEnv ? env[file.http.authTokenEnv] : undefined) ??
    file?.http?.authToken;
  if (cli.authToken) cliKeys.push('authToken');
  const allowedHosts = envList(reader, env, `${ENV_PREFIX}HTTP_ALLOWED_HOSTS`) ?? file?.http?.allowedHosts ?? [];
  const corsOrigins = envList(reader, env, `${ENV_PREFIX}HTTP_CORS_ORIGINS`) ?? file?.http?.corsOrigins ?? [];
  const trustProxy = envBool(reader, env, `${ENV_PREFIX}HTTP_TRUST_PROXY`, problems) ?? file?.http?.trustProxy ?? false;

  if (transport === 'http' && !authToken && !isLoopback(httpHost)) {
    problems.push({
      path: 'http.authToken',
      message: `HTTP 传输缺少 Bearer 令牌，且监听地址 ${httpHost} 不是回环地址`,
      hint: '配置 REDMINE_MCP_HTTP_AUTH_TOKEN，或改为监听 127.0.0.1',
      severity: 'warning',
    });
  }

  // ---- 缓存 ----
  const cacheTtlFromEnv = envInt(reader, env, `${ENV_PREFIX}CACHE_TTL_SECONDS`, 0, 3_600, problems);
  const metadataTtlSeconds = cli.noCache
    ? 0
    : (cacheTtlFromEnv ?? file?.cache?.metadataTtlSeconds ?? DEFAULTS.metadataTtlSeconds);
  if (cli.noCache) cliKeys.push('noCache');
  const maxEntries =
    envInt(reader, env, `${ENV_PREFIX}CACHE_MAX_ENTRIES`, 0, 5_000, problems) ??
    file?.cache?.maxEntries ??
    DEFAULTS.cacheMaxEntries;

  const cacheDriverFromEnv = envString(reader, env, `${ENV_PREFIX}CACHE_DRIVER`);
  const driver: AppConfig['cache']['driver'] =
    cacheDriverFromEnv === 'sqlite' || cacheDriverFromEnv === 'memory' || cacheDriverFromEnv === 'off'
      ? cacheDriverFromEnv
      : (file?.cache?.driver ?? 'sqlite');
  const cacheEnabledFromEnv = envBool(reader, env, `${ENV_PREFIX}CACHE_ENABLED`, problems);
  const enabled = cli.noCache ? false : (cacheEnabledFromEnv ?? file?.cache?.enabled ?? true);
  const cacheDir = resolvePath(
    envString(reader, env, `${ENV_PREFIX}CACHE_PATH`) ?? file?.cache?.path ?? join(homedir(), '.cache', 'redmine-mcp'),
    cwd,
  );
  const cache: AppConfig['cache'] = {
    enabled: enabled && driver !== 'off',
    driver,
    path: cacheDir,
    metadataTtlSeconds,
    maxEntries,
    storeJournals: file?.cache?.storeJournals ?? true,
    openIssueTtlSeconds:
      envInt(reader, env, `${ENV_PREFIX}CACHE_OPEN_TTL`, 0, 86_400, problems) ??
      file?.cache?.openIssueTtlSeconds ??
      DEFAULTS.cacheOpenTtlSeconds,
    closedIssueTtlSeconds: file?.cache?.closedIssueTtlSeconds ?? DEFAULTS.cacheClosedTtlSeconds,
    closedImmutableAfterDays: file?.cache?.closedImmutableAfterDays ?? DEFAULTS.cacheClosedImmutableAfterDays,
    autoFillOnList: file?.cache?.autoFillOnList ?? true,
    autoFillLimit: file?.cache?.autoFillLimit ?? DEFAULTS.cacheAutoFillLimit,
    autoSyncBeforeReport: file?.cache?.autoSyncBeforeReport ?? true,
    syncWindowDays:
      envInt(reader, env, `${ENV_PREFIX}CACHE_SYNC_WINDOW_DAYS`, 1, 1_825, problems) ??
      file?.cache?.syncWindowDays ??
      DEFAULTS.cacheSyncWindowDays,
    coverageGuardDays: file?.cache?.coverageGuardDays ?? DEFAULTS.cacheCoverageGuardDays,
    maxSyncIssuesPerRun: file?.cache?.maxSyncIssuesPerRun ?? DEFAULTS.cacheMaxSyncIssues,
    syncConcurrency: file?.cache?.syncConcurrency ?? DEFAULTS.concurrency,
    pruneAfterDays:
      envInt(reader, env, `${ENV_PREFIX}CACHE_PRUNE_DAYS`, 7, 3_650, problems) ??
      file?.cache?.pruneAfterDays ??
      DEFAULTS.cachePruneAfterDays,
    maxDbSizeMb: file?.cache?.maxDbSizeMb ?? DEFAULTS.cacheMaxDbSizeMb,
  };

  // ---- 报告 ----
  const outputDir = resolvePath(
    envString(reader, env, `${ENV_PREFIX}REPORTS_OUTPUT_DIR`) ?? file?.reports?.outputDir ?? DEFAULTS.reportsOutputDir,
    cwd,
  );
  const statusAliases = {
    pending_test: file?.reports?.statusAliases?.pending_test ?? ['待测试'],
    completed: file?.reports?.statusAliases?.completed ?? ['已完成'],
    closed: file?.reports?.statusAliases?.closed ?? ['已完成', '已拒绝'],
  };
  const roleFromUserField = {
    field: file?.reports?.roleFromUserField?.field ?? DEFAULTS.roleFieldName,
    map: file?.reports?.roleFromUserField?.map ?? {
      研发: '研发' as const,
      开发: '研发' as const,
      测试: '测试' as const,
    },
  };
  const reportProjects = (file?.reports?.projects ?? []).map((item) => ({
    id: String(item.id),
    ...(item.name ? { name: item.name } : {}),
    ...(item.abbr ? { abbr: item.abbr } : {}),
  }));
  const members: AppConfig['reports']['members'] = (file?.reports?.members ?? [])
    .filter((item) => (MEMBER_ROLES as readonly string[]).includes(item.role))
    .map((item) => ({
      user_id: item.user_id,
      ...(item.name ? { name: item.name } : {}),
      role: item.role,
    }));

  // ---- 日志 ----
  const logLevelFromEnv = envString(reader, env, `${ENV_PREFIX}LOG_LEVEL`);
  const logLevel = cli.logLevel ?? (logLevelFromEnv as LogLevel | undefined) ?? file?.log?.level ?? 'info';
  if (cli.logLevel) cliKeys.push('logLevel');
  if (!(LOG_LEVELS as readonly string[]).includes(logLevel)) {
    problems.push({
      path: 'log.level',
      message: `日志级别非法：${String(logLevel)}`,
      hint: `可选：${LOG_LEVELS.join(' / ')}`,
      severity: 'error',
    });
  }
  const logFormatFromEnv = envString(reader, env, `${ENV_PREFIX}LOG_FORMAT`);
  const logFormat = cli.logFormat ?? (logFormatFromEnv as LogFormat | undefined) ?? file?.log?.format ?? 'pretty';
  if (cli.logFormat) cliKeys.push('logFormat');
  if (!(LOG_FORMATS as readonly string[]).includes(logFormat)) {
    problems.push({
      path: 'log.format',
      message: `日志格式非法：${String(logFormat)}`,
      hint: `可选：${LOG_FORMATS.join(' / ')}`,
      severity: 'error',
    });
  }

  const config: AppConfig = {
    transport,
    timezone,
    redmine: {
      baseUrl,
      apiKey: key.apiKey,
      apiKeySource: key.source,
      verifyTls,
      ...(caFile ? { caFile } : {}),
      ...(proxy ? { proxy } : {}),
      noProxy,
      timeoutMs,
      concurrency,
      userAgent,
    },
    http: {
      host: httpHost,
      port: httpPort,
      path: httpPath,
      ...(authToken ? { authToken } : {}),
      allowedHosts,
      corsOrigins,
      trustProxy,
    },
    tools: { mode, toolsets },
    policy: {
      allowedProjects,
      requireConfirm,
      confirmSecret,
      confirmTtlSeconds,
      allowedUploadDirs,
      allowedDownloadDirs,
      maxUploadBytes,
      maxDownloadBytes,
    },
    cache,
    reports: { outputDir, statusAliases, roleFromUserField, projects: reportProjects, members },
    log: { level: logLevel, format: logFormat },
    ...(located.path ? { configFile: located.path } : {}),
  };

  return {
    config,
    problems,
    sources: {
      ...(located.path ? { file: located.path } : {}),
      envKeys: reader.seen,
      cliKeys,
      apiKeySource: key.source,
      baseUrlSource: baseUrlHit.key ?? (file?.redmine?.baseUrl ? 'file' : 'none'),
    },
  };
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

function readVersion(): string {
  try {
    return process.env.npm_package_version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}
