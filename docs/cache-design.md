# redmine-mcp 缓存设计（SQLite 持久缓存）

> 版本：v3.1（已实现；实施中的两处修正见 §16）
> 前置：`docs/design.md` §7.5 曾决定"不移植 SQLite 缓存"，**本设计推翻该决定**——
> 统计口径需要跨会话复用「首次转待测试 / 首次转已完成 / 首次转关闭」这类**由变更历史推导出来的属性**，
> 每次现算要拉全部 journals，实测近 7 天 300 单约 40s，不可接受。
> 参考实现：`plugins/redmine/skills/redmine/scripts/cache-manager.cjs`（1033 行）

---

## 1. 目标

1. **把状态流转的事实沉淀成可查询的列**。每张工单上直接带**两组**时间线：

   | 时间线 | 含义 | 触发状态 |
   |:--|:--|:--|
   | `first_pending_test_*` | 首次转「待测试」的时间与经办人 | `待测试` |
   | `first_closed_*` | 首次转**关闭状态**的时间、经办人与当时的状态 | `已完成` 或 `已拒绝` |

   另有 `last_status_change_*`（最后一次状态变更）与 `status_change_count`（状态变更次数）。

2. 这些属性**出现在工单列表结果上**（`redmine_list_issues` 的每一行 `timeline` 字段），
   使"按人/按项目统计完成情况"不再需要二次遍历 journals；
3. 统计口径 = **首次关闭（已完成 + 已拒绝都算）**；靠 `first_closed_status_name` 仍能拆分出"已完成 / 已拒绝"，
   不再单独保存"首次已完成"字段；
4. 缓存**可增量、可校验、可清理**：每个字段都有明确的刷新与失效规则；
5. 与 Redmine 保持**最终一致**：任何缓存行都能回答「我是什么时候从哪个 Redmine 状态同步来的」。

### 1.1 与 v1 设计稿的差异（按反馈调整）

| 项 | v1 设计稿 | v2（本稿） |
|:--|:--|:--|
| 时间线字段 | `first_completed` + `first_rejected` + `first_terminal`（合并） | **只保留 `first_pending_test` 与 `first_closed`（含已完成/已拒绝）两组**；删除 `first_completed`、`first_rejected`、`first_terminal` |
| 统计口径 | 三选一（completed / terminal / shipped） | **固定为「首次关闭」**（= 完成 + 拒绝），不再提供口径参数 |
| 状态分类 | `category` 单列四值 | 改 `is_pending_test` / `is_closed` 两个布尔标志（是否"已完成"由 `first_closed_status_name` 判定） |

### 1.2 非目标

- 不做离线模式（缓存只加速与统计，不作为唯一数据源）；
- 不缓存附件二进制、不缓存 HTML 渲染结果；
- v2 不缓存 Wiki 页面与工时明细（后续可加表，见 §12）；
- 不做多实例共享缓存（每个 `baseUrl` 一个库文件）。

---

## 2. 与技能缓存的差异（继承与修正）

技能缓存能跑，但有 6 个结构性问题。本设计**保留其数据形状，修正这 6 点**：

| # | 技能做法 | 问题 | 本设计 |
|:--|:--|:--|:--|
| 1 | 只认 `pendingTestId` + `completedId` 两个**固定 id** | 换实例/换状态名就失效；「已拒绝」不计入统计 | 用**状态名集合**（`reports.statusAliases`）解析成 id 集合，支持任意多个；新增 `closed` 集合 |
| 2 | 9 个摘要列直接写死在 `issues`，无中间事实表 | 无法解释"第几次变更"，无法做返工分析 | 新增 `issue_status_changes` 归一化表（一行一次状态跳变），`issues` 上的列是它的**物化结果** |
| 3 | `INSERT OR REPLACE` | 删行重插：外键级联、索引膨胀 | 全部改 `INSERT ... ON CONFLICT DO UPDATE` |
| 4 | 迁移靠 `ALTER TABLE ... try/catch` | 无法回滚、无法判断版本 | `schema_migrations` + `PRAGMA user_version`，不兼容直接改名备份重建 |
| 5 | 无 TTL，已关闭工单"永不复查" | 关闭后仍可被评论/改指派人，缓存永久陈旧 | 分级新鲜度：开放 30s / 关闭 24h / 关闭超 30 天视为不可变 |
| 6 | 摘要在写入时用当时的配置算 | 配置改了不重算，历史静默失真 | 存 `derived_alias_hash`，与当前配置指纹不一致时**按需重算** |

---

## 3. 分层结构

