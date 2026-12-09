# Redmine 技能脚本 → REST API 操作清单（逆向规格）

> 逆向对象：`/home/node/workspace/vibe-coding/plugins/redmine/skills/redmine/`
> 已逐行读完：`SKILL.md`、`scripts/{project,issue,attachment,wiki}-operations.js`、`scripts/issues-completion.js`、`scripts/redmine-client.js`、`scripts/cache-manager.cjs`、`scripts/utils.js`、`examples/usage-examples.md`（忽略 `scripts/node_modules`）。
> 端点一律以**源码实际拼出的 URL** 为准，不引用 Redmine 官方文档臆测；与官方文档不符或需实测的地方单独标注 ⚠️。

## 0. 总览

| 项 | 结论 |
|:---|:---|
| 认证 | Header `X-Redmine-API-Key: $REDMINE_API_SK`（兼容旧名 `KB_FZYUN_API_KEY`） |
| Base URL | 环境变量 `REDMINE_API_URL`（旧名 `KB_FZYUN_API_URL`）；`issues-completion.js` 例外，用 `--api-host`，拼 `https://{host}` |
| 请求体格式 | 全部 JSON，`Content-Type: application/json`；写操作统一包裹在 `{ "issue": { ... } }` |
| 实际使用的端点总数 | **11 个**（详见 §2–§8） |
| 未实现 | 附件上传、Wiki 增删改、用户/角色/自定义字段端点、搜索、工时、`DELETE` 类操作 |

**实际用到的端点全集**

| # | 方法与路径 | 用途 | 代码位置 |
|:--|:---|:---|:---|
| 1 | `GET /projects.json` | 项目列表 | `project-operations.js:54` |
| 2 | `GET /projects/{id}.json` | 项目详情 | `project-operations.js:65` |
| 3 | `GET /projects/{projectId}/versions.json` | 版本列表 | `project-operations.js:77` |
| 4 | `GET /trackers.json` | 工单类型 | `project-operations.js:102` |
| 5 | `GET /issue_statuses.json` | 状态列表 / 状态配置 | `project-operations.js:112`、`issue-operations.js:71` |
| 6 | `GET /enumerations/issue_priorities.json` | 优先级 | `project-operations.js:122` |
| 7 | `GET /issue_categories.json`（无项目时）/ `GET /projects/{project}/issue_categories.json` | 类别 | `project-operations.js:133–139` |
| 8 | `GET /issues.json` | 工单列表 / 缓存更新探测 | `issue-operations.js:245`、`:382` |
| 9 | `GET /issues/{id}.json` | 工单详情（含 include） | `issue-operations.js:182`、`:212` |
| 10 | `POST /issues.json` | 创建工单 | `issue-operations.js:559` |
| 11 | `PUT /issues/{id}.json` | 更新工单 / 设置状态 | `issue-operations.js:576`、`:598` |
| 12 | `GET /attachments/{id}.json` | 附件元数据 | `attachment-operations.js:46` |
| 13 | `GET /attachments/download/{id}/{filename}` | 附件下载（非 `.json` API 路由） | `attachment-operations.js:68` |
| 14 | `GET /projects/{projectId}/wiki/{title}.json` | Wiki 页面 | `wiki-operations.js:45` |

> 说明：第 7 项的两条路径算 1 个命令分支；合计 13 个不同路径模式。

## 1. 客户端层（`redmine-client.js`）

| 项 | 值 | 出处 |
|:---|:---|:---|
| 实例 | `axios.create({ baseURL, timeout, headers })` | `:67–74` |
| 超时 | `30000` ms（`loadConfig` 硬编码 30s） | `:62`、`utils.js:44` |
| 最大重试 | `maxRetries = 3` | `:63` |
| 重试基数 | `retryDelay = 1000` ms | `:64` |
| 响应拦截 | 直接返回 `response.data`（业务代码拿到的已是解析后 JSON） | `:95–102` |
| 方法 | `get(path, params)` / `post(path, data)` / `put(path, data)` / `delete(path)` / `download(path)` | `:211–259` |
| `download` | 裸 `axios({method:'GET', url: apiUrl+path, headers:{X-Redmine-API-Key}, responseType:'arraybuffer'})`，**不走拦截器** | `:249–259` |
| 错误类 | `RedmineError(message, code, details)`；`ErrorCodes` 7 类：`AUTH_FAILED / PERMISSION_DENIED / RESOURCE_NOT_FOUND / VALIDATION_ERROR / NETWORK_ERROR / RATE_LIMIT / SERVER_ERROR` | `:11–31` |

## 2. 项目域命令（`project-operations.js`）

