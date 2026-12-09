import { z } from 'zod';
import { RedmineError } from '../../redmine/errors.js';
import { getProject, isProjectInclude } from '../../services/project-service.js';
import { type Args, requiredStr } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const INCLUDE_VALUES = [
  'trackers',
  'issue_categories',
  'issue_custom_fields',
  'enabled_modules',
  'time_entry_activities',
] as const;

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  include: z
    .array(z.enum(INCLUDE_VALUES))
    .default([])
    .describe('附加数据：trackers（含默认状态）、issue_categories、issue_custom_fields、enabled_modules'),
});

export const getProjectTool: ToolDefinition = {
  name: 'redmine_get_project',
  title: '项目详情',
  description:
    '读取单个项目的详情，可按需附带工单类型、类别、自定义字段与已启用模块。' +
    '创建或筛选工单前如果只需要一个项目，用它；需要一次性拿齐建单上下文请用 redmine_get_project_context。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const projectRef = requiredStr(args, 'project', '项目 id 或 identifier');
      const rawInclude = Array.isArray(args.include) ? args.include.map(String) : [];
      const project = await getProject(ctx, {
        project: projectRef,
        include: rawInclude.filter(isProjectInclude),
      });
      if (!project) {
        throw new RedmineError('NOT_FOUND', `项目不存在：${projectRef}`, {
          hint: '用 redmine_list_projects 确认 id 或 identifier',
        });
      }

      const lines = [
        `${project.name}（identifier=${project.identifier ?? '-'}，id=${project.id}）`,
        `地址：${ctx.config.redmine.baseUrl}/projects/${project.identifier ?? project.id}`,
      ];
      if (project.status !== undefined) lines.push(`状态码：${project.status}（1=在用 5=已关闭 9=已归档）`);
      if (project.parent) lines.push(`父项目：${project.parent.name}（id=${project.parent.id}）`);
      if (project.default_version) lines.push(`默认版本：${project.default_version.name}`);
      if (project.enabled_modules) lines.push(`已启用模块：${project.enabled_modules.join('、') || '-'}`);
      if (project.trackers) {
        lines.push(
          `工单类型（${project.trackers.length}）：${project.trackers.map((tracker) => `${tracker.name}(id=${tracker.id})`).join('、')}`,
        );
      }
      if (project.issue_categories) lines.push(`类别：${project.issue_categories.length} 个`);
      if (project.issue_custom_fields) lines.push(`自定义字段：${project.issue_custom_fields.length} 个`);

      return textResult(lines.join('\n'), project as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
