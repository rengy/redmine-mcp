import { z } from 'zod';
import { getCurrentUser } from '../../services/discovery-service.js';
import { type Args, bool } from '../shared/context.js';
import { bullets } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  include_api_key: z.boolean().default(false).describe('true 时返回脱敏后的 API Key 指纹（仅排障用）'),
});

export const getCurrentUserTool: ToolDefinition = {
  name: 'redmine_get_current_user',
  title: '当前用户',
  description: '当前账号的 id、登录名、邮箱、管理员标记与自定义字段。',
  toolset: 'discovery',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const result = await getCurrentUser(ctx, { includeApiKey: bool(args, 'include_api_key', false) });
      const user = result.user;
      const lines = [
        `当前用户：${user.display_name ?? user.login ?? user.id}（login=${user.login ?? '-'}，id=${user.id}）`,
        `管理员：${user.admin ? '是' : '否'}`,
      ];
      if (user.mail) lines.push(`邮箱：${user.mail}`);
      if (user.groups && user.groups.length > 0)
        lines.push(`所属组：${user.groups.map((group) => group.name).join('、')}`);
      const fields = (user.custom_fields ?? []).filter((field) => field.value);
      if (fields.length > 0) {
        lines.push('自定义字段：');
        lines.push(
          bullets(
            fields.map(
              (field) => `${field.name}：${Array.isArray(field.value) ? field.value.join('、') : field.value}`,
            ),
          ),
        );
      }
      if (result.api_key_masked) lines.push(`API Key 指纹：${result.api_key_masked}`);

      return textResult(lines.join('\n'), {
        ...result.user,
        ...(result.api_key_masked ? { api_key_masked: result.api_key_masked } : {}),
      } as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
