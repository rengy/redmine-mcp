# Redmine MCP 工具规格清单

> 共 **46** 个工具，按 10 个 toolset 分组，按 3 个运行模式（`read-only` / `standard` / `full`）分层注册。
> 默认只启用 9 个 toolset（`admin` 关闭），因此默认注册 38 个。
> 所有工具名以 `redmine_` 为前缀（与 `jenkins-mcp` 命名风格一致），参数与返回字段统一 `snake_case`。
> 端点路径均已在 `redmine.example.com` 只读实测（见 `api-compatibility.md` §4）。
> **参数以 [`tool-spec-params.md`](tool-spec-params.md) 为准**（由代码生成、CI 校验），本文只讲语义与端点。

---

## 0. 分层与计数

| 模式 | 可用工具数 | 说明 |
|:--|--:|:--|
| `read-only` | 30 | 只注册 `readOnlyHint: true` 的工具 |
| `standard`（默认） | 40 | + 非破坏性写操作（建/改/传/记工时/报告/同步缓存） |
| `full` | 46 | + 破坏性操作（删除、批量改、清理缓存） |

| toolset | 工具数 | 默认启用 |
|:--|--:|:--|
| `discovery` | 3 | ✓ |
| `metadata` | 6 | ✓ |
| `projects` | 6 | ✓ |
| `issues` | 13 | ✓ |
| `attachments` | 4 | ✓ |
| `wiki` | 4 | ✓ |
| `search` | 3 | ✓ |
| `reports` | 2 | ✓ |
| `admin` | 2 | ✗（需显式开启） |
| `cache` | 3 | ✓ |

---

## 0.5 工具选择指引（易混对照）

同名/近义工具较多，按这张表选：

| 你的意图 | 用这个 | 不要用 |
|:--|:--|:--|
| 按条件找工单 | `redmine_list_issues` | `redmine_search`（中文分词弱，只适合全站模糊找） |
| 已知一批工单 id | `redmine_get_issues`（≤100/批） | `redmine_list_issues` |
| 看单个工单全貌 | `redmine_get_issue`（可 include 历史/子任务/关联/附件） | 连调多个 `list_*` |
| 只看最近几条变更 | `redmine_get_issue(include=["journals"])` | `redmine_get_issue_journals`（用于全量分页/过滤） |
| 谁可以被指派 | `redmine_list_project_members`（仅本项目） | `redmine_list_users`（全站搜索） |
| 把姓名换成 id | `redmine_list_users` | `redmine_list_project_members` |
| 查当前账号 | `redmine_get_current_user` | `redmine_get_user`（任意用户） |
| 建单前取齐各种 id | `redmine_get_project_context` | 逐个 `list_trackers` / `list_statuses` / … |
| 只改一个工单的字段 | `redmine_update_issue` | `redmine_bulk_update_issues`（多单同改，需确认） |
| 只加评论 | `redmine_add_issue_note` | `redmine_update_issue`（会一并改字段） |
| 上传文件 | `redmine_upload_file` → 拿到凭证再挂到工单/Wiki | 直接给工单传路径 |
| 看附件信息 | `redmine_get_attachment` | `redmine_download_attachment`（会落盘） |
| 统计关单情况 | `redmine_analyze_completion` | `redmine_search` / 手工列表 |
| 出 HTML 报告 | `redmine_render_completion_report`（可直接复用上面的返回） | 重新统计一遍 |
| 数据缺口较大 | `redmine_sync_cache` → 再统计 | 直接跑统计（会慢） |
| 看全局自定义字段 | `redmine_list_custom_fields`（需管理员） | `redmine_list_user_field_options`（单个用户字段的可选值） |
| 看某项目模块/类别 | `redmine_get_project` | `redmine_get_project_context`（建单场景更重） |

---

## 1. discovery（3）

### 1.1 `redmine_get_service_info`

| 项 | 值 |
|:--|:--|
| toolset / mode | `discovery` / `read-only` |
| 注解 | `{readOnly:true, destructive:false, idempotent:true, openWorld:false}` |
| 端点 | **无**（纯本地，不联网） |
| 入参 | 无 |

返回：`base_url`、`auth_type`（`api_key`/`oauth2`）、`api_key_masked`、`transport`、`mode`、`toolsets`、`registered_tools`、`timezone`、`version`、`cache`（元数据缓存条目/命中率）、`features`（写开关、确认策略、路径白名单）。

用途：解释"为什么某个工具不存在"（工具集或模式被裁剪）。

### 1.2 `redmine_probe_connection`

| 项 | 值 |
|:--|:--|
| toolset / mode | `discovery` / `read-only` |
| 注解 | `{readOnly:true, destructive:false, idempotent:true, openWorld:true}` |
| 端点 | `GET /users/current.json`、`GET /projects.json?limit=1`、`GET /trackers.json`、`GET /custom_fields.json`、`GET /projects/:id/wiki/index.json`（可选） |
| 入参 | `project_id_or_identifier`（可选，用于 wiki 版本指纹）、`deep`（bool，默认 false；true 时额外探测 wiki 与 custom_fields） |