| 命令 | 方法 | 路径 | Query 参数 | 请求体 | 脚本层后处理 |
|:---|:---|:---|:---|:---|:---|
| `projects` | GET | `/projects.json` | **无**（不传 limit/offset）⚠️ 服务端默认只回第一页 | — | 取 `data.projects`；输出走 `formatOutput` |
| `project <id>` | GET | `/projects/{id}.json` | 无 | — | 取 `data.project`；table 模式自渲染 ID/名称/标识/状态(`status===1`→活跃)/创建/更新/描述 |
| `versions <projectId>` | GET | `/projects/{projectId}/versions.json` | **无**（`--status`/`--keyword` 都不下传） | — | **本地过滤**：`status !== 'all'` 时 `v.status === status` 精确比对（`open`/`locked`/`closed`）；`--keyword` 按 **`,`** 切分后 `v.name.includes(kw)` 任一命中 |
| `trackers` | GET | `/trackers.json` | 无 | — | 取 `data.trackers` |
| `statuses` | GET | `/issue_statuses.json` | 无 | — | 取 `data.issue_statuses` |
| `priorities` | GET | `/enumerations/issue_priorities.json` | 无 | — | 取 `data.issue_priorities` |
| `categories [--project]` | GET | 有 `--project`：`/projects/{project}/issue_categories.json`<br>无 `--project`：`/issue_categories.json` ⚠️ | 无 | — | 取 `data.issue_categories`；⚠️ 无项目版本疑为非标准路由，需实测 |

**入参**：`--output <table|json>`（默认 `table`）、`--project <id>`（仅 `categories` 用）、`--status <all|open|closed>`（默认 `all`）、`--keyword <逗号分隔>`。

## 3. 工单查询（`issue-operations.js` + `utils.js`）

### 3.1 列表 `list`

**入口分流（`getIssues`，`:361–392`）**

| 条件 | 行为 |
|:---|:---|
| 传了 `--id` | 不调 `/issues.json`；把 ID 按 **`,`** 切分 → `getIssuesWithCache()` → 逐个 `GET /issues/{id}.json`；返回 `{issues, page:1, pageSize:issues.length, total:issues.length, pageCount:1}` |
| 未传 `--id` | `GET /issues.json?<params>`；返回 `{issues, page, pageSize, total:data.total_count, pageCount:ceil(total/pageSize)}` |

**`/issues.json` 的 query 参数构造（`buildIssueQueryParams`，`utils.js:378–438`）**

| CLI flag | query 参数名 | 取值/转换 | 默认 |
|:---|:---|:---|:---|
| `--project <ids>` | `project_id` | 原样透传（文档写「单个」，示例却用 `834\|835\|836`） | 不传 |
| `--subproject <ids>` | `subproject_id` | 原样透传，多值 `\|` | 不传 |
| `--status <ids>` | `status_id` | 原样透传，多值 `\|`（如 `1\|2\|3`） | 不传 |
| `--assigned-to <ids>` | `assigned_to_id` | 原样透传，多值 `\|` | 不传 |
| `--tracker <ids>` | `tracker_id` | 原样透传，多值 `\|` | 不传 |
| `--category <ids>` | `category_id` | 原样透传 | 不传 |
| `--priority <ids>` | `priority_id` | 原样透传 | 不传 |
| `--fixed-version <ids>` | `fixed_version_id` | 原样透传 | 不传 |
| `--keyword <text>` | `subject` | **加 `~` 前缀**：`subject=~紧急`（Redmine 的 contains 操作符） | 不传 |
| `--created-on <range>` | `created_on` | 见 §3.3 时间操作符 | 不传 |
| `--updated-on <range>` | `updated_on` | 见 §3.3 | 不传 |
| `--sort <field>` | `sort` | 原样透传 | `updated_on:desc,id` |
| `--limit <num>` | `limit` | 原样透传 | commander 默认 **`200`**（`utils.js` 里 fallback 是 `100`）⚠️ 与 SKILL.md 写的 100 不一致 |
| `--page <num>` | `offset` | `offset = (page-1) * limit`（**不是 `page` 参数**） | `page=1` → `offset=0` |

> 注意：传了 `--id` 时 `buildIssueQueryParams` **直接返回 `{issue_id}`**，`sort/limit/offset` 全部不下发（`:382–384`）。

**其他参数**：`--include-journals|--include-children|--include-relations|--include-attachments` 只在 ID 模式生效（拼到 `/issues/{id}.json?include=`，`,` 连接）；`--no-cache` 关闭缓存（默认开）；`--output table|json`（默认 table）。

**输出后处理**：`printIssues` 只打印 `result.issues`（`formatOutput`）→ **JSON 输出是裸数组，丢失 `total_count`/`pageCount`**，分页信息仅内部使用。

### 3.2 详情 `detail <id>`

