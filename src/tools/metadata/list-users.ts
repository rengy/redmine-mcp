import { z } from 'zod';
import { listUsers } from '../../services/meta-service.js';
import { type Args, num, paging, str } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  name: z.string().optional().describe('按姓名或登录名模糊搜索'),
  group_id: z.coerce.number().int().positive().optional().describe('限定某个用户组'),
  status: z.number().int().min(1).max(3).optional().describe('1=激活 2=注册未激活 3=锁定'),
  limit: z.number().int().min(1).max(100).default(25).describe('每页条数；更多用返回的 next_offset 继续'),
  offset: z.number().int().min(0).optional().describe('起始偏移'),
  page: z.number().int().min(1).optional().describe('页码，与 offset 二选一'),
});

export const listUsersTool: ToolDefinition = {
  name: 'redmine_list_users',
  title: '用户列表',
  description: '全站范围内按姓名或组查用户，把「张三」换算成 assigned_to_id。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const { limit, offset } = paging(args, 25, 100);
      const name = str(args, 'name');
      const groupId = num(args, 'group_id');
      const status = num(args, 'status');
      const page = await listUsers(ctx, {
        ...(name ? { name } : {}),
        ...(groupId !== undefined ? { groupId } : {}),
        ...(status !== undefined ? { status } : {}),
        limit,
        offset,
      });

      const lines = page.items.map((user) => {
        const parts = [`${user.display_name ?? user.login ?? user.id}（id=${user.id}`];
        if (user.login) parts.push(`login=${user.login}`);
        if (user.mail) parts.push(user.mail);
        if (user.admin) parts.push('管理员');
        return `${parts.join('，')}）`;
      });

      return textResult(
        `找到 ${page.total_count} 个用户，${pageNote(page)}${page.items.length > 0 ? `\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { users: page.items, pagination: page },
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