返回：
```jsonc
{
  "ok": true,
  "user": {"id":7, "login":"demo-user", "name":"张三", "admin":false},
  "version_guess": ">=7.0.1",
  "version_evidence": ["wiki/index 含 project → ≥7.0.1", "trackers 含 default_status → ≥6.0.0"],
  "version_note": "7.0.2/7.0.3/7.0.4 无法从只读接口区分；7.0.4 可由写探测（null 是否生效）排除，该探测不属本工具的默认行为",
  "capabilities": {
    "clear_assignee_via_null": false,
    "wiki_page_project": true,
    "oauth2": false, "webhooks": true, "reactions": false,
    "custom_fields_readable": false,
    "max_limit": 100
  },
  "counts": {"projects": 178, "trackers": 23, "statuses": 13},
  "latency_ms": 412
}
```

用途：先探测再操作；`capabilities.clear_assignee_via_null=false` 时模型不必尝试 `null`。

### 1.3 `redmine_get_current_user`

| 项 | 值 |
|:--|:--|
| toolset / mode | `discovery` / `read-only` |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /users/current.json` |
| 入参 | `include_api_key`（bool，默认 false；true 时返回**已脱敏**的 key 前缀，仅用于排障） |

返回：`id`、`login`、`firstname`、`lastname`、`display_name`、`mail`、`admin`、`created_on`、`last_login_on`、`custom_fields[]`、`groups[]`（若有）。

---

## 2. metadata（6）

### 2.1 `redmine_list_trackers`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /trackers.json` |
| 入参 | `name_like`（可选，本地过滤） |

返回项：`id`、`name`、`description`、`default_status{id,name}`、`enabled_standard_fields[]`。

> 注意：`enabled_standard_fields` 决定该类型允许哪些标准字段（例如不给 `assigned_to_id` 就不能指派），创建工单前的校验依据。

### 2.2 `redmine_list_statuses`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issue_statuses.json` |
| 入参 | `include_closed`（bool，默认 true） |

返回项：`id`、`name`、`is_closed`、`description`。

### 2.3 `redmine_list_priorities`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /enumerations/issue_priorities.json` |
| 入参 | `active_only`（bool，默认 true） |

返回项：`id`、`name`、`is_default`、`active`。

### 2.4 `redmine_list_users`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /users.json`（`name` / `group_id` / `status` / `limit` / `offset`） |
| 入参 | `name`（模糊，服务端支持）、`group_id`、`status`（1=active,2=registered,3=locked）、`limit`（默认 25，≤100）、`offset`、`page` |

返回项：`id`、`login`、`firstname`、`lastname`、`display_name`、`mail`、`admin`、`status`、`custom_fields[]`。
分页信封：`{items, total_count, offset, limit, has_more, next_offset}`。

> 非 admin 时部分字段会被 Redmine 过滤（`admin` 恒为 false、`mail` 可能为空），DTO 全部 optional，不做"缺字段即错误"。

---

### 2.5 `redmine_get_user`

| 项 | 值 |
|:--|:--|
| toolset / mode | `metadata` / `read-only` |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /users.json?name=`（按登录名定位）、`GET /users/{id}.json`（结果写本地用户缓存，TTL 24h） |
| 入参 | `id` 或 `login`（二选一）；都没有则提示 |

返回：`id`、`login`、`name`、`custom_fields`（如「岗位类别」「部门」）。

### 2.6 `redmine_list_user_field_options`

| 项 | 值 |
|:--|:--|
| toolset / mode | `metadata` / `read-only` |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /custom_fields.json`（管理员）；403 时降级为已缓存用户的观测值 |
| 入参 | `field`（缺省取配置 `reports.roleFromUserField.field`） |

返回：`field`、`values[]`、`source`（`api` / `observed` / `unknown`）、`cached_at`、`note`。结果缓存 24h。

## 3. projects（6）

### 3.1 `redmine_list_projects`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects.json` |
| 入参 | `identifier`（精确）、`name_like`（**本地**过滤）、`status`（1=active,5=closed,9=archived）、`limit`（默认 100，≤100，>100 自动分片）、`offset`、`page`、`sort` |

返回项：`id`、`identifier`、`name`、`description`、`status`、`is_public`、`parent{id,name}`、`created_on`、`updated_on`。
分页信封同上。

> **必须显式传 `limit`**：不传时服务端只返回 25 条（技能脚本踩过的坑）。

### 3.2 `redmine_get_project`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}.json?include=...` |
| 入参 | `project`（id 或 identifier）、`include`（数组，可选值：`trackers`、`issue_categories`、`issue_custom_fields`、`enabled_modules`、`time_entry_activities`、`time_entry_custom_fields`） |

### 3.3 `redmine_list_project_versions`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}/versions.json`（**无分页、无 status 参数**） |
| 入参 | `project`、`status`（`all`/`open`/`closed`/`locked`，默认 `all`，**本地过滤**）、`keyword`（字符串或数组，本地按 name 包含匹配，遵循技能的逗号/数组语义）、`name_like` |

