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
  confirmTtlSeconds: 120,
  maxUploadBytes: 52_428_800,
  maxDownloadBytes: 104_857_600,
  reportsOutputDir: './tmp',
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
  metadataTtlSeconds: z.number().int().min(0).max(3_600).optional(),
  maxEntries: z.number().int().min(0).max(5_000).optional(),
});

const reportsFileSchema = z.object({
  outputDir: z.string().min(1).optional(),
  statusAliases: z
    .object({
      pending_test: z.array(z.string()).optional(),
      completed: z.array(z.string()).optional(),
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
  metadataTtlSeconds: number;
  maxEntries: number;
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

export interface ReportStatusAliases {
  pending_test: string[];
  completed: string[];
}

export interface ReportsConfig {
  outputDir: string;
  statusAliases: ReportStatusAliases;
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
