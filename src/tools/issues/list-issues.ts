import { z } from 'zod';
import { buildIssueQuery, listIssues } from '../../services/issue-service.js';
import { type Args, list, paging, str } from '../shared/context.js';
import { pageNote, warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().optional().describe('项目 id 或 identifier'),
  subproject: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('子项目 id，可用逗号分隔'),
  status: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('状态：open / closed / * / 状态 id（多个用逗号）；不传时 Redmine 默认只返回未关闭'),
  assigned_to: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('指派人 id 或 me（多个用逗号）'),
  tracker: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('工单类型 id'),
  category: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('类别 id'),
  priority: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('优先级 id'),
  fixed_version: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('目标版本 id'),
  author: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .describe('作者 id 或 me'),
  created_on: z.string().optional().describe('创建时间：>=2026-01-01 / <=2026-12-31 / ><2026-01-01|2026-06-30'),
  updated_on: z.string().optional().describe('更新时间，语法同上'),
  keyword: z.string().optional().describe('标题关键词，模糊匹配'),
  sort: z.string().default('updated_on:desc,id').describe('排序，例如 priority:desc,updated_on:desc'),
  include: z
    .array(z.enum(['attachments', 'relations']))
    .default([])
    .describe('列表接口只支持 attachments / relations；journals 等请用 redmine_get_issue'),
  limit: z.number().int().min(1).max(500).default(25).describe('返回条数'),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listIssuesTool: ToolDefinition = {
  name: 'redmine_list_issues',
  title: '工单列表',
  description: '按项目、状态、指派、类型、关键词等条件分页查工单。',
  toolset: 'issues',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const { limit, offset } = paging(args, 25, 500);
      const { params, warnings } = buildIssueQuery({
        ...(str(args, 'project') ? { project: str(args, 'project') } : {}),
        subproject: list(args, 'subproject'),
        status: list(args, 'status'),
        assigned_to: list(args, 'assigned_to'),
        tracker: list(args, 'tracker'),
        category: list(args, 'category'),
        priority: list(args, 'priority'),
        fixed_version: list(args, 'fixed_version'),
        author: list(args, 'author'),
        ...(str(args, 'created_on') ? { created_on: str(args, 'created_on') } : {}),
        ...(str(args, 'updated_on') ? { updated_on: str(args, 'updated_on') } : {}),
        ...(str(args, 'keyword') ? { keyword: str(args, 'keyword') } : {}),
        ...(str(args, 'sort') ? { sort: str(args, 'sort') } : {}),
        include: list(args, 'include'),
      });

      const page = await listIssues(ctx, params, { limit, offset }, warnings);
      const lines = page.items.map((issue) => {
        const assigned = issue.assigned_to?.name ?? '未指派';
        return `#${issue.id} [${issue.status.name}] ${issue.project.name} · ${issue.subject}（${issue.tracker.name}，${assigned}，更新 ${issue.updated_on}）`;
      });

      const text = `找到 ${page.total_count} 个工单，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}${warningsNote(page.warnings)}`;
      return textResult(text, { issues: page.items, pagination: page });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
