import { z } from 'zod';
import { userFieldOptions } from '../../services/cache-service.js';
import { type Args, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  field: z.string().optional().describe('自定义字段名，缺省用配置里的岗位类别字段（默认「岗位类别」）'),
});

export const listUserFieldOptionsTool: ToolDefinition = {
  name: 'redmine_list_user_field_options',
  title: '用户字段可选值',
  description:
    '列出一个用户自定义字段（如「岗位类别」）的可选值。管理员会读取 /custom_fields.json 得到权威列表；' +
    '非管理员自动降级为「已缓存用户里实际出现的值」，并用 source=observed 标注。结果缓存 24 小时。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const field = str(args, 'field') ?? ctx.config.reports.roleFromUserField.field;
      const options = await userFieldOptions(ctx, field);
      const lines = [
        `字段「${field}」可选值（${options.source === 'api' ? '管理员接口' : options.source === 'observed' ? '已缓存用户观测' : '未知'}）：${options.values.join('、') || '（暂无）'}`,
      ];
      if (options.note) lines.push(`说明：${options.note}`);
      const mapping = ctx.config.reports.roleFromUserField.map;
      const mapped = options.values.filter((value) => mapping[value]);
      lines.push(
        `统计映射：${mapped.map((value) => `${value}→${mapping[value]}`).join('，') || '（无）'}` +
          (options.values.length > mapped.length
            ? `；其余值（${options.values.filter((v) => !mapping[v]).join('、')}）不计入研发/测试`
            : ''),
      );

      return textResult(lines.join('\n'), options as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
