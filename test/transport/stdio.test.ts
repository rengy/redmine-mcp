import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { describe, expect, it } from 'vitest';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const env = {
  ...process.env,
  REDMINE_MCP_BASE_URL: 'https://kb.example.com',
  REDMINE_MCP_API_KEY: 'test-key',
  REDMINE_MCP_LOG_LEVEL: 'error',
  REDMINE_MCP_MODE: 'read-only',
} as Record<string, string>;

describe('stdio transport', () => {
  it('完成 MCP 握手、列出 28 个只读工具并调用本地工具', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'src/index.ts'],
      cwd: projectRoot,
      env,
    });
    const client = new Client({ name: 'stdio-test', version: '1.0.0' });
    try {
      await client.connect(transport);

      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        'redmine_get_service_info',
        'redmine_probe_connection',
        'redmine_get_current_user',
        'redmine_list_trackers',
        'redmine_list_statuses',
        'redmine_list_priorities',
        'redmine_list_users',
        'redmine_get_user',
        'redmine_list_user_field_options',
        'redmine_list_projects',
        'redmine_get_project',
        'redmine_list_project_versions',
        'redmine_list_issue_categories',
        'redmine_list_project_members',
        'redmine_get_project_context',
        'redmine_list_issues',
        'redmine_get_issue',
        'redmine_get_issues',
        'redmine_get_issue_journals',
        'redmine_list_issue_relations',
        'redmine_get_attachment',
        'redmine_download_attachment',
        'redmine_list_wiki_pages',
        'redmine_get_wiki_page',
        'redmine_search',
        'redmine_list_time_entries',
        'redmine_analyze_completion',
        'redmine_cache_status',
      ]);

      // 本地工具，不联网
      const result = await client.callTool({ name: 'redmine_get_service_info', arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        transport: 'stdio',
        mode: 'read-only',
        registered_tools: 28,
        base_url: 'https://kb.example.com',
        api_key_source: 'env',
        persistent_cache: { enabled: true, driver: 'sqlite' },
      });
      const persistentCache = result.structuredContent?.persistent_cache as { path?: string } | undefined;
      expect(persistentCache?.path).toBeTruthy();
    } finally {
      await client.close();
    }
  }, 60_000);
});