```
┌──────────────────────────────────────────────────────────────┐
│ tools/     list_issues · get_issue · analyze_completion · cache│
├──────────────────────────────────────────────────────────────┤
│ services/  issue-service · report-service · cache-service      │
├──────────────────────────────────────────────────────────────┤
│ L1 内存 LRU   trackers / statuses / priorities（TTL 300s）       │
├──────────────────────────────────────────────────────────────┤
│ L2 SQLite     issues / issue_status_changes / journals / …     │
├──────────────────────────────────────────────────────────────┤
│ Redmine REST  /issues.json · /issues/:id.json?include=…        │
└──────────────────────────────────────────────────────────────┘
```

- **读路径**：L1 → L2（新鲜度判定）→ REST。**写路径**：REST 成功后写 L2；本地写操作只标脏。
- 库文件：`~/.cache/redmine-mcp/<host>-<urlhash8>.db`（与技能一致，按站点隔离）。
- 驱动：**内置 `node:sqlite`（零原生依赖）**。Node 22 需 `--experimental-sqlite`；
  不可用时自动降级为"无 L2 缓存"并打 warning，**不阻断启动**。

---

## 4. 缓存对象清单

### 4.1 缓存

| 对象 | 位置 | 依据 |
|:--|:--|:--|
| 工单核心字段 + 时间线 | L2 `issues` | 统计与列表富化 |
| 状态变更序列 | L2 `issue_status_changes` | 时间线的唯一事实来源 |
| 评论与变更明细 | L2 `issue_journals` / `journal_details` | `get_issue_journals` 命中 + 重算依据（可关） |
| 子任务 / 关联 / 附件元数据 | L2 对应表 | `get_issue(include=…)` 命中 |
| 项目 / 类型 / 状态 / 优先级 / 人员 / 角色 / 版本 | L2 `meta_entities` + L1 | 过滤与统计都要用 |
| 同步水位与覆盖区间 | L2 `sync_state` | 增量同步锚点 |

### 4.2 不缓存

| 对象 | 原因 |
|:--|:--|
| 工单**列表查询结果**本身 | 排序/分页/过滤组合爆炸且需实时 `total_count`；改为"列表走 API + 行内富化 timeline" |
| 附件二进制 / 下载内容 | 体积不可控 |
| Wiki 正文、工时明细 | v2 范围外 |
| 权限/可见性 | 由 Redmine 每次判定，不在本地推断 |

---

## 5. 数据模型

### 5.1 关系

```
issues 1 ──< issue_status_changes     （一行一次状态跳变，时间线来源）
issues 1 ──< issue_journals 1 ──< journal_details
issues 1 ──< issue_children（自关联 parent → child）
issues 1 ──< issue_relations
issues 1 ──< issue_attachments
meta_entities / sync_state / cache_meta / schema_migrations（独立 KV）
```

### 5.2 完整 DDL

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

-- ── 版本 ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- ── 键值元数据 ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cache_meta (
  key        TEXT PRIMARY KEY,   -- db_version / config_hash / last_prune_at / last_sync_at / stats
  value      TEXT,
  updated_at TEXT NOT NULL
);

-- ── 工单主表 ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS issues (
  id                      INTEGER PRIMARY KEY,          -- Redmine 工单 id
  -- 基础字段（与 IssueSummary 对齐）
  subject                 TEXT    NOT NULL,
  description             TEXT,
  project_id              INTEGER NOT NULL,
  project_name            TEXT,
  tracker_id              INTEGER,
  tracker_name            TEXT,
  status_id               INTEGER NOT NULL,
  status_name             TEXT,
  is_closed               INTEGER NOT NULL DEFAULT 0,   -- 当前状态是否关闭（冗余，便于过滤）
  priority_id             INTEGER,
  priority_name           TEXT,
  author_id               INTEGER,
  author_name             TEXT,
  assigned_to_id          INTEGER,
  assigned_to_name        TEXT,
  category_id             INTEGER,
  category_name           TEXT,
  fixed_version_id        INTEGER,
  fixed_version_name      TEXT,
  parent_id               INTEGER,
  start_date              TEXT,
  due_date                TEXT,
  done_ratio              INTEGER DEFAULT 0,
  is_private              INTEGER DEFAULT 0,
  estimated_hours         REAL,
  spent_hours             REAL,
  created_on              TEXT    NOT NULL,             -- Redmine 原始 UTC 字符串
  updated_on              TEXT    NOT NULL,             -- 判定缓存是否陈旧的关键
  closed_on               TEXT,

  -- ① 首次转「待测试」
  first_pending_test_at          TEXT,
  first_pending_test_user_id     INTEGER,
  first_pending_test_user_name   TEXT,
  -- ② 首次转「关闭」（已完成 或 已拒绝），并记录当时的状态
  first_closed_at                TEXT,
  first_closed_status_id         INTEGER,
  first_closed_status_name       TEXT,
  first_closed_user_id           INTEGER,
  first_closed_user_name         TEXT,
  -- 变更统计
  last_status_change_at          TEXT,
  last_status_change_user_id     INTEGER,
  last_status_change_user_name   TEXT,
  status_change_count            INTEGER NOT NULL DEFAULT 0,

  -- 完整性与新鲜度
  detail_fetched_at       TEXT,                         -- 详情最近拉取时间
  journals_fetched_at     TEXT,                         -- journals 最近拉取时间（NULL = 从未拉过）
  children_fetched_at     TEXT,
  relations_fetched_at    TEXT,
  attachments_fetched_at  TEXT,
  derived_at              TEXT,                         -- 时间线最近重算时间
  derived_alias_hash      TEXT,                         -- 计算时用的状态别名指纹
  stale                   INTEGER NOT NULL DEFAULT 1,   -- 1=需要重新拉详情
  stale_reason            TEXT                          -- local_write / alias_changed / upstream_missing
);

