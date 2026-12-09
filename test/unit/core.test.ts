import { describe, expect, it } from 'vitest';
import { createMetadataCache } from '../../src/infra/cache.js';
import { addDays, localize, toIso } from '../../src/infra/time.js';
import { mapIssueSummary, mapProject, mapTracker, mapWikiPage } from '../../src/redmine/dto.js';
import { envelope, fetchAllPages } from '../../src/services/pagination.js';

describe('envelope', () => {
  it('计算 has_more / next_offset / pages', () => {
    const page = envelope({ items: [1, 2], totalCount: 5, offset: 0, limit: 2 });
    expect(page.has_more).toBe(true);
    expect(page.next_offset).toBe(2);
    expect(page.pages).toBe(3);
  });

  it('末页不返回 next_offset', () => {
    const page = envelope({ items: [5], totalCount: 5, offset: 4, limit: 2 });
    expect(page.has_more).toBe(false);
    expect(page.next_offset).toBeNull();
  });
});

describe('fetchAllPages', () => {
  it('按 100 分片并聚合 total', async () => {
    const calls: number[] = [];
    const result = await fetchAllPages<number>(async (offset, limit) => {
      calls.push(offset);
      const all = Array.from({ length: 250 }, (_, index) => index);
      return { items: all.slice(offset, offset + limit), total: all.length };
    });
    expect(calls).toEqual([0, 100, 200]);
    expect(result.items).toHaveLength(250);
    expect(result.requests).toBe(3);
    expect(result.truncated).toBe(false);
  });

  it('达到 maxItems 时标记 truncated', async () => {
    const result = await fetchAllPages<number>(
      async (offset, limit) => ({
        items: Array.from({ length: limit }, (_, index) => offset + index),
        total: 500,
      }),
      { maxItems: 120 },
    );
    expect(result.items).toHaveLength(120);
    expect(result.truncated).toBe(true);
  });
});

describe('metadata cache', () => {
  it('ttl=0 时永不缓存', async () => {
    const cache = createMetadataCache({ ttlSeconds: 0, maxEntries: 10 });
    let calls = 0;
    const load = async (): Promise<number> => {
      calls += 1;
      return calls;
    };
    await cache.memo('k', load);
    await cache.memo('k', load);
    expect(calls).toBe(2);
  });

  it('命中后不再调用 loader，并按 LRU 淘汰', async () => {
    const cache = createMetadataCache({ ttlSeconds: 60, maxEntries: 2 });
    let calls = 0;
    const load = async (): Promise<number> => {
      calls += 1;
      return calls;
    };
    await cache.memo('a', load);
    await cache.memo('a', load);
    expect(calls).toBe(1);
    await cache.memo('b', load);
    await cache.memo('c', load);
    expect(cache.stats().entries).toBe(2);
  });
});

describe('时间工具', () => {
  it('按配置时区输出带偏移的 ISO', () => {
    expect(toIso(Date.UTC(2026, 11, 9, 16, 0, 0), 'Asia/Shanghai')).toBe('2026-12-10T00:00:00+08:00');
  });

  it('localize 保留无法解析的输入为 null', () => {
    expect(localize('not-a-date', 'Asia/Shanghai')).toBeNull();
    expect(localize('2026-12-09T13:54:13Z', 'Asia/Shanghai')).toBe('2026-12-09T21:54:13+08:00');
  });

  it('addDays 跨月正确', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('DTO 兼容性', () => {
  it('6.x 的 wiki 响应没有 project 也能解析', () => {
    const page = mapWikiPage(
      { title: 'A/B', version: 3, author: { id: 1, name: 'x' }, text: 'hello' },
      { baseUrl: 'https://kb.example.com' },
    );
    expect(page?.title).toBe('A/B');
    expect(page?.project).toBeUndefined();
    expect(page?.version).toBe(3);
  });

  it('7.0 的 wiki 响应带 project 时保留', () => {
    const page = mapWikiPage(
      { title: 'A', version: 1, project: { id: 32, name: 'demo' }, text: 'hello' },
      { baseUrl: 'https://kb.example.com' },
    );
    expect(page?.project).toEqual({ id: 32, name: 'demo' });
  });

  it('tracker 带 default_status 与 enabled_standard_fields', () => {
    const tracker = mapTracker({
      id: 15,
      name: '任务',
      default_status: { id: 1, name: '新建' },
      enabled_standard_fields: ['assigned_to_id', 'category_id'],
    });
    expect(tracker?.default_status?.name).toBe('新建');
    expect(tracker?.enabled_standard_fields).toContain('assigned_to_id');
  });

  it('project 缺少可选字段时不产生 undefined 噪声', () => {
    const project = mapProject({ id: 32, name: 'demo' });
    expect(project).toEqual({ id: 32, name: 'demo' });
  });

  it('issue summary 生成 url 并对空值给出 null', () => {
    const issue = mapIssueSummary(
      {
        id: 100,
        subject: 's',
        project: { id: 32, name: 'demo' },
        tracker: { id: 15, name: '任务' },
        status: { id: 1, name: '新建', is_closed: false },
        assigned_to: null,
        created_on: '2026-12-09T00:00:00Z',
        updated_on: '2026-12-09T00:00:00Z',
      },
      { baseUrl: 'https://kb.example.com' },
    );
    expect(issue?.url).toBe('https://kb.example.com/issues/100');
    expect(issue?.assigned_to).toBeNull();
    expect(issue?.parent).toBeNull();
  });
});
