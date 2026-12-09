/**
 * redmine-mcp 接口契约（规范文件，非实现）
 *
 * 用法：
 * - 本文件是**规范**，编码阶段会被拆成 `src/contracts/*.ts` 并被 `src/**` 实际引用；
 * - 这里只放类型声明，不放任何运行时实现，因此不参与 `tsc` 编译（tsconfig 只包含 src/**）；
 * - 任何字段增删都必须先改本文件与 `docs/tool-spec.md`，再改代码。
 *
 * 命名约定：
 * - 工具名 `redmine_` 前缀；参数与返回字段统一 snake_case（与 Redmine API 一致，读回来可直接回填参数）；
 * - 时间统一 ISO-8601 字符串：Redmine 原始 UTC 用 `*_on`，本地时区补充用 `*_local`；
 * - 可空字段用 `| null`，可缺失字段用 `?`（Redmine 不同版本会裁剪字段，见 docs/api-compatibility.md）。
 */

// ============================================================
// 1. 基础枚举
// ============================================================

/** 运行模式：决定注册哪些工具（26 / 36 / 41） */
export type Mode = 'read-only' | 'standard' | 'full';

/** 工具集：决定注册哪些工具族 */
export type Toolset =
  | 'discovery'
  | 'metadata'
  | 'projects'
  | 'issues'
  | 'attachments'
  | 'wiki'
  | 'search'
  | 'reports'
  | 'admin';

/** 传输方式 */
export type Transport = 'stdio' | 'http';

/** 需要二次确认的动作类别 */
export type ConfirmAction = 'delete' | 'bulk' | 'wiki_delete' | 'wiki_overwrite';

/** 日志级别 */
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'silent';

/** 日志格式 */
export type LogFormat = 'pretty' | 'json';

/** 工单关联类型 */
export type RelationType =
  | 'relates'
  | 'duplicates'
  | 'duplicated'
  | 'blocks'
  | 'blocked'
  | 'precedes'
  | 'follows'
  | 'copied_to'
  | 'copied_from';

/** 报告中的角色 */
export type MemberRole = '研发' | '测试';

/** 时间筛选表达式：`>=d` / `<=d` / `<d` / `><d1|d2` / 裸日期 */
export type DateFilter = string;

// ============================================================
// 2. 配置（对应 config.schema.json）
// ============================================================

export interface RedmineConfig {
  /** 站点根地址，不带 /api，例如 https://redmine.example.com */
  baseUrl: string;
  apiKey: string;
  /** 实际生效的 key 来源，便于 --dry-run 与排障 */
  apiKeySource: 'env' | 'file' | 'config' | 'legacy-env' | 'none';
  verifyTls: boolean;
  caFile?: string;
  proxy?: string;
  noProxy: string[];
  timeoutMs: number;
  /** 1..8，默认 4 */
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
  /** 非空时写操作只允许作用于这些项目（id 或 identifier） */
  allowedProjects: string[];
  requireConfirm: ConfirmAction[];
  confirmSecret: string;
  confirmTtlSeconds: number;
  /** 空数组表示禁用上传 */
  allowedUploadDirs: string[];
  allowedDownloadDirs: string[];
  maxUploadBytes: number;
  maxDownloadBytes: number;
}

export interface CacheConfig {
  /** 仅元数据缓存；工单永不缓存 */
  metadataTtlSeconds: number;
  maxEntries: number;
}

export interface ReportProjectConfig {
  id: string | number;
  name?: string;
  abbr?: string;
}

export interface ReportMemberConfig {
  user_id: number;
  name?: string;
  role: MemberRole;
}

export interface ReportsConfig {
  outputDir: string;
  statusAliases: {
    pending_test: string[];
    completed: string[];
  };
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
}

/** 配置加载结果：问题一次性收集，不为单条错误提前退出 */
export interface ConfigLoadResult {
  config: AppConfig;
  problems: ConfigProblem[];
  sources: {
    file?: string;
    envKeys: string[];
    cliKeys: string[];
  };
}

export interface ConfigProblem {
  /** 点分路径，例如 redmine.baseUrl */
  path: string;
  message: string;
  hint?: string;
  severity: 'error' | 'warning';
}

// ============================================================
// 3. 工具契约
// ============================================================

