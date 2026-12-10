import { basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { cacheFilePath, normalizeCacheKey } from '../../src/cache/db.js';
import { applySchema, SCHEMA_VERSION } from '../../src/cache/schema.js';
import { CacheStore } from '../../src/cache/store.js';
import { buildStatusChanges, deriveTimeline, resolveAliasSets } from '../../src/cache/timeline.js';
import type { IssueStatusRef, IssueSummary, Journal } from '../../src/contracts/types.js';

const STATUSES: IssueStatusRef[] = [
  { id: 1, name: '新建', is_closed: false },
  { id: 11, name: '开发中', is_closed: false },
  { id: 12, name: '待测试', is_closed: false },
  { id: 5, name: '已完成', is_closed: true },
  { id: 14, name: '已拒绝', is_closed: true },
];

const ALIASES = {
  pending_test: ['待测试'],
  completed: ['已完成'],
  closed: ['已完成', '已拒绝'],
};

function journal(id: number, createdOn: string, userId: number, userName: string, from: number, to: number): Journal {
  return {
    id,
    created_on: createdOn,
    user: { id: userId, name: userName },
    details: [
      { property: 'attr', name: 'status_id', old_value: from === 0 ? null : String(from), new_value: String(to) },
    ],
  };
}

function summary(id: number, overrides: Partial<IssueSummary> = {}): IssueSummary {
  return {
    id,
    subject: `工单 ${id}`,
    project: { id: 32, name: 'demo' },
    tracker: { id: 15, name: '任务' },
    status: { id: 5, name: '已完成', is_closed: true },
    priority: { id: 3, name: '2-普通' },
    created_on: '2026-11-01T00:00:00Z',
    updated_on: '2026-12-02T03:00:00Z',
    url: `https://kb.example.com/issues/${id}`,
    ...overrides,
  };
}

let db: DatabaseSync;
let store: CacheStore;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  applySchema(db);
  store = new CacheStore(db);
});

describe('cache schema', () => {
  it('建表并写入版本号', () => {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'schema_migrations',
        'cache_meta',
        'issues',
        'issue_status_changes',
        'issue_journals',
        'journal_details',
        'issue_children',
        'issue_relations',
        'issue_attachments',
        'meta_entities',
        'sync_state',
      ]),
    );
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(version.user_version).toBe(SCHEMA_VERSION);
  });

  it('重复应用是幂等的', () => {
    expect(() => applySchema(db)).not.toThrow();
  });
});

describe('时间线推导', () => {
  const sets = resolveAliasSets(STATUSES, ALIASES);
  const statusNames = new Map(STATUSES.map((status) => [status.id, status.name]));

  it('已完成路径：同时有首次待测试与首次关闭', () => {
    const rows = buildStatusChanges(
      100,
      [
        journal(11, '2026-12-02T02:00:00Z', 7, '张三', 1, 12),
        journal(12, '2026-12-02T03:00:00Z', 9, '测试甲', 12, 5),
      ],
      sets,
      statusNames,
    );
    const timeline = deriveTimeline(rows);
    expect(timeline.firstPendingTestAt).toBe('2026-12-02T02:00:00Z');
    expect(timeline.firstPendingTestUserId).toBe(7);
    expect(timeline.firstClosedAt).toBe('2026-12-02T03:00:00Z');
    expect(timeline.firstClosedStatusName).toBe('已完成');
    expect(timeline.firstClosedUserId).toBe(9);
    expect(timeline.statusChangeCount).toBe(2);
  });

  it('直接拒绝：只有首次关闭，没有首次待测试', () => {
    const rows = buildStatusChanges(101, [journal(21, '2026-12-03T09:00:00Z', 7, '张三', 1, 14)], sets, statusNames);
    const timeline = deriveTimeline(rows);
    expect(timeline.firstPendingTestAt).toBeNull();
    expect(timeline.firstClosedAt).toBe('2026-12-03T09:00:00Z');
    expect(timeline.firstClosedStatusName).toBe('已拒绝');
    expect(timeline.statusChangeCount).toBe(1);
  });

  it('只看第一次：之后回到开发中再完成，不改变首次记录', () => {
    const rows = buildStatusChanges(
      102,
      [
        journal(31, '2026-12-02T02:00:00Z', 7, '张三', 1, 12),
        journal(32, '2026-12-02T03:00:00Z', 9, '测试甲', 12, 5),
        journal(33, '2026-12-04T03:00:00Z', 9, '测试甲', 5, 11),
        journal(34, '2026-12-05T03:00:00Z', 9, '测试甲', 11, 5),
      ],
      sets,
      statusNames,
    );
    const timeline = deriveTimeline(rows);
    expect(timeline.firstClosedAt).toBe('2026-12-02T03:00:00Z');
    expect(timeline.lastStatusChangeAt).toBe('2026-12-05T03:00:00Z');
    expect(timeline.statusChangeCount).toBe(4);
  });

  it('没有状态变更时返回空时间线', () => {
    const timeline = deriveTimeline([]);
    expect(timeline.firstClosedAt).toBeNull();
    expect(timeline.statusChangeCount).toBe(0);
  });

  it('别名集合变化会改变指纹', () => {
    const other = resolveAliasSets(STATUSES, { ...ALIASES, closed: ['已完成'] });
    expect(other.hash).not.toBe(sets.hash);
  });
});

