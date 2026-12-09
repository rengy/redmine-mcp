import { z } from 'zod';
import { maskSecret } from '../../infra/redact.js';
import { VERSION } from '../../infra/version.js';
import { selectTools } from '../registry.js';
import { textResult } from '../shared/result.js';
import { LOCAL_READ_ONLY, type ToolDefinition } from '../types.js';

const inputSchema = z.object({});

export const getServiceInfoTool: ToolDefinition = {
  name: 'redmine_get_service_info',
  title: '服务信息',
  description:
    '返回本 MCP 服务的本地状态：Redmine 地址、认证来源、传输方式、运行模式、已启用工具集与注册工具数、元数据缓存命中情况。' +
    '纯本地、不联网，用于解释「为什么某个工具不存在」。',
  toolset: 'discovery',
  minMode: 'read-only',
  inputSchema,
  annotations: LOCAL_READ_ONLY,
  async handler(_args, ctx) {
    const registered = selectTools(ctx.config);
    const cache = ctx.cache.stats();
    const payload = {
      version: VERSION,
      server_name: 'redmine-mcp',
      transport: ctx.config.transport,
      mode: ctx.config.tools.mode,
      toolsets: ctx.config.tools.toolsets,
      registered_tools: registered.length,
      base_url: ctx.config.redmine.baseUrl,
      api_key_masked: maskSecret(ctx.config.redmine.apiKey),
      api_key_source: ctx.config.redmine.apiKeySource,
      timezone: ctx.config.timezone,
      config_file: ctx.config.configFile ?? null,
      cache,
      redmine: {
        timeout_ms: ctx.config.redmine.timeoutMs,
        concurrency: ctx.config.redmine.concurrency,
        verify_tls: ctx.config.redmine.verifyTls,
      },
      features: {
        writes_enabled: ctx.config.tools.mode !== 'read-only',
        require_confirm: ctx.config.policy.requireConfirm,
        allowed_projects: ctx.config.policy.allowedProjects,
        allowed_upload_dirs: ctx.config.policy.allowedUploadDirs,
        allowed_download_dirs: ctx.config.policy.allowedDownloadDirs,
      },
    };

    const text = [
      `Redmine MCP v${VERSION}：${payload.transport} 传输，模式 ${payload.mode}，注册 ${registered.length} 个工具。`,
      `目标：${payload.base_url}（密钥来源 ${payload.api_key_source}，掩码 ${payload.api_key_masked || '未配置'}）`,
      `工具集：${ctx.config.tools.toolsets.join(', ')}`,
      `缓存：${cache.entries} 条（命中 ${cache.hits} / 未命中 ${cache.misses}）`,
    ].join('\n');

    return textResult(text, payload as unknown as Record<string, unknown>);
  },
};