返回项：`id`、`name`、`description`、`status`、`due_date`、`effective_date`、`created_on`、`updated_on`、`project{id,name}`、`sharing`。
> 实测 `demo` 有 412 个版本，**该接口单次响应约 9 秒**（无分页、无状态过滤参数，服务端 340KB）。
> 因此：① 结果按项目做元数据缓存；② 超过 300 个版本时在 `warnings` 里明确提示慢；③ 默认 `limit=100` 并给出 `pagination`。

### 3.4 `redmine_list_issue_categories`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}/issue_categories.json` |
| 入参 | `project`、`name_like`（本地） |

返回项：`id`、`name`、`project{id,name}`、`assigned_to{id,name}`。
> 全局 `/issue_categories.json?project_id=` 不存在（404），必须走嵌套路由。

### 3.5 `redmine_list_project_members`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}/memberships.json` |
| 入参 | `project`、`role_id`（本地过滤）、`limit`/`offset` |

返回项：`id`、`project{id,name}`、`principal{id,name,type}`、`roles[{id,name}]`、`group{id,name}`。
用途：给出"可指派人 + 其角色"，供 `create_issue` 选 `assigned_to_id`。

### 3.6 `redmine_get_project_context`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | 组合：`/projects/{id}.json?include=trackers,issue_categories,issue_custom_fields,enabled_modules` + `/issue_statuses.json` + `/enumerations/issue_priorities.json` + `/projects/{id}/memberships.json`（+ 可选 `/versions.json`） |
| 入参 | `project`、`include_versions`（bool，默认 false）、`include_members`（bool，默认 true）、`include_custom_fields`（bool，默认 true） |

返回：`project`、`trackers[]`（含 `default_status`、`enabled_standard_fields`）、`statuses[]`、`priorities[]`、`categories[]`、`custom_fields[]`、`members[]`、`versions[]`（可选）。
用途：**建单前的唯一一次取数**，避免模型连续 6 次调用；并发 4，单次约 1 个 RTT 组。

---

## 4. issues（13）

### 4.1 `redmine_list_issues`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issues.json` |

**入参（对应技能 `issue list` 的全部 flag）**

| 参数 | 类型 | 映射 | 默认 | 说明 |
|:--|:--|:--|:--|:--|
| `project` | string | `project_id` | — | id 或 identifier |
| `subproject` | string[] | `subproject_id` | — | 多值用逗号，`!*` 表示仅父项目 |
| `status` | string[] | `status_id` | 不传（Redmine 默认仅未关闭） | 支持 `open`/`closed`/`*`/id 列表 |
| `assigned_to` | string[] | `assigned_to_id` | — | 支持 `me` |
| `tracker` | string[] | `tracker_id` | — | |
| `category` | string[] | `category_id` | — | |
| `priority` | string[] | `priority_id` | — | |
| `fixed_version` | string[] | `fixed_version_id` | — | |
| `created_on` | string | `created_on` | — | `>=d`、`<=d`、`><d1\|d2`、裸日期 |
| `updated_on` | string | `updated_on` | — | 同上 |
| `keyword` | string | `subject` = `~kw` | — | 实测有效 |
| `author` | string | `author_id` | — | |
| `sort` | string | `sort` | `updated_on:desc,id` | |
| `limit` | number | `limit` | 25 | **>100 自动分片合并** |
| `offset` / `page` | number | `offset` | 0 | `page` 与 `offset` 二选一 |
| `include` | string[] | `include` | 空 | index 只支持 `attachments`/`relations`，传其它会被忽略并**在 warnings 中提示** |
| `fields` | string[] | — | 内置 | 返回字段裁剪（本地投影） |

**返回**

```jsonc
{
  "issues": [ /* IssueSummary */ ],
  "pagination": {"total_count":2959, "offset":0, "limit":25, "has_more":true, "next_offset":25, "pages":119},
  "requests": 1,
  "warnings": ["index 不支持 include=journals，已忽略；需要时用 redmine_get_issue"]
}
```

`IssueSummary`：`id`、`subject`、`project{id,name}`、`tracker{id,name}`、`status{id,name,is_closed}`、`priority{id,name}`、`author{id,name}`、`assigned_to{id,name}`、`category`、`fixed_version`、`parent{id}`、`start_date`、`due_date`、`done_ratio`、`is_private`、`estimated_hours`、`spent_hours`、`created_on`、`updated_on`、`closed_on`、`url`（人类可点链接，来自 `baseUrl + /issues/:id`）。

**`timeline`（缓存落地后新增，`include_timeline` 默认 true）**：由变更历史推导并物化的状态时间线 ——
`first_pending_test{at,by}`（首次转待测试）、
`first_closed{at,status,by}`（**首次转关闭，含已完成与已拒绝**）、`last_status_change{at,by}`、
`status_change_count`、`state`（`ready`/`missing`/`stale`）、`derived_at`、`source`（`cache`/`live`）。
统计口径为「首次关闭」（已完成 + 已拒绝都算），并可按 `first_closed.status` 拆分。
字段口径与刷新规则见 [`cache-design.md`](cache-design.md) §6 与 §7。

