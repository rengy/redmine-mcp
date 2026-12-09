export interface CacheStats {
  entries: number;
  hits: number;
  misses: number;
}

export interface MetadataCache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, ttlSeconds?: number): void;
  /** 命中则返回缓存，否则执行 loader 并写入；ttl=0 时永不缓存 */
  memo<T>(key: string, loader: () => Promise<T>): Promise<T>;
  clear(): void;
  stats(): CacheStats;
}

interface Entry {
  value: unknown;
  expiresAt: number;
}

/**
 * 进程内 LRU + TTL 缓存。
 *
 * 只用于元数据（trackers/statuses/priorities/projects/versions/...）；
 * 工单、评论、附件**永不缓存** —— 技能脚本里的 SQLite 缓存会返回过期工单，本服务不移植。
 */
export function createMetadataCache(options: { ttlSeconds: number; maxEntries: number }): MetadataCache {
  const store = new Map<string, Entry>();
  let hits = 0;
  let misses = 0;

  const ttlMs = Math.max(0, options.ttlSeconds) * 1000;
  const maxEntries = Math.max(0, options.maxEntries);

  const evict = (): void => {
    while (store.size > maxEntries) {
      const oldest = store.keys().next();
      if (oldest.done) return;
      store.delete(oldest.value);
    }
  };

  const cache: MetadataCache = {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) {
        misses += 1;
        return undefined;
      }
      if (entry.expiresAt !== 0 && entry.expiresAt <= Date.now()) {
        store.delete(key);
        misses += 1;
        return undefined;
      }
      // 触达即刷新 LRU 顺序
      store.delete(key);
      store.set(key, entry);
      hits += 1;
      return entry.value as T;
    },

    set<T>(key: string, value: T, ttlSeconds?: number): void {
      if (maxEntries === 0) return;
      const ttl = (ttlSeconds ?? options.ttlSeconds) * 1000;
      if (ttl <= 0 && ttlSeconds !== 0) return;
      if (ttlMs <= 0 && ttlSeconds === undefined) return;
      store.set(key, { value, expiresAt: ttl > 0 ? Date.now() + ttl : 0 });
      evict();
    },

    async memo<T>(key: string, loader: () => Promise<T>): Promise<T> {
      if (ttlMs <= 0 || maxEntries === 0) return loader();
      const cached = cache.get<T>(key);
      if (cached !== undefined) return cached;
      const value = await loader();
      cache.set(key, value);
      return value;
    },

    clear(): void {
      store.clear();
    },

    stats(): CacheStats {
      return { entries: store.size, hits, misses };
    },
  };

  return cache;
}
