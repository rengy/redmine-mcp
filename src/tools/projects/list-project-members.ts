import { z } from 'zod';
import { listProjectMembers } from '../../services/project-service.js';
import { type Args, num, paging, requiredStr } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.coerce.string().describe('项目 id 或 identifier'),
  role_id: z.coerce.number().int().positive().optional().describe('只看某个角色'),
  limit: z.number().int().min(1).max(100).default(100),
  offset: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});

export const listProjectMembersTool: ToolDefinition = {
  name: 'redmine_list_project_members',
  title: '项目成员',
  description: '仅本项目成员及角色，用于确定可指派范围。',
  toolset: 'projects',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = requiredStr(args, 'project', '项目 id 或 identifier');
      const { limit, offset } = paging(args, 100, 100);
      const roleId = num(args, 'role_id');
      const page = await listProjectMembers(ctx, {
        project,
        ...(roleId !== undefined ? { roleId } : {}),
        limit,
        offset,
      });

      const lines = page.items.map((member) => {
        const who = member.principal?.name ?? member.user?.name ?? member.group?.name ?? `#${member.id}`;
        const type = member.group ? '组' : '用户';
        const roles = (member.roles ?? []).map((role) => role.name).join('、') || '-';
        return `${who}（${type}${member.principal ? `，id=${member.principal.id}` : ''}，角色 ${roles}）`;
      });

      return textResult(
        `项目 ${project} 共 ${page.total_count} 个成员，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { memberships: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