> 技能脚本的 `list --id` 语义由 `redmine_get_issues` 承接，不再混在 list 里。
>
> **不支持 `query_id`**：实测 `/issues.json?query_id=874` 返回 404，带 `project_id` 时返回 200 但结果为 0，语义不可靠；保存的查询仅能"列出"，不能"应用"。同理 `?id=a,b` 会被忽略（返回无关工单），批量必须用 `issue_id`。

### 4.2 `redmine_get_issue`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issues/{id}.json?include=...` |
| 入参 | `id`（必填）、`include`（`journals`/`children`/`relations`/`attachments`/`watchers`/`allowed_statuses`/`changesets`）、`journal_limit`（默认 20，倒序取最近 N 条）、`max_description_chars`（默认 20000） |

返回：`IssueDetail` = `IssueSummary` + `description`（超长截断并给 `description_truncated` + `description_total_chars`）+ `custom_fields[]` + `attachments[]` + `relations[]` + `children[]` + `journals[]` + `watchers[]` + `allowed_statuses[]` + `total_estimated_hours`、`total_spent_hours`。

空值一律省略或 `null`，不返回空对象。

### 4.3 `redmine_get_issues`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | 优先 `GET /issues.json?issue_id=a,b,c&status_id=*`（每批 ≤100）；需要 index 不支持的 `include` 时逐条 `GET /issues/{id}.json` |
| 入参 | `ids`（1–100 个，必填；>100 自动分批）、`include`、`concurrency`（默认 4，上限 8）、`verify_exists`（默认 true：缺失的 id 放进 `missing_ids`） |

返回：`{issues:[IssueSummary|IssueDetail], missing_ids:[], requests, warnings}`。
用途：承接技能 `list --id`（含 `--include-journals/--include-children/--include-relations/--include-attachments`）。

### 4.4 `redmine_create_issue`

| 项 | 值 |
|:--|:--|
| toolset / mode | `issues` / `standard` |
| 注解 | `{false,false,false,true}` |
| 端点 | `POST /issues.json` |
| 入参 | 见下表 |

| 参数 | 类型 | 必填 | 说明 |
|:--|:--|:--:|:--|
| `project` | string | ✓ | id 或 identifier |
| `subject` | string | ✓ | |
| `description` | string | | |
| `tracker` | string | | 缺省用项目默认类型（由 `get_project_context` 得出） |
| `status` | string | | 缺省用 tracker 的 `default_status` |
| `priority` | string | | |
| `assigned_to` | string | | 支持 `me` |
| `category` | string | | |
| `fixed_version` | string | | |
| `parent_issue` | number | | 需要 `manage_subtasks` 权限 |
| `start_date` / `due_date` | string | | `YYYY-MM-DD` |
| `done_ratio` | number | | 0–100 |
| `estimated_hours` | number | | |
| `is_private` | bool | | |
| `custom_fields` | array | | `[{id, value}]` |
| `watcher_user_ids` | number[] | | **仅创建时生效** |
| `uploads` | array | | `[{token, filename, content_type, description}]`，token 来自 `redmine_upload_file` |
| `dry_run` | bool | | 默认 false；true 时只返回将提交的 payload，不发请求 |

返回：`issue`（简化）、`url`、`warnings[]`、`applied`（实际提交的字段）、`dry_run_payload`（dry_run 时）。

### 4.5 `redmine_update_issue`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,??,true}` — `idempotent:false`（`notes` 会追加） |
| 端点 | `PUT /issues/{id}.json` |
| 入参 | 与 create 相同的可写字段（**不含** `project`/`watcher_user_ids`/`uploads` 中的 `watcher_user_ids`）+ `notes`、`private_notes`、`lock_version`、`nil_fields`（string[]，声明要清空的字段）、`verify`（bool，默认 false，true 时回读校验） |

**清空语义（关键）**

| 入参写法 | 序列化结果 | 行为 |
|:--|:--|:--|
| `assigned_to: null` | `""` | 解绑（≤7.0.3 也生效） |
| `assigned_to: ""` | `""` | 解绑 |
| `nil_fields: ["assigned_to"]` | `""` | 解绑 |
| 不传该字段 | 不发该键 | 保持不变 |

禁止把 `null` 直接透传给 Redmine（会被静默忽略且返回 204）。

返回：`issue_id`、`changed_fields[]`、`status_changed`、`url`、`warnings[]`（例如 422 的字段错误逐条转 warning）。

### 4.6 `redmine_add_issue_note`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,false,true}` |
| 端点 | `PUT /issues/{id}.json`，body 只有 `{issue:{notes, private_notes}}` |
| 入参 | `id`（必填）、`notes`（必填）、`private_notes`（bool，默认 false，需 `set_notes_private` 权限） |

返回：`journal_id`（通过回读 `journals` 最后一条获得，`verify=true` 时）、`url`。
隔离理由：把"加评论"和"改字段"分成两个工具，避免模型一次调用既改状态又加评论导致难以回溯。

### 4.7 `redmine_get_issue_journals`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issues/{id}.json?include=journals` |
| 入参 | `id`、`limit`（默认 50）、`offset`、`order`（`asc`/`desc`，默认 `desc`）、`filter`（`all`/`notes_only`/`changes_only`）、`since`（ISO 时间）、`user_id` |

