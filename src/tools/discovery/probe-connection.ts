import { z } from 'zod';
import { probeConnection } from '../../services/discovery-service.js';
import { type Args, bool, str } from '../shared/context.js';
import { bullets, warningsNote } from '../shared/format.js';
import { textResult, toErrorResult } from '../shared/result.js';
import { REMOTE_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({
  project: z.string().optional().describe('用于 wiki 指纹探测的项目 id 或 identifier；缺省自动取第一个可见项目'),
  deep: z.boolean().default(false).describe('true 时额外探测 wiki 与 custom_fields，多 2~4 个请求'),
});

export const probeConnectionTool: ToolDefinition = {
  name: 'redmine_probe_connection',
  title: '探测连接与版本',
  description: '校验身份、权限与可用能力；首次使用或排障时先调用。',
  toolset: 'discovery',
  minMode: 'read-only',
  inputSchema,
  annotations: REMOTE_READ_ONLY,
  async handler(args: Args, ctx) {
    try {
      const project = str(args, 'project');
      const report = await probeConnection(ctx, {
        ...(project ? { project } : {}),
        deep: bool(args, 'deep', false),
      });

      const lines = [
        `连接成功：${report.user.name}（${report.user.login}，id=${report.user.id}${report.user.admin ? '，管理员' : '，非管理员'}）`,
        `版本下界：${report.version_guess}`,
        `规模：项目 ${report.counts.projects ?? '?'} 个，类型 ${report.counts.trackers ?? '?'} 个，状态 ${report.counts.statuses ?? '?'} 个`,
        `耗时：${report.latency_ms}ms`,
        '',
        '判定依据：',
        bullets(report.version_evidence),
      ];
      if (report.version_note) lines.push('', `说明：${report.version_note}`);

      return textResult(
        `${lines.join('\n')}${warningsNote(report.warnings)}`,
        report as unknown as Record<string, unknown>,
      );
    } catch (error) {
      return toErrorResult(error, ctx);
    }
  },
};
