import { z } from 'zod';
import { getIssue } from '../../services/issue-service.js';
import { type Args, list, num, requiredNum } from '../shared/context.js';
import { oneLine, truncate } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const INCLUDE = [
  'journals',
  'children',
  'relations',
  'attachments',
  'watchers',
  'allowed_statuses',
  'changesets',
] as const;

const inputSchema = z.object({
  id: z.number().int().positive().describe('工单 id'),
  include: z
    .array(z.enum(INCLUDE))
    .default(['journals', 'relations', 'attachments', 'allowed_statuses'])
    .describe('附加数据；allowed_statuses 是该工单当前可切换的状态（受工作流约束）'),
  journal_limit: z.number().int().min(1).max(200).default(20).describe('只取最近 N 条变更历史（倒序）'),
  max_description_chars: z.number().int().min(100).max(200000).default(20000).describe('描述正文截断长度'),
});

export const getIssueTool: ToolDefinition = {
  name: 'redmine_get_issue',
  title: '工单详情',
  description:
    '读取单个工单的完整信息：基础字段、描述、自定义字段，以及按需附带的变更历史、子任务、关联、附件、关注者、可切换状态。' +
    'allowed_statuses 反映工作流，改状态前应先看它。',
  toolset: 'issues',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const id = requiredNum(args, 'id', '工单 id');
      const detail = await getIssue(ctx, id, {
        include: list(args, 'include'),
        journalLimit: num(args, 'journal_limit') ?? 20,
        maxDescriptionChars: num(args, 'max_description_chars') ?? 20_000,
      });

      const lines = [
        `#${detail.id} ${detail.subject}`,
        `${detail.project.name} · ${detail.tracker.name} · ${detail.status.name}${detail.priority ? ` · ${detail.priority.name}` : ''}`,
        `作者 ${detail.author?.name ?? '-'}，指派 ${detail.assigned_to?.name ?? '未指派'}，完成度 ${detail.done_ratio ?? 0}%`,
        `创建 ${detail.created_on}，更新 ${detail.updated_on}${detail.closed_on ? `，关闭 ${detail.closed_on}` : ''}`,
        `链接：${detail.url}`,
      ];
      if (detail.category) lines.push(`类别：${detail.category.name}`);
      if (detail.fixed_version) lines.push(`目标版本：${detail.fixed_version.name}`);
      if (detail.parent) lines.push(`父工单：#${detail.parent.id}`);

      const description = truncate(detail.description ?? '', 1500);
      if (description.text) {
        lines.push('', '描述：', description.text);
        if (description.truncated)
          lines.push(`…（描述共 ${description.total} 字，已截断，完整内容见 structuredContent）`);
      }

      if (detail.custom_fields && detail.custom_fields.length > 0) {
        const rendered = detail.custom_fields
          .filter((field) => field.value !== null && field.value !== '')
          .map((field) => `${field.name}=${Array.isArray(field.value) ? field.value.join('/') : field.value}`);
        if (rendered.length > 0) lines.push('', `自定义字段：${rendered.join('，')}`);
      }
      if (detail.attachments) lines.push(`附件：${detail.attachments.length} 个`);
      if (detail.relations) lines.push(`关联：${detail.relations.length} 条`);
      if (detail.children) lines.push(`子任务：${detail.children.length} 个`);
      if (detail.watchers) lines.push(`关注者：${detail.watchers.map((watcher) => watcher.name).join('、') || '无'}`);
      if (detail.allowed_statuses) {
        lines.push(
          `可切换状态：${detail.allowed_statuses.map((status) => `${status.name}(${status.id})`).join('、') || '无'}`,
        );
      }
      if (detail.journals && detail.journals.length > 0) {
        lines.push('', `最近变更（${detail.journals.length} 条）：`);
        for (const journal of detail.journals.slice(0, 10)) {
          const who = journal.user?.name ?? '-';
          const detailText = (journal.details ?? [])
            .map((item) => `${item.name}: ${item.old_value ?? '空'}→${item.new_value ?? '空'}`)
            .join('; ');
          const note = journal.notes ? oneLine(journal.notes, 120) : '';
          lines.push(
            `- ${journal.created_on} ${who}${note ? `：${note}` : ''}${detailText ? `（${detailText}）` : ''}`,
          );
        }
      }

      return textResult(lines.join('\n'), detail as unknown as Record<string, unknown>);
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