返回：`journals[]`（`id`、`user`、`notes`（可截断）、`private_notes`、`created_on`、`details[{property,name,old_value,new_value}]`、`reactions`（7.1+ 未来可选））、`pagination`、`truncated_notes`。
用途：报告分析、审计"谁在什么时候把状态改了"。

### 4.8 `redmine_list_issue_relations`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issues/{id}/relations.json` |
| 入参 | `id`、`expand`（bool，默认 true；true 时并发拉对端工单摘要） |

返回：`relations[]`（`id`、`issue_id`、`issue_to_id`、`relation_type`（`relates`/`duplicates`/`duplicated`/`blocks`/`blocked`/`precedes`/`follows`/`copied_to`/`copied_from`）、`delay`、`other_issue`（expand 时））。

### 4.9 `redmine_create_issue_relation`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,true,true}`（同参数重复提交会 422，故 `idempotent:true` 指"结果稳定"，文档中注明） |
| 端点 | `POST /issues/{id}/relations.json` |
| 入参 | `id`（源工单）、`issue_to_id`（目标）、`relation_type`（默认 `relates`）、`delay`（仅 `precedes`/`follows` 必填，天数） |

### 4.10 `redmine_delete_issue_relation`

| 项 | 值 |
|:--|:--|
| toolset / mode | `issues` / `full` |
| 注解 | `{false,true,true,true}` |
| 端点 | `DELETE /relations/{id}.json` |
| 入参 | `relation_id`、`confirm_token`（若策略要求） |

### 4.11 `redmine_set_issue_watchers`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,true,true}` |
| 端点 | `POST /issues/{id}/watchers`、`DELETE /issues/{id}/watchers/{user_id}` |
| 入参 | `id`、`add`（user_id 数组）、`remove`（user_id 数组）、`add_me`（bool） |

返回：`{added:[], removed:[], errors:[{user_id,message}]}`（部分成功）。
> Redmine 无 watchers 的 GET 端点；读取请用 `redmine_get_issue(include:['watchers'])`。路由不带 `.json`，Accept 头用 `application/json`。

### 4.12 `redmine_bulk_update_issues`

| 项 | 值 |
|:--|:--|
| toolset / mode | `issues` / `full` |
| 注解 | `{false,true,false,true}` |
| 端点 | 并发 `PUT /issues/{id}.json`（**逐条**，非 Redmine 批量接口） |
| 入参 | `ids`（≤50）、`changes`（与 `update_issue` 同构的公共变更）、`notes`（可选，逐条追加）、`concurrency`（默认 4）、`stop_on_error`（默认 false）、`confirm_token`、`dry_run` |

返回：`{updated:[], failed:[{id,code,message}], requests, duration_ms}`。
说明：Redmine 的 `bulk_update` 是 HTML 表单路由，不接受 API key 的无状态调用，因此服务端用并发逐条实现，并明确限制条数。

### 4.13 `redmine_delete_issue`

| 项 | 值 |
|:--|:--|
| toolset / mode | `issues` / `full` |
| 注解 | `{false,true,true,true}` |
| 端点 | `DELETE /issues/{id}.json` |
| 入参 | `id`、`confirm_token`、`backup`（bool，默认 true：删除前回读一遍摘要放进返回值，便于追溯） |

---

## 5. attachments（4）

### 5.1 `redmine_get_attachment`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /attachments/{id}.json` |
| 入参 | `id` |

返回：`id`、`filename`、`filesize`、`content_type`、`description`、`author`、`created_on`、`content_url`、`download_url`（统一由 `baseUrl` 重建）。

### 5.2 `redmine_download_attachment`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /attachments/download/{id}`（短形式，见兼容性文档 §5.7） |
| 入参 | `id`、`save_to`（绝对路径或允许目录下的相对路径；缺省时按 `download_dir/{filename}`）、`return_base64`（bool，默认 false）、`max_bytes`（默认 100MB，超限报 `FILE_TOO_LARGE` 并给出已下载大小） |

返回：`path`、`filename`、`bytes`、`sha256`、`content_type`、`base64`（可选）。
安全：路径必须落在 `policy.allowed_download_dirs` 内；文件名做 `basename` + 非法字符替换；禁止 `..`。

### 5.3 `redmine_upload_file`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,false,true}` |
| 端点 | `POST /uploads.json?filename=...&content_type=...`，**`Content-Type: application/octet-stream` + 原始体** |
| 入参 | `path`（服务器本地文件，必须落在 `policy.allowed_upload_dirs`）、`filename`（可选，覆盖）、`content_type`（可选，按扩展名猜）、`max_bytes`（默认 50MB，与 `max_upload_bytes` 取小） |

返回：`token`、`upload_id`、`filename`、`bytes`、`expires_hint`（Redmine 侧 token 未使用的附件会被清理，提示尽快引用）。
用途：为 `create_issue` / `update_issue` 的 `uploads[]` 提供 token；也用于 Wiki 附件。

### 5.4 `redmine_delete_attachment`

