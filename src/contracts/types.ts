/**
 * 运行时契约类型（由 docs/contracts/types.ts 落地的子集）。
 *
 * 只放跨层共享的数据形状：Redmine DTO、错误载荷、分页信封、确认令牌、报告。
 * 配置类型在 config/schema.ts，工具定义在 tools/types.ts，执行上下文在 app.ts。
 */

import type { MemberRole } from '../config/schema.js';

export type { MemberRole };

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

export interface Project {
  id: number;
  name: string;
  identifier?: string;
  description?: string;
  status?: number;
  is_public?: boolean;
  parent?: ProjectRef;
  default_version?: IdName;
  created_on?: string;
  updated_on?: string;
}

export interface Attachment {
  id: number;
  filename: string;
  filesize: number;
  content_type: string;
  description: string;
  author?: IdName;
  created_on: string;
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
  url: string;
  /** 状态时间线（缓存可用时附加；`include_timeline=false` 时不出现） */
  timeline?: IssueTimelineView;
}

export interface TimelineActor {
  id: number;
  name: string;
}

/** 由变更历史推导并物化的状态时间线（见 docs/cache-design.md §6） */
export interface IssueTimelineView {
  /** 首次转「待测试」 */
  first_pending_test: { at: string; by?: TimelineActor } | null;
  /** 首次转「关闭」（已完成 或 已拒绝） */
  first_closed: { at: string; status: IdName; by?: TimelineActor } | null;
  last_status_change: { at: string; by?: TimelineActor } | null;
  status_change_count: number;
  /** ready=可用；missing=未缓存；stale=缓存陈旧（仍可用但需刷新） */
  state: 'ready' | 'missing' | 'stale';
  derived_at?: string;
  source: 'cache' | 'live';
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
}

export interface IssueRelation {
  id: number;
  issue_id: number;
  issue_to_id: number;
  relation_type: RelationType;
  delay?: number | null;
  other_issue?: IssueSummary;
}

export interface CustomFieldValue {
  id: number;
  name: string;
  value: string | string[] | null;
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
  display_name?: string;
  mail?: string;
  admin?: boolean;
  status?: number;
  created_on?: string;
  updated_on?: string;
  last_login_on?: string | null;
  custom_fields?: CustomFieldValue[];
  groups?: IdName[];
}

export interface Tracker {
  id: number;
  name: string;
  description?: string | null;
  default_status?: IdName;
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
  /** 7.0+ 才有；6.x 缺失属正常 */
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
  type: string;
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
  editable?: boolean;
  is_for_all?: boolean;
  possible_values?: Array<{ value: string; label?: string }> | null;
  default_value?: unknown;
  projects?: ProjectRef[];
  roles?: IdName[];
}

// ------------------------------------------------------------
// 错误与分页
// ------------------------------------------------------------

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
  message: string;
  hint?: string;
  retryable: boolean;
  http_status?: number;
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
  requests: number;
  warnings: string[];
}

// ------------------------------------------------------------
// 二次确认
// ------------------------------------------------------------

export interface ConfirmPayload {
  tool: string;
  target: string;
  paramsHash: string;
  exp: number;
}

export interface ConfirmToken {
  token: string;
  expires_at: string;
}

export interface ConfirmationRequired {
  required: true;
  action: string;
  token: string;
  expires_at: string;
  preview: string;
}

// ------------------------------------------------------------
// 版本探测
// ------------------------------------------------------------

export interface RedmineCapabilities {
  /** 用 null 能否清空 assigned_to_id（7.0.4 起 true；不会主动写探测，默认 false） */
  clear_assignee_via_null: boolean;
  /** wiki 响应是否带 project（7.0.0 详情 / 7.0.1 列表） */
  wiki_page_project: boolean;
  oauth2: boolean;
  webhooks: boolean;
  reactions: boolean;
  custom_fields_readable: boolean;
  /** 服务端 limit 硬上限 */
  max_limit: number;
}

export interface ProbeReport {
  ok: boolean;
  user: { id: number; login: string; name: string; admin: boolean };
  version_guess: string;
  version_evidence: string[];
  version_note?: string;
  capabilities: RedmineCapabilities;
  counts: { projects?: number; trackers?: number; statuses?: number };
  latency_ms: number;
  warnings: string[];
}

// ------------------------------------------------------------
// 完成情况分析
// ------------------------------------------------------------

export interface CompletionPeriod {
  start: string;
  end: string;
  label: string;
  /** 含首尾的天数 */
  days?: number;
  /** 上一周期的推导规则：整周 → 上周、整月/月初至今 → 上月，其余按等长 */
  rule?: 'week' | 'month' | 'equal';
}

export interface CompletionBucket {
  key: string;
  name: string;
  completed: number;
  delta_pct: number | null;
}

export interface CompletionMemberBucket {
  user_id: number;
  name: string;
  role: MemberRole;
  completed: number;
  with_test: number;
}

/** 报告里人员归属的来源 */
export type ReportRoleSource = 'members' | 'user_field' | 'by_action';

export interface CompletionAnalysis {
  period: CompletionPeriod;
  totals: { completed: number; issues_scanned: number; projects: number; members: number };
  by_project: CompletionBucket[];
  by_developer: CompletionMemberBucket[];
  by_tester: CompletionMemberBucket[];
  by_tracker: CompletionBucket[];
  by_priority: CompletionBucket[];
  prev_period: { period: CompletionPeriod; totals: { completed: number } } | null;
  rules: { attribution: string; developer: string; tester: string };
  /** 人员归属依据：成员表 / 用户自定义字段（岗位类别）/ 按动作推断 */
  role_source?: ReportRoleSource;
  /** 关单人无法归入研发或测试的数量（如产品、空岗） */
  unattributed?: number;
  warnings: string[];
}