| 项 | 内容 |
|:---|:---|
| 方法/路径 | `GET /issues/{id}.json` |
| Query | `include=journals,children,relations,attachments`（按 flag 顺序拼接，`,` 分隔；全不传则无 query） |
| include 值集合 | `journals`、`children`、`relations`、`attachments` |
| 请求体 | — |
| 后处理 | 走缓存路径（`getIssuesWithCache([id])`），命中则不打网络；`--no-cache` 时直连 API |

### 3.3 时间范围操作符（`parseTimeRange`，`utils.js:160–202`）

| 输入形态 | `op` | 下发给 Redmine 的值 | 示例 |
|:---|:---|:---|:---|
| `>=YYYY-MM-DD` | `>=` | `created_on=>=2026-05-01` | 起始（含） |
| `>YYYY-MM-DD` | `>=`（**`>` 被降级成 `>=`**） | `created_on=>=2026-05-01` | — |
| `<=YYYY-MM-DD` | `<=` | `created_on=<=2026-06-01` | 截止（含） |
| `<YYYY-MM-DD` | `<` | `created_on=<2026-06-01` | 截止（不含） |
| `><YYYY-MM-DD` | `><` | `created_on=><2026-06-01` | `after` 语义 |
| `A\|B` | `range` | `created_on=><2026-05-01\|2026-06-01` | 区间 |
| 裸日期 | `><` | `created_on=><2026-05-01` | 默认按 after 处理 |

- 全部经 `formatDate(d,'yyyy-MM-dd')` → **只到日粒度，时间部分丢弃**。
- `parseDate` 额外支持中文相对时间：`今天/昨天/前天/本周/上周/本月/上月/今年/去年`，以及 `最近N天/最近N周/最近N个月`（正则 `最近(\d+)天` 等）。这些解析纯本地，不下发给 Redmine。

### 3.4 创建 `create`

| 项 | 内容 |
|:---|:---|
| 方法/路径 | `POST /issues.json` |
| 请求体 | `{ "issue": { "subject", "project_id", "description"?, "tracker_id"?, "assigned_to_id"?, "category_id"?, "priority_id"?, "fixed_version_id"?, "parent_issue_id"? } }` |
| CLI → 字段 | `--title`→`subject`；`--project`→`project_id`；`--description`→`description`；`--tracker`→`tracker_id`；`--assigned-to`→`assigned_to_id`；`--category`→`category_id`；`--priority`→`priority_id`；`--fixed-version`→`fixed_version_id`；`--parent`→`parent_issue_id` |
| 必填 | CLI 层 `--title`、`--project` 为 `requiredOption`；`validateIssueData` 仅校验 `subject` 非空 |
| 类型 | 所有 ID 以**字符串**原样提交（无 `parseInt`） |
| 后处理 | 取 `result.issue`；`--output json` 打印整个 issue 对象 |

### 3.5 更新 `update <id>` / 设置状态 `status <id> <statusId>`

| 命令 | 方法/路径 | 请求体字段 |
|:---|:---|:---|
| `update <id>` | `PUT /issues/{id}.json` | `{issue:{ subject?, description?, status_id?, assigned_to_id?, priority_id?, category_id?, fixed_version_id?, parent_issue_id?, notes? }}` |
| `status <id> <statusId>` | `PUT /issues/{id}.json` | `{issue:{ status_id, notes? }}` |

- 字段仅在提供时写入（`if (options.x)`），空串会被跳过。
- `updateIssue` 空对象直接抛错「没有指定要更新的字段」。
- **不做 GET 回读**，返回 `{id, ...data}` 本地拼装。

## 4. 缓存更新探测请求（隐藏的第 3 类 `/issues.json` 调用）

`getIssuesWithCache` 在缓存模式下会发一次**批量探活**请求（`issue-operations.js:245–249`）：

```js
GET /issues.json
  issue_id = <未关闭工单ID，逗号分隔>
  status_id = "*"
  limit     = Math.max(needCheckUpdate.length, 100)
```

- 目的：只取 `id + updated_on`，与 SQLite 缓存逐条比对时间戳（毫秒级 `getTime()` 相等才算最新）。
- 列表未返回的 ID（被删/无权限）→ 直接进入「重取详情」队列。
- ⚠️ 分隔符与前文不一致：这里用 **`,`**，其他多值过滤用 `|`。

## 5. 附件域（`attachment-operations.js`）

| 命令 | 方法 | 路径 | 说明 |
|:---|:---|:---|:---|
| `download <attachmentId> --output-path <path>` | GET | `/attachments/{attachmentId}.json` | 先取元数据：`filename / filesize / content_type / description` |
| 同上（第二步） | GET | `/attachments/download/{attachmentId}/{attachment.filename}` | 二进制（`responseType: 'arraybuffer'`），由 `client.download()` 直连 |
| — | — | — | 落盘：`fs.ensureDir(path.dirname)` → `fs.writeFile`；已存在则**静默覆盖**（仅 console 告警） |

