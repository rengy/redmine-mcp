import type { AppContext } from '../app.js';
import type { Page, WikiPage, WikiPageSummary } from '../contracts/types.js';
import { asArray, asRecord, mapWikiPage, mapWikiPageSummary } from '../redmine/dto.js';
import { RedmineError } from '../redmine/errors.js';
import { projectWikiIndexPath, projectWikiPagePath } from '../redmine/paths.js';
import { envelope, slicePage } from './pagination.js';
import { gateConfirm, type WriteOutcome } from './write-service.js';

export async function listWikiPages(
  ctx: AppContext,
  options: { project: string; titleLike?: string; limit: number; offset: number; order?: 'title' | 'updated_on' },
): Promise<Page<WikiPageSummary>> {
  // wiki 索引没有分页参数，一次返回全部（demo 实测 2267 页）
  const payload = await ctx.client.getJson<{ wiki_pages?: unknown[] }>(projectWikiIndexPath(options.project));
  const pages = asArray(payload.wiki_pages).flatMap((item) => {
    const mapped = mapWikiPageSummary(item);
    return mapped ? [mapped] : [];
  });

  const needle = options.titleLike?.toLowerCase();
  const filtered = needle ? pages.filter((page) => page.title.toLowerCase().includes(needle)) : pages;

  const order = options.order ?? 'title';
  filtered.sort((a, b) =>
    order === 'updated_on'
      ? (b.updated_on ?? '').localeCompare(a.updated_on ?? '')
      : a.title.localeCompare(b.title, 'zh-Hans-CN'),
  );

  const sliced = slicePage(filtered, options.offset, options.limit);
  const warnings = pages.length > 500 ? [`该项目共 ${pages.length} 个 Wiki 页面，建议用 title_like 缩小范围`] : [];

  return envelope({
    items: sliced.items,
    totalCount: filtered.length,
    offset: sliced.offset,
    limit: options.limit,
    warnings,
  });
}

export async function getWikiPage(
  ctx: AppContext,
  options: { project: string; title: string; version?: number; maxChars?: number },
): Promise<WikiPage> {
  const payload = await ctx.client.getJson<unknown>(projectWikiPagePath(options.project, options.title), {
    ...(options.version !== undefined ? { version: options.version } : {}),
  });
  const page = mapWikiPage(asRecord(payload)?.wiki_page, {
    baseUrl: ctx.config.redmine.baseUrl,
    ...(options.maxChars !== undefined ? { maxChars: options.maxChars } : {}),
  });
  if (!page) throw new RedmineError('NOT_FOUND', `Wiki 页面不存在：${options.title}`);
  return page;
}

export interface UpsertOptions {
  project: string;
  title: string;
  text: string;
  comments?: string;
  parentTitle?: string;
  expectedVersion?: number;
  overwriteOk?: boolean;
  confirmToken?: string;
  dryRun?: boolean;
}

export interface UpsertResult {
  title: string;
  version?: number;
  action: 'created' | 'updated';
  url: string;
}

async function findPage(ctx: AppContext, project: string, title: string): Promise<WikiPage | undefined> {
  try {
    return await getWikiPage(ctx, { project, title, maxChars: 0 });
  } catch (error) {
    if (error instanceof RedmineError && error.code === 'NOT_FOUND') return undefined;
    throw error;
  }
}

/** 新建或覆盖 Wiki 页面；覆盖需要显式 overwrite_ok，且可按策略要求二次确认 */
export async function upsertWikiPage(ctx: AppContext, options: UpsertOptions): Promise<WriteOutcome<UpsertResult>> {
  const existing = await findPage(ctx, options.project, options.title);

  if (existing && !options.overwriteOk) {
    throw new RedmineError('CONFLICT', `Wiki 页面已存在：${options.title}（当前版本 v${existing.version}）`, {
      hint: '确认要覆盖时传 overwrite_ok=true；想避免覆盖旧内容可用 expected_version 做乐观锁',
    });
  }
  if (existing && options.expectedVersion !== undefined && existing.version !== options.expectedVersion) {
    throw new RedmineError('CONFLICT', `版本不匹配：当前 v${existing.version}，期望 v${options.expectedVersion}`, {
      hint: '重新读取页面后再提交',
    });
  }

  const body = {
    wiki_page: {
      text: options.text,
      ...(options.comments ? { comments: options.comments } : {}),
      ...(options.parentTitle ? { parent_title: options.parentTitle } : {}),
      ...(options.expectedVersion !== undefined ? { version: options.expectedVersion } : {}),
    },
  };

  if (options.dryRun) {
    return {
      kind: 'dry_run',
      payload: body,
      target: `wiki:${options.project}/${options.title}`,
    };
  }

  if (existing) {
    const confirmation = gateConfirm(
      ctx,
      'wiki_overwrite',
      'redmine_upsert_wiki_page',
      `wiki:${options.project}/${options.title}`,
      body as unknown as Record<string, unknown>,
      options.confirmToken,
      `将覆盖 Wiki 页面「${options.title}」（当前 v${existing.version}），新内容 ${options.text.length} 字`,
    );
    if (confirmation) return { kind: 'confirmation', confirmation };
  }

  await ctx.client.putJson<unknown>(projectWikiPagePath(options.project, options.title), body);

  let version: number | undefined;
  try {
    const fresh = await getWikiPage(ctx, { project: options.project, title: options.title, maxChars: 0 });
    version = fresh.version;
  } catch {
    version = undefined;
  }

  return {
    kind: 'applied',
    value: {
      title: options.title,
      ...(version !== undefined ? { version } : {}),
      action: existing ? 'updated' : 'created',
      url: `${ctx.config.redmine.baseUrl}/projects/${encodeURIComponent(options.project)}/wiki/${options.title}`,
    },
  };
}

export async function deleteWikiPage(
  ctx: AppContext,
  options: { project: string; title: string; confirmToken?: string; backup?: boolean },
): Promise<WriteOutcome<{ title: string; backed_up_text?: string }>> {
  const confirmation = gateConfirm(
    ctx,
    'wiki_delete',
    'redmine_delete_wiki_page',
    `wiki:${options.project}/${options.title}`,
    { project: options.project, title: options.title },
    options.confirmToken,
    `将删除 Wiki 页面「${options.title}」及其全部历史版本（不可恢复）`,
  );
  if (confirmation) return { kind: 'confirmation', confirmation };

  let backedUp: string | undefined;
  if (options.backup !== false) {
    try {
      const page = await getWikiPage(ctx, { project: options.project, title: options.title, maxChars: 2_000 });
      backedUp = page.text;
    } catch {
      backedUp = undefined;
    }
  }

  await ctx.client.deleteJson<unknown>(projectWikiPagePath(options.project, options.title));
  return {
    kind: 'applied',
    value: {
      title: options.title,
      ...(backedUp ? { backed_up_text: backedUp } : {}),
    },
  };
}
