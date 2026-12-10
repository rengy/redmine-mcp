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
  description: '查看本服务状态：服务地址、运行模式与已启用工具集；纯本地，不联网。',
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
      persistent_cache: {
        enabled: ctx.config.cache.enabled,
        driver: ctx.config.cache.driver,
        path: ctx.config.cache.path,
        open_issue_ttl_seconds: ctx.config.cache.openIssueTtlSeconds,
        sync_window_days: ctx.config.cache.syncWindowDays,
      },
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
      `元数据缓存：${cache.entries} 条（命中 ${cache.hits} / 未命中 ${cache.misses}）`,
      ctx.config.cache.enabled
        ? `统计缓存：${ctx.config.cache.driver}，目录 ${ctx.config.cache.path}（首次调用统计类工具时才创建库文件）`
        : '统计缓存：已关闭（统计走直连）',
    ].join('\n');

    return textResult(text, payload as unknown as Record<string, unknown>);
  },
};
