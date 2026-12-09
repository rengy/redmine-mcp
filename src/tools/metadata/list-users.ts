import { z } from 'zod';
import { listUsers } from '../../services/meta-service.js';
import { type Args, num, paging, str } from '../shared/context.js';
import { pageNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  name: z.string().optional().describe('按姓名/登录名模糊搜索（服务端过滤）'),
  group_id: z.number().int().positive().optional().describe('限定某个用户组'),
  status: z.number().int().min(1).max(3).optional().describe('1=激活 2=注册未激活 3=锁定'),
  limit: z.number().int().min(1).max(100).default(25).describe('每页条数，上限 100'),
  offset: z.number().int().min(0).optional().describe('起始偏移'),
  page: z.number().int().min(1).optional().describe('页码，与 offset 二选一'),
});

export const listUsersTool: ToolDefinition = {
  name: 'redmine_list_users',
  title: '用户列表',
  description:
    '按姓名或组查询用户，返回 id、登录名、显示名、邮箱、是否管理员。用于把「张三」换算成 assigned_to_id。' +
    '非管理员账号可能看不到邮箱等字段，缺失属正常。',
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
