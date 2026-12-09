import { REDMINE_MAX_LIMIT } from '../config/schema.js';
import type { RedmineCapabilities } from '../contracts/types.js';
import type { Logger } from '../infra/logger.js';
import type { RedmineClient } from './client.js';
import { asArray, asNumber, asRecord, asString } from './dto.js';
import { RedmineError } from './errors.js';
import { encodeWikiTitle, projectsPath, projectWikiIndexPath, projectWikiPagePath, STATIC_PATHS } from './paths.js';

export interface ProbeOptions {
  /** 用于 wiki 指纹的项目（id 或 identifier）；缺省自动取第一个可见项目 */
  project?: string;
  /** true 时额外探测 wiki 与 custom_fields */
  deep?: boolean;
}

export interface ProbeOutcome {
  versionGuess: string;
  evidence: string[];
  note?: string;
  capabilities: RedmineCapabilities;
  counts: { trackers: number; statuses: number };
  warnings: string[];
}

interface ProjectSample {
  ref: string;
  wikiPageTitle?: string;
}

async function firstProject(client: RedmineClient): Promise<ProjectSample | undefined> {
  const payload = await client.getJson<{ projects?: unknown[] }>(projectsPath(), { limit: 1 });
  const first = asRecord(asArray(payload.projects)[0]);
  if (!first) return undefined;
  const identifier = asString(first.identifier);
  const id = asNumber(first.id);
  const ref = identifier ?? (id !== undefined ? String(id) : undefined);
  if (!ref) return undefined;
  try {
    const wiki = await client.getJson<{ wiki_pages?: unknown[] }>(projectWikiIndexPath(ref));
    const title = asString(asRecord(asArray(wiki.wiki_pages)[0])?.title);
    return { ref, ...(title ? { wikiPageTitle: title } : {}) };
  } catch {
    return { ref };
  }
}

/**
 * 只读版本指纹。
 *
 * 能判定的下界：>=5.0 / >=6.0 / >=6.1 / >=7.0.0 / >=7.0.1
 * 无法判定的上界：7.0.1~7.0.4 的差异只有「null 是否生效」与安全修复，只读接口不可见（见 docs/api-compatibility.md）。
 */
export async function probeVersion(
  client: RedmineClient,
  options: ProbeOptions,
  logger?: Logger,
): Promise<ProbeOutcome> {
  const evidence: string[] = [];
  const warnings: string[] = [];
  const capabilities: RedmineCapabilities = {
    clear_assignee_via_null: false,
    wiki_page_project: false,
    oauth2: false,
    webhooks: true,
    reactions: false,
    custom_fields_readable: false,
    max_limit: REDMINE_MAX_LIMIT,
  };

  let guess = 'unknown';

  const trackers = await client.getJson<{ trackers?: unknown[] }>(STATIC_PATHS.trackers);
  const trackerList = asArray(trackers.trackers);
  const hasDefaultStatus = trackerList.some((item) => asRecord(item)?.default_status !== undefined);
  if (hasDefaultStatus) {
    evidence.push('trackers.json 含 default_status / enabled_standard_fields → ≥6.0.0');
    guess = '>=6.0.0';
  } else {
    evidence.push('trackers.json 无 default_status → ≤5.1（本服务按 6.0+ 设计，部分字段可能缺失）');
  }

  const statuses = await client.getJson<{ issue_statuses?: unknown[] }>(STATIC_PATHS.statuses);
  const statusList = asArray(statuses.issue_statuses);
  if (statusList.length > 0) {
    evidence.push('issue_statuses.json 可用 → ≥1.3（REST API 基线）');
    if (guess === 'unknown') guess = '>=1.3';
  }

  if (options.deep) {
    // custom_fields 需要 admin；403 只说明权限不足，不能作为版本判据
    try {
      const customFields = await client.getJson<{ custom_fields?: unknown[] }>(STATIC_PATHS.customFields);
      capabilities.custom_fields_readable = true;
      const fields = asArray(customFields.custom_fields).map(asRecord).filter(Boolean);
      if (fields.some((field) => field?.projects !== undefined)) {
        evidence.push('custom_fields.json 含 projects[] → ≥7.0.0');
        if (guess === '>=6.0.0' || guess === '>=6.1.0') guess = '>=7.0.0';
      } else if (fields.some((field) => field?.editable !== undefined)) {
        evidence.push('custom_fields.json 含 editable → ≥6.1.0');
        if (guess === '>=6.0.0') guess = '>=6.1.0';
      }
    } catch (error) {
      if (error instanceof RedmineError && error.code === 'PERMISSION_DENIED') {
        evidence.push('custom_fields.json 返回 403 → 当前账号非管理员，跳过该指纹');
      } else {
        warnings.push(`custom_fields 探测失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    let project: ProjectSample | undefined;
    if (options.project) {
      project = { ref: options.project };
    } else {
      project = await firstProject(client).catch(() => undefined);
    }

    if (project) {
      try {
        const wiki = await client.getJson<{ wiki_pages?: unknown[] }>(projectWikiIndexPath(project.ref));
        const pages = asArray(wiki.wiki_pages).map(asRecord).filter(Boolean);
        const listHasProject = pages.some((page) => page?.project !== undefined);
        if (listHasProject) {
          capabilities.wiki_page_project = true;
          evidence.push('wiki/index.json 列表项含 project → ≥7.0.1');
          guess = '>=7.0.1';
        }
        const title = project.wikiPageTitle ?? asString(pages[0]?.title);
        if (title) {
          const page = await client.getJson<unknown>(projectWikiPagePath(project.ref, encodeWikiTitle(title)));
          const record = asRecord(asRecord(page)?.wiki_page);
          if (record?.project !== undefined) {
            capabilities.wiki_page_project = true;
            if (guess !== '>=7.0.1') {
              evidence.push('wiki/:title.json 含 project → ≥7.0.0');
              guess = '>=7.0.0';
            }
          }
        }
      } catch (error) {
        if (error instanceof RedmineError && error.code === 'PERMISSION_DENIED') {
          evidence.push('wiki 接口 403 → 跳过 wiki 指纹');
        } else {
          warnings.push(`wiki 探测失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } else {
      warnings.push('没有可见项目，跳过 wiki 指纹');
    }
  }

  logger?.debug('probe.version', { guess, evidence: evidence.length, warnings: warnings.length });

  return {
    versionGuess: guess,
    evidence,
    note:
      '只读接口只能判定下界。7.0.1/7.0.2/7.0.3/7.0.4 之间的差异（null 清空、安全修复）不可见；' +
      '要精确到补丁号请查管理后台 /admin/info，或做一次受控写探测（见 docs/api-compatibility.md §2）。',
    capabilities,
    counts: { trackers: trackerList.length, statuses: statusList.length },
    warnings,
  };
}