- `--output-path` 为 `requiredOption`。
- 导出函数：`getAttachment(id)`、`downloadAttachment(id, outPath)`。
- ⚠️ `attachment.filename` **未做 `encodeURIComponent`**，中文/特殊字符文件名有风险。
- ⚠️ 下载走裸 axios：无 timeout、无重试、错误不归一为 `RedmineError`。
- **上传：未实现**。源码无 `/uploads.json`、无 `upload token`、无 `POST` 附件相关调用；`POST /issues.json` 的请求体也不构造 `uploads` 字段。

## 6. Wiki 域（`wiki-operations.js`）

| 命令 | 方法 | 路径 | Query | 返回字段 |
|:---|:---|:---|:---|:---|
| `get <projectId> <pageTitle>` | GET | `/projects/{projectId}/wiki/{pageTitle}.json` | 无 | `data.wiki_page` → `title / author.name / created_on / updated_on / version / text` |

- `projectId` 支持数字 ID 或项目 identifier（源码注释明示，路径直接拼接）。
- ⚠️ `pageTitle` **未 URL 编码**（示例里就是中文标题「项目介绍」）。
- **未实现**：Wiki 列表（`/projects/{id}/wiki/index.json`）、创建/更新（`PUT .../{title}.json`）、删除、附件、历史版本对比。

## 7. 分析报告（`issues-completion.js`）

### 7.1 数据采集链路（真实请求顺序）

| 步骤 | 请求 | 说明 |
|:---|:---|:---|
| ① 状态配置 | `GET /issue_statuses.json` | 取 `已完成`/`待测试` 的 ID 与 `is_closed` 列表（带进程内缓存） |
| ② 完成工单列表 | `GET /issues.json?project_id={pid}&status_id={completedId}&updated_on=>={lastPeriodStart}&sort=updated_on:desc,id&limit=100&offset={n}` | **每个项目各跑一遍**（`Promise.all` 并发），`getAllIssues` 内部按 `limit=100` 翻页直到 `page >= pageCount` |
| ③ 去重 | 无请求 | 按 `issue.id` 去重（父项目查询会带出子项目工单） |
| ④ 详情补全 | `GET /issues/{id}.json?include=journals` | `getIssuesWithCache(ids, {includeJournals:true}, true)`，**并发 20**，走 SQLite 缓存 |
| ⑤ 上期数据 | 无额外请求 | 复用同一批详情，用上期时间窗再跑一次 `analyzeIssue` |

关键点：查询起点是**上期开始日**（`searchFrom = lastPeriodStart`），一次拉取覆盖两期；状态过滤用 `status_id={completedId}`（单个已完成状态）。

### 7.2 聚合逻辑（纯内存 JS，无 SQL）

`analyzeIssue(issue, startDT, endDT, completedId, pendingTestId, memberConfig)`：

1. 扫 `journals[].details[]`，取 `property==='attr' && name==='status_id'`，得到状态流转序列（`userId/userName/createdOn/oldStatusId/newStatusId`），按 `created_on` 升序。
2. `firstCompleted` = 第一条 `newStatusId === completedId`；无 → 丢弃。
3. 时间窗过滤：`firstCompleted.createdOn ∈ [期初 00:00:00, 期末 23:59:59]`（北京时间边界，`parseDateToBJ`）。不在窗内 → 丢弃。
4. **归属过滤**：`firstPendingTest` 或 `firstCompleted` 的操作人须在 `--members` 配置中且 `role ∈ {研发, 测试}`，否则丢弃该工单。
5. `developer` = 第一个把状态置为 `待测试` 的「研发」；若没有，则第一个把状态置为 `已完成` 的「研发」。
6. `tester` = 把状态置为 `已完成` 的人，且其 `role === '测试'`。

`calculateMetrics`：产出 `total`、`byProject`、`byProduct`（**与 `byProject` 同键，重复计算**）、`byDeveloper`、`byTester`、`byTracker`、`byPriority`，各 `*Array` 按 count 降序。

`calculateChange(current, previous)`：`previous===0` → `{value: Infinity, percent: null, direction:'up'}`（UI 显示「新增」）；否则 `percent = (Δ/prev*100).toFixed(1)`、`direction ∈ up|down|neutral`。

**环比基期**（`calculateLastPeriod`）：本周→上周（周一~周日）；上周→上上周；本月1日~今天→上月整月；上月→上上月；其他情况按天数平移（上期结束 = 期初-1 天，长度相同）。

**人均指标**：开发/测试各自的 `本期总数/人数`、总计环比、人均环比（在 `generateHTMLReport` 内计算，不落到 metrics）。

### 7.3 HTML 报告形态

