import { z } from 'zod';
import { getProjectContext } from '../../services/project-service.js';
import { type Args, bool, requiredStr } from '../shared/context.js';
import { warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().describe('项目 id 或 identifier'),
  include_versions: z.boolean().default(false).describe('是否附带版本列表（项目版本可能很多）'),
  include_members: z.boolean().default(true).describe('是否附带成员与角色'),
});

export const getProjectContextTool: ToolDefinition = {
  name: 'redmine_get_project_context',
  title: '项目上下文（建单前取数）',
  description:
    '一次取齐某项目的建单上下文：项目信息、工单类型（含默认状态与可用字段）、全部状态、优先级、类别、自定义字段、成员。' +
    '创建工单前优先用它，避免连续调用 5~6 个列表工具；结果会按元数据缓存复用。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const projectRef = requiredStr(args, 'project', '项目 id 或 identifier');
      const context = await getProjectContext(ctx, {
        project: projectRef,
        includeVersions: bool(args, 'include_versions', false),
        includeMembers: bool(args, 'include_members', true),
      });

      const project = context.project;
      const lines = [
        `项目：${project.name}（identifier=${project.identifier ?? '-'}，id=${project.id}）`,
        `工单类型（${context.trackers.length}）：${context.trackers
          .map(
            (tracker) =>
              `${tracker.name}(id=${tracker.id}${tracker.default_status ? `→${tracker.default_status.name}` : ''})`,
          )
          .join('、')}`,
        `状态（${context.statuses.length}）：${context.statuses.map((status) => `${status.name}(${status.id})`).join('、')}`,
        `优先级（${context.priorities.length}）：${context.priorities.map((priority) => `${priority.name}(${priority.id})`).join('、')}`,
        `类别（${context.categories.length}）${
          context.categories.length > 0
            ? `：${context.categories
                .slice(0, 15)
                .map((category) => `${category.name}(${category.id})`)
                .join('、')}${context.categories.length > 15 ? ' …' : ''}`
            : ''
        }`,
        `自定义字段（${context.custom_fields.length}）${context.custom_fields.length > 0 ? `：${context.custom_fields.map((field) => `${field.name}(${field.id})`).join('、')}` : ''}`,
        `成员（${context.members.length}）${
          context.members.length > 0
            ? `：${context.members
                .slice(0, 20)
                .map(
                  (member) =>
                    `${member.principal?.name ?? member.user?.name ?? member.id}(${member.principal?.id ?? '-'})`,
                )
                .join('、')}${context.members.length > 20 ? ' …' : ''}`
            : ''
        }`,
      ];
      if (context.versions)
        lines.push(
          `版本（${context.versions.length}）：${context.versions
            .slice(0, 10)
            .map((version) => version.name)
            .join('、')}`,
        );
      if (project.enabled_modules) lines.push(`已启用模块：${project.enabled_modules.join('、')}`);

      return textResult(`${lines.join('\n')}${warningsNote(context.warnings)}`, {
        project: context.project,
        trackers: context.trackers,
        statuses: context.statuses,
        priorities: context.priorities,
        categories: context.categories,
        custom_fields: context.custom_fields,
        members: context.members,
        ...(context.versions ? { versions: context.versions } : {}),
        warnings: context.warnings,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