CREATE INDEX IF NOT EXISTS idx_issues_project      ON issues(project_id);
CREATE INDEX IF NOT EXISTS idx_issues_status       ON issues(status_id);
CREATE INDEX IF NOT EXISTS idx_issues_assigned     ON issues(assigned_to_id);
CREATE INDEX IF NOT EXISTS idx_issues_tracker      ON issues(tracker_id);
CREATE INDEX IF NOT EXISTS idx_issues_updated      ON issues(updated_on DESC);
CREATE INDEX IF NOT EXISTS idx_issues_stale        ON issues(stale) WHERE stale = 1;
CREATE INDEX IF NOT EXISTS idx_issues_pending_test ON issues(first_pending_test_at)
  WHERE first_pending_test_at IS NOT NULL;
-- 统计主力索引：按项目 + 首次关闭时间（覆盖「某项目某周期完成数」）
CREATE INDEX IF NOT EXISTS idx_issues_closed       ON issues(project_id, first_closed_at)
  WHERE first_closed_at IS NOT NULL;

-- ── 状态变更序列（时间线的唯一事实来源）────────────────────────
CREATE TABLE IF NOT EXISTS issue_status_changes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id         INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  journal_id       INTEGER NOT NULL,
  changed_at       TEXT    NOT NULL,                    -- journal.created_on（UTC）
  user_id          INTEGER,
  user_name        TEXT,
  from_status_id   INTEGER,
  from_status_name TEXT,
  to_status_id     INTEGER NOT NULL,
  to_status_name   TEXT    NOT NULL,
  is_pending_test  INTEGER NOT NULL DEFAULT 0,          -- to_status ∈ 待测试集合
  is_closed        INTEGER NOT NULL DEFAULT 0,          -- to_status ∈ 关闭集合（已完成/已拒绝）
  UNIQUE (journal_id, to_status_id)                     -- 幂等：重复同步不产生新行
);
CREATE INDEX IF NOT EXISTS idx_changes_issue ON issue_status_changes(issue_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_changes_user  ON issue_status_changes(user_id, changed_at);

-- ── 评论与变更明细 ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS issue_journals (
  journal_id    INTEGER PRIMARY KEY,                    -- Redmine journal id（全局唯一）
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id       INTEGER,
  user_name     TEXT,
  created_on    TEXT NOT NULL,
  notes         TEXT,
  private_notes INTEGER NOT NULL DEFAULT 0,
  has_details   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_journals_issue   ON issue_journals(issue_id, created_on);
CREATE INDEX IF NOT EXISTS idx_journals_created ON issue_journals(created_on);

CREATE TABLE IF NOT EXISTS journal_details (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id INTEGER NOT NULL REFERENCES issue_journals(journal_id) ON DELETE CASCADE,
  issue_id   INTEGER NOT NULL,
  property   TEXT NOT NULL,   -- attr | cf | attachment | relation
  name       TEXT NOT NULL,   -- status_id / assigned_to_id / ...
  old_value  TEXT,
  new_value  TEXT
);
CREATE INDEX IF NOT EXISTS idx_details_journal ON journal_details(journal_id);
CREATE INDEX IF NOT EXISTS idx_details_status  ON journal_details(property, name)
  WHERE property = 'attr' AND name = 'status_id';

-- ── 子任务 / 关联 / 附件（详情 include 的缓存）──────────────────
CREATE TABLE IF NOT EXISTS issue_children (
  parent_issue_id    INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  child_issue_id     INTEGER NOT NULL,
  child_subject      TEXT,
  child_tracker_id   INTEGER,
  child_tracker_name TEXT,
  child_status_id    INTEGER,
  child_status_name  TEXT,
  PRIMARY KEY (parent_issue_id, child_issue_id)
);

CREATE TABLE IF NOT EXISTS issue_relations (
  relation_id   INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  issue_to_id   INTEGER NOT NULL,
  relation_type TEXT NOT NULL,
  delay         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_relations_issue ON issue_relations(issue_id);
CREATE INDEX IF NOT EXISTS idx_relations_to    ON issue_relations(issue_to_id);

CREATE TABLE IF NOT EXISTS issue_attachments (
  attachment_id INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  filesize      INTEGER,
  content_type  TEXT,
  description   TEXT,
  author_id     INTEGER,
  author_name   TEXT,
  created_on    TEXT,
  content_url   TEXT
);
CREATE INDEX IF NOT EXISTS idx_attachments_issue ON issue_attachments(issue_id);

-- ── 元数据（项目/类型/状态/优先级/人员/角色/版本）──────────────
CREATE TABLE IF NOT EXISTS meta_entities (
  kind      TEXT NOT NULL,              -- projects | trackers | statuses | priorities | users | roles | versions
  scope     TEXT NOT NULL DEFAULT '',   -- 项目维度资源的归属（versions 用项目 identifier）
  id        INTEGER NOT NULL,
  name      TEXT,
  payload   TEXT,                       -- 裁剪后的原始 JSON
  synced_at TEXT NOT NULL,
  PRIMARY KEY (kind, scope, id)
);
CREATE INDEX IF NOT EXISTS idx_meta_kind ON meta_entities(kind, scope, synced_at);

-- ── 同步水位 ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sync_state (
  key           TEXT PRIMARY KEY,   -- issues:project:32
  last_sync_at  TEXT,
  watermark     TEXT,               -- 已同步到的最大 updated_on
  coverage_from TEXT,               -- 已覆盖的时间下界
  last_result   TEXT                -- JSON：{fetched, changed, failed, duration_ms}
);
```

### 5.3 字段用途速查

| 字段 | 谁在用 | 说明 |
|:--|:--|:--|
| `updated_on` | 增量同步、新鲜度 | 与 Redmine 返回逐字比较 |
| `detail_fetched_at` | 单条读取 TTL | NULL = 从未拉过详情 |
| `journals_fetched_at` | 时间线是否可信 | NULL 时时间线不可用 |
| `derived_alias_hash` | 配置变更检测 | 与当前 `statusAliases` 指纹比对 |
| `stale` / `stale_reason` | 本地写后标脏 | 下次读取强制刷新 |
| `first_closed_at` | **统计主力** | 关单时间（含已完成/已拒绝） |
| `first_closed_status_name` | 区分完成/拒绝 | 报表里按状态拆分「已完成 / 已拒绝」 |
| `status_change_count` | 返工分析 | 次数越多说明来回改 |

---

## 6. 时间线计算规则

### 6.1 状态集合

由配置 `reports.statusAliases` 解析（**按名称匹配，不硬编码 id**）：

```jsonc
{
  "pending_test": ["待测试"],
  "completed":    ["已完成"],
  "closed":       ["已完成", "已拒绝"]
}
```

启动/首次使用时把名称解析成 id 集合（`GET /issue_statuses.json`），
并计算 `aliasHash = sha256(sorted(three sets))[:16]` 写入 `issues.derived_alias_hash`。

> `completed` 集合不再产生独立字段，只用于**报表里把关闭拆成「已完成 / 已拒绝」**；
> `closed` 是关单判定集合（本实例 = 已完成 + 已拒绝）。
> 若实例还有其它"关闭"状态（如"不予处理"），加进 `closed` 即可自动纳入统计。

### 6.2 从 journals 到 transitions

按 `created_on` 升序遍历某工单的 journals，逐条 `details`：

```text
if detail.property == 'attr' and detail.name == 'status_id':
    to_id   = int(detail.new_value)
    from_id = int(detail.old_value)   # 可能为空
    写入 issue_status_changes(
      journal_id, changed_at = journal.created_on, user = journal.user,
      from_status_id, to_status_id,
      is_pending_test = to_id ∈ pendingTestSet,
      is_closed       = to_id ∈ closedSet
    )
```

**幂等**：`UNIQUE(journal_id, to_status_id)`；重同步时先按 `issue_id` 删除再整批插入（同一事务）。

### 6.3 物化到 issues

```text
first_pending_test = 最早的 is_pending_test=1 行
first_closed       = 最早的 is_closed=1       行（连同该行的 to_status_id/name 一起写）
last_status_change = 最晚的一行
status_change_count = 行数
```

同时写入 `derived_at` 与 `derived_alias_hash`。

### 6.4 统计口径（固定为「首次关闭」）

| 维度 | 条件 |
|:--|:--|
| **周期内关单数（唯一口径）** | `first_closed_at BETWEEN :start AND :end` |
| 其中「已完成」 | 同左 且 `first_closed_status_name ∈ completed` 集合 |
| 其中「已拒绝」 | 同左 且 `first_closed_status_name ∈ closed - completed` |

报表输出关单总数，并同时给出「已完成 / 已拒绝」拆分列——"含拒绝的完成量"与"真正交付量"
在同一张表里就能看到，不需要切换口径参数。

### 6.5 归属（研发/测试）

沿用技能规则，但数据来源从"当场遍历 journals"变成"查表"：

- **研发**：`first_pending_test_user`（角色=研发）→ 否则 `first_closed_user`（研发）；
- **测试**：`first_closed_user`（测试）；
- 角色来自 `reports.members`；未配置的成员不计入人员维度，但仍计入项目/类型维度（并给 warning）。

> 因为不再保留"首次已完成"，测试/研发的兜底统一落在**关单经办人**上：
> 正常流程里关单人就是测试，直接被拒的单也归到做出该决定的人。

---

## 7. 生命周期：什么时候写、什么时候刷、什么时候直连

### 7.1 写入时机

| 触发 | 动作 | 是否阻塞调用 |
|:--|:--|:--|
| `get_issue` 拉到详情 | 单事务：upsert issues → 重建该单 transitions → 重算时间线 → 写 journals/details | 是 |
| `get_issues` 批量拉到详情 | 同上（`batchSize` 条一个事务） | 是 |
| `list_issues` 命中未缓存行 | 默认不阻塞：`timeline.state='missing'`；若 `autoFillOnList=true` 则最多补 `autoFillLimit`（默认 20）条 | 部分 |
| 本地写（create/update/note/relation/watcher/delete） | create → 插入最小行并标 stale；update/note → 标 stale（`local_write`）；delete → 删行 | 否（下次读时刷） |
| 同步任务 / 报告前自动同步 / CLI `--sync` | 批量 upsert + 重算 | 是（任务本身） |
| 元数据请求 | 写 `meta_entities` + L1 | 是（首次） |

### 7.2 新鲜度判定（是否直接返回缓存）

| 场景 | 判定 | 默认值 |
|:--|:--|:--|
| 单条 `get_issue` | `stale=0` 且 `now - detail_fetched_at < ttl` | 开放态 **30s**；关闭态 **24h**；关闭且 `now - closed_on > 30d` → **不可变** |
| 批量 `get_issues` | 先用 `issue_id=a,b,c&status_id=*` **一次探活**比较 `updated_on`，仅差异项拉详情 | 每批 ≤100 |
| `get_issue_journals` | 同单条 + `journals_fetched_at` 非空 | 同上 |
| 列表富化 | 只读缓存，不做新鲜度判定（陈旧也展示，标 `state='stale'`） | — |
| 报告 | 看 `sync_state` 是否覆盖 `start..end`，不足则先增量同步 | 见 §7.4 |
| 元数据 | TTL | statuses/trackers/priorities/users **24h**；projects/versions **1h** |

### 7.3 失效（必须刷新）

| 事件 | 处理 |
|:--|:--|
| 本地写操作 | `stale=1, stale_reason='local_write'`，下次读强制拉详情 |
| 批量探活发现 `updated_on` 不一致 | 拉详情覆盖 |
| `statusAliases` 指纹变化 | `UPDATE issues SET stale=1, stale_reason='alias_changed' WHERE derived_alias_hash <> :newHash`，读到时重算 |
| 手工 `refresh: true` | 绕过 TTL 直接拉 |
| schema 版本不匹配 | 旧库改名为 `cache.db.bak-<ts>` 后重建（不静默删除） |
| 上游已删除（探活缺失） | 标记 `upstream_missing`，连续 3 次缺失才删行 |

### 7.4 增量同步（sync）

```text
输入：project（可多个）、start、end、full?
水位：watermark = sync_state['issues:project:<id>'].watermark（缺省 = start - coverageGuardDays）
1. GET /issues.json?project_id&status_id=*&updated_on=>=watermark&sort=updated_on:asc&limit=100（翻页）
2. 与 issues.updated_on 比较：相同 → 跳过；不同/不存在 → 待拉集合
3. 待拉集合按并发 4 拉 /issues/:id.json?include=journals,children,relations,attachments
4. 逐条事务写库 + 重算时间线
5. watermark = 本批最大 updated_on；coverage_from = min(已有, start)
6. 超过 maxSyncIssuesPerRun（默认 2000）→ 停止并标记 coverage 不足，返回 warning
```

**为什么用 `updated_on`**：它是 Redmine 唯一稳定可比的"变更"字段；水位倒退 1 天容错边界。

**完成时间 ≠ updated_on**：3 月完成、4 月才改描述的工单，其 `first_closed_at` 在 3 月。
因此要求 `coverage_from <= start - coverageGuardDays(默认 30)`，否则 warning 并自动补同步。

### 7.5 直连（绕过缓存）

| 条件 | 行为 |
|:--|:--|
| `refresh: true` | 跳过 TTL，直接拉 |
| `cache.enabled=false` / `--no-cache` | 不读不写 L2 |
| 行不存在或 `journals_fetched_at IS NULL` | 必须直连（否则时间线不可信） |
| 缓存读取抛错（损坏/锁超时） | warning + 降级直连，不向用户报错 |
| Redmine 返回 401/403 | **不返回缓存**，直接报错（权限优先） |
| 报告窗口超出 coverage | 先自动同步；失败则直连计算并给 `coverage_incomplete` warning |

---

## 8. 一致性与并发

1. **单事务粒度**：一个工单的一次同步 = `BEGIN IMMEDIATE` 事务：
   删子表 → upsert issues → 插 journals/details → 删插 transitions → 重算列。
2. **幂等**：所有写入以 Redmine 主键（issue.id / journal.id / relation_id / attachment_id）为键。
3. **多进程**：WAL 允许并发读；写用 `busy_timeout=5000`，超时则本次降级"只读缓存 + 直连"并 warning。
4. **时区**：所有时间列存 **Redmine 原始 UTC 字符串**；区间比较统一用 UTC，展示层按 `timezone` 转本地。
5. **别名校验**：`derived_alias_hash` 与当前配置不一致的行不参与统计（报告会先触发重算）。

---

## 9. 配置

```jsonc
"cache": {
  "enabled": true,
  "driver": "sqlite",                    // sqlite | memory | off
  "path": "~/.cache/redmine-mcp",
  "metadataTtlSeconds": 300,             // L1
  "maxEntries": 200,                     // L1
  "storeJournals": true,
  "openIssueTtlSeconds": 30,
  "closedIssueTtlSeconds": 86400,
  "closedImmutableAfterDays": 30,
  "autoFillOnList": true,
  "autoFillLimit": 20,
  "autoSyncBeforeReport": true,
  "syncWindowDays": 90,
  "coverageGuardDays": 30,
  "maxSyncIssuesPerRun": 2000,
  "syncConcurrency": 4,
  "pruneAfterDays": 180,
  "maxDbSizeMb": 512
},
"reports": {
  "statusAliases": {
    "pending_test": ["待测试"],
    "completed":    ["已完成"],
    "closed":       ["已完成", "已拒绝"]
  }
}
```

环境变量：`REDMINE_MCP_CACHE_ENABLED`、`REDMINE_MCP_CACHE_PATH`、`REDMINE_MCP_CACHE_OPEN_TTL`、
`REDMINE_MCP_CACHE_SYNC_WINDOW_DAYS`、`REDMINE_MCP_CACHE_PRUNE_DAYS`。

> 不再有 `completionRule`（口径固定为首次关闭）；若配置里仍出现该键，加载时忽略并 warning。

---

## 10. 对外接口变化

### 10.1 工单对象新增 `timeline`

`redmine_list_issues` / `redmine_get_issue` / `redmine_get_issues` 的每一项增加：

```jsonc
"timeline": {
  "first_pending_test": { "at": "2026-12-02T02:00:00Z", "by": { "id": 7, "name": "张三" } },
  "first_closed":       { "at": "2026-12-02T03:00:00Z",
                          "status": { "id": 5, "name": "已完成" },
                          "by": { "id": 9, "name": "测试甲" } },
  "last_status_change": { "at": "2026-12-09T10:12:00Z", "by": { "id": 7, "name": "张三" } },
  "status_change_count": 3,
  "state": "ready",          // ready | missing | stale
  "derived_at": "2026-12-10T01:00:00Z",
  "source": "cache"          // cache | live
}
```

- 参数 `include_timeline`（默认 `true`）；`false` 时不查缓存、不加字段。
- `state='missing'` 的行，模型应提示"可用 `redmine_sync_cache` 补齐"。

### 10.2 新增 3 个 cache 工具（toolset `cache`，默认启用）

| 工具 | minMode | 注解 | 作用 |
|:--|:--|:--|:--|
| `redmine_cache_status` | read-only | 只读、幂等、不联网 | 库路径/大小、行数、coverage、最近同步、命中率 |
| `redmine_sync_cache` | standard | 只读上游、幂等、openWorld | 按项目/窗口增量同步（或 `full`），返回 fetched/changed/skipped/warnings |
| `redmine_cache_prune` | full | 破坏性（删本地缓存） | 按天数清理 + VACUUM |

工具总数 41 → **44**（read-only 28 / standard 37 / full 44）。

### 10.3 报告改为读缓存

`redmine_analyze_completion` 从"拉列表 + 逐条拉 journals"改为：

```text
1. 校验 coverage（>= start - coverageGuardDays），不足 → 自动增量同步
2. SELECT … FROM issues
   WHERE project_id IN (…) AND first_closed_at BETWEEN :start AND :end
3. 按 project / tracker / priority / first_pending_test_user / first_closed_user / first_closed_status 聚合
4. 同时输出「已完成 / 已拒绝」拆分
```

收益（实测基线）：近 7 天 300 个工单的分析从 **~40s（300 次 HTTP）** 降到**毫秒级 SQL**。

---

## 11. 容量与性能

| 表 | 估算（demo，3 万工单 / 90 天窗口） |
|:--|:--|
| `issues` | 30k × ~700B ≈ **21 MB** |
| `issue_status_changes` | ~5 次/单 = 150k × 120B ≈ **18 MB** |
| `issue_journals` | 90 天约 60k × 300B ≈ **18 MB**（`storeJournals=false` 可省） |
| `journal_details` | ~120k × 80B ≈ **10 MB** |
| `meta_entities` | < 5k 行 ≈ **2 MB** |
| 索引 | ≈ **25 MB** |
| **合计** | **≈ 90 MB**（上限 `maxDbSizeMb=512`） |

| 操作 | 目标 |
|:--|:--|
| 单条命中缓存 | < 5 ms |
| 列表 25 行富化 | < 20 ms（250 行 < 100 ms） |
| 报告（按月、10 项目） | < 200 ms |
| 增量同步 300 单 | ≤ 30 s（并发 4） |
| 首建库（30k 单全量） | ≤ 15 min（可中断续跑） |

---

## 12. 迁移与演进

1. **版本**：`PRAGMA user_version = 1` + `schema_migrations`。
   不匹配时：低版本顺序迁移；高版本或无法迁移 → 旧库改名 `.bak-<ts>` 后重建。
2. **配置指纹**：`cache_meta.config_hash` 记录 `statusAliases + timezone + baseUrl`；
   `baseUrl` 变化 → 换库文件；`aliases/timezone` 变化 → 触发 §7.3 重算标记。
3. **后续可加表**（v2 不做，接口预留）：
   `wiki_pages`（Wiki 缓存）、`time_entries`（工时统计）、`issue_ancestors`（物化路径）。

---

## 13. 测试计划（实现阶段）

| 层 | 用例 |
|:--|:--|
| schema | `:memory:` 建库、`user_version`、迁移、索引存在性 |
| 时间线 | 待测试 / 已完成 / 已拒绝三组 fixture；验证「首次待测试」与「首次关闭」、最后变更、次数 |
| 口径 | 关单总数 = 已完成 + 已拒绝；拆分列正确 |
| 幂等 | 同工单连续同步 3 次，行数与派生列不变 |
| 别名变更 | 改 `closed` 集合 → `derived_alias_hash` 不匹配 → 重算后口径变化 |
| 新鲜度 | open 30s / closed 24h / immutable 30d 三档 |
| 批量探活 | 10 个 id 中 3 个 `updated_on` 变化 → 只拉 3 条 |
| 降级 | 库锁超时 / 库损坏 → 直连 + warning |
| prune | 按天数删除 + VACUUM，`maxDbSizeMb` 超限提示 |
| 真机 | demo 7 天窗口：缓存口径下「已完成 + 已拒绝」总数 == 直连现算 |

---

## 14. 实施计划（确认后）

| 步 | 内容 | 产出 |
|:--|:--|:--|
| C1 | `src/cache/{schema,sqlite,store}.ts`：建库、迁移、CRUD、事务 | 可建库可读写 |
| C2 | `src/cache/timeline.ts`：transitions → 三组派生列 | 单测覆盖完成/拒绝/待测试 |
| C3 | `issue-service` 接入：TTL/探活读路径、标脏写路径 | 命中率可观测 |
| C4 | `sync` 服务 + 3 个 cache 工具 + 报告改读缓存 | 端到端 |
| C5 | 真机校验 + 文档转正式版 | 与直连结果一致 |

预计 **2.5~3 人日**。

---

## 15. 已确认 / 待确认

| # | 事项 | 状态 |
|:--|:--|:--|
| 1 | 统计口径 = 首次关闭（已完成 + 已拒绝） | ✅ 已确认 |
| 2 | 时间线只保留「首次待测试」与「首次关闭（含已完成/已拒绝）」，删除「首次已完成」「首次已拒绝」「首次进入终止态」 | ✅ 已确认（第二次修正） |
| 3 | 新增 3 个 cache 工具（41→44） | ✅ 已确认 |
| 4 | 缓存默认开启（`node:sqlite` 不可用则降级） | ✅ 按建议默认 |
| 5 | 缓存评论正文（`storeJournals=true`） | ✅ 按建议默认 |
| 6 | 保留 180 天 / 上限 512MB | ✅ 按建议默认 |
| 7 | 设计文档是否现在提交 | 待确认 |

---

## 16. 实施记录（2026-12-10）

实现文件：`src/cache/{schema,db,store,timeline}.ts`、`src/services/cache-service.ts`、
`src/tools/cache/*`（3 个工具）、`scripts/smoke-cache.ts`。

### 16.1 相对设计稿的两处修正

| # | 问题 | 修正 |
|:--|:--|:--|
| 1 | **子项目未计入统计**：`GET /issues.json?project_id=demo` 会返回子项目的工单，而设计里的缓存聚合按单个 `project_id` 过滤，导致只统计到主项目自己的工单（实测 176 → 1） | 新增项目范围表：同步时把本次实际出现的 `project_id` 记到 `meta_entities(kind='project_scope', scope=<项目>)`；缺失时用 `/projects.json` 的 `parent` 关系展开后写回。聚合按「根 + 所有子项目」过滤 |
| 2 | **同步截断会漏掉最近的数据**：原设计按 `updated_on` 升序拉取，达到单次上限时只覆盖了最老的一段 | 改为**倒序翻页 + 跳过已缓存**：已缓存的行直接跳过（仍在推进 offset），新工单从最近往前填充；多次调用自然收敛。覆盖水位只在真正扫完时推进 |

另外一处简化：**不做详情回放**。`get_issue` 仍然实时请求（保证语义与可见性判断不变），
缓存只负责①提供 `timeline`、②支撑 SQL 统计。原设计 §7.2 的「单条读取命中缓存」在 v1 未实现。

### 16.2 真机校验（demo，窗口 2026-12-03 ~ 2026-12-09）

| 口径 | 关单数 | 耗时 | 说明 |
|:--|--:|--:|:--|
| 直连现算（缓存关闭） | **176** | 23.5 s | 拉 382 个工单 + 逐条 journals |
| 缓存 SQL | **176** | **177 ms** | 扫描 176 行 |
| 差值 | **0** | ~130× | 项目维度分布完全一致（129 / 25 / 16 / 6） |

同步性能（`scripts/smoke-cache.ts`，首次建库）：

```
cache_status   前：工单 0
sync_cache     400 单 / 状态变更 881 / 约 30 s
cache_status   后：工单 400 / 库 6.7 MB
analyze        127 ms（含一次自动补同步），二次 78 ms
list_issues    timeline 全部 ready
```

### 16.2b 月报验证（demo，2026-11-01 ~ 2026-11-30）

先做一次 90+ 天全量同步（`2026-08-31 ~ 2026-12-10`）：

```
同步  63 s：新增 515 单（已有 1500 单被跳过）
缓存  2015 单 / 8911 条评论 / 5063 条状态变更 / 15.8 MB
```

| 口径 | 数量 | 耗时 |
|:--|--:|--:|
| 直连现算「已完成」 | **598** | 93.8 s |
| 缓存「已完成」 | **598** | 258 ms |
| 缓存「首次关闭」（含拒绝） | **603** | 258 ms |

差值：已完成口径 **0**，首次关闭比它多 5 个（就是被拒绝的 5 单，正是口径差异要体现的部分）。
项目维度同样对齐（示例平台A 316 / 示例平台B 167 / 示例平台C 65 / 示例平台D 53 / 主项目 2）。

人员归属在**未配置 `reports.members`** 时自动退化为「按动作归属」：
研发 = 把状态改成待测试的人，测试 = 关单的人；配置了成员表才启用角色过滤与「关单人兜底研发」。

### 16.2c 人员归属接「岗位类别」（用户自定义字段）

- 字段确认：`customized_type=user` 的自定义字段 id=67「岗位类别」，`GET /users/:id.json` 直接可读；
  可选值管理员可从 `/custom_fields.json` 拿到，非管理员只能观测（实测值：研发/测试/产品/销售/服务/其他）
- 缓存：复用 `meta_entities(kind='users')`，TTL 24h，按需拉取
- 归属优先级：`reports.members` > 用户字段映射 > 按动作推断；报告返回 `role_source` 与 `unattributed`
- 效果（11 月）：测试维度 603 → 256（只算测试岗关单），未归属 20（产品 11 + 空岗 9）

### 16.3 实现中的取舍

- 缓存不可用（Node 22 未加 `--experimental-sqlite`、库损坏、锁超时）→ 一律降级直连并 warning，不阻断服务；
- 本地写操作只标脏（`stale=1`），不猜测 Redmine 的结果；下一次读取自动刷新；
- 别名指纹（`derived_alias_hash`）变化时批量标脏，报告会按需重算；
- `storeJournals=false` 时只保留状态跳变，不写评论正文（省约 28 MB/90 天）。