- **纯模板字符串**：单个 `return \`<!DOCTYPE html>...\``，内联 `<style>`（`:455–803`）+ 内联原生 `<script>`（`:1100–1282`）。
- **零外部依赖**：无 CDN、无图表库、无 fetch；唯一外链是硬编码的 `https://redmine.example.com/issues/{id}`（`:1078`）。
- 4 页幻灯片（`data-slide=0..3`）：① 整体概览（本期数 / 上期 / 环比）② 产品分布排行 ③ 团队成员（开发 / 测试双栏，工单数 + 环比 + 人均对比，含 ±30% 预警着色）④ 工单明细表（产品/开发/测试下拉筛选 + 前端分页 200 条/页）。
- 结论：**报告 = 纯数据聚合 + 自包含模板渲染**，不依赖任何外部服务，可拆成「聚合 tool 返回 JSON」+「可选 HTML 渲染 tool」。

## 8. 缓存机制（`cache-manager.cjs`）

| 项 | 内容 |
|:---|:---|
| 存储 | SQLite（`better-sqlite3`），单文件 `~/.cache/redmine-cache/{hostname}.db`（`hostname` 取自 `new URL(apiUrl).hostname`） |
| 初始化 | `journal_mode=WAL`、`foreign_keys=ON`；启动时执行 `SCHEMA_SQL` + 6 条容错 `ALTER TABLE` 迁移 |
| 表 | `issues`（主表）、`issue_journals`、`journal_details`、`issue_children`、`issue_relations`、`issue_attachments`、`cache_metadata` |
| 缓存键 | `issues.id` = Redmine 工单 ID（PK）；`issue_journals.journal_id` UNIQUE；`issue_children(parent_issue_id, child_issue_id)` UNIQUE；`issue_relations(issue_id, related_issue_id)` UNIQUE |
| 存什么 | 工单扁平化字段（`project_name/status_name/assigned_to_name...` 全部冗余成列）+ journals/details + children + relations + attachments 元数据 + **预计算的状态摘要列** `first_pending_test_*`、`first_completed_*`、`last_status_change_*` + 4 个 `has_*` 完整性标记 |
| TTL | **无自动过期**（源码注释：「缓存数据永不过期，仅在 updated_on 不一致时刷新」） |
| 失效 | ① 未关闭工单每轮用 `GET /issues.json?issue_id=...` 比对 `updated_on`；② 已关闭工单**永不复查**；③ `cache-cleanup --days 90`（默认 90）删除 `created_on` 早于截止日的工单，级联清子表；④ `cache clear --force` 全清 |
| 元数据 | `cache_metadata`：`db_version=1.0.0`、`last_cleanup`、`total_issues` |
| 事务 | 单条与批量写入均包 `db.transaction()`；批量保存一次事务内 upsert + 更新 `total_issues` |

**走缓存的命令**：`issue-operations.js list --id`、`detail`（默认开，`--no-cache` 关）、`issues-completion.js` 第④步。
**不走缓存**：`projects / project / versions / trackers / statuses / priorities / categories / wiki get / attachment download`（这些脚本根本不 `new CacheManager`）。

**缓存一致性流程**（`getIssuesWithCache`，`:171–327`）：批量查缓存 → 分三堆（无缓存 / 未关闭需查 / 已关闭直接可用）→ 一次 `issue_id` 批量探活比对 `updated_on` → 变化的走详情重取（并发 20）→ `batchSaveIssuesToCache` → 用 `checkMissingIncludes` 检查 `has_*`，缺失则再取一次带 `include` 的详情 → `updateIssueIncludes` 补子表 → 从缓存按入参顺序组装 + `buildIssueFromCache` 还原嵌套结构（`project/status/assigned_to/...` 由扁平列重建）。

**状态配置缓存**（`getStatusConfig`）：进程内变量，不落库；`待测试`→ fallback `12`，`已完成`→ fallback `5`，`closedStatusIds` 取 `is_closed===true` 的 ID，空则 fallback `[5]`；接口异常时整体回退默认值。

## 9. 错误处理 / 重试 / 超时 / 并发

