import { z } from 'zod';
import { asArray, asNumber, asRecord } from '../../redmine/dto.js';
import { loadUsers } from '../../services/cache-service.js';
import { type Args, num, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  id: z.number().int().positive().optional().describe('用户 id'),
  login: z.string().optional().describe('登录名，或姓名（模糊匹配后精确对比登录名）'),
});

export const getUserTool: ToolDefinition = {
  name: 'redmine_get_user',
  title: '用户详情',
  description:
    '按 id 或登录名查单个用户，返回显示名、登录名、邮箱与全部自定义字段（如「岗位类别」「部门」）。' +
    '结果会写入本地用户缓存（默认 24 小时），供统计按岗位类别归属人员使用。只读。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      let id = num(args, 'id');
      const login = str(args, 'login');

      if (id === undefined) {
        if (!login) return textResult('需要 id 或 login 之一。');
        const payload = await ctx.client.getJson<{ users?: unknown[] }>('/users.json', { name: login, limit: 100 });
        const candidates = asArray(payload.users).flatMap((item) => {
          const record = asRecord(item);
          const userId = record ? asNumber(record.id) : undefined;
          if (userId === undefined || !record) return [];
          return [{ id: userId, login: String(record.login ?? '') }];
        });
        const exact = candidates.find((item) => item.login === login) ?? candidates[0];
        if (!exact) {
          return textResult(`找不到用户：${login}`, { found: false, login });
        }
        id = exact.id;
      }

      const users = await loadUsers(ctx, [id]);
      const profile = users.get(id);
      if (!profile) {
        return textResult(`用户 #${id} 不可见或不存在`, { found: false, id });
      }

      const fieldEntries = Object.entries(profile.fields);
      const nonEmpty = fieldEntries.filter(([, value]) => value.trim().length > 0);
      const lines = [
        `用户 #${id}：${profile.name}${profile.login ? `（login=${profile.login}）` : ''}`,
        nonEmpty.length > 0
          ? `自定义字段：${nonEmpty.map(([name, value]) => `${name}=${value}`).join('，')}`
          : '自定义字段：无（或均为空）',
      ];

      return textResult(lines.join('\n'), {
        id,
        login: profile.login ?? null,
        name: profile.name,
        custom_fields: profile.fields,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
