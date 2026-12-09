import type { AppConfig } from './config/schema.js';
import type { MetadataCache } from './infra/cache.js';
import { createMetadataCache } from './infra/cache.js';
import type { Logger } from './infra/logger.js';
import { RedmineClient } from './redmine/client.js';

export interface AppContext {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly client: RedmineClient;
  readonly cache: MetadataCache;
  readonly startedAt: number;
}

export interface CreateContextOptions {
  logger: Logger;
  /** 测试注入：替换 HTTP 客户端 */
  client?: RedmineClient;
}

export function createAppContext(config: AppConfig, options: CreateContextOptions): AppContext {
  const logger = options.logger;
  const client =
    options.client ?? new RedmineClient(config.redmine, { logger: logger.child({ component: 'redmine' }) });
  return {
    config,
    logger,
    client,
    cache: createMetadataCache({
      ttlSeconds: config.cache.metadataTtlSeconds,
      maxEntries: config.cache.maxEntries,
    }),
    startedAt: Date.now(),
  };
}

/** 人类可点链接：baseUrl + /issues/:id */
export function issueUrl(ctx: AppContext, id: number): string {
  return `${ctx.config.redmine.baseUrl}/issues/${id}`;
}

export function projectUrl(ctx: AppContext, ref: string): string {
  return `${ctx.config.redmine.baseUrl}/projects/${encodeURIComponent(ref)}`;
}

export function wikiUrl(ctx: AppContext, projectRef: string, title: string): string {
  const encoded = title
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${ctx.config.redmine.baseUrl}/projects/${encodeURIComponent(projectRef)}/wiki/${encoded}`;
}