| 维度 | 实现 | 评价 |
|:---|:---|:---|
| 错误分类 | `handleError` 按 HTTP status 映射：`401→AUTH_FAILED`、`403→PERMISSION_DENIED`、`404→RESOURCE_NOT_FOUND`（消息拼成「资源 不存在」，id 传空）、`422→VALIDATION_ERROR`（`details = data.errors`）、`500→SERVER_ERROR`、其他→`REQUEST_FAILED` | 结构清晰，可映射为 MCP error code |
| 网络重试 | 意图：`retryDelay * 2^(n-1)` 指数退避，最多 3 次 | ⚠️ **实际永不触发**：`if (error.config.__retryCount < this.maxRetries)` 在 `__retryCount` 为 `undefined` 时比较结果为 `false`，首次即抛 `NETWORK_ERROR` |
| 429 | 有 `Retry-After` → `sleep(秒)` 后重发；无则抛 `RATE_LIMIT` | ⚠️ 重发不计数、无上限 → 服务端持续 429 时可能长循环 |
| 500 | 重试 **1 次**（`__serverErrorRetry` 标记） | — |
| 超时 | 统一 30s（`loadConfig`），`download()` **无 timeout** | 下载大附件有挂死风险 |
| 并发 | `utils.batchAsync(items, fn, 20)`：滑窗 + `Promise.race` | ⚠️ `executing.splice(indexOf(promise),1)` 在 miss 时 `splice(-1,1)` 会误删；任一请求失败 `Promise.all` 整体 reject |
| 批量分页 | `getAllIssues`：`limit=100` 循环翻页直至 `page >= pageCount` | — |
| CLI 失败 | 统一 `console.error` + `process.exit(1)`，无退出码区分 | MCP 侧应改为抛结构化错误 |

## 10. Redmine 侧「基础数据」获取方式

| 基础数据 | 获取方式 | 端点 | 解析字段 | 备注 |
|:---|:---|:---|:---|:---|
| 工单类型 tracker | API | `GET /trackers.json` | `data.trackers[]` → `{id, name}` | — |
| 状态 status | API | `GET /issue_statuses.json` | `data.issue_statuses[]` → `{id, name, is_closed}` | 被 2 个模块各拉一次（项目域 + 工单域配置） |
| 优先级 priority | API | `GET /enumerations/issue_priorities.json` | `data.issue_priorities[]` → `{id, name}` | 注意不是 `/issue_priorities.json` |
| 类别 category | API | `GET /projects/{id}/issue_categories.json` | `data.issue_categories[]` | 无项目时走 `/issue_categories.json` ⚠️ |
| 版本 version | API | `GET /projects/{id}/versions.json` | `data.versions[]` → `{id, name, status, created_on}` | `status` 是响应字段，不是请求参数 |
| 用户 user | **无 API 调用** | — | 由 `--members` JSON 配置注入：`{"7":{"name":"张三","role":"研发"}}` | 无 `/users.json`、无 `/memberships.json`；指派人 ID 需调用方自行提供 |
| 自定义字段 custom field | **未实现** | — | — | 无 `custom_fields` 端点、无 `cf_*` 参数 |
| 角色 role | **未实现**（本地字符串） | — | `--members` 里的 `role ∈ {研发, 测试}` 仅用于分组/过滤 | 与 Redmine Role 模型无关 |

## 11. ⚠️ 新版本特性 / 兼容性风险标注

| 特性 | 源码用法 | 风险与说明 |
|:---|:---|:---|
| `include=journals,children,relations,attachments` | `/issues/{id}.json?include=...` | Redmine ≥2.x 均支持；`children` 依赖子任务关系表。相对安全 |
| `status_id=*` | 缓存探活：`status_id="*"` 表示「全部状态」 | 通配 `*` 是 Redmine 2.x+ 的 Query 语义；若目标实例不支持，会被当成非法值 → 探活返回空 → 全部工单退化为逐条重取（功能仍正确、缓存失效） |
| `issue_id` 过滤器 | `/issues.json?issue_id=1,2,3` | `issue_id` 属 IssueQuery 内置过滤器，**较新版本（4.x）才稳定存在**；缺失时同上，退化为全量重取。⚠️ 且此处用 `,` 而非 `|`，多值解析方式需实测 |
| 多值过滤器 `\|` 分隔 | `status_id=1\|2\|3`、`assigned_to_id=7\|56` | 依赖服务端对单个 filter 值做 `\|` 拆分。源码**不做任何转换/校验**，直接交给 axios（会被 encode 成 `%7C`）。需实测确认 |
| `offset` / `limit` | `offset=(page-1)*limit`，默认 `limit=200` | Redmine 的 `api_offset_and_limit` 会把 `limit>100` 钳到 100、缺省 25；因此 `limit=200` 实际只返回 100 条，而 `pageCount = ceil(total/200)` 会**低估页数** → 分页/批量循环可能提前结束。`getAllIssues` 显式用 100 规避了该问题 |
| `><date1\|date2` 区间语法 | `created_on=><2026-05-01\|2026-06-01` | Redmine 标准 date filter 语法；`><` 单值等同 `after`。注意源码丢失时间部分，只有日粒度 |
| `subject=~keyword` | `subject=~紧急` | `~` = contains，标准。但 `--keyword "a,b"` 会变成 `subject=~a,b`（整串匹配），**文档声称的「或关系」不成立** |
| `parent_issue_id` | 创建/更新时设置父工单 | Redmine ≥2.x 支持；写父工单需对父项目有权限 |
| `/attachments/download/{id}/{filename}` | 附件下载 | 属 Web 路由而非 JSON API；靠 `X-Redmine-API-Key` header 认证。文件名未编码 |
| `/projects.json` 无分页参数 | 项目列表 | 服务端默认 `limit=25` → **只返回前 25 个项目**，源码不翻页 ⚠️ |
| `/issue_categories.json` 顶级索引 | 无 `--project` 时 | 官方 REST 文档只列项目维度端点，此路径疑为非标准/自定义路由，需实测 ⚠️ |
| `X-Redmine-Switch-User` | **未使用** | 全仓库无该 header；也无 `impersonate`/`login` 相关逻辑 |
| journals 过滤参数 | **未使用** | 无 `journals_filter`、无 `include=journals&journals=notes` 等；拿全量 journals 后本地筛 `status_id` |
| `include=watchers` / `allowed_statuses` | **未使用** | 因此 `status` 命令不做状态流转合法性校验，合法性完全交给服务端 422 |
| `/search.json`、`/users.json`、`/roles.json`、`/queries.json`、`/time_entries.json`、`DELETE` | **未使用** | 客户端有 `delete()` 方法但无任何命令调用 |