export interface ToolAnnotations {
  /** 只读：不改变服务端状态 */
  readOnlyHint: boolean;
  /** 破坏性：可能造成不可恢复的数据丢失 */
  destructiveHint: boolean;
  /** 幂等：同参数重复执行结果一致 */
  idempotentHint: boolean;
  /** 会访问外部系统（Redmine 本身也算） */
  openWorldHint: boolean;
}

export interface ToolDefinition {
  /** 对模型可见的唯一名，redmine_ 前缀 */
  name: string;
  /** 中文短标题 */
  title: string;
  /** 何时用 / 边界 / 前置条件，2~4 句中文 */
  description: string;
  toolset: Toolset;
  minMode: Mode;
  /** zod schema（本契约文件只声明存在性，具体形态见各工具实现） */
  inputSchema: unknown;
  outputSchema?: unknown;
  annotations: ToolAnnotations;
  handler: (args: Record<string, unknown>, ctx: AppContext) => Promise<ToolResult>;
}

/** 工具层共用的执行上下文 */
export interface AppContext {
  config: AppConfig;
  logger: Logger;
  client: RedmineClient;
  /** 元数据缓存（LRU + TTL） */
  cache: MetadataCache;
  /** 最近一次调用的上游可达性，供 /healthz 使用（不做主动探测） */
  health: { lastOkAt?: string; lastErrorAt?: string; lastErrorCode?: string };
  startedAt: number;
}

export interface Logger {
  child(fields: Record<string, unknown>): Logger;
  trace(event: string, fields?: Record<string, unknown>): void;
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface MetadataCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, ttlSeconds?: number): void;
  clear(): void;
  stats(): { entries: number; hits: number; misses: number };
}

// ============================================================
// 4. 返回与错误
// ============================================================

export type ToolResult =
  | { isError?: false; content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown> }
  | {
      isError: true;
      content: Array<{ type: 'text'; text: string }>;
      structuredContent: { error: ErrorPayload };
    };

export type ErrorCode =
  | 'AUTH_FAILED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'CONFIG_ERROR'
  | 'INVALID_ARGUMENT'
  | 'POLICY_DENIED'
  | 'CONFIRM_REQUIRED'
  | 'CONFIRM_INVALID'
  | 'UNSUPPORTED_VERSION'
  | 'FILE_TOO_LARGE'
  | 'UPSTREAM_ERROR';

export interface ErrorPayload {
  code: ErrorCode;
  /** 中文、结论式，例如「工单 #100001 不存在」 */
  message: string;
  /** 可执行动作句，例如「用 redmine_search_issues 确认 id」 */
  hint?: string;
  retryable: boolean;
  http_status?: number;
  /** 422 的 errors[] 原文，逐条保留 */
  details?: string[];
}

/** 统一分页信封 */
export interface Page<T> {
  items: T[];
  total_count: number;
  offset: number;
  limit: number;
  has_more: boolean;
  next_offset: number | null;
  pages: number;
  /** 实际发出的请求数（limit>100 时会分片） */
  requests: number;
  /** 非致命提示，例如「index 不支持 include=journals，已忽略」 */
  warnings: string[];
}

// ============================================================
// 5. 二次确认令牌
// ============================================================

export interface ConfirmPayload {
  /** 工具名，例如 redmine_delete_issue */
  tool: string;
  /** 作用对象，例如 issue:100001 */
  target: string;
  /** 入参排序后的 HMAC，防参数替换 */
  paramsHash: string;
  /** 过期时间（epoch ms） */
  exp: number;
}

export interface ConfirmToken {
  token: string;
  expires_at: string;
}

export interface ConfirmationRequired {
  required: true;
  action: ConfirmAction;
  token: string;
  expires_at: string;
  /** 给用户看的预演文本，模型应原样转述 */
  preview: string;
}

// ============================================================
// 6. Redmine DTO
// ============================================================

export interface IdName {
  id: number;
  name: string;
}

export interface ProjectRef {
  id: number;
  name: string;
}

export interface IssueStatusRef {
  id: number;
  name: string;
  is_closed: boolean;
}

export interface Attachment {
  id: number;
  filename: string;
  filesize: number;
  content_type: string;
  description: string;
  author?: IdName;
  created_on: string;
  /** Redmine 返回的绝对 URL；MCP 端另给由 baseUrl 重建的 download_url */
  content_url?: string;
  download_url?: string;
}

