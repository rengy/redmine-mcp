import { z } from 'zod';
import { RedmineError } from '../../redmine/errors.js';
import { listCustomFields } from '../../services/meta-service.js';
import { type Args, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  type: z
    .enum(['issue', 'time_entry', 'project', 'version', 'user', 'group', 'document'])
    .optional()
    .describe('按自定义字段的宿主类型过滤（customized_type）'),
  name_like: z.string().optional().describe('按名称模糊过滤'),
});

export const listCustomFieldsTool: ToolDefinition = {
  name: 'redmine_list_custom_fields',
  title: '自定义字段列表（需管理员）',
  description:
    '列出全局自定义字段定义（格式、是否必填、可选值、可见项目与角色）。' +
    '该接口要求管理员权限：非管理员会得到 supported:false 的降级结果而不是报错，' +
    '此时改用 redmine_get_project(include=["issue_custom_fields"]) 取项目级字段。',
  toolset: 'admin',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const type = str(args, 'type');
      const nameLike = str(args, 'name_like');
      const page = await listCustomFields(ctx, {
        ...(type ? { customizedType: type } : {}),
        ...(nameLike ? { nameLike } : {}),
      });

      const lines = page.items.map((field) => {
        const parts = [`${field.name}（id=${field.id}，${field.field_format ?? 'unknown'}）`];
        if (field.is_required) parts.push('必填');
        if (field.is_for_all) parts.push('适用于全部项目');
        if (field.possible_values && field.possible_values.length > 0) {
          parts.push(`可选值 ${field.possible_values.map((item) => item.value).join('/')}`);
        }
        return parts.join('，');
      });

      return textResult(
        `共 ${page.total_count} 个自定义字段${page.items.length > 0 ? `：\n${lines.map((line) => `- ${line}`).join('\n')}` : ''}`,
        { custom_fields: page.items, total_count: page.total_count },
      );
    } catch (error) {
      if (error instanceof RedmineError && error.code === 'PERMISSION_DENIED') {
        return textResult(
          '当前账号没有管理员权限，无法读取全局自定义字段。\n' +
            '改用 redmine_get_project(include=["issue_custom_fields"]) 获取项目级自定义字段。',
          {
            supported: false,
            reason: 'custom_fields API 需要管理员权限',
            hint: 'redmine_get_project(include=["issue_custom_fields"])',
          },
        );
      }
      return toErrorResult(error, ctx);
    }
  },
};
