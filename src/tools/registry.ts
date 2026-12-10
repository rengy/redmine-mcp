import type { McpServer } from '@modelcontextprotocol/server';
import type { AppContext } from '../app.js';
import type { AppConfig, Mode } from '../config/schema.js';
import { RedmineError } from '../redmine/errors.js';
import { listCustomFieldsTool } from './admin/list-custom-fields.js';
import { listQueriesTool } from './admin/list-queries.js';
import { deleteAttachmentTool } from './attachments/delete-attachment.js';
import { downloadAttachmentTool } from './attachments/download-attachment.js';
import { getAttachmentTool } from './attachments/get-attachment.js';
import { uploadFileTool } from './attachments/upload-file.js';
import { cachePruneTool } from './cache/cache-prune.js';
import { cacheStatusTool } from './cache/cache-status.js';
import { syncCacheTool } from './cache/sync-cache.js';
import { getCurrentUserTool } from './discovery/get-current-user.js';
import { getServiceInfoTool } from './discovery/get-service-info.js';
import { probeConnectionTool } from './discovery/probe-connection.js';
import { addIssueNoteTool } from './issues/add-issue-note.js';
import { bulkUpdateIssuesTool } from './issues/bulk-update-issues.js';
import { createIssueTool } from './issues/create-issue.js';
import { createIssueRelationTool } from './issues/create-issue-relation.js';
import { deleteIssueTool } from './issues/delete-issue.js';
import { deleteIssueRelationTool } from './issues/delete-issue-relation.js';
import { getIssueTool } from './issues/get-issue.js';
import { getIssueJournalsTool } from './issues/get-issue-journals.js';
import { getIssuesTool } from './issues/get-issues.js';
import { listIssueRelationsTool } from './issues/list-issue-relations.js';
import { listIssuesTool } from './issues/list-issues.js';
import { setIssueWatchersTool } from './issues/set-issue-watchers.js';
import { updateIssueTool } from './issues/update-issue.js';
import { getUserTool } from './metadata/get-user.js';
import { listPrioritiesTool } from './metadata/list-priorities.js';
import { listStatusesTool } from './metadata/list-statuses.js';
import { listTrackersTool } from './metadata/list-trackers.js';
import { listUserFieldOptionsTool } from './metadata/list-user-field-options.js';
import { listUsersTool } from './metadata/list-users.js';
import { getProjectTool } from './projects/get-project.js';
import { getProjectContextTool } from './projects/get-project-context.js';
import { listIssueCategoriesTool } from './projects/list-issue-categories.js';
import { listProjectMembersTool } from './projects/list-project-members.js';
import { listProjectVersionsTool } from './projects/list-project-versions.js';
import { listProjectsTool } from './projects/list-projects.js';
import { analyzeCompletionTool } from './reports/analyze-completion.js';
import { renderCompletionReportTool } from './reports/render-completion-report.js';
import { createTimeEntryTool } from './search/create-time-entry.js';
import { listTimeEntriesTool } from './search/list-time-entries.js';
import { searchTool } from './search/search.js';
import { errorResult } from './shared/result.js';
import type { ToolDefinition, ToolManifestEntry } from './types.js';
import { deleteWikiPageTool } from './wiki/delete-wiki-page.js';
import { getWikiPageTool } from './wiki/get-wiki-page.js';
import { listWikiPagesTool } from './wiki/list-wiki-pages.js';
import { upsertWikiPageTool } from './wiki/upsert-wiki-page.js';

/**
 * P0 只读链路：discovery(3) + metadata(4) + projects(6) = 13 个工具。
 * 顺序即暴露顺序；新增工具必须同时更新 docs/tool-spec.md。
 */
const ALL_TOOLS: ToolDefinition[] = [
  // discovery
  getServiceInfoTool,
  probeConnectionTool,
  getCurrentUserTool,
  // metadata
  listTrackersTool,
  listStatusesTool,
  listPrioritiesTool,
  listUsersTool,
  getUserTool,
  listUserFieldOptionsTool,
  // projects
  listProjectsTool,
  getProjectTool,
  listProjectVersionsTool,
  listIssueCategoriesTool,
  listProjectMembersTool,
  getProjectContextTool,
  // issues（读）
  listIssuesTool,
  getIssueTool,
  getIssuesTool,
  getIssueJournalsTool,
  listIssueRelationsTool,
  // issues（写）
  createIssueTool,
  updateIssueTool,
  addIssueNoteTool,
  createIssueRelationTool,
  setIssueWatchersTool,
  // issues（破坏性）
  deleteIssueTool,
  deleteIssueRelationTool,
  bulkUpdateIssuesTool,
  // attachments
  getAttachmentTool,
  downloadAttachmentTool,
  uploadFileTool,
  deleteAttachmentTool,
  // wiki
  listWikiPagesTool,
  getWikiPageTool,
  upsertWikiPageTool,
  deleteWikiPageTool,
  // search & time
  searchTool,
  listTimeEntriesTool,
  createTimeEntryTool,
  // reports
  analyzeCompletionTool,
  renderCompletionReportTool,
  // admin（默认 toolset 不启用）
  listCustomFieldsTool,
  listQueriesTool,
  // cache（本地持久缓存）
  cacheStatusTool,
  syncCacheTool,
  cachePruneTool,
];

const MODE_RANK: Record<Mode, number> = { 'read-only': 0, standard: 1, full: 2 };

export function selectTools(config: AppConfig): ToolDefinition[] {
  const rank = MODE_RANK[config.tools.mode];
  return ALL_TOOLS.filter((tool) => config.tools.toolsets.includes(tool.toolset) && MODE_RANK[tool.minMode] <= rank);
}

export function registerTools(server: McpServer, ctx: AppContext): void {
  for (const tool of selectTools(ctx.config)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema as never,
        annotations: tool.annotations,
      },
      (async (args: Record<string, unknown>) => {
        try {
          return await tool.handler(args ?? {}, ctx);
        } catch (error) {
          if (error instanceof RedmineError) {
            return errorResult(error.code, error.message, error.hint, error.retryable, {
              ...(error.httpStatus ? { http_status: error.httpStatus } : {}),
              ...(error.details && error.details.length > 0 ? { details: error.details } : {}),
            });
          }
          ctx.logger.error('tool.error', {
            tool: tool.name,
            error: error instanceof Error ? error.message : String(error),
          });
          return errorResult(
            'UPSTREAM_ERROR',
            error instanceof Error ? error.message : String(error),
            '设置 REDMINE_MCP_LOG_LEVEL=debug 查看细节',
          );
        }
      }) as never,
    );
  }
}

export function toolManifest(config: AppConfig): ToolManifestEntry[] {
  return selectTools(config).map((tool) => ({
    name: tool.name,
    title: tool.title,
    toolset: tool.toolset,
    minMode: tool.minMode,
    annotations: tool.annotations,
    description: tool.description,
  }));
}

export const ALL_TOOL_NAMES = ALL_TOOLS.map((tool) => tool.name);