## 12. 源码缺陷与设计坑（MCP 实现时的避雷清单）

1. **网络重试形同虚设**：`__retryCount` 未初始化导致条件恒假（`redmine-client.js:114`）。
2. **429 重试无上限**，`Retry-After` 存在时可能持续循环（`:135–140`）。
3. **`--limit` 默认 200 与 SKILL.md 的 100 矛盾**；且 200 会被服务端钳到 100，导致 `pageCount` 低估。
4. **CLI JSON 输出丢分页信息**：`list` 的 JSON 只是 `issues` 数组，`total_count/pageCount` 不外泄。
5. **table 输出复用「工单表格」**：`formatOutput` 对所有数组都调 `formatIssuesTable` → `projects/versions/statuses/priorities/categories` 的表头是 `ID/标题/状态/指派人/...`，字段全空。**MCP 不应复刻 table 渲染**。
6. **`updateIssueIncludes` 不重算状态摘要列**：首次入库未带 journals 时 `first_completed_time` 等列永久为 NULL，之后补 journals 也不会回填（需整单重存）。当前报告不用这些列，但 `getCompletedIssuesInPeriod()` 依赖它们。
7. **死代码**：`getIssueStatusChanges`、`getCompletedIssuesInPeriod`、`getIssueDetail`、`batchGetIssueDetails` 均无调用方。
8. **`batchAsync` 滑窗 splice 隐患** + 单点失败拖垮整批（无 per-item catch）。
9. **路径参数未 URL 编码**：wiki 标题、附件文件名（中文场景高频）。
10. **`--id` 用 `,`，其他多值用 `|`**，分隔符不统一（Redmine 探活还额外用 `,`）。
11. **`create`/`update` 的 ID 全以字符串提交**，无类型校验、无 `custom_fields`、无 `uploads`。
12. **无写后回读**：`update`/`status` 成功即返回本地拼装对象，不返回服务端真实状态。
13. **无删除能力**：不支持删除工单/关系/附件/wiki 页。
14. **优先级端点易错**：`/enumerations/issue_priorities.json`（不是 `/issue_priorities.json`）。

## 13. MCP 工具切分建议（30 个候选）

> 原则：按资源域聚合；查询类保留分页与 include 语义；写类拆到「字段级动作」以便审计；报告类拆「数据聚合」与「渲染」两层。

### 系统与元数据（6）
| # | Tool | 一句话 |
|:--|:---|:---|
| 1 | `redmine_health` | 探活 + 校验 API Key/版本/权限（替代散落的隐式首次调用失败）。 |
| 2 | `redmine_list_trackers` | 列出工单类型（`/trackers.json`）。 |
| 3 | `redmine_list_statuses` | 列出状态及 `is_closed`（`/issue_statuses.json`），供状态流转校验。 |
| 4 | `redmine_list_priorities` | 列出优先级（`/enumerations/issue_priorities.json`）。 |
| 5 | `redmine_list_users` | 列出可指派人（源码未实现，建议补 `/users.json?status=` 或 `/memberships.json`）。 |
| 6 | `redmine_list_custom_fields` | 列出自定义字段定义（源码未实现，缺它则无法安全写 `cf_*`）。 |