export interface IssueSummary {
  id: number;
  subject: string;
  project: ProjectRef;
  tracker: IdName;
  status: IssueStatusRef;
  priority?: IdName;
  author?: IdName;
  assigned_to?: IdName | null;
  category?: IdName | null;
  fixed_version?: IdName | null;
  parent?: { id: number } | null;
  start_date?: string | null;
  due_date?: string | null;
  done_ratio?: number;
  is_private?: boolean;
  estimated_hours?: number | null;
  spent_hours?: number;
  created_on: string;
  updated_on: string;
  closed_on?: string | null;
  /** 人类可点链接：baseUrl + /issues/:id */
  url: string;
}

export interface JournalDetail {
  property: 'attr' | 'cf' | 'attachment' | 'relation';
  name: string;
  old_value: string | null;
  new_value: string | null;
}

export interface Journal {
  id: number;
  user?: IdName;
  notes?: string;
  private_notes?: boolean;
  created_on: string;
  updated_on?: string;
  details?: JournalDetail[];
  /** 7.1+ 才有；当前实例不返回 */
  reactions?: unknown[];
}

export interface IssueRelation {
  id: number;
  issue_id: number;
  issue_to_id: number;
  relation_type: RelationType;
  delay?: number | null;
  /** expand=true 时补充的对端工单摘要 */
  other_issue?: IssueSummary;
}

export interface CustomFieldValue {
  id: number;
  name: string;
  value: string | string[] | null;
  /** 7.0+ 自定义字段 API 才有 */
  multiple?: boolean;
}

export interface IssueDetail extends IssueSummary {
  description?: string | null;
  description_truncated?: boolean;
  description_total_chars?: number;
  custom_fields?: CustomFieldValue[];
  attachments?: Attachment[];
  relations?: IssueRelation[];
  children?: Array<{ id: number; subject: string; tracker?: IdName }>;
  journals?: Journal[];
  watchers?: IdName[];
  allowed_statuses?: IssueStatusRef[];
  total_estimated_hours?: number | null;
  total_spent_hours?: number | null;
}

export interface Version {
  id: number;
  name: string;
  description?: string;
  status: 'open' | 'locked' | 'closed';
  due_date?: string | null;
  effective_date?: string | null;
  sharing?: string;
  project?: ProjectRef;
  created_on?: string;
  updated_on?: string;
}

export interface IssueCategory {
  id: number;
  name: string;
  project?: ProjectRef;
  assigned_to?: IdName | null;
}

export interface Membership {
  id: number;
  project?: ProjectRef;
  principal?: { id: number; name: string; type?: string };
  user?: IdName;
  group?: IdName;
  roles?: IdName[];
}

export interface User {
  id: number;
  login?: string;
  firstname?: string;
  lastname?: string;
  /** 由 lastname + firstname 拼出，遵循实例的显示顺序 */
  display_name?: string;
  mail?: string;
  admin?: boolean;
  status?: number;
  created_on?: string;
  updated_on?: string;
  last_login_on?: string | null;
  custom_fields?: CustomFieldValue[];
  groups?: Array<{ id: number; name: string }>;
}

export interface Tracker {
  id: number;
  name: string;
  description?: string | null;
  /** 该类型新建工单的默认状态 */
  default_status?: IdName;
  /** 该类型允许的标准字段，决定能否指派/设类别等 */
  enabled_standard_fields?: string[];
}

export interface Status {
  id: number;
  name: string;
  is_closed: boolean;
  description?: string | null;
}

export interface Priority {
  id: number;
  name: string;
  is_default?: boolean;
  active?: boolean;
}

export interface WikiPageSummary {
  title: string;
  version: number;
  parent?: { title: string } | null;
  /** 7.0+ 才有；6.x 缺失，必须 optional */
  project?: ProjectRef;
  created_on?: string;
  updated_on?: string;
}

export interface WikiPage extends WikiPageSummary {
  author?: IdName;
  comments?: string;
  text?: string;
  text_truncated?: boolean;
  text_total_chars?: number;
  url?: string;
}

export interface SearchResult {
  id: number;
  title: string;
  type: 'issue' | 'news' | 'document' | 'changeset' | 'wiki-page' | 'message' | 'project' | string;
  url: string;
  description?: string;
  datetime?: string;
}

export interface TimeEntry {
  id: number;
  project?: ProjectRef;
  issue?: { id: number };
  user?: IdName;
  activity?: IdName;
  hours: number;
  comments?: string;
  spent_on: string;
  created_on?: string;
  updated_on?: string;
}