describe('CacheStore', () => {
  const sets = resolveAliasSets(STATUSES, ALIASES);
  const statusNames = new Map(STATUSES.map((status) => [status.id, status.name]));

  function save(id: number, journals: Journal[], extra: Partial<IssueSummary> = {}): void {
    store.transaction(() => {
      store.upsertIssue({
        issue: summary(id, extra),
        description: `描述 ${id}`,
        detailFetchedAt: '2026-12-10T00:00:00Z',
        journalsFetchedAt: '2026-12-10T00:00:00Z',
      });
      store.replaceStatusChanges(id, buildStatusChanges(id, journals, sets, statusNames));
      const rows = buildStatusChanges(id, journals, sets, statusNames);
      store.updateTimeline(id, deriveTimeline(rows), sets.hash, '2026-12-10T00:00:00Z');
    });
  }

  it('读写往返并物化时间线', () => {
    save(100, [
      journal(11, '2026-12-02T02:00:00Z', 7, '张三', 1, 12),
      journal(12, '2026-12-02T03:00:00Z', 9, '测试甲', 12, 5),
    ]);
    const [row] = store.getTimelines([100]);
    expect(row?.first_pending_test_user_name).toBe('张三');
    expect(row?.first_closed_status_name).toBe('已完成');
    expect(row?.status_change_count).toBe(2);
    expect(row?.stale).toBe(0);
  });

  it('重复写入不产生重复的状态变更行', () => {
    const journals = [journal(11, '2026-12-02T02:00:00Z', 7, '张三', 1, 12)];
    save(100, journals);
    save(100, journals);
    expect(store.countStatusChanges(100)).toBe(1);
  });

  it('列表刷新不会清空已有描述', () => {
    store.upsertIssue({ issue: summary(100), description: '原始描述' });
    store.upsertIssue({ issue: { ...summary(100), updated_on: '2026-12-03T00:00:00Z' } });
    const row = db.prepare('SELECT description FROM issues WHERE id = 100').get() as { description: string };
    expect(row.description).toBe('原始描述');
  });

  it('探活只挑出 updated_on 变化的工单', () => {
    save(100, []);
    save(101, [], { updated_on: '2026-12-01T00:00:00Z' });
    const changed = store.staleAgainst(
      [100, 101, 102],
      new Map([
        [100, '2026-12-02T03:00:00Z'],
        [101, '2026-12-09T00:00:00Z'],
        [102, '2026-12-09T00:00:00Z'],
      ]),
    );
    expect(changed.sort()).toEqual([101, 102]);
  });

  it('标记 stale 后探活会重新挑出', () => {
    save(100, []);
    store.markStale([100], 'local_write');
    const row = store.getIssue(100);
    expect(row?.stale).toBe(1);
    expect(row?.stale_reason).toBe('local_write');
    const changed = store.staleAgainst([100], new Map([[100, '2026-12-02T03:00:00Z']]));
    expect(changed).toEqual([100]);
  });

  it('按项目与关闭区间统计，并区分已完成/已拒绝', () => {
    save(100, [
      journal(11, '2026-12-02T02:00:00Z', 7, '张三', 1, 12),
      journal(12, '2026-12-02T03:00:00Z', 9, '测试甲', 12, 5),
    ]);
    save(101, [journal(21, '2026-12-03T09:00:00Z', 7, '张三', 1, 14)], {
      status: { id: 14, name: '已拒绝', is_closed: true },
    });
    save(102, [journal(31, '2026-11-20T09:00:00Z', 7, '张三', 1, 5)], {
      project: { id: 9, name: '别的项目' },
    });

    const rows = store.selectClosed(['32'], '2026-12-01T00:00:00Z', '2026-12-31T23:59:59Z');
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.first_closed_status_name).sort()).toEqual(['已完成', '已拒绝'].sort());
  });

  it('清理只删已关闭且超期的记录', () => {
    save(100, [journal(11, '2026-01-02T02:00:00Z', 7, '张三', 1, 5)]);
    save(101, [], { status: { id: 11, name: '开发中', is_closed: false } });
    const deleted = store.pruneClosedBefore('2026-06-01T00:00:00Z');
    expect(deleted).toBe(1);
    const left = db.prepare('SELECT id FROM issues ORDER BY id').all() as Array<{ id: number }>;
    expect(left.map((row) => row.id)).toEqual([101]);
  });

  it('统计行数', () => {
    save(100, [
      journal(11, '2026-12-02T02:00:00Z', 7, '张三', 1, 12),
      journal(12, '2026-12-02T03:00:00Z', 9, '测试甲', 12, 5),
    ]);
    const stats = store.stats();
    expect(stats.issues).toBe(1);
    expect(stats.statusChanges).toBe(2);
    expect(stats.journals).toBe(0);
  });
});

describe('缓存文件名', () => {
  it('同一站点的不同写法归一成同一个键', () => {
    const variants = [
      'https://redmine.example.com',
      'https://redmine.example.com/',
      'https://KB.FZYUN.NET',
      'https://redmine.example.com:443',
      'http://redmine.example.com',
      'https://redmine.example.com ',
    ];
    const keys = new Set(variants.map((item) => normalizeCacheKey(item)));
    expect([...keys]).toEqual(['redmine.example.com']);
  });

  it('不同路径/主机视为不同站点', () => {
    expect(normalizeCacheKey('https://redmine.example.com/redmine')).toBe('redmine.example.com/redmine');
    expect(normalizeCacheKey('https://other.example.com')).toBe('other.example.com');
  });

  it('非默认端口保留在键里', () => {
    expect(normalizeCacheKey('https://redmine.example.com:8443')).toBe('redmine.example.com:8443');
    expect(normalizeCacheKey('http://redmine.example.com:80')).toBe('redmine.example.com');
  });

  it('文件名由归一化键稳定派生（非随机）', () => {
    const a = cacheFilePath('/tmp/cache', 'https://redmine.example.com');
    const b = cacheFilePath('/tmp/cache', 'https://KB.example.com/');
    expect(a).toBe(b);
    expect(basename(a)).toMatch(/^kb\.example\.net-[0-9a-f]{8}\.db$/);
  });
});
