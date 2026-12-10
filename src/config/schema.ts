import { z } from 'zod';

export const MODES = ['read-only', 'standard', 'full'] as const;
export type Mode = (typeof MODES)[number];

export const TOOLSETS = [
  'discovery',
  'metadata',
  'projects',
  'issues',
  'attachments',
  'wiki',
  'search',
  'reports',
  'admin',
  'cache',
] as const;
export type Toolset = (typeof TOOLSETS)[number];

export const TRANSPORTS = ['stdio', 'http'] as const;
export type Transport = (typeof TRANSPORTS)[number];

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const LOG_FORMATS = ['pretty', 'json'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

export const CONFIRM_ACTIONS = ['delete', 'bulk', 'wiki_delete', 'wiki_overwrite'] as const;
export type ConfirmAction = (typeof CONFIRM_ACTIONS)[number];

export const MEMBER_ROLES = ['研发', '测试'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** admin 默认关闭：custom_fields API 需要管理员权限 */
export const DEFAULT_TOOLSETS: Toolset[] = [
  'discovery',
  'metadata',
  'projects',
  'issues',
  'attachments',
  'wiki',
  'search',
  'reports',
  'cache',
];

export const DEFAULTS = {
  timeoutMs: 30_000,
  concurrency: 4,
  timezone: 'Asia/Shanghai',
  httpHost: '127.0.0.1',
  httpPort: 8972,
  httpPath: '/mcp',
  metadataTtlSeconds: 300,
  cacheMaxEntries: 200,
  cacheOpenTtlSeconds: 30,
  cacheClosedTtlSeconds: 86_400,
  cacheClosedImmutableAfterDays: 30,
  cacheAutoFillLimit: 20,
  cacheSyncWindowDays: 90,
  cacheCoverageGuardDays: 30,
  cacheMaxSyncIssues: 2_000,
  cachePruneAfterDays: 180,
  cacheMaxDbSizeMb: 512,
  confirmTtlSeconds: 120,
  maxUploadBytes: 52_428_800,
  maxDownloadBytes: 104_857_600,
  reportsOutputDir: './tmp',
  roleFieldName: '岗位类别',
} as const;

/** Redmine 服务端 limit 硬上限（实测：limit=500 被钳成 100 且不报错） */
export const REDMINE_MAX_LIMIT = 100;

/** 默认的下载目录；policy.allowedDownloadDirs 为空时使用 */
export const DEFAULT_DOWNLOAD_DIR = '/tmp/redmine-mcp-downloads';

// ------------------------------------------------------------
// 配置文件 schema（对外发布为 config.schema.json，由本文件生成）
// ------------------------------------------------------------

const redmineFileSchema = z.object({
  baseUrl: z.string().min(1).optional(),
  apiKey: z.string().min(1).optional(),
  apiKeyEnv: z.string().min(1).optional(),
  apiKeyFile: z.string().min(1).optional(),
  verifyTls: z.boolean().optional(),
  caFile: z.string().min(1).optional(),
  proxy: z.string().min(1).optional(),
  noProxy: z.array(z.string()).optional(),
  timeoutMs: z.number().int().min(1_000).max(300_000).optional(),
  concurrency: z.number().int().min(1).max(8).optional(),
  userAgent: z.string().min(1).optional(),
});

const httpFileSchema = z.object({
  host: z.string().min(1).optional(),
  port: z.number().int().min(1).max(65_535).optional(),
  path: z.string().startsWith('/').optional(),
  authToken: z.string().optional(),
  authTokenEnv: z.string().min(1).optional(),
  allowedHosts: z.array(z.string()).optional(),
  corsOrigins: z.array(z.string()).optional(),
  trustProxy: z.boolean().optional(),
});

const toolsFileSchema = z.object({
  mode: z.enum(MODES).optional(),
  toolsets: z.array(z.enum(TOOLSETS)).optional(),
});

const policyFileSchema = z.object({
  allowedProjects: z.array(z.union([z.string(), z.number().int()])).optional(),
  requireConfirm: z.array(z.enum(CONFIRM_ACTIONS)).optional(),
  confirmSecret: z.string().optional(),
  confirmSecretEnv: z.string().min(1).optional(),
  confirmTtlSeconds: z.number().int().min(30).max(600).optional(),
  allowedUploadDirs: z.array(z.string()).optional(),
  allowedDownloadDirs: z.array(z.string()).optional(),
  maxUploadBytes: z.number().int().min(1_024).optional(),
  maxDownloadBytes: z.number().int().min(1_024).optional(),
});

const cacheFileSchema = z.object({
  enabled: z.boolean().optional(),
  driver: z.enum(['sqlite', 'memory', 'off']).optional(),
  path: z.string().min(1).optional(),
  metadataTtlSeconds: z.number().int().min(0).max(3_600).optional(),
  maxEntries: z.number().int().min(0).max(5_000).optional(),
  storeJournals: z.boolean().optional(),
  openIssueTtlSeconds: z.number().int().min(0).max(86_400).optional(),
  closedIssueTtlSeconds: z.number().int().min(0).max(2_592_000).optional(),
  closedImmutableAfterDays: z.number().int().min(0).max(3_650).optional(),
  autoFillOnList: z.boolean().optional(),
  autoFillLimit: z.number().int().min(0).max(200).optional(),
  autoSyncBeforeReport: z.boolean().optional(),
  syncWindowDays: z.number().int().min(1).max(1_825).optional(),
  coverageGuardDays: z.number().int().min(0).max(365).optional(),
  maxSyncIssuesPerRun: z.number().int().min(10).max(50_000).optional(),
  syncConcurrency: z.number().int().min(1).max(8).optional(),
  pruneAfterDays: z.number().int().min(7).max(3_650).optional(),
  maxDbSizeMb: z.number().int().min(16).max(8_192).optional(),
});

const reportsFileSchema = z.object({
  outputDir: z.string().min(1).optional(),
  roleFromUserField: z
    .object({
      field: z.string().min(1).optional(),
      map: z.record(z.string(), z.enum(MEMBER_ROLES)).optional(),
    })
    .optional(),
  statusAliases: z
    .object({
      pending_test: z.array(z.string()).optional(),
      completed: z.array(z.string()).optional(),
      closed: z.array(z.string()).optional(),
    })
    .optional(),
  projects: z
    .array(
      z.object({
        id: z.union([z.string(), z.number().int()]),
        name: z.string().optional(),
        abbr: z.string().optional(),
      }),
    )
    .optional(),
  members: z
    .array(
      z.object({
        user_id: z.number().int(),
        name: z.string().optional(),
        role: z.enum(MEMBER_ROLES),
      }),
    )
    .optional(),
});

const logFileSchema = z.object({
  level: z.enum(LOG_LEVELS).optional(),
  format: z.enum(LOG_FORMATS).optional(),
});

export const configFileSchema = z.object({
  transport: z.enum(TRANSPORTS).optional(),
  timezone: z.string().min(1).optional(),
  redmine: redmineFileSchema.optional(),
  http: httpFileSchema.optional(),
  tools: toolsFileSchema.optional(),
  policy: policyFileSchema.optional(),
  cache: cacheFileSchema.optional(),
  reports: reportsFileSchema.optional(),
  log: logFileSchema.optional(),
});

export type ConfigFile = z.infer<typeof configFileSchema>;

// ------------------------------------------------------------
// 运行时配置
// ------------------------------------------------------------

export type ApiKeySource = 'env' | 'file' | 'config' | 'legacy-env' | 'none';

export interface RedmineConfig {
  baseUrl: string;
  apiKey: string;
  apiKeySource: ApiKeySource;
  verifyTls: boolean;
  caFile?: string;
  proxy?: string;
  noProxy: string[];
  timeoutMs: number;
  concurrency: number;
  userAgent: string;
}

export interface HttpConfig {
  host: string;
  port: number;
  path: string;
  authToken?: string;
  allowedHosts: string[];
  corsOrigins: string[];
  trustProxy: boolean;
}

export interface ToolsConfig {
  mode: Mode;
  toolsets: Toolset[];
}

export interface PolicyConfig {
  allowedProjects: string[];
  requireConfirm: ConfirmAction[];
  confirmSecret: string;
  confirmTtlSeconds: number;
  allowedUploadDirs: string[];
  allowedDownloadDirs: string[];
  maxUploadBytes: number;
  maxDownloadBytes: number;
}

export interface CacheConfig {
  enabled: boolean;
  driver: 'sqlite' | 'memory' | 'off';
  /** 缓存目录；文件名按 baseUrl 生成 */
  path: string;
  metadataTtlSeconds: number;
  maxEntries: number;
  storeJournals: boolean;
  openIssueTtlSeconds: number;
  closedIssueTtlSeconds: number;
  closedImmutableAfterDays: number;
  autoFillOnList: boolean;
  autoFillLimit: number;
  autoSyncBeforeReport: boolean;
  syncWindowDays: number;
  coverageGuardDays: number;
  maxSyncIssuesPerRun: number;
  syncConcurrency: number;
  pruneAfterDays: number;
  maxDbSizeMb: number;
}

/** 默认缓存配置（测试与内部构造用；正式加载走 config/load.ts） */
export function defaultCacheConfig(overrides: Partial<CacheConfig> = {}): CacheConfig {
  return {
    enabled: true,
    driver: 'sqlite',
    path: '.cache/redmine-mcp',
    metadataTtlSeconds: DEFAULTS.metadataTtlSeconds,
    maxEntries: DEFAULTS.cacheMaxEntries,
    storeJournals: true,
    openIssueTtlSeconds: DEFAULTS.cacheOpenTtlSeconds,
    closedIssueTtlSeconds: DEFAULTS.cacheClosedTtlSeconds,
    closedImmutableAfterDays: DEFAULTS.cacheClosedImmutableAfterDays,
    autoFillOnList: true,
    autoFillLimit: DEFAULTS.cacheAutoFillLimit,
    autoSyncBeforeReport: true,
    syncWindowDays: DEFAULTS.cacheSyncWindowDays,
    coverageGuardDays: DEFAULTS.cacheCoverageGuardDays,
    maxSyncIssuesPerRun: DEFAULTS.cacheMaxSyncIssues,
    syncConcurrency: DEFAULTS.concurrency,
    pruneAfterDays: DEFAULTS.cachePruneAfterDays,
    maxDbSizeMb: DEFAULTS.cacheMaxDbSizeMb,
    ...overrides,
  };
}

export interface ReportProjectConfig {
  id: string;
  name?: string;
  abbr?: string;
}

export interface ReportMemberConfig {
  user_id: number;
  name?: string;
  role: MemberRole;
}

export interface RoleFromUserFieldConfig {
  /** 用户自定义字段名，例如「岗位类别」 */
  field: string;
  /** 字段值 → 统计角色；未命中的值不计入研发/测试维度 */
  map: Record<string, MemberRole>;
}

export interface ReportStatusAliases {
  pending_test: string[];
  /** 已完成类状态名（用于把关闭拆成已完成/已拒绝） */
  completed: string[];
  /** 关闭类状态名（首次关闭时间线的判定集合，本实例=已完成+已拒绝） */
  closed: string[];
}

export interface ReportsConfig {
  outputDir: string;
  statusAliases: ReportStatusAliases;
  roleFromUserField: RoleFromUserFieldConfig;
  projects: ReportProjectConfig[];
  members: ReportMemberConfig[];
}

export interface LogConfig {
  level: LogLevel;
  format: LogFormat;
}

export interface AppConfig {
  transport: Transport;
  timezone: string;
  redmine: RedmineConfig;
  http: HttpConfig;
  tools: ToolsConfig;
  policy: PolicyConfig;
  cache: CacheConfig;
  reports: ReportsConfig;
  log: LogConfig;
  configFile?: string;
}