export interface SavedQuery {
  id: number;
  name: string;
  is_public: boolean;
  project_id?: number | null;
}

export interface CustomFieldDefinition {
  id: number;
  name: string;
  customized_type?: string;
  field_format?: string;
  is_required?: boolean;
  is_filter?: boolean;
  /** 6.1+ */
  editable?: boolean;
  /** 7.0+ */
  is_for_all?: boolean;
  possible_values?: Array<{ value: string; label?: string }> | null;
  default_value?: unknown;
  projects?: ProjectRef[];
  roles?: IdName[];
}

// ============================================================
// 7. 版本探测
// ============================================================

export interface RedmineCapabilities {
  /** 用 null 能否清空 assigned_to_id（7.0.4 起 true） */
  clear_assignee_via_null: boolean;
  /** wiki 响应是否带 project（7.0.0 详情 / 7.0.1 列表） */
  wiki_page_project: boolean;
  oauth2: boolean;
  webhooks: boolean;
  reactions: boolean;
  /** custom_fields API 是否可读（需 admin） */
  custom_fields_readable: boolean;
  /** 服务端 limit 硬上限，实测 100 */
  max_limit: number;
}

export interface ProbeReport {
  ok: boolean;
  user: {
    id: number;
    login: string;
    name: string;
    admin: boolean;
  };
  /** 只读探测得到的**下界**，例如 ">=7.0.1"；无法判定时为 "unknown" */
  version_guess: string;
  version_evidence: string[];
  version_note?: string;
  capabilities: RedmineCapabilities;
  counts: {
    projects?: number;
    trackers?: number;
    statuses?: number;
  };
  latency_ms: number;
  warnings: string[];
}

// ============================================================
// 8. Redmine 客户端契约
// ============================================================

export interface RedmineRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** 已编码的路径，例如 /issues/100001.json；不含 baseUrl */
  path: string;
  query?: Record<string, string | number | boolean | string[] | undefined>;
  /** JSON 体；写操作里 null 必须已在 service 层转成 "" */
  body?: unknown;
  /** 覆盖默认超时 */
  timeoutMs?: number;
  /** 允许返回空体（DELETE/204） */
  allowEmpty?: boolean;
}

export interface RedmineResponse<T> {
  status: number;
  data: T;
  /** 便于排障，日志只记这几个字段 */
  request_id?: string;
  duration_ms: number;
}

export interface RedmineClient {
  request<T>(req: RedmineRequest): Promise<RedmineResponse<T>>;
  getJson<T>(path: string, query?: RedmineRequest['query']): Promise<T>;
  postJson<T>(path: string, body: unknown): Promise<T>;
  putJson<T>(path: string, body: unknown): Promise<T>;
  deleteJson<T>(path: string): Promise<T>;
  /** 二进制下载（附件），返回落盘信息由 service 层处理 */
  getBinary(
    path: string,
    opts?: { maxBytes?: number; timeoutMs?: number },
  ): Promise<{ status: number; bytes: number; sha256: string; data: Uint8Array }>;
  /** 原始体上传，必须 application/octet-stream */
  postBinary<T>(path: string, data: Uint8Array, query?: RedmineRequest['query']): Promise<T>;
  /** 关闭连接池（main 的优雅退出调用） */
  close(): Promise<void>;
}

// ============================================================
// 9. 完成情况分析
// ============================================================

export interface CompletionPeriod {
  start: string;
  end: string;
  label: string;
}

export interface CompletionBucket {
  key: string;
  name: string;
  completed: number;
  /** 环比百分比；无上期数据时为 null */
  delta_pct: number | null;
}

export interface CompletionMemberBucket {
  user_id: number;
  name: string;
  role: MemberRole;
  completed: number;
  with_test: number;
}

export interface CompletionAnalysis {
  period: CompletionPeriod;
  totals: {
    completed: number;
    issues_scanned: number;
    projects: number;
    members: number;
  };
  by_project: CompletionBucket[];
  by_developer: CompletionMemberBucket[];
  by_tester: CompletionMemberBucket[];
  by_tracker: CompletionBucket[];
  by_priority: CompletionBucket[];
  prev_period: { period: CompletionPeriod; totals: { completed: number } } | null;
  /** 归属规则原样回传，便于解释「某人为什么没算进去」 */
  rules: {
    attribution: string;
    developer: string;
    tester: string;
  };
  warnings: string[];
}