| 项 | 值 |
|:--|:--|
| toolset / mode | `attachments` / `full` |
| 注解 | `{false,true,true,true}` |
| 端点 | `DELETE /attachments/{id}.json` |
| 入参 | `id`、`confirm_token` |

---

## 6. wiki（4）

### 6.1 `redmine_list_wiki_pages`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}/wiki/index.json` |
| 入参 | `project`、`title_like`（本地）、`limit`（默认 100）、`offset`、`order`（`title`/`updated_on`） |

返回项：`title`、`version`、`parent{title}`、`project{id,name}`（7.0+，optional）、`created_on`、`updated_on`。
> `demo` 有 2267 页，必须分页。

### 6.2 `redmine_get_wiki_page`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /projects/{id}/wiki/{title}.json`（可选 `?version=N`） |
| 入参 | `project`、`title`（自动 URL 编码，保留 `/` 表示子页面）、`version`（number，可选）、`max_chars`（默认 50000）、`format`（`markdown`/`text`，默认原样返回） |

返回：`title`、`version`、`author`、`comments`、`text`（可截断）、`parent`、`project`（optional）、`created_on`、`updated_on`、`url`。

### 6.3 `redmine_upsert_wiki_page`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,false,true}` |
| 端点 | 先 `GET` 判断存在；存在 `PUT /projects/{id}/wiki/{title}.json`，不存在 `POST /projects/{id}/wiki/{title}.json` |
| 入参 | `project`、`title`、`text`、`comments`（版本注释）、`parent_title`、`expected_version`（乐观并发：与当前 `version` 不符时报 `CONFLICT`）、`dry_run`、`create_only`/`overwrite_ok`（默认 `overwrite_ok=false`，已存在时需显式允许覆盖） |

返回：`title`、`version`（新版本号）、`action`（`created`/`updated`）、`url`。

### 6.4 `redmine_delete_wiki_page`

| 项 | 值 |
|:--|:--|
| toolset / mode | `wiki` / `full` |
| 注解 | `{false,true,true,true}` |
| 端点 | `DELETE /projects/{id}/wiki/{title}.json` |
| 入参 | `project`、`title`、`confirm_token`、`backup`（bool，默认 true：先回读正文放进返回值） |

---

## 7. search & time（3）

### 7.1 `redmine_search`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /search.json` |
| 入参 | `q`（必填）、`scope`（`all` 或 项目 identifier）、`types`（`issues`/`news`/`documents`/`changesets`/`wiki_pages`/`messages`/`projects` 的子集，映射为 `issues=1` 等）、`all_words`（bool）、`titles_only`（bool）、`open_issues`（bool）、`limit`、`offset` |

返回：`results[]`（`id`、`title`、`type`、`url`、`description`（截断））、`total_count`、`pagination`。
> 全站搜索对"标题里没有关键词"的工单无效，工单检索优先用 `list_issues(keyword=...)`（走 `subject=~`）。

### 7.2 `redmine_list_time_entries`

| 项 | 值 |
|:--|:--|
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /time_entries.json` |
| 入参 | `project`、`issue_id`、`user_id`（支持 `me`）、`spent_on`（`>=d`/`<=d`/`><d1\|d2`）、`activity_id`、`limit`、`offset` |

返回项：`id`、`project`、`issue`、`user`、`activity`、`hours`、`comments`、`spent_on`、`created_on`。

### 7.3 `redmine_create_time_entry`

| 项 | 值 |
|:--|:--|
| 注解 | `{false,false,false,true}` |
| 端点 | `POST /time_entries.json` |
| 入参 | `issue_id` 或 `project`（二选一）、`hours`（必填）、`spent_on`（默认今天）、`activity_id`、`comments`、`dry_run` |

---

## 8. reports（2）

### 8.1 `redmine_analyze_completion`

复刻技能 `issues-completion.js` 的聚合语义，但**只返回结构化数据**，不生成 HTML。
口径为「首次转关闭」（已完成 + 已拒绝）；优先读本地缓存，缓存不可用或覆盖不足时降级直连。上一周期按周 → 月 → 等长三级规则推导。

| 项 | 值 |
|:--|:--|
| toolset / mode | `reports` / `read-only` |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /issue_statuses.json`、`GET /issues.json`（按项目、状态、`updated_on>=`、分页 100） 、`GET /issues/{id}.json?include=journals`（并发 4） |

| 入参 | 类型 | 默认 | 说明 |
|:--|:--|:--|:--|
| `start` / `end` | string | 本周一 / 今天 | 统计周期（含首尾） |
| `projects` | array | 配置默认值 | `[{id 或 identifier, name, abbr}]`；支持父项目带子项目并自动按 id 去重 |
| `members` | array | 配置默认值 | `[{user_id, name, role}]`，`role ∈ {研发, 测试}` |
| `status_aliases` | object | 配置默认值 | `{pending_test, completed, closed}`，关单口径由 `closed` 决定（默认已完成+已拒绝） |
| `include_prev_period` | bool | true | 计算环比 |
| `concurrency` | number | 4 | |
| `max_issues` | number | 2000 | 防止一次拉爆 |