### 项目域（5）
| # | Tool | 一句话 |
|:--|:---|:---|
| 7 | `redmine_list_projects` | 项目列表，支持分页/状态/名称过滤（修正源码只取前 25 条的问题）。 |
| 8 | `redmine_get_project` | 项目详情（`/projects/{id}.json`）。 |
| 9 | `redmine_list_project_versions` | 项目版本列表，`status/keyword` 建议下推为服务端过滤。 |
| 10 | `redmine_list_issue_categories` | 项目类别列表（强制要求 project，规避非标准全局路由）。 |
| 11 | `redmine_get_project_metadata` | 一次性聚合某项目的 tracker/status/category/version/member 可选项，专供「创建工单」表单。 |

### 工单域（10）
| # | Tool | 一句话 |
|:--|:---|:---|
| 12 | `redmine_search_issues` | 多条件查询（project/status/assigned/tracker/category/priority/version/时间/关键词/排序/分页），返回含 `total_count` 的完整信封。 |
| 13 | `redmine_get_issue` | 单工单详情，`include` 可选 journals/children/relations/attachments（默认走缓存）。 |
| 14 | `redmine_get_issues_batch` | 按 ID 批量取详情（并发 + 缓存），限制批大小。 |
| 15 | `redmine_create_issue` | 创建工单（`POST /issues.json`），支持父工单。 |
| 16 | `redmine_update_issue` | 字段级更新（标题/描述/父单/类型/类别/版本/优先级/指派人）。 |
| 17 | `redmine_set_issue_status` | 专用状态变更（可先用 `allowed_statuses` 校验再 PUT）。 |
| 18 | `redmine_add_issue_note` | 只写 `notes` 的轻量动作，避免误改字段。 |
| 19 | `redmine_get_issue_journals` | 变更历史专用（服务端可取全量后按时间/用户过滤）。 |
| 20 | `redmine_get_issue_relations` | 关联工单 + 子任务结构（relations/children）。 |
| 21 | `redmine_bulk_update_issues` | 批量改字段（源码无，建议按 `issues[]` 逐条 PUT 并在 MCP 层做并发与部分失败汇总）。 |

### 附件域（4）
| # | Tool | 一句话 |
|:--|:---|:---|
| 22 | `redmine_get_attachment` | 附件元数据（`/attachments/{id}.json`）。 |
| 23 | `redmine_download_attachment` | 下载并返回内容/落盘路径（需补 timeout 与文件名编码）。 |
| 24 | `redmine_upload_attachment` | 两步上传（`POST /uploads.json` 取 token → 挂到创建/更新请求），**源码未实现**。 |
| 25 | `redmine_list_issue_attachments` | 工单附件清单（来自 `include=attachments`）。 |

### Wiki 域（4）
| # | Tool | 一句话 |
|:--|:---|:---|
| 26 | `redmine_get_wiki_page` | 读取页面（`/projects/{id}/wiki/{title}.json`，标题需编码）。 |
| 27 | `redmine_list_wiki_pages` | Wiki 索引（`/projects/{id}/wiki/index.json`），**源码未实现**。 |
| 28 | `redmine_upsert_wiki_page` | 创建/更新页面（`PUT .../{title}.json`，带 `text`+`comments`），**源码未实现**。 |
| 29 | `redmine_search_wiki` | 跨页检索（可用 `/search.json?q=&scope=wiki`），**源码未实现**。 |

### 分析与报告（2）
| # | Tool | 一句话 |
|:--|:---|:---|
| 30 | `redmine_analyze_completion` | 纯数据聚合：返回本期/上期/环比的 JSON（产品分布、成员完成、人均、明细），复用 §7.2 逻辑但不产出 HTML。 |
| 31 | `redmine_render_completion_report` | 可选渲染层：把聚合结果套成自包含 HTML 资源（4 页幻灯片 + 明细筛选）。 |

### 运维（2）
| # | Tool | 一句话 |
|:--|:---|:---|
| 32 | `redmine_cache_status` | 缓存统计（工单数/变更数/DB 路径/元数据）。 |
| 33 | `redmine_cache_purge` | 按天数清理或全清（需显式确认）。 |

> 合计 33 个（含 4 个「源码未实现、建议补齐」：`list_users`、`list_custom_fields`、`upload_attachment`、wiki 写/列表、`bulk_update`）。若严格控制数量，可把 `#2/#3/#4` 合并为 `redmine_list_enumerations`、`#32/#33` 合并为 `redmine_cache`，得到约 28 个。

---

### 附：一句话结论

源码是**只读为主 + 轻写入**的最小实现：13 个端点覆盖项目/工单/附件/ Wiki/基础枚举，写操作只有「创建/更新工单」；缓存是**无 TTL 的 SQLite 本地镜像 + `updated_on` 比对失效**；分析报告是**纯内存聚合 + 零依赖内联 HTML 模板**。MCP 设计时需重点补齐的缺口是：附件上传、用户/成员/自定义字段、Wiki 写操作、分页信封外泄、以及 `limit>100` 被服务端钳制导致的翻页陷阱。
