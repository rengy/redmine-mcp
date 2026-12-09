import { z } from 'zod';
import { listTrackers } from '../../services/meta-service.js';
import { type Args, str } from '../shared/context.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  name_like: z.string().optional().describe('按名称模糊过滤（本地匹配，不区分大小写）'),
});

export const listTrackersTool: ToolDefinition = {
  name: 'redmine_list_trackers',
  title: '工单类型列表',
  description:
    '列出全部工单类型（tracker），包含每个类型的新建默认状态 default_status 与可用标准字段 enabled_standard_fields。' +
    '创建工单前用它确认 tracker_id；enabled_standard_fields 决定该类型是否允许指派、设类别、设目标版本。',
  toolset: 'metadata',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const nameLike = str(args, 'name_like');
      const page = await listTrackers(ctx, nameLike ? { nameLike } : {});
      const lines = page.items.map((tracker) => {
        const parts = [`${tracker.name}（id=${tracker.id}）`];
        if (tracker.default_status) parts.push(`默认状态 ${tracker.default_status.name}`);
        if (tracker.enabled_standard_fields && tracker.enabled_standard_fields.length > 0) {
          parts.push(`字段 ${tracker.enabled_standard_fields.join('/')}`);
        }
        return parts.join('，');
      });
      return textResult(`共 ${page.total_count} 个工单类型：\n${lines.map((line) => `- ${line}`).join('\n')}`, {
        trackers: page.items,
        total_count: page.total_count,
      });
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