返回（实际结构）：

```jsonc
{
  "period": {"start":"2026-11-01","end":"2026-11-30","label":"2026-11-01 ~ 2026-11-30","days":30},
  "totals": {"completed": 603, "issues_scanned": 603, "projects": 9, "members": 0},
  "by_project":  [{"key":"1623","name":"示例大数据平台","completed":316,"delta_pct":73.6}],
  "by_developer":[{"user_id":537,"name":"李四","role":"研发","completed":82,"with_test":0}],
  "by_tester":   [{"user_id":78,"name":"王五","role":"测试","completed":256,"with_test":0}],
  "by_tracker":  [{"key":"15","name":"任务","completed":304,"delta_pct":null}],
  "by_priority": [{"key":"3","name":"0-待定","completed":331,"delta_pct":null}],
  "prev_period": {"period":{"start":"2026-10-01","end":"2026-10-31","label":"2026-10-01 ~ 2026-10-31","days":31,"rule":"month"},
                  "totals":{"completed":560}},
  "role_source": "user_field",   // members | user_field | by_action
  "unattributed": 20,            // 关单人既非研发也非测试（产品/空岗）
  "rules": {"attribution":"首次转关闭（已完成或已拒绝）时计入", "developer":"…", "tester":"…"},
  "warnings": []
}
```

关键行为：

1. 口径为**首次转关闭**（`closed` 集合，默认已完成 + 已拒绝），由 `status_aliases` 决定，不硬编码 id；
2. 人员归属优先级：`reports.members` > 用户字段「岗位类别」 > 按动作推断，来源写在 `role_source`；
3. 上一周期按 **周 → 月 → 等长** 三级规则推导，规则写在 `prev_period.period.rule`；
4. 优先读本地缓存（必要时自动补同步），缓存不可用或覆盖不足时降级为直连；`warnings` 会说明降级或覆盖不足。

### 8.2 `redmine_render_completion_report`

| 项 | 值 |
|:--|:--|
| toolset / mode | `reports` / `standard` |
| 注解 | `{false,false,false,false}`（写文件，非幂等） |
| 端点 | 复用 `analyze_completion` 的数据（可传 `analysis` 直接渲染，避免重算） |
| 入参 | `analysis`（可选，由上一个工具返回）、`output_path`（必须落在 `reports.output_dir`）、`title`、`theme`（`default`） |

返回：`path`、`bytes`、`summary`。
实现：内联 CSS + 原生 JS 的单文件 HTML（沿用技能 4 页幻灯片结构：概览 / 产品分布 / 团队成员（±30% 预警）/ 工单明细（筛选 + 分页）），**零外部依赖**，工单链接由 `baseUrl` 拼出而非硬编码。

---

## 9. admin（2）

### 9.1 `redmine_list_custom_fields`

