import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { applySchema, SCHEMA_VERSION } from './schema.js';

export interface OpenCacheOptions {
  /** 缓存目录（文件按 baseUrl 生成） */
  dir: string;
  /** Redmine 站点，用于隔离不同实例的库 */
  baseUrl: string;
  /** 只读打开（预留，当前未用于 SQLite 只读模式） */
  readonly?: boolean;
  /** 版本不兼容时改名备份而不是直接删除 */
  backupOnIncompatible?: boolean;
}

export interface CacheDatabase {
  db: DatabaseSync;
  path: string;
  created: boolean;
  /** 打开时是否发生过备份重建 */
  rebuilt: boolean;
  close(): void;
}

let sqliteModule: typeof import('node:sqlite') | undefined | null = null;

/**
 * 探测内置 node:sqlite 是否可用。
 *
 * Node 22 需要 `--experimental-sqlite`；Node 24+ 默认可用。
 * 用动态 import 而不是静态 import，避免在不可用的运行时直接加载失败。
 */
export async function loadSqlite(): Promise<typeof import('node:sqlite') | undefined> {
  if (sqliteModule !== null) return sqliteModule;
  try {
    sqliteModule = await import('node:sqlite');
    return sqliteModule;
  } catch {
    sqliteModule = undefined;
    return undefined;
  }
}

/** 缓存文件名：<host>-<hash8>.db，同站点复用、不同站点隔离 */
/**
 * 把 baseUrl 归一化成缓存键。
 *
 * 只按「主机 + 端口 + 路径」区分，忽略协议（http/https 指向同一套数据）、
 * 默认端口、大小写与首尾斜杠——否则用户改一个写法就会多出一个空缓存库，
 * 表现为「缓存没了、要重新同步」。
 */
export function normalizeCacheKey(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  try {
    const url = new URL(trimmed);
    const defaultPort =
      (url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80');
    const port = url.port && !defaultPort ? `:${url.port}` : '';
    return `${url.hostname.toLowerCase()}${port}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function cacheFilePath(dir: string, baseUrl: string): string {
  const key = normalizeCacheKey(baseUrl);
  const host = key.split(/[:/]/)[0]?.replace(/[^a-zA-Z0-9.-]/g, '_') || 'redmine';
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 8);
  return join(dir, `${host}-${hash}.db`);
}

export function cacheDatabasePath(dir: string, baseUrl: string): string {
  return cacheFilePath(dir, baseUrl);
}

/**
 * 打开（或创建）缓存库。
 *
 * 版本不兼容时把旧库改名为 `*.bak-<时间戳>` 再重建，避免静默丢数据。
 */
export async function openCacheDatabase(options: OpenCacheOptions): Promise<CacheDatabase> {
  const sqlite = await loadSqlite();
  if (!sqlite) {
    throw new Error('当前 Node 运行时不支持 node:sqlite（Node 22 需要 --experimental-sqlite）');
  }

  mkdirSync(options.dir, { recursive: true });
  const path = cacheFilePath(options.dir, options.baseUrl);

  let rebuilt = false;
  const open = (): { db: DatabaseSync; created: boolean } => {
    const db = new sqlite.DatabaseSync(path);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
    const state = applySchema(db);
    return { db, created: state.created };
  };

  let handle: { db: DatabaseSync; created: boolean };
  try {
    handle = open();
  } catch (error) {
    if (options.backupOnIncompatible !== false && existsSync(path)) {
      renameSync(path, `${path}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      rebuilt = true;
      handle = open();
    } else {
      throw error;
    }
  }

  const { db, created } = handle;
  return {
    db,
    path,
    created,
    rebuilt,
    close() {
      try {
        db.close();
      } catch {
        // 关闭失败不抛，避免掩盖调用方错误
      }
    },
  };
}

export function databaseSizeBytes(path: string): number {
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${path}${suffix}`;
    if (existsSync(file)) total += statSync(file).size;
  }
  return total;
}

/** 当前代码支持的 schema 版本，便于 --version / status 输出 */
export const SUPPORTED_SCHEMA_VERSION = SCHEMA_VERSION;