| 项 | 值 |
|:--|:--|
| toolset / mode | `admin` / `read-only`（但默认 toolset 不启用） |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /custom_fields.json`（**Redmine 要求 admin**） |
| 入参 | `type`（`issue`/`time_entry`/`project`/`version`/`user`/`group`/`document`）、`name_like` |

返回：`id`、`name`、`customized_type`、`field_format`、`is_required`、`is_filter`、`is_for_all`、`editable`（6.1+）、`possible_values[]`、`default_value`、`projects[]`（7.0+）、`roles[]`（7.0+）。
降级：403 → 返回 `supported: false`、`reason: "custom_fields API 需要管理员权限"`、`hint: "用 redmine_get_project(include=['issue_custom_fields']) 取项目级自定义字段"`，**不抛错**。

### 9.2 `redmine_list_queries`

| 项 | 值 |
|:--|:--|
| toolset / mode | `admin` / `read-only`（默认 toolset 不启用） |
| 注解 | `{true,false,true,true}` |
| 端点 | `GET /queries.json`（`project_id` / `limit` / `offset`） |
| 入参 | `project_id`（可选）、`limit`/`offset` |

返回项：`id`、`name`、`is_public`、`project_id`。

> **只读、不可应用**：实测 `/issues.json?query_id=<id>` 返回 404（不带 `project_id`）或 200 但结果为 0（带 `project_id`），Redmine API 并不支持应用保存的查询。本工具仅用于"告诉用户系统里有哪些保存视图"，模型**不得**据此推断筛选结果，需要复现筛选时改用具名参数（`project/tracker/status/...`）。

---

## 10. cache（3）

### 10.1 `redmine_cache_status`

| 项 | 值 |
|:--|:--|
| toolset / mode | `cache` / `read-only` |
| 注解 | `{true,false,true,false}`（纯本地） |

返回：`enabled`、`available`、`path`、`size_bytes`、`issues`、`journals`、`status_changes`、`max_updated_on`、`coverage[]`（每个项目的 `coverage_from` / `watermark` / `last_sync_at`）、`warnings[]`。

### 10.2 `redmine_sync_cache`

| 项 | 值 |
|:--|:--|
| toolset / mode | `cache` / `standard` |
| 注解 | `{true,false,true,true}`（只读 Redmine，不改上游） |
| 入参 | `projects`、`start`、`end`、`full`、`max_issues`、`concurrency` |

返回：`projects`、`window`、`fetched`、`changed`、`skipped`、`failed`、`truncated`、`warnings[]`、`duration_ms`。

### 10.3 `redmine_cache_prune`

| 项 | 值 |
|:--|:--|
| toolset / mode | `cache` / `full` |
| 注解 | `{false,true,false,false}`（只删本地缓存） |
| 入参 | `days`、`confirm_token` |

返回：`deleted`、`size_before`、`size_after`、`days`。首次调用返回 `confirmation_required`。

## 11. 工具 → 技能命令映射（覆盖性证明）

| 技能命令 | 对应工具 | 覆盖 |
|:--|:--|:--:|
| `project-operations.js projects` | `redmine_list_projects` | ✓ |
| `project-operations.js project <id>` | `redmine_get_project` | ✓ |
| `project-operations.js versions <pid> --status --keyword` | `redmine_list_project_versions`（本地过滤） | ✓ |
| `project-operations.js trackers` | `redmine_list_trackers` | ✓ |
| `project-operations.js statuses` | `redmine_list_statuses` | ✓ |
| `project-operations.js priorities` | `redmine_list_priorities` | ✓ |
| `project-operations.js categories --project` | `redmine_list_issue_categories` | ✓ |
| `issue-operations.js list` | `redmine_list_issues` | ✓ |
| `issue-operations.js list --id ... --include-*` | `redmine_get_issues` | ✓（含缓存语义替换说明） |
| `issue-operations.js detail <id> --include-*` | `redmine_get_issue` | ✓ |
| `issue-operations.js create` | `redmine_create_issue` | ✓ |
| `issue-operations.js update`（字段） | `redmine_update_issue` | ✓ |
| `issue-operations.js update --notes` | `redmine_add_issue_note` | ✓ |
| `attachment-operations.js download <id>` | `redmine_download_attachment`（+`redmine_get_attachment` 元数据） | ✓ |
| `wiki-operations.js get <pid> <title>` | `redmine_get_wiki_page` | ✓ |
| `issues-completion.js --start --end --projects --members` | `redmine_analyze_completion` + `redmine_render_completion_report` | ✓ |

**技能未提供、本服务扩展的操作**（20 个）：`probe_connection`、`get_current_user`、`list_users`、`list_queries`、`get_project_context`、`list_project_members`、`get_issue_journals`、`list/create/delete_issue_relation`、`set_issue_watchers`、`bulk_update_issues`、`delete_issue`、`upload_file`、`delete_attachment`、`list_wiki_pages`、`upsert_wiki_page`、`delete_wiki_page`、`search`、`list/create_time_entry`、`list_custom_fields`。

---

## 12. 统一的返回与错误契约（工具层共用）

**成功**

```ts
{ content: [{type:'text', text: '<中文摘要，含关键 id 与下一步提示>'}], structuredContent: {...} }
```

- `text` 必须自带足够信息（纯文本客户端只能看到它）：首行"动作 + 数量 + 作用域"，随后 `- ` 列表，分页时写 `has_more/next_offset`，截断时写 `truncated`。
- `structuredContent` 用 `snake_case`，字段名与入参同名，形成"读回来能直接回填参数"的闭环。

**失败**

```ts
{ isError: true, content:[{type:'text', text:'<message>（<code>）'}],
  structuredContent: { error: { code, message, hint, retryable, http_status?, details? } } }
```

**错误码（17 个）**

| code | 触发 | retryable |
|:--|:--|:--:|
| `AUTH_FAILED` | 401、或 302→login | ✗ |
| `PERMISSION_DENIED` | 403 | ✗ |
| `NOT_FOUND` | 404（空体或路由级 JSON） | ✗ |
| `VALIDATION_ERROR` | 422 + `{"errors":[]}` | ✗ |
| `CONFLICT` | 409（`lock_version` 冲突、wiki `expected_version` 不符） | ✗ |
| `RATE_LIMITED` | 429 | ✓ |
| `SERVER_ERROR` | 5xx | ✓ |
| `NETWORK_ERROR` | DNS/连接失败 | ✓ |
| `TIMEOUT` | 超时 | ✓ |
| `CONFIG_ERROR` | 配置缺失/非法 | ✗ |
| `INVALID_ARGUMENT` | 工具入参校验失败 | ✗ |
| `POLICY_DENIED` | 项目白名单、模式限制、路径白名单 | ✗ |
| `CONFIRM_REQUIRED` | 需要确认令牌 | ✗ |
| `CONFIRM_INVALID` | 令牌过期/不匹配 | ✗ |
| `UNSUPPORTED_VERSION` | 依赖的特性在当前实例不存在 | ✗ |
| `FILE_TOO_LARGE` | 上传/下载超限 | ✗ |
| `UPSTREAM_ERROR` | 其它 | 视情况 |

> 422 的 `errors[]` 逐条进 `details`，同时拼进 `hint`（例如"状态 不能为空字符"→ 提示"先调 `redmine_list_statuses` 确认可用状态"）。
